from pathlib import Path
from typing import Literal
from pydantic import BaseModel, Field, model_validator
import json
import struct
from model_catalog import discover

ROOT = Path(__file__).resolve().parents[3]
MODES = ('text', 'continue', 'transparent', 'extract', 'panorama', 'fidelity', 'brush', 'circle', 'mask', 'alpha', 'multi')
MODEL_NAMES = {
    'model': 'qwen_image_2.1_bf16.safetensors',
    'vae': 'qwen_image_2.1_vae_bf16.safetensors',
    'encoder': 'qwen3vl_8b_bf16.safetensors',
}

class Config(BaseModel):
    model_dir: str = ''
    model: str = MODEL_NAMES['model']
    vae: str = MODEL_NAMES['vae']
    encoder: str = MODEL_NAMES['encoder']
    lora_dir: str = ''
    krea2_model_dir: str = ''
    krea2_model: str = ''
    krea2_vae: str = ''
    krea2_encoder: str = ''
    krea2_lora_dir: str = ''
    python: str = str(ROOT / 'runtimes/image/Scripts/python.exe')
    core: str = str(ROOT / 'runtimes/image-core')

    def paths(self, engine='qwen_image21'):
        if engine == 'krea2':
            defaults = discover(self)['defaults']
            return {key:Path(defaults['krea2_'+key]) for key in MODEL_NAMES}
        return {key: Path(self.model_dir) / getattr(self, key) for key in MODEL_NAMES}

def inspect_models(config, engine='qwen_image21'):
    result = []
    for role, path in config.paths(engine).items():
        error = None
        try:
            if not path.is_absolute():
                raise ValueError('Please select a model directory or an absolute model file path in Settings')
            with path.open('rb') as f:
                size = struct.unpack('<Q', f.read(8))[0]
                if not 2 <= size <= 32 * 1024 * 1024:
                    raise ValueError('Invalid safetensors header')
                header = json.loads(f.read(size))
                tensors = [v for k, v in header.items() if k != '__metadata__']
                if not tensors or max(v['data_offsets'][1] for v in tensors) + size + 8 != path.stat().st_size:
                    raise ValueError('Incomplete safetensors file')
        except (OSError, ValueError, KeyError, TypeError, struct.error) as e:
            error = str(e)
        result.append({'role': role, 'path': str(path), 'ready': error is None, 'error': error})
    return result

def inspect_lora(filename):
    path = Path(filename)
    try:
        if not path.is_absolute() or path.suffix.lower() != '.safetensors':
            raise ValueError('Select an absolute .safetensors LoRA file path')
        with path.open('rb') as f:
            size_bytes = f.read(8)
            if len(size_bytes) != 8:
                raise ValueError('Incomplete safetensors file')
            size = struct.unpack('<Q', size_bytes)[0]
            if not 2 <= size <= 32 * 1024 * 1024:
                raise ValueError('Invalid safetensors header')
            header = json.loads(f.read(size))
        tensors = {k:v for k,v in header.items() if k != '__metadata__'}
        if not tensors or max(v['data_offsets'][1] for v in tensors.values()) + size + 8 != path.stat().st_size:
            raise ValueError('Incomplete safetensors file')
        pairs = (('.lora_A.weight', '.lora_B.weight'), ('.lora_down.weight', '.lora_up.weight'))
        if not any(k.endswith(first) and k[:-len(first)] + second in tensors for k in tensors for first, second in pairs):
            raise ValueError('No supported LoRA adapter tensors found')
    except (OSError, ValueError, KeyError, TypeError, struct.error) as e:
        return {'path':str(path), 'ready':False, 'error':str(e)}
    return {'path':str(path), 'ready':True, 'error':None}

class Generate(BaseModel):
    engine: Literal['qwen_image21','krea2'] = 'qwen_image21'
    model_file: str = Field(default='', max_length=4096)
    original_prompt: str = Field(default='', max_length=12000)
    mode: Literal['text','continue','transparent','extract','panorama','fidelity','brush','circle','mask','alpha','multi'] = 'text'
    prompt: str = Field(min_length=1, max_length=12000)
    negative: str = Field(default='', max_length=4000)
    references: list[str] = Field(default_factory=list, max_length=10)
    mask: str | None = None
    width: int = Field(default=1024, ge=256, le=2048, multiple_of=32)
    height: int = Field(default=1024, ge=256, le=2048, multiple_of=32)
    steps: int = Field(default=30, ge=1, le=80)
    cfg: float = Field(default=4, ge=1, le=10)
    seed: int = Field(default=-1, ge=-1, le=2**32-1)
    lora: str = Field(default='', max_length=4096)
    lora_strength: float = Field(default=0.8, ge=0, le=2)

    @model_validator(mode='after')
    def validate_mode(self):
        if self.model_file and (not Path(self.model_file).is_absolute() or Path(self.model_file).suffix.lower() != '.safetensors'):
            raise ValueError('Select an absolute .safetensors model file path')
        if self.engine == 'krea2' and self.mode in ('transparent','extract','alpha'):
            raise ValueError('Krea2 produces RGB images; select Qwen Image 2.1 for RGBA operations')
        if not self.prompt.strip():
            raise ValueError('Please enter an instruction')
        if self.lora and (not Path(self.lora).is_absolute() or Path(self.lora).suffix.lower() != '.safetensors'):
            raise ValueError('Select an absolute .safetensors LoRA file path')
        if self.mode not in ('text', 'transparent', 'panorama') and not self.references:
            raise ValueError('This operation requires a reference image')
        if self.mode == 'multi' and len(self.references) < 2:
            raise ValueError('Multi-image editing requires at least two images')
        if self.mode in ('brush', 'circle', 'mask') and not self.mask:
            raise ValueError('Select an editing region or upload a mask')
        if self.width * self.height > 2097152:
            raise ValueError('Maximum output area is 2 megapixels')
        return self


