"""One managed inference process per job; exiting releases all GPU allocations.

Uses ComfyUI's Python inference core, never its HTTP server or custom nodes.
"""
import json
import hashlib
import sys
from datetime import datetime, timezone
from pathlib import Path
from domain import Config
from image_output import decoded_to_pixels

def main(payload_path):
    payload = json.loads(Path(payload_path).read_text('utf-8'))
    cfg, req = payload['config'], payload['request']
    output = Path(payload['output'])
    def progress(value):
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
    paths = {key: str(path) for key,path in Config(**cfg).paths(engine).items()}
    with torch.inference_mode():
        clip = comfy.sd.load_clip([paths['encoder']], clip_type=comfy.sd.CLIPType.KREA2 if is_krea else comfy.sd.CLIPType.QWEN_IMAGE)
        vae = comfy.sd.VAE(sd=comfy.utils.load_torch_file(paths['vae'], safe_load=True))
        images_vl, ref_latents = [], []
        sources = payload['references'] + ([payload['mask']] if payload['mask'] else [])
        width, height = req['width'], req['height']
        # The validated request already contains model-safe dimensions. Native
        # document references may be much larger or have extreme aspect ratios.
        for path in sources:
            with Image.open(path) as im:
                # All edit inputs share the canvas; transparent pixels stay transparent.
                rgba = np.asarray(im.convert('RGBA').resize((width, height), Image.Resampling.LANCZOS)).copy()
            tensor = torch.from_numpy(rgba).float().unsqueeze(0) / 255
            rgb = tensor[..., :3] * tensor[..., 3:] + (1 - tensor[..., 3:])
            images_vl.append(rgb)
            ref_latents.append(vae.encode(rgb if is_krea else tensor))
        progress(10)
        image_prefix = ''.join(f'Picture {i+1}: <|vision_start|><|image_pad|><|vision_end|>' for i in range(len(images_vl))) if is_krea else ''
        positive = clip.encode_from_tokens_scheduled(clip.tokenize(image_prefix+payload['prompt'], images=images_vl, keep_vision=is_krea or not ref_latents, prevent_empty_text=True))
        negative = clip.encode_from_tokens_scheduled(clip.tokenize(image_prefix+req['negative'], images=images_vl, keep_vision=is_krea or not ref_latents, prevent_empty_text=True))
        if ref_latents:
            positive = node_helpers.conditioning_set_values(positive, {'reference_latents': ref_latents}, append=True)
            negative = node_helpers.conditioning_set_values(negative, {'reference_latents': ref_latents}, append=True)
            if is_krea:
                positive = node_helpers.conditioning_set_values(positive, {'reference_latents_method':'index_timestep_zero'})
                negative = node_helpers.conditioning_set_values(negative, {'reference_latents_method':'index_timestep_zero'})
        del clip
        mm.unload_all_models()
        progress(20)
        model = comfy.sd.load_diffusion_model(paths['model'], model_options={'dtype': torch.bfloat16})
        if model is None:
            raise RuntimeError(f'{engine} model was not recognized')
        lora_applied = bool(req['lora'] and req['lora_strength'] > 0)
        lora_sha256 = None
        if lora_applied:
            lora_path = Path(req['lora'])
            lora_weights = comfy.utils.load_torch_file(str(lora_path), safe_load=True)
            patched, _ = comfy.sd.load_lora_for_models(model, None, lora_weights, req['lora_strength'], 0)
            if len(patched.patches) <= len(model.patches):
                raise RuntimeError(f'Selected LoRA has no compatible {engine} layers; generation stopped')
            model = patched
            digest = hashlib.sha256()
            with lora_path.open('rb') as weights_file:
                for block in iter(lambda: weights_file.read(1024 * 1024), b''):
                    digest.update(block)
            lora_sha256 = digest.hexdigest()
            del lora_weights
        if not is_krea:
            model.model_options.setdefault('transformer_options', {})['qwen_image21_cache'] = {'device':'auto','dtype':'default'}
        latent_shape = [1,16,1,height//8,width//8] if is_krea else [1,64,height//16,width//16]
        latent = torch.zeros(latent_shape, device=mm.intermediate_device())
        noise = comfy.sample.prepare_noise(latent, req['seed'])
        samples = comfy.sample.sample(model, noise, req['steps'], req['cfg'], 'euler', 'simple', positive, negative, latent,
            seed=req['seed'], callback=lambda step,*_: progress(20 + round(70*(step+1)/req['steps'])))
        decoded = vae.decode(samples).float().cpu().numpy()
        image = Image.fromarray(decoded_to_pixels(decoded))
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
            'parameters':req, 'model_engine':engine, 'model_files':{key:Path(path).name for key,path in paths.items()},
            'sampler':'euler', 'scheduler':'simple', 'generated_at':datetime.now(timezone.utc).isoformat(),
            'lora_applied':lora_applied, 'lora_file':Path(req['lora']).name if lora_applied else None,
            'lora_strength':req['lora_strength'] if lora_applied else 0, 'lora_sha256':lora_sha256,
        }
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
