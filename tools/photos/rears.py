# -*- coding: utf-8 -*-
"""Корма: фонари, номер, бампер, выхлоп — тоже без эмблем."""
from face import *
from looks import D, trap, box, rounds
R = {}


def crc(s):
    import zlib
    return zlib.crc32(s.encode())


def tail(L, lamps, split=None, bar=None, plate=.60, diff=.30, ex=2, badge=None, chrome=None, amber=0, white=.0, lite=None, bump=None, mat='plastic', seam=(.66, .47)):
    f = L.f; L.clean(lambda u, v: v < 1.02)
    if L.C.get('fin') and lamps:                                            # у 812 по углам крышки — плавник: фонари, полоса и номер ниже него
        g = lambda v: min(v, .30 + (v - .30) * .74) if v else v; lamps = [[(u, g(v)) for u, v in q] for q in lamps]; bar = (g(bar[0]),) + tuple(bar[1:]) if bar else bar; chrome = g(chrome); plate = min(plate, .47) if plate is not None else None
    if not f.flat:                                                          # щель крышки багажника
        for s in (1, -1): f.strip(f.mm([[seam[0] * s, .985]])[0], f.mm([[seam[0] * s, seam[1]]])[0], .005, 'dark', .0025, .0)
        f.strip(f.mm([[-seam[0], seam[1]]])[0], f.mm([[seam[0], seam[1]]])[0], .005, 'dark', .0025, .0)
    if bump: L.bumper(*bump)
    elif diff: L.intake(trap(.80, .02, .74, diff), n=0, mat=mat, r=.03)
    for uv in lamps:
        b0 = f.fit(round_poly(f.mm(uv), .028), gap=.045)
        for s in (1, -1):
            b = b0 * [s, 1]; f.patch(b, 'red', .005, .008, metric=True); lo, hi = b.min(0), b.max(0); h = hi[1] - lo[1]
            if white: q = f.clip(b, 1, lo[1] + h * white); q is not None and f.patch(q, 'lamp', .012, .004, metric=True)
            if amber: L.part(b, s, amber, 'amber', .010)
            if lite: L.edge(b, lite, 'glow', .012, .012)
            f.patch(b, 'lensr' if not (white or amber) else 'lens', .018, .008, metric=True)
    if bar: f.strip(f.mm([[-bar[1], bar[0]]])[0], f.mm([[bar[1], bar[0]]])[0], bar[2], bar[3], .010, .006)
    if chrome: L.line(chrome, .012, 'chrome', .46, .010)
    if badge: L.badge(badge, .036, 'disc')
    if plate is not None: L.plate(plate, out=.036 if bump and bump[0] - .06 < plate < bump[1] + .06 else 0)
    for k in range(ex):
        for s in ((1, -1) if ex == 2 else (1,)):
            if k: break
            z, y = f.mm([[.62 * s, max(.10, (diff or .3) * .42)]])[0]; f.disc(z, y, .046, 'dark', .012, .0, ry=.036); f.ring(z, y, .046, .010, 'chrome', .012, .016, ry=.036)


