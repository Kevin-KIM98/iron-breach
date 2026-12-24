#!/usr/bin/env python3
"""요철(노멀) 그림 만들기: textures/ 의 질감 그림(밝기 = 높이로 본다)에서 textures/<이름>_n.jpg 를 만든다.

    python3 tools/textures/bump.py          (python3 + numpy + Pillow 필요)

- 그림의 가장자리가 반대쪽과 이어진다고 보고 계산하므로(wrap) 결과도 이어 붙여 쓸 수 있다.
- 잔무늬(fine)와 굵은 굴곡(broad)을 섞는다. 세기는 게임에서 config.look 의 relief 로 조절한다.
- three.js 규약(초록 = 그림 위쪽)으로 저장한다.
"""
import os
import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'textures')
SIZE = 512
# 이름: (잔무늬 비중, 굵은 굴곡 비중, 굵은 굴곡의 흐림 반지름 px, 평균 기울기 목표)
JOBS = {
    'sand': (0.45, 1.0, 5, 0.30),
    'snow': (0.30, 1.0, 7, 0.22),
    'road': (1.00, 0.6, 3, 0.30),
    'wall': (0.60, 1.0, 3, 0.34),
}


def blur(h, r):
    """이어 붙는(wrap) 상자 흐림을 세 번 = 가우스 흐림과 비슷"""
    if r <= 0:
        return h
    for _ in range(3):
        for ax in (0, 1):
            acc = np.zeros_like(h)
            for d in range(-r, r + 1):
                acc += np.roll(h, d, axis=ax)
            h = acc / (2 * r + 1)
    return h


def make(name, fine, broad, radius, target):
    im = Image.open(os.path.join(ROOT, name + '.jpg')).convert('L').resize((SIZE, SIZE), Image.LANCZOS)
    h = np.asarray(im).astype(np.float64) / 255.0
    h = fine * blur(h, 1) + broad * blur(h, radius)
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) / 2      # 오른쪽으로 갈수록 높아지는 정도
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) / 2      # 아래 줄로 갈수록 높아지는 정도
    k = target / max(1e-9, np.sqrt(dx * dx + dy * dy).mean())      # 그림마다 평균 기울기를 맞춘다
    nx, ny, nz = -dx * k, dy * k, np.ones_like(h)                  # 그림 위쪽 = +Y (three.js)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([nx / ln, ny / ln, nz / ln], axis=2) * 0.5 + 0.5
    out = os.path.join(ROOT, name + '_n.jpg')
    Image.fromarray((rgb * 255 + 0.5).astype(np.uint8)).save(out, quality=76, optimize=True, subsampling=0)
    m = (rgb * 255).mean(axis=(0, 1))
    print(f'{name}_n.jpg  {os.path.getsize(out) // 1024}KB  mean rgb {m.round(0)}')


if __name__ == '__main__':
    for name, args in JOBS.items():
        make(name, *args)
