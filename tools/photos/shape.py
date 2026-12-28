# -*- coding: utf-8 -*-
"""Форма машины для фото: база из моделей игры → пропорции нужной машины. x — вперёд, y — вверх, z — вправо, метры."""
import json, os, struct
import numpy as np
import conf
from embreex import rtcore_scene as rtcs
from embreex.mesh_construction import TriangleMesh
PAINT = set(range(1, 14)) | {27, 32, 34, 36}


def read(name):
    b = open(conf.model(name), 'rb').read()
    hl = struct.unpack_from('<I', b)[0]; h = json.loads(b[4:4 + hl]); nv, ni, o = h['nv'], h['ni'], 4 + hl
    q = np.frombuffer(b, np.int16, nv * 3, o).reshape(-1, 3).astype(float); o += nv * 6
    n = np.frombuffer(b, np.int8, nv * 4, o).reshape(-1, 4)[:, :3] / 127.; o += nv * 4
    ci = np.frombuffer(b, np.uint8, nv * 4, o).reshape(-1, 4); o += nv * 4
    if h.get('uv'): o += nv * 4
    g = np.zeros(nv, np.uint8)
    if h.get('grp'): g = np.frombuffer(b, np.uint8, nv, o).copy(); o += nv
    t = np.frombuffer(b[o:o + ni * (2 if h.get('i16') else 4)], np.uint16 if h.get('i16') else np.uint32).astype(np.int64).reshape(-1, 3)
    lo, hi = np.array(h['lo']), np.array(h['hi']); P = lo + (q + 32768) * (hi - lo) / 65535
    return {'name': name, 'pos': P, 'nrm': n.copy(), 'col': ci[:, :3] / 255., 'rid': ci[:, 3].astype(int), 'grp': g, 'tri': t, 'meta': h['meta']}


def role_of(i):
    v, b = i // 64, i % 64
    if v == 2: return 'glass' if b == 20 else 'vinyl'                                  # наклейка на панели (tools/models/supra.py)
    if i == 46: return 'chrome'                                                        # антикрыло
    if v == 0 and b in PAINT: return 'paint'
    return {45: 'chrome', 20: 'glass', 21: 'head', 22: 'head', 25: 'tail', 35: 'tail', 29: 'tire', 30: 'chrome', 40: 'interior', 31: 'other'}.get(b if v == 0 else -1, 'other')


ROLE = np.array([role_of(i) for i in range(256)])


def scene_of(pos, tri):
    s = rtcs.EmbreeScene(); TriangleMesh(s, pos[tri].astype(np.float32)); return s


def ortho(B, view='side', step=.01, tri=None, box=None):
    """Чертёж: номер грани в каждой точке (лучи параллельны)."""
    P, T = B['pos'], B['tri'] if tri is None else tri
    lo, hi = (P.min(0), P.max(0)) if box is None else box
    if view == 'side': a, b, d, s = 0, 1, 2, -1      # слева: смотрим по +z, нос вправо… x вправо
    elif view == 'front': a, b, d, s = 2, 1, 0, 1
    elif view == 'back': a, b, d, s = 2, 1, 0, -1
    else: a, b, d, s = 0, 2, 1, 1
    A = np.arange(lo[a] - .1, hi[a] + .1, step); C = np.arange(lo[b] - .05, hi[b] + .1, step)
    g = np.zeros((len(C), len(A), 3)); g[..., a] = A[None]; g[..., b] = C[:, None]; g[..., d] = s * 20
    v = np.zeros((g.shape[0] * g.shape[1], 3)); v[:, d] = -s
    r = scene_of(P, T).run(g.reshape(-1, 3).astype(np.float32), v.astype(np.float32))
    return r.reshape(g.shape[:2]), A, C


