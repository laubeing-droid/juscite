"""Core mathematical algorithms for watermark detection and inverse blending."""

from typing import Optional, Tuple
import numpy as np


def extract_template(crops: np.ndarray) -> np.ndarray:
    """Extract pristine watermark template across sample crops via maximum projection.

    Because document pages contain vast white/light paper background (value ~ 255),
    the maximum pixel intensity across multiple independent pages reveals the
    watermark on pure white paper:
        C = (255 * T) / 255 = T

    Args:
        crops: 4D numpy array of shape (N, H, W, C) representing sample crops.

    Returns:
        Template array of shape (H, W, C) as float64.
    """
    if crops.ndim != 4 or crops.shape[0] == 0:
        raise ValueError("crops must be a non-empty 4D array (N, H, W, C)")
    return np.max(crops, axis=0).astype(np.float64)


def invert_multiply(
    crop: np.ndarray,
    template: np.ndarray,
    mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Invert multiply (正片叠底) blending mode to restore original underlying pixels.

    Multiply model:
        C = (B * T) / 255.0

    Inverse restoration:
        B = clip(round((C * 255.0) / max(T, 1.0)), 0, 255)

    Args:
        crop: Input image array of shape (H, W, C) with dtype uint8.
        template: Watermark template on white background (H, W, C), float.
        mask: Optional boolean mask (H, W). If provided, only masked pixels are modified.

    Returns:
        Restored image array of shape (H, W, C) with dtype uint8.
    """
    orig_dtype = crop.dtype
    c_float = crop.astype(np.float64)
    t_safe = np.maximum(template, 1.0)

    restored = c_float * 255.0 / t_safe
    restored = np.clip(np.round(restored), 0, 255).astype(orig_dtype)

    if mask is not None:
        out = crop.copy()
        out[mask] = restored[mask]
        return out
    return restored
