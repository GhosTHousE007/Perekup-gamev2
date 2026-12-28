# -*- coding: utf-8 -*-
"""Собрать машину по каталогу: форма → диски → верх → лицо и номера."""
import os, re, numpy as np, shape, looks, specs
from face import Look, refine, plug_top, bonnet, STEP as CAP
from shape import prism
KEEP = {'keep', 'keep2'}; WHOLE = os.environ.get('WHOLE') != '0'


def cyber(t):
    """Угловатый пикап из плоских листов нержавейки."""
    L, W, H, F, R, r = t['nose'], t['half'], t['roof'], t['F'], t['R'], t['r']; T = t['tail']; top = .30 * L; w1 = W * .80; w2 = W * .62; b = 1.02; g = .42
    S = []; A = lambda x, y, z: (x, y, z); hood = A(L - .02, 1.02, 0); q = []
    for s in (1, -1):
        lo = [A(L - .10, .50, s * W * .84), A(F + r + .16, g, s * W * .97), A(F + r + .10, .86, s * W), A(F + r * .55, 1.02 - .02, s * W), A(F - r * .55, 1.00, s * W), A(F - r - .12, .84, s * W), A(F - r - .18, g, s * W * .98), A(R + r + .18, g, s * W * .98), A(R + r + .12, .84, s * W), A(R + r * .55, 1.0, s * W), A(R - r * .55, 1.0, s * W), A(R - r - .12, .84, s * W), A(R - r - .16, .50, s * W * .97), A(T, .62, s * W * .90)]
        bl = [A(L - .04, .96, s * W * .86), A(F - .1, 1.10, s * W), A(top, 1.16, s * W), A(R, 1.22, s * W * .99), A(T + .05, 1.24, s * W * .92)]
        S += [[lo[0], lo[1], lo[2], bl[0]], [lo[2], lo[3], bl[1], bl[0]], [lo[3], lo[4], bl[1]], [lo[4], lo[5], bl[2], bl[1]], [lo[5], lo[6], lo[7], lo[8], bl[3], bl[2]], [lo[8], lo[9], bl[3]], [lo[9], lo[10], bl[3]], [lo[10], lo[11], bl[4], bl[3]], [lo[11], lo[12], lo[13], bl[4]]]
        q += [[A(F - .2, 1.13, s * W * .985), A(top + .02, H - .06, s * w2), A(R + .3, 1.36, s * W * .90), A(R + .1, 1.235, s * W * .975), A(top, 1.175, s * W * .985)]]
    e = lambda s: A(top, H, s * w2)
    S += [[A(T + .05, 1.24, -W * .92), A(T + .05, 1.24, W * .92), A(T, .62, W * .90), A(T, .62, -W * .90)], [e(1), A(T + .06, 1.25, W * .90), A(T + .06, 1.25, -W * .90), e(-1)], [A(L - .04, .96, W * .86), A(L - .04, .96, -W * .86), A(L - .10, .50, -W * .84), A(L - .10, .50, W * .84)], [A(L - .04, .97, -W * .86), A(L - .04, .97, W * .86), A(F - .1, 1.105, W), A(F - .1, 1.105, -W)]]
    glass = [[A(F - .1, 1.11, -W * .97), A(F - .1, 1.11, W * .97), A(top + .02, H + .002, w2 * .98), A(top + .02, H + .002, -w2 * .98)]]; trim = [[A(F - .1, 1.10, s * W), A(top, H, s * w2), A(T + .05, 1.24, s * W * .92), A(R, 1.22, s * W * .99), A(top, 1.16, s * W)] for s in (1, -1)]
    dark = [[A(L - .11, .20, W * .82), A(L - .11, .20, -W * .82), A(L - .10, .51, -W * .84), A(L - .10, .51, W * .84)], [A(T + .02, .30, W * .88), A(T + .02, .30, -W * .88), A(T, .63, -W * .9), A(T, .63, W * .9)]]
    dark += [[A(F - r - .18, .22, s * W * .95), A(R + r + .18, .22, s * W * .95), A(R + r + .18, g + .01, s * W * .985), A(F - r - .18, g + .01, s * W * .985)] for s in (1, -1)]
    for c in (F, R):
        for s in (1, -1): a = np.linspace(0, np.pi, 13); ring = [(c + np.cos(k) * (r + .14), max(.30, r + np.sin(k) * (r + .10)), s * (W + .012)) for k in a]; inn = [(c + np.cos(k) * (r + .02), max(.28, r + np.sin(k) * (r + .02)), s * (W + .012)) for k in a]; dark += [[ring[i], ring[i + 1], inn[i + 1], inn[i]] for i in range(12)]; dark += [[(c - r, .25, s * W * .55), (c + r, .25, s * W * .55), (c + r, 1., s * W * .55), (c - r, 1., s * W * .55)]]
    lite = [[A(L - .035, .955, W * .84), A(L - .035, .955, -W * .84), A(L - .036, .925, -W * .84), A(L - .036, .925, W * .84)]]; red = [[A(T + .045, 1.20, -W * .90), A(T + .045, 1.20, W * .90), A(T + .04, 1.165, W * .90), A(T + .04, 1.165, -W * .90)]]
    return [prism(S, 'steel'), prism(trim, 'steel'), prism(glass, 'tint'), prism(q, 'tint'), prism(dark, 'plastic'), prism(lite, 'drl'), prism(red, 'red')]