# ------------------------------------------------------------------ опорные точки баз (по чертежам)
# nose, tail — габарит; F, R, r — оси и радиус колеса; belt — низ стёкол; roof — крыша; cowl — низ лобового; wt — верх лобового;
# rt — верх заднего стекла; rb — низ заднего стекла; ya — верх арки
ST = {
    'coupe':       dict(cowl=.62, wt=-.22, rt=-.78, rb=-1.78, belt=.94, roof=1.285),
    'wagon':       dict(cowl=1.06, wt=.16, rt=-1.72, rb=-2.20, belt=1.0, roof=1.462),
    'suv':         dict(cowl=1.00, wt=.22, rt=-1.98, rb=-2.33, belt=1.19, roof=1.745),
    'hatch':       dict(cowl=.96, wt=.12, rt=-1.68, rb=-2.00, belt=1.0, roof=1.445),
    'pickup':      dict(cowl=1.50, wt=.86, rt=-.84, rb=-.98, belt=1.52, roof=2.065),
    'minivan':     dict(cowl=1.76, wt=.78, rt=-2.38, rb=-2.50, belt=1.23, roof=1.985),
    'van':         dict(cowl=2.10, wt=1.14, rt=-2.76, rb=-2.84, belt=1.28, roof=2.56),
    'kopeika_md':  dict(cowl=1.00, wt=.66, rt=-.90, rb=-1.27, belt=.85, roof=1.30),
    'detochkin_md': dict(cowl=1.02, wt=.52, rt=-.95, rb=-1.50, belt=1.12, roof=1.66),
    'vladivostok_md': dict(cowl=1.07, wt=.38, rt=-.85, rb=-1.72, belt=1.0, roof=1.375),
    'supra_md':    dict(cowl=.83, wt=.00, rt=-.78, rb=-1.85, belt=1.02, roof=1.40),
    'supra80_md':  dict(cowl=.80, wt=.085, rt=-1.00, rb=-1.68, belt=.895, roof=1.262),
    'supra10_md':  dict(cowl=.80, wt=.085, rt=-1.00, rb=-1.68, belt=.895, roof=1.262),
    'w140_md':     dict(cowl=1.08, wt=.42, rt=-.98, rb=-1.95, belt=1.05, roof=1.475),
    'smotra_md':   dict(cowl=1.05, wt=.22, rt=-.88, rb=-1.80, belt=1.0, roof=1.45),
    'e38_md':      dict(cowl=1.13, wt=.45, rt=-.98, rb=-1.88, belt=.98, roof=1.41),
    'oom500_md':   dict(cowl=1.02, wt=.38, rt=-.88, rb=-1.72, belt=.97, roof=1.405),
    'camry':       dict(cowl=1.10, wt=.38, rt=-1.30, rb=-2.00, belt=1.0, roof=1.465),
    'priora':      dict(cowl=1.00, wt=.39, rt=-1.12, rb=-1.56, belt=.95, roof=1.415),
    'samara':      dict(cowl=1.00, wt=.37, rt=-1.12, rb=-1.56, belt=.85, roof=1.345),
    'niva':        dict(cowl=.74, wt=.32, rt=-1.48, rb=-1.74, belt=1.04, roof=1.60),
    'gwagen':      dict(cowl=.85, wt=.62, rt=-1.92, rb=-2.02, belt=1.23, roof=1.92),
    'lc200':       dict(cowl=1.18, wt=.49, rt=-2.02, rb=-2.28, belt=1.23, roof=1.83),
    'p911':        dict(cowl=.94, wt=.18, rt=-.93, rb=-1.63, belt=.87, roof=1.30),
    'p911rs':      dict(cowl=.94, wt=.18, rt=-.93, rb=-1.63, belt=.87, roof=1.30),
    'huracan':     dict(cowl=1.34, wt=.45, rt=-.72, rb=-1.85, belt=.87, roof=1.178),
    'alphard':     dict(cowl=1.64, wt=.77, rt=-2.08, rb=-2.32, belt=1.26, roof=1.89),
}

# высота верха решётки и кромки багажника у базы
EDGE = {'coupe': (.60, .95), 'wagon': (.71, .97), 'suv': (.98, 1.16), 'hatch': (.77, .97), 'pickup': (1.32, 1.50), 'minivan': (.98, 1.20), 'van': (1.02, 1.25), 'kopeika_md': (.77, .80),
        'detochkin_md': (.93, 1.02), 'vladivostok_md': (.78, .97), 'supra_md': (.66, .98), 'supra80_md': (.56, .93), 'supra10_md': (.56, .93), 'w140_md': (.875, 1.05), 'smotra_md': (.74, .98), 'e38_md': (.79, .97), 'oom500_md': (.76, .96),
        'camry': (.77, 1.06), 'priora': (.71, .93), 'samara': (.68, .95), 'niva': (.93, .97), 'gwagen': (1.00, 1.15), 'lc200': (1.10, 1.24), 'p911': (.58, .86), 'p911rs': (.58, .86), 'huracan': (.68, .91), 'alphard': (1.00, 1.15)}


