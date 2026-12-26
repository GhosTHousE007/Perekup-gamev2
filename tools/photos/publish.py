# -*- coding: utf-8 -*-
"""Готовые снимки → в игру: app/static/cars/<папка>/ и список carphotos.js.
    python3 tools/photos/publish.py p1 [--partial]
Имя файла для телефона вечное, поэтому переснял каталог — клади в новую папку (p2), старую удали."""
import os, shutil, sys
import conf

STATIC = os.path.join(conf.ROOT, 'app/static')


def main():
    folder = next((a for a in sys.argv[1:] if not a.startswith('-')), 'p1'); part = '--partial' in sys.argv
    src = os.path.join(conf.WORK, 'final'); out = os.path.join(STATIC, 'cars', folder); have = {}
    for c in conf.items():
        k = conf.key(c['brand'], c['model']); have[k] = {s: os.path.exists(f'{src}/{k}{s}.webp') for s in 'slb'}
    assert len(have) == len(conf.items()) and len({k[:6] for k in have}) == len(have), 'имена совпали'
    lost = [k for k, h in have.items() if not all(h.values())]
    if lost and not part: sys.exit(f'не хватает снимков: {len(lost)}')
    shutil.rmtree(out, ignore_errors=True); os.makedirs(out)
    front = [k for k, h in have.items() if h['s'] and h['l']]; back = [k for k in front if have[k]['b']]; size = 0
    for k in front:
        for s in 'slb':
            if have[k][s]: shutil.copyfile(f'{src}/{k}{s}.webp', f'{out}/{k}{s}.webp'); size += os.path.getsize(f'{out}/{k}{s}.webp')
    cut = lambda ks: ''.join(sorted(k[:6] for k in ks))
    with open(os.path.join(STATIC, 'carphotos.js'), 'w', encoding='utf-8') as f:
        f.write('// Собирает tools/photos/publish.py. Для каких моделей есть фото: по 6 первых знаков имени файла подряд, «=» — те же, что спереди.\n')
        f.write('window.CAR_PHOTOS = {"dir": "%s", "front": "%s", "back": "%s"};\n' % (folder, cut(front), '=' if set(back) == set(front) else cut(back)))
    print(f'{len(front)} спереди, {len(back)} сзади, {size / 1e6:.1f} МБ')


if __name__ == '__main__': main()