def rear_box(C, h):
    """«Каблук»: будка вместо заднего салона."""
    t = C['t']; x0 = t['F'] - (t['F'] - t['R']) * .62; c = C['pos'][C['tri']].mean(1); r = C['role'].copy(); r[(c[:, 0] < x0 + .03) & (c[:, 1] > t['belt'] - .03)] = 'drop'; r[(r == 'interior') & (c[:, 0] < x0)] = 'drop'
    W = t['half'] * .985; T = t['tail'] + .10; y0 = t['belt'] - .10; e = .05; A = [(x0, y0), (x0, h - e), (x0 - e, h), (T + e, h), (T, h - e), (T, y0)]; Q = []
    for s in (1, -1): Q.append([(x0, y0, s * W), (x0, h - e, s * W), (T, h - e, s * W), (T, y0, s * W)]); Q.append([(x0, h - e, s * W), (x0 - e, h, s * (W - e)), (T + e, h, s * (W - e)), (T, h - e, s * W)])
    for (xa, ya), (xb, yb) in zip(A[:-1], A[1:]): wa, wb = (W - (e if ya >= h - 1e-6 else 0)), (W - (e if yb >= h - 1e-6 else 0)); Q.append([(xa, ya, -wa), (xb, yb, -wb), (xb, yb, wb), (xa, ya, wa)])
    C = {**C, 'role': r}; C.setdefault('extra', []).append(prism(Q, 'paint')); rib = [[(x - .012, y0 + .10, s * (W + .004)), (x + .012, y0 + .10, s * (W + .004)), (x + .012, h - .12, s * (W + .004)), (x - .012, h - .12, s * (W + .004))] for s in (1, -1) for x in np.linspace(x0 - .2, T + .2, 6)]; C['extra'].append(prism(rib, 'dark')); return C


LINED = ('oom500_md', 'priora', 'hatch')                                   # …и подкладка под стык капота с мордой
SMOOTH = ('coupe', 'huracan') + LINED                                 # капот целиком новой гладкой поверхностью
OVER = {'w140_md': .06}                                                    # насколько выше кромки капота заводить оболочку
REAR = {'sa': 's0', 'saf': 's0', 's5': 's1', 's5f': 's1f', 'c5': 's1f', 'hp': 'h9', 'bt': 'sv'}          # седан, собранный из универсала или хэтчбека, сзади снимаем на настоящем седане


def arches(C):
    """Арки «Супры»: внутри темно, край ровный — у модели там крупные грани, и он выходил зубцами."""
    t = C['t']; r = t['r']
    def near():
        q = C['pos'][C['tri']]; c = q.mean(1); d = np.stack([np.where(c[:, 0] > (t['F'] + t['R']) / 2, t['F'], t['R']) - c[:, 0], r - c[:, 1]], 1); h = np.hypot(*d.T); return c, d / np.maximum(h, 1e-6)[:, None], h, (C['wheel'] < 0) & np.isin(C['role'], ['paint', 'other', 'dark']) & (np.abs(c[:, 2]) > .4) & (c[:, 1] < 2 * r + .16)
    _, _, h, ok = near(); refine(C, ok & (h < 1.9 * r), .016, 6); c, d, h, ok = near(); n = C['nrm'][C['tri']].mean(1); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    role = C['role'].copy(); role[ok & (h < 1.75 * r) & ((n[:, :2] * d).sum(1) > .45)] = 'dark'; C['role'] = role; return C