def wheel_mask(B):
    """Грани колёс (шина, диск, тормоз внутри колеса) и чьи они."""
    P, T, W = B['pos'], B['tri'], np.array(B['meta']['wheels'])
    c = P[T].mean(1); rl = ROLE[B['rid'][T[:, 0]]]
    d = np.stack([np.where(np.sign(c[:, 2]) == np.sign(w[2]), np.hypot(c[:, 0] - w[0], c[:, 1] - w[1]) / w[3], 9) for w in W], 1)
    k = d.argmin(1); dm = d.min(1); dz = np.abs(c[:, 2] - W[k, 2])
    far = P[T]; reach = np.max(np.stack([np.hypot(far[..., 0] - W[k, 0][:, None], far[..., 1] - W[k, 1][:, None])], -1)[..., 0], 1) / W[k, 3]
    on = (np.isin(rl, ['tire', 'chrome']) & (dm < 1.12) & (dz < (.42 if B.get('name') == 'supra_md' else .24))) | (~np.isin(rl, ['paint', 'glass', 'head', 'tail', 'interior']) & (reach < .93) & (dz < .16))
    if B.get('name') == 'supra_md': on = (reach < 1.035) & (np.abs(c[:, 2]) > .60)      # у «Супры» всё колесо — одной ролью
    return np.where(on, k, -1)


SEEN = {'camry', 'priora', 'samara', 'niva', 'gwagen', 'lc200', 'p911', 'p911rs', 'huracan', 'alphard'}


def seen(name, B):
    """Что видно снаружи хоть с какой-то стороны (стёкла прозрачны). Мотор, багажник и подкапотное на фото не нужны и только торчат."""
    f, src = f'{conf.WORK}/{name}.seen.npy', conf.model(name)
    if os.path.exists(f) and os.path.getmtime(f) > os.path.getmtime(src): return np.load(f)
    P, T = B['pos'], B['tri']; ok = ~np.isin(B['role'], ['glass']); sc = scene_of(P, T[ok]); c = P[T].mean(1); n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12); v = np.zeros(len(T), bool)
    for a in np.arange(0, 360, 15):
        for e in (-4, 6, 16, 30, 50, 75):
            d = np.array([np.cos(np.radians(a)) * np.cos(np.radians(e)), np.sin(np.radians(e)), np.sin(np.radians(a)) * np.cos(np.radians(e))]); s = np.sign(n @ d)[:, None]; k = ~v
            for w in ((1 / 3, 1 / 3, 1 / 3), (.7, .15, .15), (.15, .7, .15), (.15, .15, .7)):
                q = P[T[k]] * np.array(w)[None, :, None]; o = q.sum(1) + n[k] * s[k] * 1.5e-3; r = sc.run(o.astype(np.float32), np.tile(d.astype(np.float32), (len(o), 1))); j = np.nonzero(k)[0][r < 0]; v[j] = True; k = ~v
    np.save(f, v); return v


def load(name):
    B = read(name); s = dict(ST[name]); W = np.array(B['meta']['wheels'], float)
    if name == 'supra_md': W[:2, 0] -= .054; W[2:, 0] -= .073; W[:, 1] = .353; W[:, 3] = .355; B['meta'] = {**B['meta'], 'wheels': W.tolist()}          # колёса у неё стоят чуть не там, где записано
    P = B['pos']; rl = ROLE[B['rid'][B['tri'][:, 0]]]
    if name == 'supra_md': rl = supra_fix(B, rl); P = B['pos']
    if name == 'supra80_md': rl = np.where(rl == 'vinyl', 'paint', rl)                       # обычная машина — без наклеек
    B['role'] = rl; B['badge'] = np.nonzero(B['rid'][B['tri'][:, 0]] == 45)[0]
    B['wheel'] = wheel_mask({**B})
    if name in SEEN: hid = ~seen(name, B); rl = rl.copy(); rl[hid & (B['wheel'] < 0) & ~np.isin(rl, ['interior', 'glass'])] = 'drop'; B['role'] = rl
    body = np.isin(rl, ['paint', 'other', 'head', 'tail', 'chrome']) & (B['wheel'] < 0)
    v = P[B['tri'][body]].reshape(-1, 3); mid = v[np.abs(v[:, 2]) < .8]
    s['nose'], s['tail'] = float(np.percentile(mid[:, 0], 99.97)), float(np.percentile(mid[:, 0], .03))
    s['F'], s['R'] = float(W[:2, 0].mean()), float(W[2:, 0].mean()); s['r'] = float(W[:, 3].mean()); s['ya'] = 2 * s['r'] + .07
    pv = P[B['tri'][(rl == 'paint') & (B['wheel'] < 0) & (B['rid'][B['tri'][:, 0]] != 32)]].reshape(-1, 3)
    dv = pv[(pv[:, 0] > s['R'] + .5) & (pv[:, 0] < s['F'] - .55) & (pv[:, 1] > .45) & (pv[:, 1] < s['belt'] - (.17 if name == 'huracan' else .06))]
    s['half'] = float(np.percentile(np.abs(dv[:, 2]), 99)); s['track'] = float(np.abs(W[:, 2]).mean())
    s['edge'] = EDGE[name]; B['st'] = s
    return B


