# -*- coding: utf-8 -*-
"""Готовые снимки → в игру: app/static/cars/<папка>/ и список carphotos.js.
    python3 tools/photos/publish.py p1 [--partial]                      весь каталог
    python3 tools/photos/publish.py p2 --redo <папка со снимками>       переснято несколько машин: только они и поедут на телефоны
Имя файла для телефона вечное, поэтому переснял — клади в новую папку (p2, p3…). Весь каталог заново — старые папки удали."""
import json, os, re, shutil, sys
import conf

STATIC = os.path.join(conf.ROOT, 'app/static')
LIST = os.path.join(STATIC, 'carphotos.js')


def write(d):
    with open(LIST, 'w', encoding='utf-8') as f:
        f.write('// Собирает tools/photos/publish.py. Для каких моделей есть фото: по 6 первых знаков имени файла подряд, «=» — те же, что спереди. redo — переснятые: папка → имена.\n')
        f.write('window.CAR_PHOTOS = ' + json.dumps(d) + ';\n')


def redo(folder, src):
    """Несколько переснятых машин: снимки — в новую папку, прежние — прочь."""
    d = json.loads(re.search(r'window\.CAR_PHOTOS\s*=\s*(\{.*\})', open(LIST, encoding='utf-8').read())[1]); out = os.path.join(STATIC, 'cars', folder); assert folder != d['dir'], 'нужна новая папка'
    names = {conf.key(c['brand'], c['model']) for c in conf.items()}; keys = sorted({f[:8] for f in os.listdir(src) if f.endswith('.webp')}); assert keys and set(keys) <= names, 'чужие имена'; os.makedirs(out, exist_ok=True); r = d.setdefault('redo', {})
    for k in keys:
        assert k[:6] not in re.findall('.{6}', r.get(folder, '')), f'{k} в {folder} уже есть: телефон его запомнил, нужна папка новее'
        for s in 'slb':
            assert os.path.exists(f'{src}/{k}{s}.webp'), k + s
        for x in {d['dir'], *r}:
            if x in r: r[x] = ''.join(h for h in re.findall('.{6}', r[x]) if h != k[:6])
            for s in 'slb':
                if os.path.exists(f'{STATIC}/cars/{x}/{k}{s}.webp'): os.remove(f'{STATIC}/cars/{x}/{k}{s}.webp')
        for s in 'slb': shutil.copyfile(f'{src}/{k}{s}.webp', f'{out}/{k}{s}.webp')
        r[folder] = ''.join(sorted(re.findall('.{6}', r.get(folder, '')) + [k[:6]]))
    d['redo'] = {k: v for k, v in r.items() if v}; write(d); print(f'переснято: {len(keys)} в {folder}')


def main():
    folder = next((a for a in sys.argv[1:] if not a.startswith('-')), 'p1'); part = '--partial' in sys.argv
    if '--redo' in sys.argv: return redo(folder, sys.argv[sys.argv.index('--redo') + 1])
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
    write({'dir': folder, 'front': cut(front), 'back': '=' if set(back) == set(front) else cut(back)})
    print(f'{len(front)} спереди, {len(back)} сзади, {size / 1e6:.1f} МБ')


if __name__ == '__main__': main()