def lining(C, f):
    """Подкладка в цвет кузова, сантиметром ниже стыка капота и морды: если между ними осталась дырочка, внутри не чернота."""
    x0, n, V, _ = C['cap']; t = C['t']; w = np.arange(-1.02, 1.021, .012) * t['half']; S = [f.at(np.stack([w, 0 * w + t['e1'] - h], 1), -.008) for h in (.012, .040, .075)]; R = []
    for d in (.15, .10, .06, .03, .012):
        x, z = S[0][:, 0] - d, S[0][:, 2]; i = np.clip(((x - x0) / CAP).round().astype(int), 0, V.shape[0] - 1); j = np.clip((z / CAP).round().astype(int) + n, 0, V.shape[1] - 1); R.append(np.stack([x, np.minimum(V[i, j], t['belt']) - .008, z], 1))
    R = np.stack(R + S); R[:, :, 1] = np.minimum.accumulate(R[:, :, 1], 0); k = np.isfinite(R).all((0, 2)) & (np.abs(np.diff(R[:, :, 1], axis=0)) < .12).all(0); q = np.nonzero(k[:-1] & k[1:])[0]
    C['extra'].append(prism([[tuple(R[a, c]), tuple(R[a, c + 1]), tuple(R[a + 1, c + 1]), tuple(R[a + 1, c])] for c in q for a in range(len(R) - 1)], 'paint')); return C


def van_back(C, B, b, brand):
    """Фургон и пикап сзади: номер, а на чужих марках — без звезды, белых петель и мерседесовских фонарей."""
    t, s = C['t'], B['st']; c = C['pos'][C['tri']].mean(1); k = C['col'][C['tri']].mean(1); r = C['role'].copy(); z = np.abs(c[:, 2]); ky = t['belt'] / s['belt']
    if b != 'pickup' and brand != 'Mercedes-Benz':
        rear = (C['wheel'] < 0) & (c[:, 0] < t['tail'] + .55) & np.isin(r, ['other', 'chrome']); w = rear & (k.mean(1) > .5); lamp = w & (z > t['half'] - .19) & (c[:, 1] > .57 * t['belt']) & (c[:, 1] < 1.0 * t['belt'])
        r[w & ~lamp & (c[:, 1] > .5 * t['belt'])] = 'paint'; r[lamp] = 'red'; r[rear & (z < .19) & (c[:, 1] > .92 * t['belt']) & (c[:, 1] < 1.45 * t['belt'])] = 'drop'
    if b == 'minivan': r[(r == 'interior') & (c[:, 0] < t['rb'] + .10)] = 'drop'                        # обивка не должна вылезать за заднюю дверь
    x0, y0, z0 = B['meta']['plates'][1][:3]; y, zc = y0 * ky, z0 * t['half'] / s['half']; f = np.nonzero((C['wheel'] < 0) & ~np.isin(r, ['drop', 'glass', 'interior']))[0]; q = np.array([[-20, y + a, zc + d] for a in (-.05, 0, .05) for d in np.linspace(-.25, .25, 9)], np.float32)
    x = shape.scene_of(C['pos'], C['tri'][f]).run(q, np.tile(np.array([1., 0, 0], np.float32), (len(q), 1)), query='DISTANCE'); C['role'] = r; C['plates'] = [p for p in C['plates'] if p[4] > 0] + [(float(np.min(x)) - 20 - .008, y, .52, .112, -1, zc)]; return C