def supra_fix(B, rl):
    """Супра из фильма — в виниле: тёмные пятна на бортах и капоте снова становятся краской, антикрыло — прочь."""
    P, T = B['pos'], B['tri']; c = P[T].mean(1); rl = rl.copy()
    n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    W = np.array(B['meta']['wheels']); r = np.min([np.hypot(c[:, 0] - w[0], c[:, 1] - w[1]) for w in W], 0)
    sc = scene_of(P, T); seen = np.zeros(len(T), bool)
    for d in ((0, 0, 1), (0, 0, -1), (0, 1, 0), (.7, .3, .6), (.7, .3, -.6), (-.7, .3, .6), (-.7, .3, -.6), (.3, .9, .3), (.3, .9, -.3)):
        d = np.array(d, float); d /= np.linalg.norm(d); o = c + d * 6
        h = sc.run(o.astype(np.float32), np.tile(-d, (len(c), 1)).astype(np.float32)); seen |= h == np.arange(len(T))
    side = (np.abs(c[:, 2]) > .72) & (c[:, 1] > .32) & (c[:, 1] < 1.04) & (np.abs(n[:, 2]) > .45) & (r > .372)
    hood = ((c[:, 0] > .75) & (c[:, 0] < 2.05) & (c[:, 1] > .66) & (n[:, 1] > .5)) | ((c[:, 0] > 1.75) & (c[:, 0] < 2.2) & (c[:, 1] > .62) & (n[:, 1] > .25))
    rl[(rl == 'other') & seen & (side | hood)] = 'paint'
    k = B['col'][T].mean(1); hot = (k[:, 0] - k[:, 2] > .22) & (k[:, 0] > .3)                # оранжевые клочки — тоже краска
    rl[(rl == 'other') & hot] = 'paint'; low = (np.abs(c[:, 2]) > .70) & (c[:, 1] < .5) & (c[:, 1] > .14) & (r > .372) & seen; rl[(rl == 'other') & low] = 'paint'
    rl[(rl == 'chrome') & (c[:, 1] > .45) & (r > .4)] = 'paint'
    rl[(c[:, 1] > 1.13) & (c[:, 0] < -1.55)] = 'drop'
    q = np.unique(T[(rl == 'other') & (c[:, 0] > 1.85) & (c[:, 1] < .62) & (np.abs(c[:, 2]) < .60) & (k.mean(1) > .3)]); B['col'] = B['col'].copy(); B['col'][q] *= .22      # радиатор в проёме бампера — тёмный, а не белое пятно
    lid = np.where(c[:, 0] > -1.75, 1.19 + (c[:, 0] + 1.5) * .32, 1.11 + (c[:, 0] + 1.75) * .17) - .128 * c[:, 2] ** 2; rl[(c[:, 0] < -1.60) & (np.abs(c[:, 2]) < .72) & (c[:, 1] > lid + .016)] = 'drop'          # остатки стоек антикрыла
    top = lambda x, z: 1.101 + (x + 1.75) * .17 - .128 * z ** 2; v = np.unique(T[(rl != 'drop') & (rl != 'glass') & (c[:, 0] < -1.74) & (c[:, 0] > -2.04) & (np.abs(c[:, 2]) < .76) & (c[:, 1] > 1.0)]); x, y, z = P[v].T; v = v[(y > top(x, z) + .003) & (x < -1.76)]          # пеньки от антикрыла — вровень с крышкой
    B['pos'], B['nrm'] = P, _ = P.copy(), B['nrm'].copy(); x, z = P[v, 0], P[v, 2]; P[v, 1] = top(x, z); q = np.stack([0 * x - .17, 0 * x + 1, .256 * z], 1); B['nrm'][v] = q / np.linalg.norm(q, axis=1, keepdims=True)
    z = np.linspace(-1, 1, 41); u = np.linspace(0, 1, 9)[:, None]; k = np.nonzero(~np.isin(rl, ['drop']))[0]; sc = scene_of(P, T[k])
    zb = z * np.interp(u, [0, .34, .49, .65, .8, 1], [.60, .575, .53, .46, .32, .20]); xb = -1.50 - .265 * u + 0 * zb; back = np.stack([xb, 1.19 + (xb + 1.5) * .32 - .128 * zb ** 2 + .008, xb * 0 + zb], -1)               # низ заднего стекла у модели дырявый — чёрная кромка
    zf = z * .66; g, p = .665 - .10 * zf ** 2, .787 - .27 * zf ** 2; xf = g + (p - g) * u; o = np.stack([xf, xf * 0 + 4, xf * 0 + zf], -1).reshape(-1, 3).astype(np.float32); yf = 4 - sc.run(o, np.tile(np.array([0, -1, 0], np.float32), (len(o), 1)), query='DISTANCE').reshape(xf.shape); front = np.stack([xf, yf + .004, xf * 0 + zf], -1)          # и у лобового: граница краски шла зубцами
    for q in (back, front):
        n0 = len(B['pos']); m = np.arange(q.shape[0] * q.shape[1]).reshape(q.shape[:2]); a, b, d, e = (v.ravel() for v in (m[:-1, :-1], m[:-1, 1:], m[1:, :-1], m[1:, 1:])); t = np.concatenate([np.stack([a, b, e], 1), np.stack([a, e, d], 1)]); v = q.reshape(-1, 3)
        if np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])[:, 1].sum() < 0: t = t[:, [0, 2, 1]]
        N = np.zeros_like(v); f = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]); [np.add.at(N, t[:, j], f) for j in range(3)]; N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
        B['pos'] = np.concatenate([B['pos'], v]); B['nrm'] = np.concatenate([B['nrm'], N]); B['col'] = np.concatenate([B['col'], np.full((len(v), 3), .05)]); B['rid'] = np.concatenate([B['rid'], np.full(len(v), 31)]); B['grp'] = np.concatenate([B['grp'], np.zeros(len(v), B['grp'].dtype)]); B['tri'] = np.concatenate([B['tri'], t + n0]); rl = np.concatenate([rl, np.full(len(t), 'dark', rl.dtype)])
    return rl


