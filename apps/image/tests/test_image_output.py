import sys
from pathlib import Path
import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from image_output import decoded_to_pixels


@pytest.mark.parametrize('prefix', [(), (1,), (1, 1)])
@pytest.mark.parametrize('channels', [3, 4])
def test_single_image_layouts_keep_exact_pixels_and_alpha(prefix, channels):
    image=np.linspace(0, 1, 2*3*channels, dtype=np.float32).reshape(2, 3, channels)
    pixels=decoded_to_pixels(image.reshape(*prefix, 2, 3, channels))
    assert pixels.shape==(2, 3, channels)
    np.testing.assert_array_equal(pixels, (image*255).round().astype(np.uint8))
    pil=Image.fromarray(pixels)
    assert pil.size==(3, 2)
    assert pil.mode==('RGBA' if channels==4 else 'RGB')


def test_krea2_reported_shape_can_be_saved_as_rgb():
    pixels=decoded_to_pixels(np.zeros((1, 1, 4, 768, 3),dtype=np.float32))
    assert Image.fromarray(pixels).size==(768, 4)


def test_single_pixel_dimensions_are_preserved():
    pixels=decoded_to_pixels(np.array([[[[[0, .5, 1, .25]]]]],dtype=np.float32))
    assert pixels.shape==(1, 1, 4)
    assert pixels.tolist()==[[[0, 128, 255, 64]]]


@pytest.mark.parametrize('shape', [(2, 3, 4, 3), (1, 2, 3, 4, 3), (1, 1, 2, 3, 2), (2, 3), (1, 1, 1, 2, 3, 3)])
def test_unexpected_batch_frame_or_channel_layout_is_rejected(shape):
    with pytest.raises(ValueError):decoded_to_pixels(np.zeros(shape,dtype=np.float32))


def test_output_values_are_clamped():
    assert decoded_to_pixels(np.array([[[-1, .5, 2]]],dtype=np.float32)).tolist()==[[[0, 128, 255]]]

def test_local_face_composite(tmp_path,monkeypatch):
    import face_edit
    files=[tmp_path/'ref.png',tmp_path/'base.png']
    Image.new('RGB',(900,500),'white').save(files[0])
    base=Image.new('RGBA',(640,640),(35,16,100,211))
    base.save(files[1])
    monkeypatch.setattr(face_edit,'find_face',lambda image,role:(160,120,160,160))
    crops,mask,size=face_edit.prepare_faces(files,(1,0))
    assert size==base.size and crops[0][2]-crops[0][0]==200
    result=face_edit.merge_face(files[1],crops[1],mask,Image.new('RGB',(768,768),'red'))
    assert result.size==base.size
    assert result.getpixel((240,200))==(255,0,0,211)
    allowed=Image.new('L',base.size)
    allowed.paste(mask,crops[1])
    outside=np.asarray(allowed)==0
    assert np.array_equal(np.asarray(result)[outside],np.asarray(base)[outside])

def test_weight_mode_keeps_quantized_models_and_respects_vram(tmp_path):
    import json
    from worker import weight_mode
    path=tmp_path/'test.safetensors'
    def header(dtype):
        data=json.dumps({'layer.weight':{'dtype':dtype}}).encode()
        path.write_bytes(len(data).to_bytes(8,'little')+data)
    header('BF16')
    assert weight_mode(path,'krea2','auto',(8,9),path.stat().st_size)=='fp8'
    assert weight_mode(path,'krea2','auto',(8,6),1)=='native'
    assert weight_mode(path,'krea2','auto',(8,9),100000)=='native'
    assert weight_mode(path,'krea2','bf16',(8,9),1)=='bf16'
    assert weight_mode(path,'krea2','native',(8,9),1)=='native'
    assert weight_mode(path,'qwen_image21','auto',(8,9),1)=='native'
    for dtype in ['I8','F8_E4M3','U8']:
        header(dtype)
        assert weight_mode(path,'krea2','auto',(8,9),1)=='native'
        assert weight_mode(path,'krea2','bf16',(8,9),1)=='native'