WING = [(r'SVJ|Veneno|Sesto|Huracan STO|Centenario', .20, 'gloss'), (r'Senna|FXX|TSR|One:1|Jesko$|MC12|CLK GTR|21C|GT-XR|Zonda Cinque|M3 GTR|Viper ACR|Venom GT', .26, 'gloss'), (r'F40|Diablo GT|XX Stradale|288 GTO E', .20, 'paint'), (r'765LT|675LT|600LT|Zonda|Imola|Huayra BC|Exige|Corvette ZR1|ZL1 1LE|Black Series|R390|Saleen S7|P1$', .15, 'gloss'),
        (r'Supra.*(A80|MK4|Mk4)|Supra \(A80', .20, 'paint'), (r'Lancer Evo|Evolution|WRX STI|Impreza STI|22B', .17, 'paint'), (r'Escort.*Cosworth|Sierra.*Cosworth', .20, 'paint'), (r'Skyline GT-R|Skyline R3[234]|GT-R', .13, 'paint'), (r'Integra Type R|Integra DC2|RX-7|Silvia S15|300ZX|3000GT', .10, 'paint'), (r'Civic Type R', .12, 'paint')]          # заметные антикрылья: высота над багажником и цвет


def wing(C, h, mat, roof=False):
    """Антикрыло: профиль, стойки и боковины. Высоту крышки меряем лучами."""
    t = C['t']; H = t['half']; h = .075 if roof else h; c = .24 if h > .16 else .20; X0 = t['rt'] - .14 if roof else t['tail'] + .06; x = np.linspace(X0 - .02, X0 + .28, 9); k = np.nonzero((C['wheel'] < 0) & ~np.isin(C['role'], ['drop', 'interior']))[0]; sc = shape.scene_of(C['pos'], C['tri'][k]); q = lambda z: np.array([[a, 4, z] for a in x], np.float32); d = np.tile(np.array([0, -1, 0], np.float32), (len(x), 1))
    y = np.stack([4 - sc.run(q(z), d, query='DISTANCE') for z in (-.5 * H, -.25 * H, 0, .25 * H, .5 * H)]); y = np.where(y > .3, y, np.nan); i = 3; deck = np.nanmax(y[:, i:i + 5]); y0 = min(deck + h, t['roof'] + (.10 if roof else .06)); x1 = X0 + c; w = H * (.62 if roof else .84); A = [(0, .012), (.10 * c, .030), (.45 * c, .034), (c, .056), (c, .046), (.5 * c, .010), (.12 * c, -.004)]; Q = []
    zs = np.linspace(-w, w, 13); dy = lambda z: -.018 * (abs(z) / w) ** 3; ring = lambda z: [(x1 - a, y0 + b + dy(z), z) for a, b in A]
    for z0, z1 in zip(zs[:-1], zs[1:]):
        a, b = ring(z0), ring(z1); Q += [[a[j], a[(j + 1) % len(A)], b[(j + 1) % len(A)], b[j]] for j in range(len(A))]
    for s_ in (1, -1): Q += [ring(s_ * w)]; Q += [[(x1 + .02, y0 - .045, s_ * w), (x1 + .02, y0 + .035, s_ * w), (x1 - c - .02, y0 + .075, s_ * w), (x1 - c - .02, y0 - .045, s_ * w)]]
    for s_ in (1, -1):
        z = s_ * H * (.68 if mat == 'paint' else .46); a = np.array([[v, 4, z] for v in np.linspace(x1 - .13, x1 - .02, 6)], np.float32); yb = float(np.min(4 - sc.run(a, np.tile(np.array([0, -1, 0], np.float32), (6, 1)), query='DISTANCE'))); yb = max(yb, deck - .20) - .03          # стойка — от самой крышки
        for e in (-.008, .008): Q += [[(x1 - .02, yb, z + e), (x1 - .03, y0 + .01, z + e), (x1 - .13, y0 + .02, z + e), (x1 - .12, yb, z + e)]]
        Q += [[(x1 - .02, yb, z - .008), (x1 - .02, yb, z + .008), (x1 - .03, y0 + .01, z + .008), (x1 - .03, y0 + .01, z - .008)], [(x1 - .12, yb, z - .008), (x1 - .12, yb, z + .008), (x1 - .13, y0 + .02, z + .008), (x1 - .13, y0 + .02, z - .008)]]
    m, P, T, N = prism(Q, mat); return [(m, P, T, N)]


