# -*- coding: utf-8 -*-
"""Общие пути съёмки. Рабочая папка (текстуры, черновики, готовые снимки) — вне проекта: PHOTO_WORK, по умолчанию /tmp/photo."""
import gzip, json, os, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
WORK = os.environ.get('PHOTO_WORK', '/tmp/photo')
for d in ('base', 'tex', 'final', 'out'): os.makedirs(os.path.join(WORK, d), exist_ok=True)
for p in (HERE, ROOT, os.path.join(ROOT, 'tools/models')):
    if p not in sys.path: sys.path.insert(0, p)


def key(brand, model):
    """Имя файла: FNV-1a от «марка|модель» — так же считает игра (carphoto.js)."""
    h = 0x811c9dc5
    for b in f'{brand}|{model}'.encode('utf-8'): h = ((h ^ b) * 0x01000193) & 0xffffffff
    return '%08x' % h


def items():
    """Кого снимаем: весь каталог и легенды музея."""
    from app import car_catalog, empire
    return car_catalog.CATALOG + [{'brand': x['brand'], 'model': x['model'], 'y1': x['year'], 'y2': x['year'], 'p1': x['value'], 'p2': x['value'], 'lg': x['key']} for x in empire.LEGENDS]


# «Супра» теперь собирается заново (tools/models/supra.py). Форма японских купе (supra_md) выверена по прежней сетке — берём её из истории
# проекта; сама Supra A80 снимается с новой модели: supra80_md — обычная, supra10_md — легенда с наклейками.
OLD = {'supra_md': 'b859e39:app/static/models/legends/supra_md.pk.gz'}
NEW = {'supra80_md': 'supra_md', 'supra10_md': 'supra_md'}


def model(name):
    """Модель игры без сжатия: base/<имя>.bin в рабочей папке. Поменялась модель в игре — распакуется заново."""
    out = os.path.join(WORK, 'base', name + '.bin'); src = None
    if name not in OLD: src = next(p for p in (os.path.join(ROOT, 'app/static/models', d, NEW.get(name, name) + '.pk.gz') for d in ('bodies', 'legends')) if os.path.exists(p))
    if not os.path.exists(out) or src and os.path.getmtime(src) > os.path.getmtime(out):
        import pack, subprocess
        head, body = pack.unpack_car(gzip.decompress(open(src, 'rb').read() if src else subprocess.check_output(['git', '-C', ROOT, 'show', OLD[name]])))
        if isinstance(head, dict): h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * ((4 - (4 + len(h)) % 4) % 4); head = struct.pack('<I', len(h)) + h
        open(out, 'wb').write(head + body)
    return out
