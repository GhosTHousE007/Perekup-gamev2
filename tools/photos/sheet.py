# -*- coding: utf-8 -*-
"""Контрольный лист готовых снимков: цвет накладывается так же, как на телефоне.
    python3 tools/photos/sheet.py лист.jpg front|back|small <от> <до> [колонок] [клетка]"""
import os, sys
import conf, numpy as np
from PIL import Image, ImageDraw, ImageFont
PAL = ['#c43a31', '#e9ecef', '#26282d', '#2f5fb3', '#aab2bd', '#2e7d4f', '#cdb48f', '#6e1d2a', '#6f7782', '#e5b622', '#e8742a', '#5aa6d6']


def main():
    out, side, lo, hi = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]); cols = int(sys.argv[5]) if len(sys.argv) > 5 else 8; S = int(sys.argv[6]) if len(sys.argv) > 6 else 250
    I = conf.items(); F = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf', 13); ids = list(range(lo, min(hi, len(I)))); W = Image.new('RGB', (S * cols, S * ((len(ids) + cols - 1) // cols))); src = os.environ.get('OUT', conf.WORK + '/final/')
    for n, i in enumerate(ids):
        c = I[i]; f = os.path.join(src, conf.key(c['brand'], c['model']) + {'front': 'l', 'back': 'b', 'small': 's'}[side] + '.webp')
        if not os.path.exists(f): continue
        m = np.asarray(Image.open(f).convert('RGB'), np.float32) / 255; h = m.shape[0]; p = PAL[(i * 7) % 12]; col = np.array([int(p[j:j + 2], 16) / 255 for j in (1, 3, 5)], np.float32)
        im = Image.fromarray(((1 - (1 - m[:, :h]) * (1 - col * m[:, -h:])) * 255).astype('uint8')).resize((S, S), Image.LANCZOS); d = ImageDraw.Draw(im); d.rectangle([0, S - 16, S, S], fill=(0, 0, 0)); d.text((3, S - 16), f'{i} {c["brand"]} {c["model"]}', font=F, fill=(255, 255, 255)); W.paste(im, ((n % cols) * S, (n // cols) * S))
    W.save(out, quality=88)


if __name__ == '__main__': main()