def own_plates(C, B, end):
    """Машина со своим лицом: номер там, где он у самой модели (meta.plates), прижат к бамперу или крышке."""
    t, s = C['t'], B['st']; Y = shape.chain([0, s['ya'], s['belt'], s['roof']], [0, t['ya'], t['belt'], t['roof']]); f = np.nonzero((C['wheel'] < 0) & ~np.isin(C['role'], ['drop', 'glass', 'interior']))[0]; sc = None
    for p in B['meta'].get('plates') or []:
        if p[3] * end <= 0 or any(q[4] * end > 0 for q in C['plates']): continue
        y, zc = float(Y(np.array([p[1]]))[0] + t['lift'] * float(shape.smooth(.0, .25, p[1]))), p[2] * t['half'] / s['half']; sc = sc or shape.scene_of(C['pos'], C['tri'][f]); q = np.array([[end * 20, y + a, zc + d] for a in np.linspace(-.062, .062, 9) for d in np.linspace(-.27, .27, 23)], np.float32)
        x = 20 - sc.run(q, np.tile(np.array([-end, 0, 0], np.float32), (len(q), 1)), query='DISTANCE'); x = x[(x > -10) & (x < 10)]
        if len(x) > 12: C['plates'] = C['plates'] + [(end * (float(np.max(x)) + .007), y, .52, .112, end, zc)]
    return C


