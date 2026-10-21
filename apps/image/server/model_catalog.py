"""Discover weights under explicitly configured directories; never download or move them."""
from pathlib import Path

def model_root(config):
    paths = [Path(config.model_dir)] if config.model_dir else []
    paths += [Path(config.model).parent]
    paths += [Path(config.krea2_model_dir)] if config.krea2_model_dir else []
    paths += [Path(config.krea2_model).parent] if config.krea2_model else []
    for path in paths:
        for parent in (path, *path.parents):
            if (parent / 'diffusion_models').is_dir() and (parent / 'text_encoders').is_dir():
                return parent
    return None

def scan(directory):
    if not directory:
        return []
    path = Path(directory)
    if not path.is_dir():
        return []
    try:
        return sorted((p for p in path.rglob('*.safetensors') if p.is_file()), key=lambda p:str(p).casefold())
    except OSError:
        return []

def discover(config):
    root = model_root(config)
    krea_dir = config.krea2_model_dir or (str(root / 'diffusion_models' / 'Krea2') if root else '')
    krea_models = scan(krea_dir)
    configured = Path(config.krea2_model) if config.krea2_model else None
    if configured and configured.is_absolute() and configured.is_file() and configured not in krea_models:
        krea_models.insert(0, configured)
    qwen_models = scan(config.model_dir) if config.model_dir else []
    qwen_models = [p for p in qwen_models if 'qwen_image' in p.name.lower() and 'vae' not in p.name.lower()]
    qwen_selected = Path(config.model_dir) / config.model
    if qwen_selected.is_absolute() and qwen_selected.is_file() and qwen_selected not in qwen_models:
        qwen_models.insert(0, qwen_selected)
    def options(paths):
        return [{'name':p.name, 'path':str(p)} for p in paths]
    qwen_lora_dir = config.lora_dir or (str(root / 'loras' / ('Qwen-Image-2.1' if (root / 'loras/Qwen-Image-2.1').is_dir() else 'Qwen')) if root else '')
    krea_lora_dir = config.krea2_lora_dir or (str(root / 'loras' / 'Krea2') if root else '')
    default_model = next((str(p) for p in krea_models if p.name == 'krea2_turbo_bf16.safetensors'), str(krea_models[0]) if krea_models else '')
    return {'qwen_image21':options(qwen_models), 'krea2':options(krea_models),
            'loras':{'qwen_image21':options(scan(qwen_lora_dir)), 'krea2':options(scan(krea_lora_dir))},
            'defaults':{'krea2_model_dir':krea_dir, 'krea2_model':config.krea2_model or default_model,
                        'krea2_encoder':config.krea2_encoder or (str(root / 'text_encoders/qwen3vl_4b_bf16.safetensors') if root else ''),
                        'krea2_vae':config.krea2_vae or (str(root / 'vae/qwen_image_vae.safetensors') if root else ''),
                        'lora_dir':qwen_lora_dir, 'krea2_lora_dir':krea_lora_dir}}