# ------------------------------------------------------------------ пропорции
from scipy.interpolate import PchipInterpolator


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def chain(xs, ys):
    """Гладкая монотонная карта по точкам; снаружи — сдвиг."""
    xs, ys = np.array(xs, float), np.array(ys, float)
    o = np.argsort(xs); xs, ys = xs[o], ys[o]
    for i in range(1, len(xs)):
        if xs[i] - xs[i - 1] < .02: xs[i] = xs[i - 1] + .02
        if ys[i] - ys[i - 1] < .01: ys[i] = ys[i - 1] + .01
    f = PchipInterpolator(xs, ys, extrapolate=False)
    def g(v):
        r = f(np.clip(v, xs[0], xs[-1])); return r + np.where(v < xs[0], v - xs[0], 0) + np.where(v > xs[-1], v - xs[-1], 0)
    return g


def target(B, L=None, W=None, H=None, WB=None, FO=None, r=None, cowl=None, wt=None, rt=None, rb=None, belt=None, deck=None, lift=0, box=0, tumble=0, brow=0, nose_y=0, flush=None, **_):
    """Куда едут опорные точки. Длины — в метрах; cowl, wt, rt, rb — доли базы от передней оси назад (0 — ось, 1 — задняя ось)."""
    s = B['st']; b0 = s['F'] - s['R']; L0 = s['nose'] - s['tail']; H0 = s['roof'] + .0
    L = L or L0; W2 = (W or s['half'] * 2) / 2; H = H or H0; WB = WB or b0 * L / L0
    fo0 = s['nose'] - s['F']; FO = FO or (L - WB) * fo0 / (L0 - b0)
    F = L / 2 - FO; R = F - WB
    frac = lambda x: (s['F'] - x) / b0
    pos = lambda k, v: F - WB * (frac(s[k]) if v is None else v)
    t = dict(nose=L / 2, tail=-L / 2, F=F, R=R, half=W2, roof=H - lift, r=r or s['r'] * (.35 * L / L0 + .65), cowl=pos('cowl', cowl), wt=pos('wt', wt), rt=pos('rt', rt), rb=pos('rb', rb))
    t['belt'] = belt or s['belt'] / s['roof'] * (H - lift); t['ya'] = 2 * t['r'] + .07; t['lift'] = lift; t['box'] = box; t['tumble'] = tumble; t['brow'] = brow; t['nose_y'] = nose_y; t['flush'] = (rt is not None and rt < 1.05 and frac(s['rt']) > 1.05) if flush is None else flush
    if t['belt'] < t['ya'] + .08: t['belt'] += min(.03, t['ya'] + .08 - t['belt']) if B['name'] in ('coupe', 'supra_md', 'huracan') else 0; t['ya'] = t['belt'] - .08; t['r'] = min(t['r'], (t['ya'] - .035) / 2) if B['name'] in ('coupe', 'supra_md', 'huracan') else t['r']          # низкое крыло: колесо не должно торчать сквозь него
    t['rb'] = max(t['rb'], t['tail'] + .06)
    return t


