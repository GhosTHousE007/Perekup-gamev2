# -*- coding: utf-8 -*-
"""Где на снимке номер: углы пластины и её цвет в кадре. Снимать заново не нужно: машина и камера собираются так же, как при съёмке.
    plates.py corners <номер процесса> <всего процессов>    посчитать углы → <рабочая папка>/corners_<n>.json
    plates.py refine                                        довести углы по самим снимкам → <рабочая папка>/spots.json
    plates.py pack                                          собрать app/static/platespots.js
По этим местам игра рисует поверх фото настоящий номер машины (carphoto.js)."""
import json, os, random, sys, time, warnings; warnings.filterwarnings('ignore')
import conf
from conf import key

STATIC = os.path.join(conf.ROOT, 'app/static')


def corners(me, of):
    import numpy as np, studio as S, make, specs, batch
    from bpy_extras.object_utils import world_to_camera_view as see
    from mathutils import Vector
    sc = S.init(64, 1); out, T0, n = {}, time.time(), 0
    path = f'{conf.WORK}/corners_{me}.json'
    if os.path.exists(path): out = json.load(open(path))
    for i, cc in enumerate(batch.ITEMS):
        if i % of != me: continue
        k = key(cc['brand'], cc['model'])
        for side in ('l', 'b'):
            if k + side in out: continue
            back = side == 'b'
            try:
                # ровно те же случайные числа в том же порядке, что в batch.main
                r = random.Random(int(k, 16)); price = (cc['p1'] + cc['p2']) / 2; batch.place_for(price, r); r.randrange(10 ** 6); face = r.choice([1, -1]); az = r.uniform(25, 39) * face
                ra = (180 - r.uniform(27, 41)) * r.choice([1, -1]); lens = r.choice([35, 40, 46, 52]); year = (cc['y1'] + cc['y2']) // 2
                sp = dict(base='supra10_md' if cc['lg'] == 'supra' else cc['lg'] + '_md', kind='lg', d={}, face='keep', brand=cc['brand'], row='') if cc.get('lg') else specs.spec(cc['brand'], cc['model'])
                C = make.build(sp, back, year, cc['model']); a0 = ra if back else az
                txt = '%s%03d%s%s' % (r.choice('АВЕКМНОРСТУХ'), r.randint(1, 999), r.choice('АВЕКМНОРСТУХ'), r.choice('АВЕКМНОРСТУХ')); reg = r.choice(['77', '99', '97', '78', '98', '50', '161', '23', '66', '116', '777', '197', '54', '63', '199'])
                v = np.concatenate([C['pos'][C['tri'][C['role'] != 'drop']].reshape(-1, 3)] + [e[1] for e in C['extra']]); q = np.random.default_rng(1).choice(len(v), 5000)
                S.aim(v[q], a0, r.uniform(1.15, 1.4) + (.22 if C['t']['roof'] > 1.62 else 0), lens=lens, fill=.90, cy=.52, roll=r.uniform(-.8, .8))
                S.bpy.context.view_layer.update(); got = None
                for (x, y, w, h, end, *zc) in C.get('plates', []):
                    if (end < 0) != back: continue
                    z = zc[0] if zc else 0; P = np.array([[x, y + h / 2, end * w / 2 + z], [x, y + h / 2, -end * w / 2 + z], [x, y - h / 2, -end * w / 2 + z], [x, y - h / 2, end * w / 2 + z]], float)
                    got = [[round(float(p.x), 5), round(1 - float(p.y), 5)] for p in (see(sc, sc.camera, Vector(q)) for q in S.g3(P))]         # верх слева, верх справа, низ справа, низ слева
                out[k + side] = {'q': got, 't': txt, 'r': reg}
            except Exception as e:
                out[k + side] = {'q': None, 'err': f'{type(e).__name__}: {e}'[:200]}
            n += 1
            if n % 50 == 0: json.dump(out, open(path, 'w'), ensure_ascii=False); print(me, n, round((time.time() - T0) / n, 2), 'с', flush=True)
    json.dump(out, open(path, 'w'), ensure_ascii=False); print('конец', me, len(out), sum(1 for x in out.values() if not x['q']), 'без номера', flush=True)


