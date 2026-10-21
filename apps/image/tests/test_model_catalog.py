import json
import struct
import sys
from pathlib import Path
import pytest
from pydantic import ValidationError
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from domain import Config, Generate, inspect_models
from model_catalog import discover

def weight(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    header=json.dumps({'weight':{'dtype':'F32','shape':[1],'data_offsets':[0,4]}}).encode()
    path.write_bytes(struct.pack('<Q',len(header))+header+bytes(4))
    return str(path)

def test_discover_family_files_and_loras(tmp_path):
    root=tmp_path/'models'
    qwen=weight(root/'diffusion_models/qwen_image_2.1_bf16.safetensors')
    krea=weight(root/'diffusion_models/Krea2/krea2_turbo_bf16.safetensors')
    weight(root/'diffusion_models/Krea2/muse.safetensors')
    encoder=weight(root/'text_encoders/qwen3vl_4b_bf16.safetensors')
    vae=weight(root/'vae/qwen_image_vae.safetensors')
    qwen_lora=weight(root/'loras/Qwen-Image-2.1/qwen-style.safetensors')
    krea_lora=weight(root/'loras/Krea2/style.safetensors')
    config=Config(model=qwen)
    catalog=discover(config)
    assert len(catalog['krea2'])==2
    assert catalog['defaults']['krea2_model']==krea
    assert catalog['loras']['krea2']==[{'name':'style.safetensors','path':krea_lora}]
    assert catalog['loras']['qwen_image21']==[{'name':'qwen-style.safetensors','path':qwen_lora}]
    assert config.paths('krea2')=={'model':Path(krea),'vae':Path(vae),'encoder':Path(encoder)}
    assert all(item['ready'] for item in inspect_models(config,'krea2'))
    # Discovery does not rewrite the user's Qwen configuration.
    assert config.model==qwen and config.krea2_model==''

def test_explicit_directories_and_files_override_discovery(tmp_path):
    model=weight(tmp_path/'weights/model.safetensors')
    vae=weight(tmp_path/'vae.safetensors')
    encoder=weight(tmp_path/'encoder.safetensors')
    lora=weight(tmp_path/'adapters/style.safetensors')
    config=Config(krea2_model=model,krea2_vae=vae,krea2_encoder=encoder,krea2_model_dir=str(tmp_path/'empty'),krea2_lora_dir=str(tmp_path/'adapters'))
    catalog=discover(config)
    assert catalog['krea2']==[{'name':'model.safetensors','path':model}]
    assert catalog['loras']['krea2'][0]['path']==lora
    assert all(item['ready'] for item in inspect_models(config,'krea2'))
    assert not all(item['ready'] for item in inspect_models(config))

def test_krea_request_and_legacy_defaults():
    assert Generate(prompt='hello').engine=='qwen_image21'
    assert Generate(prompt='hello',engine='krea2',cfg=1,steps=8).steps==8
    for mode in ['transparent','alpha','extract']:
        with pytest.raises(ValidationError):Generate(prompt='hello',engine='krea2',mode=mode)
    with pytest.raises(ValidationError):Generate(prompt='hello',engine='unknown')
    with pytest.raises(ValidationError):Generate(prompt='hello',model_file='relative.safetensors')
