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


def model(name):
    """Модель игры без сжатия: base/<имя>.bin в рабочей папке."""
    out = os.path.join(WORK, 'base', name + '.bin')
    if not os.path.exists(out):
        import pack
        src = next(p for p in (os.path.join(ROOT, 'app/static/models', d, name + '.pk.gz') for d in ('bodies', 'legends')) if os.path.exists(p))
        head, body = pack.unpack_car(gzip.decompress(open(src, 'rb').read()))
        if isinstance(head, dict): h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * ((4 - (4 + len(h)) % 4) % 4); head = struct.pack('<I', len(h)) + h
        open(out, 'wb').write(head + body)
    return out