def look(k, side, e, cars, S):
    """Сверка со снимком. Кадр при съёмке мог сдвинуться на пару точек (модели с тех пор чуть менялись), поэтому углы доводим по самой картинке:
    табличка, вынутая из фото, должна совпасть с напечатанной. Возвращает (углы, сходство, цвет белого поля)."""
    import cv2, numpy as np
    from PIL import Image
    f = next((p for p in (f'{cars}/p2/{k}{side}.webp', f'{cars}/p1/{k}{side}.webp') if os.path.exists(p)), None)
    if not f: return None
    im = np.asarray(Image.open(f).convert('RGB')); n = im.shape[0]; a = im[:, :n]; gray = a.astype(np.float32).mean(2)
    q0 = np.float32(e['q']) * n; W, H = 208, 45; box = np.float32([[0, 0], [W, 0], [W, H], [0, H]]); wide = float(np.linalg.norm(q0[1] - q0[0]))
    t = np.asarray(S.plate_img(e['t'], e['r']).resize((W, H), Image.LANCZOS)).astype(np.float32).mean(2); t = cv2.GaussianBlur(t, (0, 0), max(1, W / max(wide, 1)) * .45)
    B = t[2:-2, 3:-3]; B = B - B.mean(); nb = np.sqrt((B * B).sum())
    def sim(q):
        A = cv2.warpPerspective(gray, cv2.getPerspectiveTransform(np.float32(q), box), (W, H))[2:-2, 3:-3]; A = A - A.mean(); return float((A * B).sum() / max(np.sqrt((A * A).sum()) * nb, 1e-6))
    best, q = sim(q0), q0
    if best < .3:                                                          # табличка заметно не там: ищем её рядом целиком
        x0, y0 = np.floor(q0.min(0)).astype(int); w, h = (np.ceil(q0.max(0)).astype(int) - [x0, y0]) + 1; loc = q0 - np.float32([x0, y0]); M = cv2.getPerspectiveTransform(box, loc)
        tm, mask = cv2.warpPerspective(t.astype(np.float32), M, (int(w), int(h)), borderValue=float(t.mean())), None; m = 46; g = cv2.copyMakeBorder(gray, m, m, m, m, cv2.BORDER_REPLICATE)
        win = g[max(0, y0):y0 + h + 2 * m, max(0, x0):x0 + w + 2 * m]
        if win.shape[0] > h and win.shape[1] > w:
            _, v, _, at = cv2.minMaxLoc(cv2.matchTemplate(win, tm, cv2.TM_CCOEFF_NORMED)); p = q0 + np.float32([at[0] - m - min(0, x0), at[1] - m - min(0, y0)])
            if sim(p) > best: best, q = sim(p), p
    for step, r in ((2, 5), (1, 2), (.5, 2), (.25, 2)):                    # сдвиг и размер: сначала крупно, потом точно
        base = q
        for k_ in ((1,) if step == 2 else (1, 1 - .02 * step, 1 + .02 * step)):
            for dx in range(-r, r + 1):
                for dy in range(-r, r + 1):
                    c = base.mean(0); p = c + (base - c) * k_ + np.float32([dx * step, dy * step]); v = sim(p)
                    if v > best + 1e-4: best, q = v, p
    for step in (1, .5, .25):                                              # и каждый угол отдельно
        for _ in range(2):
            for i in range(4):
                for d in ((step, 0), (-step, 0), (0, step), (0, -step)):
                    p = q.copy(); p[i] += d; v = sim(p)
                    if v > best + 2e-4: best, q = v, p
    p = cv2.warpPerspective(a, cv2.getPerspectiveTransform(np.float32(q), box), (W, H), flags=cv2.INTER_CUBIC); white = t > 228
    c = np.median(p[white], 0) if white.sum() > 40 else np.percentile(p.reshape(-1, 3), 80, 0)
    return (q / n).round(5).tolist(), best, [int(round(float(x))) for x in c], float(np.abs(q - q0).max())


def table():
    out = {}
    for f in sorted(os.listdir(conf.WORK)):
        if f.startswith('corners_') and f.endswith('.json'): out.update(json.load(open(f'{conf.WORK}/{f}')))
    return out


def refine():
    """Довести углы по снимкам → <рабочая папка>/spots.json."""
    import numpy as np, studio as S
    T, cars, path = table(), os.path.join(STATIC, 'cars'), f'{conf.WORK}/spots.json'; out = json.load(open(path)) if os.path.exists(path) else {}
    for ks, e in T.items():
        if ks in out or not e['q']: continue
        r = look(ks[:-1], ks[-1], e, cars, S)
        if r: out[ks] = {'q': r[0], 's': round(r[1], 3), 'c': r[2], 'd': round(r[3], 2)}
    json.dump(out, open(path, 'w')); v = np.array([x['s'] for x in out.values()]); d = np.array([x['d'] for x in out.values()])
    print('мест', len(out), 'сходство: 2%%=%.2f 10%%=%.2f медиана=%.2f; ниже .55: %d; сдвиг: медиана %.1f, 98%% %.1f точек' % (np.percentile(v, 2), np.percentile(v, 10), np.median(v), (v < .55).sum(), np.median(d), np.percentile(d, 98)))


def pack():
    """app/static/platespots.js: для каждого имени из carphotos.js (в том же порядке) — четыре угла по 12 бит и цвет белого поля, спереди и сзади."""
    import base64
    src = open(os.path.join(STATIC, 'carphotos.js'), encoding='utf-8').read(); names = json.loads(src[src.index('{'):src.rindex('}') + 1])['front']; names = [names[i:i + 6] for i in range(0, len(names), 6)]
    T = json.load(open(f'{conf.WORK}/spots.json')); by = {}
    for ks, e in T.items():
        if e['s'] >= .62: by[ks[:6] + ks[-1]] = e
    def rec(e):
        if not e: return bytes(15)
        out = b''
        for x, y in e['q']: a, b = (max(0, min(4095, round(v * 4095))) for v in (x, y)); out += bytes([a >> 4, (a & 15) << 4 | b >> 8, b & 255])
        return out + bytes(max(1, min(255, v)) for v in e['c'])
    side = {n: base64.b64encode(b''.join(rec(by.get(k + c)) for k in names)).decode() for n, c in (('front', 'l'), ('back', 'b'))}
    out = '// Собирает tools/photos/plates.py: где на фото каждой машины номер (carphoto.js рисует туда настоящий). Порядок — как в carphotos.js.\nwindow.PLATE_SPOTS = ' + json.dumps(side) + ';\n'
    open(os.path.join(STATIC, 'platespots.js'), 'w', encoding='utf-8').write(out); print('спереди', sum(k + 'l' in by for k in names), 'сзади', sum(k + 'b' in by for k in names), 'из', len(names), '·', len(out) // 1024, 'КБ')


if __name__ == '__main__':
    if sys.argv[1] == 'corners': corners(int(sys.argv[2]), int(sys.argv[3]))
    if sys.argv[1] == 'refine': refine()
    if sys.argv[1] == 'pack': pack()