def morph(B, t):
    """Новая форма: колёса — жёстко (сдвиг и масштаб), кузов — гладкой картой. Нормали — через якобиан."""
    s = B['st']; a0 = s['r'] + .10; k = t['r'] / s['r']; a1 = a0 * k
    low = chain([s['tail'], s['R'] - a0, s['R'] + a0, s['F'] - a0, s['F'] + a0, s['nose']], [t['tail'], t['R'] - a1, t['R'] + a1, t['F'] - a1, t['F'] + a1, t['nose']])
    mid = chain([s['tail'], s['rb'], s['cowl'], s['nose']], [t['tail'], t['rb'], t['cowl'], t['nose']])
    top = chain([s['tail'], s['rt'], s['wt'], s['nose']], [t['tail'], t['rt'], t['wt'], t['nose']])
    Y = chain([0, s['ya'], s['belt'], s['roof']], [0, t['ya'], t['belt'], t['roof']])
    kz = t['half'] / s['half']; t['e1'] = float(Y(np.array([s['edge'][0]]))[0] + t['lift'] + t['brow'] * .8); t['e2'] = float(Y(np.array([s['edge'][1]]))[0] + t['lift'])

    def F(p):
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
        wr = smooth(s['R'] + .3, s['R'] - .25, x)                                          # сзади — только верхняя кромка: фонари не тянем
        lo_, hi_ = (s['ya'] - .06) * (1 - wr) + (s['belt'] - .13) * wr, (s['belt'] - .02) * (1 - wr) + (s['belt'] - .004) * wr
        u = np.clip((y - lo_) / (hi_ - lo_), 0, 1); u = u * u * (3 - 2 * u)
        v = np.clip((y - s['belt']) / (s['roof'] - s['belt']), 0, 1.15)
        X = low(x) * (1 - u) + mid(x) * u
        X = np.where(y > s['belt'], mid(x) * (1 - v) + top(x) * v, X)
        if t['flush']:                                                                     # спойлер на крыше — заподлицо со стеклом
            g = mid(np.full(1, s['rb']))[0] * (1 - v) + top(np.full(1, s['rt']))[0] * v - .012
            X = np.where((y > s['belt'] + .03) & (X < g), g + (X - g) * .06, X)
        yy = Y(y) + t['lift'] * smooth(.0, .25, y)
        fr = smooth(s['cowl'], s['nose'], x)
        yy = yy + t['brow'] * fr * smooth(s['ya'] - .25, s['belt'], y)                     # выше кромка капота
        zz = z * kz * (1 + t['tumble'] * np.clip(v, 0, 1))
        return np.stack([X, yy, zz], 1)
    P = B['pos']; e = 2e-3
    Q = F(P)
    J = np.stack([(F(P + d) - F(P - d)) / (2 * e) for d in np.eye(3) * e], 2)               # J[:, i, j] = dQi/dxj
    c = np.stack([np.cross(J[:, :, 1], J[:, :, 2]), np.cross(J[:, :, 2], J[:, :, 0]), np.cross(J[:, :, 0], J[:, :, 1])], 2)
    N = np.einsum('nij,nj->ni', c, B['nrm']); N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    # колёса — жёстко
    W = np.array(B['meta']['wheels']); T = B['tri']; vw = np.full(len(P), -1); 
    for i in range(4):
        vw[T[B['wheel'] == i].reshape(-1)] = i
    cen = []
    for i in range(4):
        sg = np.sign(W[i, 2]); o1 = np.array([t['F'] if i < 2 else t['R'], t['r'], sg * (t['half'] - (s['half'] - abs(W[i, 2])) * kz - (.055 if B.get('name') == 'samara' and i > 1 else 0))])          # у «Самары» заднее колесо прикрыто крылом
        m = vw == i; o0 = np.array([W[i, 0], W[i, 1], W[i, 2]]); kk = t['r'] / W[i, 3]
        Q[m] = (P[m] - o0) * [kk, kk, min(kk, kz * 1.05)] + o1; N[m] = B['nrm'][m]; cen.append([*o1, t['r']])
    return {**B, 'pos': Q, 'nrm': N, 'cen': np.array(cen), 't': t}


