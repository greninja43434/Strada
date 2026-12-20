"""Extract a numeric contact table for physics from the two road masks.

Run after surfaces.py. No Blender, graphics context or framebuffer readback
is needed. Image rows start at the top, while the road uses bottom-up UVs.
"""
from pathlib import Path
import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[1] / 'public'
n = 128

def sample(name, channels):
    raw = np.asarray(Image.open(root / 'surface' / (name + '.webp')))[::-1, :, channels]
    h, w, c = raw.shape
    assert h % n == w % n == 0
    cells = raw.reshape(n, h//n, n, w//n, c)
    return cells.mean(axis=(1, 3)).round().astype(np.uint8)

table = np.concatenate((sample('fields', [0, 1]), sample('weather', [1])), axis=-1)
assert table.shape == (128, 128, 3)
(root / 'models' / 'contact.bin').write_bytes(table.tobytes())
print('Contact sample count', table.size // 3, 'range', int(table.min()), int(table.max()))
