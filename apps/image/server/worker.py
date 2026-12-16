"""One managed inference process per job; exiting releases all GPU allocations.

Uses ComfyUI's Python inference core, never its HTTP server or custom nodes.
"""
import json
import hashlib
import math
import time
import sys
from datetime import datetime, timezone
from pathlib import Path
from domain import Config
from image_output import decoded_to_pixels

def reference_size(size, pixels, multiple):
    w, h = size
    scale = min(math.sqrt(pixels / (w*h)), 4096/max(w,h))
    return tuple(max(multiple, round(d*scale/multiple)*multiple) for d in size)


def weight_mode(path, engine, precision, capability, total_vram):
    """Avoid converting already quantized models or unrelated model families."""
    if engine != 'krea2' or precision == 'native':
        return 'native'
    if precision == 'auto' and (capability < (8, 9) or path.stat().st_size < total_vram * .8):
        return 'native'
    with path.open('rb') as f:
        size = int.from_bytes(f.read(8), 'little')
        if not 0 < size <= 32 * 1024 * 1024:
            return 'native'
        header = json.loads(f.read(size))
    types = {v['dtype'] for k,v in header.items() if k != '__metadata__'}
    if not types or not types.issubset({'BF16','F16','F32'}):
        return 'native'
    return 'bf16' if precision == 'bf16' else 'fp8'


