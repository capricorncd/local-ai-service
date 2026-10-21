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
