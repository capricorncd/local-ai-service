"""Convert a single decoded image to pixels without dropping spatial/alpha axes."""
import numpy as np


def decoded_to_pixels(decoded):
    image = np.asarray(decoded)
    shape = image.shape
    if image.ndim not in (3, 4, 5):
        raise ValueError(f'Unsupported VAE output shape: {shape}; expected HWC, BHWC or BTHWC')
    # Qwen returns BHWC; Krea2's video-shaped latent decodes to BTHWC.
    # This worker generates one still image, so both B and T must be one.
    while image.ndim > 3:
        if image.shape[0] != 1:
            raise ValueError(f'Expected one image/frame from VAE, got shape {shape}')
        image = image[0]
    if image.shape[-1] not in (3, 4) or min(image.shape[:2]) < 1:
        raise ValueError(f'Unsupported VAE image shape: {shape}; expected RGB or RGBA')
    return np.clip(image * 255, 0, 255).round().astype(np.uint8)