class ImageDescription(BaseModel):
    asset_name: str = Field(default='', max_length=500)
    asset_type: Literal['image','character','scene','prop','reference_sheet'] = 'image'
    setting_description: str = Field(min_length=1, max_length=12000)
    consistency_constraints: list[str] = Field(default_factory=list, max_length=50)

    @model_validator(mode='after')
    def validate_description(self):
        self.setting_description = self.setting_description.strip()
        if not self.setting_description or not any('\u4e00' <= c <= '\u9fff' for c in self.setting_description):
            raise ValueError('请根据实际画面填写中文描述，供 Timeline 读取')
        if any(len(value)>2000 for value in self.consistency_constraints):
            raise ValueError('一致性约束过长')
        return self

def build_prompt(req):
    instructions = {
        'continue': 'Continue editing image 1 according to the instruction. Preserve unmentioned content.',
        'transparent': 'Generate an RGBA image with a genuinely transparent background, not a checkerboard or solid background.',
        'extract': 'Extract the subject from image 1. Preserve its identity and fine edges. Remove the background and output RGBA with transparency.',
        'panorama': 'Create a seamless 360-degree equirectangular panorama, with matching left and right edges.',
        'fidelity': 'Preserve the exact identity, face, product shape, materials, lettering and distinguishing features of the reference subjects.',
        'brush': 'Edit only the white area in the last reference image (mask) on image 1. Preserve all black areas.',
        'circle': 'Edit only the selected white area in the last reference image (mask) on image 1. Preserve all black areas.',
        'mask': 'Use the last reference image as a mask: white means edit; black means preserve image 1.',
        'alpha': 'Edit image 1 while preserving its transparent background. Output RGBA, not a rendered checkerboard.',
        'multi': 'Use the numbered reference images together according to the instruction, preserving the requested subject identities.',
    }
    prefix = instructions.get(req.mode, '')
    return f'{prefix}\n{req.prompt}'.strip()

class TextStyle(BaseModel):
    content: str = Field(max_length=10000)
    fontFamily: str = Field(min_length=1, max_length=200)
    fontSize: float = Field(ge=1, le=1000)
    color: str = Field(pattern=r'^#[0-9a-fA-F]{6}$')
    bold: bool
    italic: bool
    underline: bool
    align: Literal['left','center','right']
    lineHeight: float = Field(ge=1, le=3)

class Filters(BaseModel):
    brightness: float = Field(ge=0, le=300)
    contrast: float = Field(ge=0, le=300)
    saturate: float = Field(ge=0, le=300)
    blur: float = Field(ge=0, le=50)
    grayscale: float = Field(ge=0, le=100)
    sepia: float = Field(ge=0, le=100)
    invert: float = Field(ge=0, le=100)

class Layer(BaseModel):
    id: str = Field(min_length=1, max_length=200)
    name: str = Field(max_length=500)
    source: str = Field(max_length=45_000_000, pattern=r'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')
    width: int = Field(ge=1, le=20000)
    height: int = Field(ge=1, le=20000)
    x: float = Field(ge=-20000, le=20000)
    y: float = Field(ge=-20000, le=20000)
    scale: float = Field(ge=.01, le=20)
    opacity: float = Field(ge=0, le=1)
    visible: bool
    locked: bool
    reference: bool
    rotation: float | None = Field(default=None, ge=-360, le=360, exclude_if=lambda v: v is None)
    scaleY: float | None = Field(default=None, ge=.01, le=20, exclude_if=lambda v: v is None)
    blend: Literal['source-over','multiply','screen','overlay','darken','lighten','color-dodge','color-burn','hard-light','soft-light','difference','exclusion','hue','saturation','color','luminosity'] | None = Field(default=None, exclude_if=lambda v: v is None)
    text: TextStyle | None = Field(default=None, exclude_if=lambda v: v is None)
    filters: Filters | None = Field(default=None, exclude_if=lambda v: v is None)
    originalSource: str | None = Field(default=None, max_length=45_000_000, pattern=r'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$', exclude_if=lambda v: v is None)
    maskSource: str | None = Field(default=None, max_length=45_000_000, pattern=r'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$', exclude_if=lambda v: v is None)

class Project(BaseModel):
    format: Literal['local-ai-image'] = 'local-ai-image'
    version: Literal[1] = 1
    name: str = Field(max_length=500)
    documentId: str | None = Field(default=None, max_length=200, exclude_if=lambda v: v is None)
    width: int = Field(ge=1, le=20000)
    height: int = Field(ge=1, le=20000)
    layers: list[Layer] = Field(max_length=50)
    active: str | None
    mask: str | None = Field(default=None, max_length=45_000_000, pattern=r'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')
    prompt: str = Field(max_length=12000)
    negative: str = Field(max_length=4000)
    mode: Literal['text','continue','transparent','extract','panorama','fidelity','brush','circle','mask','alpha','multi']
    steps: int = Field(ge=1, le=80)
    cfg: float = Field(ge=1, le=10)
    seed: int = Field(ge=-1, le=2**32-1)
    lora: str = Field(default='', max_length=4096)
    lora_strength: float = Field(default=0.8, ge=0, le=2)

    @model_validator(mode='after')
    def check(self):
        ids = {l.id for l in self.layers}
        if len(ids) != len(self.layers) or (self.active is not None and self.active not in ids):
            raise ValueError('Invalid layer selection or duplicate layer IDs')
        if self.width * self.height > 20_000_000 or any(l.width*l.height > 20_000_000 for l in self.layers):
            raise ValueError('Image pixel limit exceeded')
        return self