def main(payload_path):
    started = time.perf_counter()
    payload = json.loads(Path(payload_path).read_text('utf-8'))
    cfg, req = payload['config'], payload['request']
    output = Path(payload['output'])
    def progress(value):
        print(f'progress={value} elapsed={time.perf_counter()-started:.2f}s',flush=True)
        tmp = output.with_name('progress.tmp')
        tmp.write_text(json.dumps({'progress': value}))
        tmp.replace(output.with_name('progress.json'))
    sys.path.insert(0, cfg['core'])
    # Comfy's parser must not interpret the worker's input filename as a CLI flag.
    sys.argv = [sys.argv[0]]
    import torch
    import numpy as np
    from PIL import Image
    from PIL.PngImagePlugin import PngInfo
    import comfy.sd
    import comfy.sample
    import comfy.model_management as mm
    import comfy.utils
    import node_helpers

    progress(1)
    engine = req.get('engine', 'qwen_image21')
    is_krea = engine == 'krea2'
    roles = payload.get('face_roles')
    crops, face_mask, output_size = {}, None, (req['width'],req['height'])
    if roles:
        from face_edit import prepare_faces, merge_face
        crops, face_mask, output_size = prepare_faces(payload['references'],roles)
    paths = {key: str(path) for key,path in Config(**cfg).paths(engine).items()}
    with torch.inference_mode():
        clip = comfy.sd.load_clip([paths['encoder']], clip_type=comfy.sd.CLIPType.KREA2 if is_krea else comfy.sd.CLIPType.QWEN_IMAGE)
        vae = comfy.sd.VAE(sd=comfy.utils.load_torch_file(paths['vae'], safe_load=True))
        images_vl, ref_latents = [], []
        sources = payload['references'] + ([payload['mask']] if payload['mask'] else [])
        width, height = req['width'], req['height']
        # The validated request already contains model-safe dimensions. Native
        # document references may be much larger or have extreme aspect ratios.
        if roles:
            width = height = min(1024,max(512,round(math.sqrt(width*height)/32)*32))
        for i,path in enumerate(sources):
            with Image.open(path) as im:
                if roles:
                    im = im.crop(crops[i])
                    size = (width,height) if i==roles[0] else (512,512)
                elif payload['mask'] and i == 0:
                    size = (width, height)
                else:
                    size = reference_size(im.size, 1024**2 if is_krea else width*height, 16 if is_krea else 32)
                rgba = np.asarray(im.convert('RGBA').resize(size, Image.Resampling.LANCZOS)).copy()
            tensor = torch.from_numpy(rgba).float().unsqueeze(0) / 255
            rgb = tensor[..., :3] * tensor[..., 3:] + (1 - tensor[..., 3:])
            if is_krea:
                vw, vh = reference_size(size, 384**2, 1)
                vision = comfy.utils.common_upscale(rgb.movedim(-1, 1), vw, vh, 'area', 'disabled')
                images_vl.append(vision.movedim(1, -1))
            else:
                images_vl.append(rgb)
            ref_latents.append(vae.encode(rgb if is_krea else tensor))
        progress(10)
        image_prefix = ''.join(f'Picture {i+1}: <|vision_start|><|image_pad|><|vision_end|>' for i in range(len(images_vl))) if is_krea else ''
        def encode(text):
            options = {'images':images_vl, 'prevent_empty_text':True}
            if is_krea and images_vl:
                options['llama_template'] = (
                    "<|im_start|>system\nDescribe the input images and their visual details. Apply the requested changes "
                    "while preserving the remaining content.<|im_end|>\n<|im_start|>user\n{}<|im_end|>\n<|im_start|>assistant\n")
            elif not is_krea:
                options['keep_vision'] = not ref_latents
            return clip.encode_from_tokens_scheduled(clip.tokenize(image_prefix + text, **options))
        positive = encode(payload['prompt'])
        negative = positive if req['cfg'] == 1 else encode(req['negative'])
        if ref_latents:
            positive = node_helpers.conditioning_set_values(positive, {'reference_latents': ref_latents}, append=True)
            negative = node_helpers.conditioning_set_values(negative, {'reference_latents': ref_latents}, append=True)
            if is_krea:
                positive = node_helpers.conditioning_set_values(positive, {'reference_latents_method':'index_timestep_zero'})
                negative = node_helpers.conditioning_set_values(negative, {'reference_latents_method':'index_timestep_zero'})
        del clip
        mm.unload_all_models()
        progress(15)
        gpu = torch.cuda.is_available()
        total = torch.cuda.get_device_properties(0).total_memory if gpu else 0
        capability = torch.cuda.get_device_capability() if gpu else (0,0)
        mode = weight_mode(Path(paths['model']),engine,req.get('precision','auto'),capability,total)
        options = {}
        if mode == 'fp8':
            options['dtype'] = torch.float8_e4m3fn
        elif mode == 'bf16':
            options['dtype'] = torch.bfloat16
        if is_krea and sys.platform == 'win32' and gpu and Path(paths['model']).stat().st_size >= total * .85:
            mm.EXTRA_RESERVED_VRAM = max(mm.EXTRA_RESERVED_VRAM, min(3 * 1024**3, total // 6))
        print('diffusion weight mode',mode,flush=True)
        model = comfy.sd.load_diffusion_model(paths['model'], model_options=options)
        if model is None:
            raise RuntimeError(f'{engine} model was not recognized')
        print('model dtype',model.model.get_dtype(),flush=True)
        applied = []
        for adapter in req.get('loras', []):
            if not adapter['strength']:
                continue
            lora_path = Path(adapter['path'])
            lora_weights = comfy.utils.load_torch_file(str(lora_path), safe_load=True)
            patched, _ = comfy.sd.load_lora_for_models(model, None, lora_weights, adapter['strength'], 0)
            if sum(map(len, patched.patches.values())) <= sum(map(len, model.patches.values())):
                raise RuntimeError(f'LoRA {lora_path.name} has no compatible {engine} layers; generation stopped')
            model = patched
            digest = hashlib.sha256()
            with lora_path.open('rb') as weights_file:
                for block in iter(lambda: weights_file.read(1024 * 1024), b''):
                    digest.update(block)
            applied.append({**adapter, 'file':lora_path.name, 'sha256':digest.hexdigest()})
            del lora_weights
        if not is_krea:
            model.model_options.setdefault('transformer_options', {})['qwen_image21_cache'] = {'device':'auto','dtype':'default'}
        latent_shape = [1,16,1,height//8,width//8] if is_krea else [1,64,height//16,width//16]
        noise_mask = None
        if roles:
            latent = ref_latents[roles[0]].to(mm.intermediate_device())
            noise_mask = torch.from_numpy(np.asarray(face_mask,dtype=np.float32)/255).unsqueeze(0)
        elif payload['mask']:
            # Sample in the source latent, then composite with the full-resolution mask.
            latent = ref_latents[0].to(mm.intermediate_device())
            with Image.open(payload['mask']) as selection:
                noise_mask = torch.from_numpy(np.asarray(selection.convert('L'), dtype=np.float32)/255).unsqueeze(0)
        else:
            latent = torch.zeros(latent_shape, device=mm.intermediate_device())
        noise = comfy.sample.prepare_noise(latent, req['seed'])
        sigmas = None
        if not is_krea and 'turbo' in Path(paths['model']).name.lower() and req['steps'] == 8:
            sigmas = torch.tensor([1., .978453, .95418, .926626, .89508, .845148, .704534, .414568, 0.], device=model.load_device)
        progress(20)
        samples = comfy.sample.sample(model, noise, req['steps'], req['cfg'], 'euler', 'simple', positive, negative, latent,
            noise_mask=noise_mask, sigmas=sigmas, seed=req['seed'], callback=lambda step,*_: progress(20 + round(70*(step+1)/req['steps'])))
        decoded = vae.decode(samples).float().cpu().numpy()
        image = Image.fromarray(decoded_to_pixels(decoded))
        if roles:
            image = merge_face(sources[roles[0]],crops[roles[0]],face_mask,image)
        if payload['mask']:
            with Image.open(payload['references'][0]) as original, Image.open(payload['mask']) as mask:
                # Exact preservation outside the selected area, at original resolution.
                original = original.convert('RGBA')
                image = Image.composite(image.convert('RGBA').resize(original.size,Image.Resampling.LANCZOS), original, mask.convert('L'))
        metadata = {
            'schema_version':1, 'asset_name':output.parent.name, 'asset_type':'image',
            'generation_prompt':payload['prompt'], 'generation_prompt_status':'exact',
            'original_prompt':req.get('original_prompt') or req['prompt'],
            'generation_prompt_source':'Local AI Image job input', 'generation_mode':'external',
            'reference_images':[{'filename':Path(p).name, 'role':'mask' if p == payload['mask'] else 'reference'} for p in sources],
            'weight_dtype':str(model.model.get_dtype()), 'parameters':req, 'model_engine':engine, 'model_files':{key:Path(path).name for key,path in paths.items()},
            'sampler':'euler', 'scheduler':'manual' if sigmas is not None else 'simple', 'sigmas':sigmas.tolist() if sigmas is not None else None, 'generated_at':datetime.now(timezone.utc).isoformat(),
            'loras':applied, 'lora_applied':bool(applied),
            'lora_file':applied[0]['file'] if applied else None,
            'lora_strength':applied[0]['strength'] if applied else 0,
            'lora_sha256':applied[0]['sha256'] if applied else None,
        }
        if roles:
            metadata['face_edit'] = {'output_size':output_size,'sampling_size':[width,height]}
            for index,ref in enumerate(metadata['reference_images']):
                ref.update(role='target' if index==roles[0] else 'face_identity',crop=crops[index])
        info = PngInfo()
        info.add_itxt('ImageAssetMetadata', json.dumps(metadata,ensure_ascii=False))
        info.add_itxt('GenerationPrompt', payload['prompt'])
        image.save(output, pnginfo=info)
        with Image.open(output) as verify:
            if json.loads(verify.info['ImageAssetMetadata'])['generation_prompt'] != payload['prompt']:
                raise RuntimeError('Output prompt metadata verification failed')
        progress(100)

if __name__ == '__main__':
    main(sys.argv[1])