T = lambda name, **k: R.__setitem__(name, lambda L: tail(L, **k))
T('led', lamps=[[(.44, .92), (.94, .96), (.95, .76), (.62, .74), (.46, .82)]], lite='low', chrome=.86, badge=.92, plate=.62)
T('bar', lamps=[[(.60, .92), (.95, .95), (.95, .80), (.62, .80)]], bar=(.86, .62, .040, 'red'), lite='top', badge=.95, plate=.58)
T('big', lamps=[[(.64, .95), (.94, .96), (.95, .68), (.66, .66)]], white=.34, badge=.90, plate=.72, chrome=.80)
T('big2', lamps=[[(.50, .92), (.94, .97), (.95, .66), (.66, .62), (.52, .74)]], white=.30, amber=.0, badge=.90, plate=.44, chrome=.80, ex=1)
T('old', lamps=[box(.50, .66, .94, .92)], amber=.28, white=.0, plate=.80, bump=(.10, .46, 'plastic'), ex=1)
T('old2', lamps=[box(.54, .52, .93, .86)], amber=.24, plate=.66, bump=(.12, .34, 'chrome'), ex=1)
T('vert', lamps=[[(.80, 1.30), (.94, 1.30), (.95, .62), (.80, .62)]], white=.22, badge=.96, plate=.74)
T('suv', lamps=[[(.60, 1.0), (.94, 1.05), (.95, .74), (.62, .76)]], lite='low', badge=.98, plate=.70, chrome=.84)
T('suv_old', lamps=[[(.70, 1.02), (.94, 1.06), (.95, .60), (.72, .58)]], white=.26, amber=.0, badge=.96, plate=.72)
T('box', lamps=[box(.76, .30, .93, .56)], amber=.0, white=.28, plate=.44, bump=(.02, .24, 'plastic'), ex=0)
T('van', lamps=[[(.82, .96), (.95, .96), (.95, .44), (.82, .44)]], white=.24, plate=.60, bump=(.04, .30, 'plastic'), ex=0)


def rr(name, spots, mat='red', **k):
    def g(L):
        tail(L, [], **k); f = L.f
        for u, v, r in spots:
            for s in (1, -1): z, y = f.mm([[u * s, v]])[0]; f.disc(z, y, r, mat, .006, .012); f.ring(z, y, r, .010, 'gloss', .004, .014); f.disc(z, y, r * .42, 'lamp', .018, .004)
    R[name] = g


rr('round2', [(.56, .82, .070), (.80, .82, .070)], plate=.56, diff=.34)
rr('round1', [(.72, .84, .082)], plate=.52, diff=.34)
rr('roundq', [(.60, .78, .060), (.80, .84, .070)], plate=.56, diff=.34)
T('super', lamps=[[(.58, .86), (.92, .90), (.92, .80), (.60, .78)]], lite='all', plate=.52, diff=.44, mat='gloss')
T('superbar', lamps=[[(.40, .86), (.94, .90), (.94, .82), (.42, .80)]], bar=(.84, .42, .018, 'glow'), lite='all', plate=.50, diff=.46, mat='gloss')
T('muscle', lamps=[box(.10, .70, .90, .86)], plate=.42, bump=(.24, .40, 'chrome'), ex=2, diff=.2)


def style(brand, model, kind, face, year):
    """Какая корма подходит."""
    if kind in ('un',): return 'box'
    if kind in ('v1', 'v2', 'v4', 'v5', 'v6'): return 'van'
    if kind == 'ux': return 'suv' if year >= 2016 else 'suv_old'
    if kind in ('u1', 'uc', 'uh'): return ('bar' if crc(model) % 3 == 0 else 'suv') if year >= 2016 else 'suv_old'
    if brand in ('Ferrari', 'Corvette') or 'Corvette' in model or 'Skyline' in model or 'GT-R' in model: return 'round2'
    if kind in ('cm', 'cmo'): return 'superbar' if year >= 2015 else 'super'
    if kind == 'cr' or brand == 'Porsche': return 'bar' if year >= 2014 else 'big2'
    if kind in ('sk', 'skw', 'kb'): return 'old2'
    if kind in ('sv', 'pw', 'bt'): return 'round1' if kind != 'bt' else 'round1'
    if kind == 'c7' or (kind == 'c8' and year < 1980): return 'muscle'
    if kind in ('h2', 's8', 'c8') or (kind in ('s7', 's9') and year < 1996): return 'old'
    if kind in ('co', 'c1', 'cs', 'c9', 'c5', 'c0', 'c6'): return 'bar' if year >= 2018 else 'led' if year >= 2010 else 'roundq' if crc(model) % 3 == 0 else 'big2'
    if kind in ('h1', 'h9', 'v3', 'w1', 'w3', 'w4', 'w9'): return 'led' if year >= 2014 else 'vert' if kind in ('v3', 'w4') else 'big2'
    return 'bar' if year >= 2020 else 'led' if year >= 2012 else 'big' if crc(model) % 2 else 'big2'