# ------------------------------------------------------------------ колёса с другой машины, верх, мелочи
CACHE = {}


def base(name):
    if name not in CACHE: CACHE[name] = load(name)
    B = CACHE[name]; return {**B, 'role': B['role'].copy(), 'col': B['col'].copy(), 'tri': B['tri'].copy()}


def rims(C, src=None, color=None, white=False, width=1.0):
    """Поставить диски (и шины) базы src; color — цвет диска. Шины всегда чёрные, white — с белой полосой (как были)."""
    if src:
        S = base(src); W = np.array(S['meta']['wheels']); keep = C['wheel'] < 0; new = {k: [C[k]] for k in ('pos', 'nrm', 'col')}; tri = [C['tri'][keep]]; role = [C['role'][keep]]; wh = [C['wheel'][keep]]; off = len(C['pos']); hw = np.abs(C['cen'][0][3]) * .33 * width
        for i in range(4):
            j = next(q for q in (0, 1) if W[q, 2] * W[i, 2] > 0) if src == 'detochkin_md' else i          # у «Волги» к заднему колесу прилип лоскут арки — берём переднее
            f = S['wheel'] == j; t = S['tri'][f]; u, iv = np.unique(t, return_inverse=True); P = S['pos'][u] - W[j, :3]; k = C['cen'][i][3] / W[j, 3]; tr = P[np.isin(np.arange(len(u)), iv.reshape(-1, 3)[S['role'][f] == 'tire'])]
            hs = np.percentile(np.abs(tr[:, 2]), 98) if len(tr) else .1; kz = np.clip(hw / hs, .6, 1.8)
            new['pos'].append(P * [k, k, kz] + C['cen'][i][:3]); new['nrm'].append(S['nrm'][u]); new['col'].append(S['col'][u]); tri.append(iv.reshape(-1, 3) + off); role.append(S['role'][f]); wh.append(np.full(f.sum(), i)); off += len(u)
        C = {**C, **{k: np.concatenate(v) for k, v in new.items()}, 'tri': np.concatenate(tri), 'role': np.concatenate(role), 'wheel': np.concatenate(wh)}
    r = C['role'].copy(); w = C['wheel'] >= 0; col = C['col'].copy()
    if not white: r[w & (r == 'tire')] = 'rubber'
    m = w & np.isin(r, ['chrome', 'other', 'rim']); far = np.zeros(len(r), bool)
    c = C['pos'][C['tri']].mean(1); d = np.min([np.where(np.sign(c[:, 2]) == np.sign(q[2]), np.hypot(c[:, 0] - q[0], c[:, 1] - q[1]) / q[3], 9) for q in C['cen']], 0)
    r[m & (r == 'chrome')] = 'rim'
    if color is not None:
        v = np.unique(C['tri'][m & (r == 'rim')]); col[v] = np.array(color)
    return {**C, 'role': r, 'col': col}