def build(sp, back=False, year=2010, model=''):
    low = sp['base'] == 'oom500_md' and sp['face'] not in KEEP and __import__('rears').style(sp['brand'], model, sp['kind'], sp['face'], year) == 'muscle'          # фонари «маслкара» ниже кромки крышки, а под ней у E34 ниша
    if back and (low or sp['kind'] in REAR) and (sp['face'] not in KEEP or sp['kind'] in ('s5', 's5f', 'c5')):
        b0, d0 = specs.KIND['s1f' if low else REAR[sp['kind']]]; d1 = {k: v for k, v in sp['d'].items() if k in ('L', 'W', 'H', 'WB', 'r', 'rims')}
        if sp['kind'] == 'saf': d1.update(rt=.98, rb=1.30)
        sp = {**sp, 'base': b0, 'd': {**d0, **d1}, 'face': 'bmw_f' if sp['face'] in KEEP else sp['face']}
    if back: sp = {**sp, 'd': {k: v for k, v in sp['d'].items() if k != 'open' and not (k in ('rt', 'rb') and sp['base'] == 'detochkin_md')}, 'soft': sp['d'].get('open')}
    b, d, fc = sp['base'], dict(sp['d']), sp['face']; rm = d.pop('rims', (None, None)); op = d.pop('open', 0); sp = {**sp, 'soft': 1} if op and b in ('huracan', 'p911', 'p911rs') else sp; op = 0 if b in ('huracan', 'p911', 'p911rs') else op; B = shape.base(b); t = shape.target(B, **d); C = shape.morph(B, t); C['extra'] = []; C['plates'] = []
    if (fc in KEEP or fc == 'beetle' or back) and b == 'detochkin_md':                                  # у «Волги» номера свои, нечитаемые
        c = C['pos'][C['tri']].mean(1); k = t['r'] / B['st']['r']; o = (C['role'] == 'other') & (np.abs(c[:, 2]) < .27) & (C['wheel'] < 0); X = C['pos'][C['tri']][..., 0]; f, r = o & (c[:, 0] > t['nose'] - .06), o & (c[:, 0] < t['tail'] + .30) & (c[:, 1] > .6 * k)
        C['plates'] = [(X[f].max() + .004, .3845 * k, .52, .113, 1)] * bool(f.any() and (fc in KEEP or fc == 'beetle')) + [(X[r].min() - .005, .752 * k, .53, .115, -1)] * bool(r.any())
    if fc == '-':                                                          # угловатый пикап
        C = shape.rims(C, *rm); r = C['role'].copy(); r[C['wheel'] < 0] = 'drop'; C['role'] = r; C['extra'] = cyber(t); return C
    if sp['kind'] != 'lg':
        for rx, h, wm in WING:
            if re.search(rx, sp['brand'] + ' ' + model): C['extra'] += wing(C, h, wm, sp['kind'][0] == 'h'); break
    if len(B.get('badge', ())) and not (fc in KEEP and sp['brand'] in OWN.get(b, ())): r = C['role'].copy(); r[B['badge']] = 'drop'; C['role'] = r          # чужая эмблема
    own = fc in KEEP; white = own and rm[0] in ('kopeika_md',) and 0
    if not own: C = shape.plain(C, b)                                       # до замены колёс: дальше номера граней другие
    if b == 'supra_md': C = arches(C)
    if b == 'gwagen' and not own:                                           # расширители арок у вездеходов — чёрный пластик
        v = B['pos'][B['tri']]; e = B['st']; c0 = v.mean(1); r = C['role'].copy(); r[(r == 'paint') & (C['wheel'] < 0) & (np.abs(v[..., 2]).min(1) > .8375) & (v[..., 1].max(1) < .935) & (np.minimum(np.abs(c0[:, 0] - e['F']), np.abs(c0[:, 0] - e['R'])) < .72)] = 'plastic'; C['role'] = r
    C = shape.rims(C, *rm, white=white)
    c = C['pos'][C['tri']].mean(1); r = C['role'].copy(); ax = np.where(c[:, 0] > (t['F'] + t['R']) / 2, t['F'], t['R']); free = C['wheel'] < 0; r[free & (np.hypot(c[:, 0] - ax, c[:, 1] - t['r']) < t['r'] * (1.09 if b == 'supra_md' else .97)) & (np.abs(c[:, 2]) > t['half'] - (.40 if b == 'supra_md' else .27)) & (b not in ('kopeika_md', 'detochkin_md')) & ((b != 'supra_md') | (r != 'dark') | (np.hypot(c[:, 0] - ax, c[:, 1] - t['r']) < t['r'] * 1.01)) & (sp['kind'] != 'lg')] = 'drop'      # внутри колеса кузова нет
    if b == 'supra_md' and rm[0]: r[free & (r == 'tire')] = 'drop'          # лоскут чужой шины
    if b in ('supra_md', 'vladivostok_md'): r[free & np.isin(r, ['other', 'paint'] if b == 'supra_md' else ['other', 'chrome', 'interior']) & (np.hypot(c[:, 0] - ax, c[:, 1] - t['r']) < t['r'] * 1.22) & (np.abs(c[:, 2]) < t['half'] - .05) & (np.abs(c[:, 2]) > .4)] = 'dark'
    r[free & (r == 'interior') & (np.abs(c[:, 2]) > t['half'] - .15) & (c[:, 1] < t['belt'] - .02)] = 'drop'                                                                      # обивка не должна торчать сквозь двери
    r[free & np.isin(r, ['other', 'chrome', 'interior']) & (c[:, 1] < t['r'] * 1.05) & (np.abs(c[:, 2]) < t['half'] - .10) & (c[:, 0] < t['nose'] - .45) & (c[:, 0] > t['tail'] + .45)] = 'dark'; C['role'] = r           # всё под днищем — тёмное
    if b in ('vladivostok_md', 'e38_md'): k = C['col'][C['tri']].mean(1); r = C['role'].copy(); r[(r == 'tail') & (k[:, 0] - k[:, 1] < .15)] = 'red'; C['role'] = r           # задние фонари у модели белые
    if op: C = shape.open_top(C)
    if sp.get('soft'):                                                      # кабриолет сзади — с поднятым чёрным верхом
        c = C['pos'][C['tri']].mean(1); refine(C, (C['role'] == 'paint') & (C['wheel'] < 0) & (np.abs(c[:, 1] - t['belt'] - .13) < .10) & (c[:, 0] < t['wt'] + .2) & (c[:, 0] > t['rb'] - .3), .008, 8)          # край верха — ровный, а не зубцами
        c = C['pos'][C['tri']].mean(1); r = C['role'].copy(); r[(r == 'paint') & (c[:, 1] > t['belt'] + .13) & (c[:, 0] < t['wt'] + .06) & (c[:, 0] > t['rb'] - .1)] = 'rubber'; C['role'] = r
    if not own:
        if b not in ('pickup', 'van', 'minivan', 'kopeika_md', 'detochkin_md') and not back: refine(C, (C['pos'][C['tri']].mean(1)[:, 0] > t['cowl'] + .1) & (C['wheel'] < 0) & ~np.isin(C['role'], ['glass', 'interior', 'drop', 'dark']) & (C['pos'][C['tri']].mean(1)[:, 1] > t['r'])); C = plug_top(bonnet(C) if b in SMOOTH else C)
        C['boxy'] = b == 'gwagen'; C['over'] = OVER.get(b, 0); C['up'] = .20 if b in SMOOTH else 0; C['eave'] = b == 'oom500_md'; L = Look(C, 1, low=specs.LOWZ.get(b, 0), flat=b in ('kopeika_md', 'gwagen'), pull=.6 if b in ('w140_md', 'oom500_md') else .2, whole=b not in ('kopeika_md', 'gwagen') and WHOLE, plain=b == 'detochkin_md'); looks.F[fc](L); C = L.finish(); C = lining(C, L.f) if b in LINED and 'cap' in C else C
    if sp['kind'] == 'kb': C = rear_box(C, d['H'])
    ass = back and not own and (b == 'gwagen' or (b == 'samara' and sp['brand'] in OWN[b]))             # корма своя: запаска на двери, фонари «Самары»
    if ass and b == 'gwagen': c = C['pos'][C['tri']].mean(1); r = C['role'].copy(); r[(r == 'paint') & (C['wheel'] < 0) & (c[:, 0] < t['R'] - t['r'] * 1.12) & (c[:, 1] < t['r'] * 1.60)] = 'plastic'; C['role'] = r
    if back and b == 'samara' and sp['kind'] == 'hm': refine(C, (C['role'] == 'tail') & (np.abs(C['pos'][C['tri']].mean(1)[:, 2]) < t['half'] * .8), .010, 8); c = C['pos'][C['tri']].mean(1); r = C['role'].copy(); r[(r == 'tail') & (np.abs(c[:, 2]) < t['half'] * .47)] = 'plastic'; C['role'] = r          # красная вставка во всю ширину — только у 2115
    if back and not ass and sp['kind'] != 'lg' and not (own and b not in ('kopeika_md', 'supra_md', 'vladivostok_md') and sp['brand'] in OWN.get(b, ())) and b not in ('pickup', 'van', 'minivan', 'detochkin_md', 'kopeika_md'):
        import rears; st = rears.style(sp['brand'], model, sp['kind'], fc, year); C['up_r'] = .075 if sp['kind'] == 'uc' else 0; C['fin'] = b == 'coupe'; L = Look(C, -1, low=specs.LOWR.get(b, 0), flat=b == 'kopeika_md', pull=.3, whole=b != 'kopeika_md'); rears.R[st](L); C = L.finish()
    if back and b in ('minivan', 'van', 'pickup'): C = van_back(C, B, b, sp['brand'])
    if (own or ass or (C.get('boxy') and not back)) and sp['kind'] != 'lg': C = own_plates(C, B, -1 if back else 1)
    if back and b == 'kopeika_md' and sp['kind'] != 'lg':                    # корма у «Жигулей» своя, добавляем только номер
        k = np.nonzero((C['wheel'] < 0) & ~np.isin(C['role'], ['drop', 'glass', 'interior']))[0]; sc = shape.scene_of(C['pos'], C['tri'][k]); y = .60 * t['roof'] / 1.44; q = np.array([[-20, y + a, z] for a in (-.05, 0, .05) for z in np.linspace(-.25, .25, 9)], np.float32); x = sc.run(q, np.tile(np.array([1., 0, 0], np.float32), (len(q), 1)), query='DISTANCE'); C['plates'] = [(float(np.min(x)) - 20 - .008, y, .52, .112, -1)]
    return C


OWN = {'camry': ('Toyota',), 'lc200': ('Toyota',), 'alphard': ('Toyota',), 'gwagen': ('Mercedes-Benz', 'Mercedes-AMG', 'Mercedes-Maybach', 'Brabus'), 'p911': ('Porsche',), 'p911rs': ('Porsche',), 'huracan': ('Lamborghini',),
       'priora': ('Lada', 'ВАЗ'), 'samara': ('ВАЗ',), 'niva': ('Lada',), 'wagon': ('Audi',), 'suv': ('BMW',), 'hatch': ('Volkswagen',), 'coupe': ('Ferrari',), 'supra80_md': ('Toyota',), 'oom500_md': ('BMW',), 'e38_md': ('BMW',), 'smotra_md': ('BMW',), 'w140_md': ('Mercedes-Benz',), 'detochkin_md': ('ГАЗ',)}