def open_top(C, glass=True):
    """Снять крышу: остаётся лобовое с рамкой и салон."""
    t = C['t']; c = C['pos'][C['tri']].mean(1); r = C['role'].copy(); y = c[:, 1]; k = np.clip((y - t['belt']) / (t['roof'] - t['belt']), 0, 1); xw = t['cowl'] + (t['wt'] - t['cowl']) * k                    # линия лобового
    up = y > t['belt'] + .035; behind = c[:, 0] < xw - .10; r[up & behind & ~np.isin(r, ['interior'])] = 'drop'; r[(r == 'interior') & (y > t['roof'] - .10)] = 'drop'; r[up & (np.abs(c[:, 2]) > t['half'] * .80) & (c[:, 0] < t['cowl'] - .25) & (r != 'interior')] = 'drop'
    r[(C['pos'][C['tri']][:, :, 1].max(1) > t['roof'] - .015) & (c[:, 0] < t['wt'] + .02)] = 'drop'
    return {**C, 'role': r}


def prism(quads, mat):
    """Плоские грани: список многоугольников [(x, y, z), …] → куски для extra."""
    P, T = [], []
    for q in quads:
        o = len(P); P += [list(map(float, v)) for v in q]; T += [[o, o + i, o + i + 1] for i in range(1, len(q) - 1)]
    P, T = np.array(P), np.array(T); n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9); Q = P[T.ravel()]; return (mat, Q, np.arange(len(Q)).reshape(-1, 3), np.repeat(n, 3, 0))


def plain(C, name):
    """Убрать приметы чужой марки с бортов: жабры, шильдики, красные кусочки."""
    t, s = C['t'], base(name)['st']; r = C['role'].copy(); c = base(name)['pos'][base(name)['tri']].mean(1)[:len(r)]; n = len(c); q = r[:n]; z = np.abs(c[:, 2]); wh = C['wheel'][:n] < 0
    q[wh & (q == 'tail') & (c[:, 0] > s['R'] + .4)] = 'other'
    if name == 'hatch': q[wh & np.isin(q, ['other', 'chrome']) & (c[:, 0] > .70) & (c[:, 0] < 1.10) & (c[:, 1] > .72) & (c[:, 1] < .95) & (z > .78)] = 'paint'
    if name == 'hatch': q[wh & np.isin(q, ['other', 'chrome', 'head']) & (c[:, 0] > 1.15) & (c[:, 1] > .765) & (z < .62)] = 'paint'
    if name == 'suv': q[wh & np.isin(q, ['other', 'chrome']) & (c[:, 0] > .70) & (c[:, 0] < 1.20) & (c[:, 1] > .50) & (c[:, 1] < .98) & (z > .84)] = 'paint'
    if name == 'gwagen': q[wh & np.isin(q, ['other', 'chrome', 'head']) & (c[:, 0] > 1.55) & (c[:, 1] > 1.03) & (c[:, 1] < 1.24) & (z > .55)] = 'paint'          # поворотники на крыльях — примета «Гелика»
    if name == 'pickup':
        q[wh & np.isin(q, ['other', 'chrome', 'gloss']) & (c[:, 0] < -2.70) & (c[:, 1] > 1.02) & (z < .62)] = 'paint'; q[wh & (q == 'other') & (c[:, 0] < -.60) & (c[:, 1] > 1.00) & (z > .86)] = 'paint'; q[wh & (q == 'other') & (c[:, 0] > 1.30) & (c[:, 1] > 1.36) & (z < .86)] = 'paint'
    if name == 'smotra_md': q[wh & np.isin(q, ['other', 'chrome']) & (c[:, 0] > .85) & (c[:, 0] < 1.20) & (c[:, 1] > .68) & (c[:, 1] < .90) & (z > .80)] = 'paint'
    if name == 'coupe': q[wh & np.isin(q, ['other', 'chrome']) & (c[:, 0] > .75) & (c[:, 1] > .66) & (z < .72)] = 'paint'
    if name == 'coupe': q[wh & np.isin(q, ['other', 'chrome']) & (c[:, 0] > .35) & (c[:, 0] < 1.00) & (c[:, 1] > .66) & (c[:, 1] < .90) & (z > .75)] = 'paint'
    r[:n] = q; return {**C, 'role': r}
