#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Toyota Supra A80 «10 секунд» для музея и игры.

Исходник (sudhakar2378, CC BY 4.0) — одна «оплавленная» сетка: колёса, крыло и стёкла слиты с кузовом, детали нарисованы на текстуре.
От него берём форму кузова, приводим к размерам настоящей A80, стираем оплавленное и ставим своё: колёса, фары, фонари, решётки,
антикрыло, стёкла, зазоры, наклейки. Три версии: hd (музей вблизи), md (игра), ld (зал музея).

  python3 tools/models/supra.py <base.obj> [--out app/static/models/legends]      затем tools/models/pack.py pack"""
import math
import os
import sys

import numpy as np
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon, box as rect
from shapely.ops import unary_union

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geom as G
from geom import FRONT, SIDE, TOP

KY, KZ, DY, LEN = .886, .898, .015, 4.52                       # высота и ширина исходника к настоящим, посадка, длина
WF, WR, RW = (1.298, .322), (-1.267, .322), .322              # оси колёс и радиус шины
DECK = lambda x: np.interp(x, [-2.2, -2.1, -2.0, -1.9, -1.8, -1.7, -1.6, -1.4], [.94, .95, .945, .955, .97, .99, 1.02, 1.10])


def source(path):
    V, VN, F = [], [], []
    for l in open(path):
        if l.startswith("v "): V.append(l.split()[1:4])
        elif l.startswith("vn "): VN.append(l.split()[1:4])
        elif l.startswith("f "):
            q = [w.split("/") for w in l.split()[1:]]
            F += [(q[0], q[i], q[i + 1]) for i in range(1, len(q) - 1)]
    V, VN = np.array(V, float), np.array(VN, float); F = np.array([[[int(c[0]) - 1, int(c[2]) - 1] for c in f] for f in F])
    S = LEN / np.ptp(V[:, 2]); cz = (V[:, 2].max() + V[:, 2].min()) / 2
    P = np.stack([(V[:, 2] - cz) * S, V[:, 1] * S * KY + DY, -V[:, 0] * S * KZ], 1); N = np.stack([VN[:, 2], VN[:, 1] / KY, -VN[:, 0] / KZ], 1); N /= np.linalg.norm(N, axis=1, keepdims=True)
    return G.weld({"P": P[F[:, :, 0]].reshape(-1, 3), "N": N[F[:, :, 1]].reshape(-1, 3), "T": np.arange(len(F) * 3).reshape(-1, 3)}, 1e-6, .004)


def biggest(m, n=1):
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    k = np.round(m["P"] / 1e-5).astype(np.int64); _, inv = np.unique(k, axis=0, return_inverse=True); T = inv.reshape(-1)[m["T"]]; e = np.concatenate([T[:, :2], T[:, 1:]])
    c, lab = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(T.max() + 1,) * 2), directed=False); q = np.bincount(lab[T[:, 0]]); return G.pick(m, np.isin(lab[T[:, 0]], np.argsort(-q)[:n]))


def arch(w, a=.388, b=.383, y=.300, low=-1.):
    """Проём колеса сбоку: полуэллипс сверху, прямые вниз."""
    t = np.linspace(0, math.pi, 49); return Polygon([(w[0] + a * math.cos(q), y + b * math.sin(q)) for q in t] + [(w[0] - a, low), (w[0] + a, low)])


ARCH_F, ARCH_R = arch(WF), arch(WR, .392, .392, .305)


def shell(path):
    """Кузов без оплавленных деталей."""
    m = source(path); m = G.half(m, 2, 0.0, 1)
    c = G.center(m); m = G.pick(m, ~((c[:, 0] < -1.6) & (c[:, 1] > DECK(c[:, 0]) + .022)))                              # антикрыло
    m = biggest(m)
    # колёса: всё, что внутри проёма и дальше 48 см от середины
    for a in (ARCH_F, ARCH_R): m = G.cut(m, a, SIDE, G.center(m)[:, 2] > .48)[1]
    for a in (ARCH_F, ARCH_R): c = G.center(m); m = G.cut(m, a.buffer(.05), SIDE, (c[:, 2] < .80) & (c[:, 1] > .30))[1]        # остатки подкрылков
    m = biggest(m); at = lambda k: G.center(m)[:, k]
    m = G.patch(m, rect(-1.97, .29, -1.70, .47), TOP, 5, at(1) > .86, step=.03, ring=.14)                                # пеньки антикрыла
    m = G.patch(m, G.rounded([(-.865, .40), (-.40, .40), (-.40, .80), (-.80, .80), (-.865, .74)], .03), SIDE, 5, at(2) > .5, step=.035, ring=.12)   # вмятина за дверью
    m = G.patch(m, G.rounded([(1.695, .26), (1.90, .26), (1.90, .50), (1.695, .50)], .03), SIDE, 5, at(2) > .5, step=.035, ring=.10)               # щель на углу бампера
    # обе половины: на стыке нормали — в плоскости симметрии
    mid = np.abs(m["P"][:, 2]) < 1e-6; m["P"][mid, 2] = 0; m["N"][mid, 2] = 0; m["N"][mid] /= np.linalg.norm(m["N"][mid], axis=1, keepdims=True)
    m = G.weld(G.join(m, G.mirror(m)))
    # сзади: выхлоп и ниша номера; низ бампера — по ровной линии
    m = G.cut(m, rect(-.29, 0, .29, .30), FRONT, at(0) < -1.9)[1]
    r = G.Rays(m); x = lambda z, y: r.drop([(z, y)], FRONT, -5)[0][0, 0]; E = [(z, y, (x(.33, y) + x(-.33, y)) / 2 + x(z, .70) - (x(.33, .70) + x(-.33, .70)) / 2) for z in (-.22, -.11, 0, .11, .22) for y in (.34, .40, .46, .52, .58)]     # изгиб — как у бампера выше
    m = G.patch(m, rect(-.29, .30, .29, .67), FRONT, -5, at(0) < -1.9, step=.035, ring=.06, extra=E, smooth=1e-5)
    m = G.cut(m, Polygon([(-1.60, .238), (-2.40, .362), (-2.40, .05), (-1.60, .05)]), SIDE)[1]
    return m


def fascia(m, ns=72, nt=16, y1=.562, y0=.133):
    """Передний бампер заново: гладкая лента от кромки носа до нижней губы, края — точно по кузову. → (кузов без бампера, бампер, низ)."""
    r = G.Rays(m); cx = 1.45; xa = lambda y: WF[0] + .3884 * np.sqrt(np.clip(1 - ((np.maximum(y, .300) - .300) / .3834) ** 2, 0, 1))          # передний край арки
    def curve(y, n=ns):
        """Обвод кузова на высоте y от арки до арки через нос: точки поровну по длине."""
        x0 = float(xa(y)); ph = np.linspace(0, 1.75, 260); D = np.stack([np.cos(ph), 0 * ph, np.sin(ph)], 1); O = np.array([cx, y, 0]) + D * 3; d, i = r.hit(O, -D); ok = i >= 0; P = (O - D * np.where(ok, d, 0)[:, None])[ok]
        P = P[(P[:, 0] > x0 + .01) & ((P[:, 2] > .45) | (P[:, 0] > 2.0))]; z = np.abs(r.drop([(x0 + .022, y)], SIDE, 5)[0][0, 2]); P = np.concatenate([P, [[x0, y, z]]]); P[0, 2] = 0; P = np.concatenate([P[:0:-1] * [1, 1, -1], P])
        L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]; q = np.linspace(0, L[-1], n); Q = np.stack([np.interp(q, L, P[:, k]) for k in range(3)], 1)
        for _ in range(5): Q[1:-1] = (Q[:-2] + 2 * Q[1:-1] + Q[2:]) / 4
        return Q
    t = np.linspace(0, 1, nt); Ct, Cb = curve(y1), curve(y0); Y = y1 + (y0 - y1) * t; X = xa(Y)
    z = np.abs(r.drop(np.stack([X + .022, Y], 1), SIDE, 5)[0][:, 2]); z[0], z[-1] = Ct[-1, 2], Cb[-1, 2]; edge_ = [np.stack([X, Y, z * sg], 1) for sg in (-1, 1)]
    s = np.linspace(0, 1, ns)[:, None, None]; T = t[None, :, None]
    S = (1 - T) * Ct[:, None] + T * Cb[:, None] + (1 - s) * edge_[0][None] + s * edge_[1][None] - ((1 - s) * (1 - T) * Ct[0] + s * (1 - T) * Ct[-1] + (1 - s) * T * Cb[0] + s * T * Cb[-1])
    # прогиб: между носом и губой бампер чуть утоплен, у бортов — нет
    st = lambda a, b, v: (lambda u: u * u * (3 - 2 * u))(np.clip((v - a) / (b - a), 0, 1)); dent = .030 * st(0, .16, t) * (1 - st(.74, .88, t)); q = np.linspace(0, 1, ns); dent = dent[None] * (st(.12, .28, q) * (1 - st(.72, .88, q)))[:, None]
    g = np.gradient(Ct, axis=0); n = np.stack([g[:, 2], 0 * g[:, 0], -g[:, 0]], 1); n /= np.linalg.norm(n, axis=1, keepdims=True); n *= np.sign(n[ns // 2, 0]); S = S - n[:, None] * dent[..., None]
    i, j = np.meshgrid(np.arange(ns - 1), np.arange(nt - 1), indexing="ij"); a = (i * nt + j).ravel(); F = np.concatenate([np.stack([a, a + 1, a + nt], 1), np.stack([a + 1, a + nt + 1, a + nt], 1)]); P = S.reshape(-1, 3)
    b = G.mesh(P, F); b = b if b["N"][(ns // 2) * nt + nt // 2, 0] > 0 else G.flip(b)
    body = G.cut(m, rect(1.45, -1, 5, y1), SIDE)[1]
    f = Polygon(np.r_[Cb[:, [0, 2]], [[1.44, Cb[-1, 2]], [1.44, Cb[0, 2]]]]).buffer(0).difference(unary_union([rect(1.0, .48, 1.687, 2), rect(1.0, -2, 1.687, -.48)])); p2, tt = G.tri2d(f)
    low = G.mesh(np.c_[p2[:, 0], np.full(len(p2), y0), p2[:, 1]], tt); low = low if low["N"][0, 1] < 0 else G.flip(low)
    return body, b, low


# ------------------------------------------------------------------ машина из кусков
BLACK, TRIM, RUBBER, GREY, STEEL, ALU = (.018, .018, .02), (.035, .035, .038), (.05, .05, .052), (.16, .165, .17), (.42, .43, .45), (.80, .81, .83)
PAINT = (.86, .34, .06)                                       # «родной» оранжевый: игра перекрашивает его в цвет легенды
KEYS = ["door_fl", "door_fr", "hood", "trunk"]
SKIN = ("paint", "glass", "other", "chrome", "head", "tail", "vinyl", "badge")
mz = lambda f: affinity.scale(f, 1, -1, origin=(0, 0))        # вид сверху: другой борт
mf = lambda f: affinity.scale(f, -1, 1, origin=(0, 0))        # вид спереди: другой борт


class Car:
    def __init__(s, lod): s.items, s.lod = [], lod

    def add(s, m, role, rgb=BLACK, grp=0, panel=None, tag="add"):
        if m is not None and len(m["T"]): s.items.append(dict(m=m, role=role, rgb=rgb, grp=grp, panel=panel, tag=tag))

    def carve(s, fig, view, where=None, only=("paint",), drop=False, **to):
        """Вырезать фигуру из кожи машины: вырезанное меняет свойства (to) или выбрасывается (drop). → вырезанная сетка."""
        got, new = [], []
        for it in s.items:
            if it["role"] not in only or it["tag"] == "in": new.append(it); continue
            a, b = G.cut(it["m"], fig, view, where(G.center(it["m"])) if where else None)
            if not len(a["T"]): new.append(it); continue
            got.append(a)
            if len(b["T"]): new.append({**it, "m": b})
            if not drop: new.append({**it, "m": a, **to})
        s.items = new; return G.join(*got) if got else None


def rim(P0, vec, shrink=0., inside=True):
    """Стенка проёма: от края P0 вглубь на vec; shrink — на сколько сузить к центру. → (сетка, дальний край)."""
    c = P0.mean(0); d = c - P0; v = np.array(vec, float); d -= np.outer(d @ v, v) / max(v @ v, 1e-12); d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
    P1 = P0 + v + d * shrink; m = G.bridge(P0, P1, 40); k = (m["N"] * (c + v / 2 - m["P"])).sum(1); k = np.median(k) > 0
    return (m if k == inside else G.flip(m)), P1


def edge(r, fig, view, start, step=.02):
    """Контур фигуры, положенный на кузов."""
    X = np.array(fig.exterior.coords)[:-1]; L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.r_[X, X[:1]], axis=0), axis=1))]; n = max(12, int(L[-1] / step))
    keep = [i for i in range(len(X)) if (lambda u, v: np.linalg.norm(u) > 1e-9 and np.linalg.norm(v) > 1e-9 and u @ v / np.linalg.norm(u) / np.linalg.norm(v) < .9)(X[i] - X[i - 1], X[(i + 1) % len(X)] - X[i])]
    t = np.unique(np.round(np.r_[np.linspace(0, L[-1], n, endpoint=False), L[:-1][keep]], 5)); Q = np.stack([np.interp(t, L, np.r_[X[:, k], X[:1, k]]) for k in (0, 1)], 1); P, N, ok = r.drop(Q, view, start); return P[ok]


def side(sg): return lambda c: c[:, 2] * sg > .40


# ------------------------------------------------------------------ чертёж
DLO = G.poly([(.40, .888, 1), (.205, .990), (.03, 1.140), (-.10, 1.186), (-.25, 1.201), (-.425, 1.197), (-.70, 1.160), (-.925, 1.083), (-1.05, 1.000), (-1.135, .927, 1), (-.675, .915), (-.225, .905)], 6)       # боковые стёкла
_ws = [(.800, 0), (.780, .18), (.722, .40), (.640, .580), (.545, .700), (.492, .728, 1), (.3625, .672), (.1875, .592), (.080, .540), (.050, .488), (.072, .29), (.085, 0)]
WS = G.poly(_ws + [(p[0], -p[1], *p[2:]) for p in _ws[-2:0:-1]], 6)                                                        # лобовое
_rg = [(-.995, 0), (-1.0, .37), (-1.055, .488), (-1.20, .535), (-1.35, .540), (-1.525, .508), (-1.632, .420), (-1.672, .24), (-1.682, 0)]
RG = G.poly(_rg + [(p[0], -p[1]) for p in _rg[-2:0:-1]], 6)                                                                # заднее
LAMP = G.poly([(2.118, .43), (2.045, .385), (1.94, .405), (1.835, .492), (1.745, .620), (1.692, .748), (1.735, .792), (1.845, .770), (1.96, .690), (2.065, .565)], 6)      # фара сверху
TAIL = G.rounded([(.292, .732), (.735, .738), (.735, .862), (.292, .866)], [.05, .05, .05, .05], 6)                        # блок фонарей сзади
TAILS = [(.686, .799, .054, "red"), (.566, .799, .054, "red"), (.453, .799, .046, "amber"), (.355, .799, .037, "white")]
_door = G.rounded([(.440, .886), (.600, .800), (.655, .690), (.660, .500), (.630, .312), (-.560, .312), (-.632, .400), (-.650, .900)], [.001, .06, .06, .10, .09, .10, .10, .001], 5)
DOOR = unary_union([_door, DLO.buffer(.016).intersection(rect(-.648, .85, .60, 1.4))]).buffer(.002).buffer(-.002)
_hd = [(1.975, 0), (1.968, .20), (1.945, .345), (1.865, .432), (1.76, .575), (1.69, .672), (1.55, .700), (1.25, .706), (.97, .700), (.80, .672), (.705, .610), (.752, .400), (.806, .18), (.826, 0)]
HOOD = G.poly(_hd + [(p[0], -p[1]) for p in _hd[-2:0:-1]], 5)
_tr = [(-.955, 0), (-.962, .40), (-1.03, .530), (-1.20, .585), (-1.45, .600), (-1.75, .585), (-2.02, .560), (-2.40, .540), (-2.40, 0)]
TRUNK = Polygon([(p[0], p[1]) for p in _tr] + [(p[0], -p[1]) for p in _tr[-2:0:-1]])
VENT = G.rounded([(1.505, .455), (1.505, .660), (1.200, .675), (1.200, .455)], .018)
SCOOP = G.poly([(-.705, .640), (-.790, .660), (-.848, .610), (-.856, .520), (-.835, .440), (-.770, .425), (-.710, .440), (-.698, .540)], 5)
MOUTH = G.rounded([(-.405, .505), (.405, .505), (.375, .215), (-.375, .215)], .05, 6)
DUCT = G.rounded([(.480, .500), (.770, .492), (.775, .390), (.715, .300), (.480, .300)], .035, 5)
SLOT = G.rounded([(.505, .212), (.705, .212), (.690, .172), (.505, .172)], .012, 3)


def wheel(lod, sg):
    """Колесо: ось z, лицом наружу (sg — борт). Пятилучевой хромированный диск, шина, тормоз с суппортом."""
    n = {"hd": 56, "md": 36, "ld": 18}[lod]; out = []; w, R = .122, RW
    tread = [(R - .004, -w + .012), (R, -w + .03), (R, -.062), (R - .007, -.060), (R - .007, -.050), (R, -.048), (R, -.006), (R - .007, -.004), (R - .007, .006), (R, .008), (R, .050), (R - .007, .052), (R - .007, .062), (R, .064), (R, w - .03), (R - .004, w - .012)] if lod != "ld" else [(R, -w + .02), (R, w - .02)]
    out.append((G.lathe([(.236, -w + .004), (.262, -w - .004), (.295, -w)] + tread + [(R - .022, w + .001), (.284, w + .006), (.262, w + .005), (.246, w - .002), (.238, w - .008)], n, crease=50 if lod != "ld" else 80), "tire", RUBBER))
    out.append((G.lathe([(.238, w - .010), (.243, w + .001), (.236, w + .004), (.230, w - .004), (.222, .080), (.2175, .030), (.2175, -.090)], n, crease=32), "chrome", ALU))
    if lod == "ld": out.append((G.lathe([(.215, -.02), (0, -.02)], n), "other", BLACK))
    else:
        out.append((G.lathe([(.217, -.080), (.06, -.080)], n), "other", BLACK)); out.append((G.lathe([(.075, -.012), (.168, -.012), (.168, -.040), (.075, -.040)], n), "other", STEEL)); out.append((G.lathe([(0, .002), (.074, .002), (.076, -.03)], n), "other", GREY))
        a = np.linspace(-.55, .55, 9); c = [np.stack([r * np.cos(a + 2.6), r * np.sin(a + 2.6), 0 * a + z], 1) for r, z in ((.112, .016), (.182, .016), (.182, -.055))]; arc = Polygon(np.r_[c[0][:, :2], c[1][::-1, :2]])
        out.append((G.slab(arc, (0, 1, 2), -.05, .018, bevel=.006), "other", (.62, .035, .03)))
    # спицы: сечение — трапеция с фасками, у ступицы шире и глубже
    k = {"hd": 9, "md": 6, "ld": 3}[lod]; r = np.linspace(.040, .222, k); u = (r - r[0]) / (r[-1] - r[0]); z = .052 + .026 * np.sin(u * math.pi * .55); hw = .034 - .009 * u + .006 * u ** 6; d = .026 - .004 * u
    for i in range(5):
        R3 = G.rot(rz=2 * math.pi * i / 5 + math.pi / 2)
        rings = [np.array([[q, -h, zz - dd], [q, -h, zz - .005], [q, -h + .008, zz], [q, h - .008, zz], [q, h, zz - .005], [q, h, zz - dd]]) for q, h, zz, dd in zip(r, hw, z, d)]
        m = G.loft(rings, 42, cap=(False, False)); m = m if (m["N"][:, 2] * (m["P"][:, 2] - .04)).mean() > 0 else G.flip(m); out.append((G.move(m, R=R3), "chrome", ALU))
        if lod == "hd": out.append((G.lathe([(0, .068), (.0075, .068), (.0085, .064), (.0085, .050)], 6, c=(.052 * math.cos(2 * math.pi * (i + .5) / 5 + math.pi / 2), .052 * math.sin(2 * math.pi * (i + .5) / 5 + math.pi / 2), 0)), "chrome", STEEL))
    out.append((G.lathe([(.046, .024), (.070, .048), (.064, .056), (.036, .062), (.034, .074), (.028, .078), (0, .079)], max(12, n // 2), crease=28), "chrome", ALU))
    if lod == "hd": out.append((G.lathe([(.024, .0795), (0, .0805)], 20), "other", BLACK))
    return [(m if sg > 0 else {"P": m["P"] * [-1, 1, -1], "N": m["N"] * [-1, 1, -1], "T": m["T"]}, role, rgb) for m, role, rgb in out]


def wing(car, R):
    """Алюминиевое антикрыло на двух стойках: едет вместе с крышкой багажника."""
    seg = {"hd": 10, "md": 7, "ld": 4}[car.lod]; t = np.linspace(0, 1, seg + 1); th = .5 * .115 * 5 * (.2969 * np.sqrt(t) - .126 * t - .3516 * t**2 + .2843 * t**3 - .1036 * t**4); cam = -.045 * np.sin(math.pi * t ** .8)
    c, X0, Y0 = .275, -1.885, 1.215; up, lo = np.stack([X0 - t * c, Y0 + (cam + th) * c + .055 * t * c * 2.2], 1), np.stack([X0 - t * c, Y0 + (cam - th) * c + .055 * t * c * 2.2], 1); prof = np.r_[up[::-1], lo[1:-1]]
    f = Polygon(prof); car.add(G.slab(f, SIDE, -.705, .705, crease=50), "wing", ALU, 4, tag="wing")
    for sg in (1, -1):
        e = G.rounded([(X0 + .028, Y0 + .045), (X0 - c - .025, Y0 + .085), (X0 - c - .025, Y0 - .055), (X0 + .010, Y0 - .062)], .018, 4); car.add(G.slab(e, SIDE, sg * .705, sg * .713), "wing", ALU, 4, tag="wing")
        st = Polygon([(-1.800, .955), (-1.905, .945), (-2.045, Y0 + .012), (-1.955, Y0 - .004)]); car.add(G.slab(st, SIDE, sg * .412 - .005, sg * .412 + .005), "wing", ALU, 4, tag="wing")
        p, n, _ = R.drop([(-1.852, sg * .412)], TOP, 5); n = n[0]
        if car.lod != "ld": car.add(G.box(p[0] + n * .002, (.130, .012, .044), G.rot(rx=math.atan2(n[2], n[1]), rz=-math.atan2(n[0], n[1]))), "wing", ALU, 4, tag="wing")


def make(path, lod):
    base = shell(path); hd = lod == "hd"; ld = lod == "ld"
    base = G.round_up(base) if not ld else base
    body, nose, low = fascia(base, *{"hd": (72, 16), "md": (48, 12), "ld": (30, 9)}[lod])
    body = G.simplify(body, {"hd": 30000, "md": 13000, "ld": 3800}[lod], {"hd": .0004, "md": .0012, "ld": .0035}[lod])
    R = G.Rays(body, nose); car = Car(lod); car.add(body, "paint", PAINT, tag=""); car.add(nose, "paint", PAINT, panel=4, tag=""); car.add(low, "other", BLACK)
    # днище и всё, что смотрит вниз у земли, — чёрное
    new = []
    for it in car.items:
        m = it["m"]; c, n = G.center(m), G.face_n(m); q = (n[:, 1] < -.65) & (c[:, 1] < .36); new += [{**it, "m": G.pick(m, ~q)}, {**it, "m": G.pick(m, q), "role": "other", "rgb": BLACK}]
    car.items = [i for i in new if len(i["m"]["T"])]
    top = lambda c: c[:, 1] > .70
    # ---- стёкла
    for sg in (1, -1):
        up = lambda c: (c[:, 2] * sg > .3) & (c[:, 1] > .80) & (np.abs(c[:, 2]) < .80 + (c[:, 1] > .9) * .02)
        car.carve(DLO, SIDE, up, role="other", rgb=BLACK, tag="trim")
        g = DLO.buffer(-.013); post = Polygon([(-.610, .85), (-.672, .85), (-.648, 1.3), (-.580, 1.3)]); sail = Polygon([(.262, .80), (.60, .80), (.60, 1.3), (.030, 1.3)]); g = g.difference(post).difference(sail)
        car.carve(g, SIDE, up, only=("other",), role="glass", rgb=BLACK)
    car.carve(WS, TOP, lambda c: (c[:, 1] > .84), role="other", rgb=BLACK, tag="trim")
    car.carve(WS.buffer(-.020), TOP, lambda c: c[:, 1] > .84, only=("other",), role="glass", rgb=BLACK)
    car.carve(RG, TOP, lambda c: c[:, 1] > .84, role="other", rgb=BLACK, tag="trim")
    car.carve(RG.buffer(-.020), TOP, lambda c: c[:, 1] > .84, only=("other",), role="glass", rgb=BLACK)
    # ---- фары: корпус, отражатели, прозрачная крышка (в версии для игры — без неё: там стёкла глухие, и отражатели было бы не видно)
    for sg in (1, -1):
        f = LAMP if sg > 0 else mz(LAMP); lens = car.carve(f, TOP, lambda c: (c[:, 1] > .5) & (c[:, 1] < .9), drop=lod == "md", role="glass", rgb=BLACK, tag="lens"); n = lens["N"].mean(0); n /= np.linalg.norm(n)
        e = edge(R, f, TOP, 5, .03 if hd else .05); w, e1 = rim(e, -n * .045, .012); car.add(w, "other", TRIM); car.add(G.move(lens, -n * .047), "other", BLACK)
        ax = np.array([.90, .36, .22 * sg]); ax /= np.linalg.norm(ax); X = np.cross([0, 1, 0], ax); X /= np.linalg.norm(X); M = np.stack([X, np.cross(ax, X), ax], 1); s = 28 if hd else 16 if not ld else 9
        for x, z, rr in ((1.812, .668, .064), (1.925, .574, .062), (2.030, .474, .046)):
            p, _, _ = R.drop([(x, z * sg)], TOP, 5); at = p[0] - n * .030
            car.add(G.move(G.lathe([(rr * 1.06, -.03), (rr * 1.06, .010), (rr, .014), (rr * .95, .008)], s), at, M), "chrome", ALU)
            car.add(G.move(G.lathe([(rr * .96, .008), (rr * .80, -.012), (rr * .52, -.022), (rr * .50, -.008), (rr * .40, .000), (rr * .22, .005), (0, .007)], s, crease=30), at, M), "head", (.80, .82, .86))
    # ---- задние фонари
    for sg in (1, -1):
        f = TAIL if sg > 0 else mf(TAIL); car.carve(f, FRONT, lambda c: c[:, 0] < -1.6, role="other", rgb=BLACK, tag="trim")
        for z, y, rr, kind in TAILS:
            p, n, _ = R.drop([(z * sg, y)], FRONT, -5); n = n[0]; X = np.cross([0, 1, 0], n); X /= np.linalg.norm(X); M = np.stack([X, np.cross(n, X), n], 1); s = 28 if hd else 18 if not ld else 10; at = p[0] + n * .001
            role, rgb = ("tail", (.50, .012, .012)) if kind == "red" else ("other", (.80, .30, .03)) if kind == "amber" else ("other", (.62, .63, .65))
            car.add(G.move(G.lathe([(rr, -.012), (rr, .003), (rr * .94, .006), (rr * .90, .003)], s), at, M), "other", GREY, tag="lamp"); car.add(G.move(G.lathe([(rr * .91, .002), (rr * .80, .009), (rr * .45, .014), (0, .016)], s, crease=60), at, M), role, rgb, tag="lamp")
    # ---- передний бампер: пасть с интеркулером, боковые воздуховоды с фарами, щели
    def opening(f, view, start, where, vec, lip=.018, deep=1., color=BLACK):
        hole = car.carve(f, view, where, drop=True); e = edge(R, f, view, start, .025 if hd else .045); v = np.array(vec, float); a, e1 = rim(e, v * .16, lip); car.add(a, "paint", PAINT, panel=4 if view == FRONT else None, tag="lip")
        b, _ = rim(e1, v * .84, 0); car.add(b, "other", color); car.add(G.move(hole, v), "other", color); return hole
    fr = lambda c: c[:, 0] > 1.5
    opening(MOUTH, FRONT, 5, fr, (-.17, 0, 0))
    ix = 2.085; car.add(G.box((ix - .03, .355, 0), (.05, .235, .60)), "other", (.10, .105, .11))
    for k in range({"hd": 9, "md": 7, "ld": 4}[lod]): q = {"hd": 9, "md": 7, "ld": 4}[lod]; car.add(G.box((ix, .250 + .21 * k / (q - 1), 0), (.02, .012, .60)), "chrome", ALU)
    for sg in (1, -1): car.add(G.box((ix - .02, .355, sg * .325), (.07, .245, .055)), "chrome", ALU)
    for sg in (1, -1):
        f = DUCT if sg > 0 else mf(DUCT); opening(f, FRONT, 5, fr, (-.10, 0, -.02 * sg)); p, n, _ = R.drop([(.560 * sg, .402)], FRONT, 5); s = 26 if hd else 16 if not ld else 9; M = np.stack([[0, 0, -1], [0, 1, 0], [1, 0, 0]], 1).astype(float); at = p[0] - [.045, 0, 0]
        car.add(G.move(G.lathe([(.060, -.05), (.060, .004), (.054, .010), (.050, .004)], s), at, M), "chrome", ALU); car.add(G.move(G.lathe([(.051, .003), (.040, .008), (0, .012)], s, crease=60), at, M), "head", (.82, .84, .88))
        if not ld:
            f = SLOT if sg > 0 else mf(SLOT); opening(f, FRONT, 5, fr, (-.05, 0, 0), .006)
    # ---- воздухозаборники за дверями и жабры на капоте
    for sg in (1, -1):
        w = side(sg)
        if ld: car.carve(SCOOP, SIDE, w, role="other", rgb=BLACK); car.carve(VENT if sg > 0 else mz(VENT), TOP, top, role="other", rgb=TRIM); continue
        opening(SCOOP, SIDE, 5 * sg, w, (0, 0, -.055 * sg), .010)
        for y in (.485, .535, .585): p, _, _ = R.drop([(-.775, y)], SIDE, 5 * sg); car.add(G.box(p[0] - [0, 0, .030 * sg], (.13, .008, .034), G.rot(rx=.35 * sg)), "other", TRIM)
        f = VENT if sg > 0 else mz(VENT); hole = car.carve(f, TOP, top, drop=True); e = edge(R, f, TOP, 5, .03); a, _ = rim(e, (0, -.035, 0), .004); car.add(a, "other", TRIM, 3); car.add(G.move(hole, (0, -.035, 0)), "other", BLACK, 3)
        for x in np.linspace(1.235, 1.470, 6 if hd else 5): p, n, _ = R.drop([(x, .558 * sg)], TOP, 5); car.add(G.box(p[0] - [0, .010, 0], (.050, .005, .196), G.rot(rx=math.atan2(n[0][2], n[0][1]), rz=.42)), "other", TRIM, 3)
    # ---- зеркала: стекло
    for sg in (1, -1): car.carve(affinity.scale(Point(.878 * sg, .944).buffer(1, 12), .066, .032), FRONT, lambda c: (c[:, 0] > .2) & (c[:, 0] < .315) & (np.abs(c[:, 2]) > .79) & (c[:, 1] > .89), role="chrome", rgb=ALU, tag="mirror")
    # ---- колёсные арки: кромка внутрь и тёмный короб
    for A, W in ((ARCH_F, WF), (ARCH_R, WR)):
        wa, wb, wy = (.3886, .3836, .300) if W is WF else (.3926, .3926, .305); th = np.linspace(0, math.pi, 49); low = np.linspace(.125 if W is WF else .20, wy, 7)[:-1]
        X = np.concatenate([np.c_[0 * low + W[0] + wa, low], np.c_[W[0] + wa * np.cos(th), wy + wb * np.sin(th)], np.c_[0 * low + W[0] - wa, low[::-1]]])
        for sg in (1, -1):
            P, N, ok = R.drop(X, SIDE, 5 * sg); P = P[ok & (np.abs(P[:, 2]) > .6)]; Q = P - [0, 0, .035 * sg]; m = G.bridge(P, Q, 60, closed=False); m = m if (m["N"] * ([W[0], W[1], 0] - m["P"]) * [1, 1, 0]).sum(1).mean() > 0 else G.flip(m); car.add(m, "paint", PAINT, tag="lip")
            c = np.array([W[0], W[1]]); q = P[:, :2] + (P[:, :2] - c) / np.linalg.norm(P[:, :2] - c, axis=1, keepdims=True) * .012; a, b = np.c_[q, P[:, 2] - .030 * sg], np.c_[q, 0 * q[:, 0] + .47 * sg]
            m = G.bridge(a, b, 60, closed=False); m = m if (m["N"] * ([W[0], W[1], 0] - m["P"]) * [1, 1, 0]).sum(1).mean() > 0 else G.flip(m); car.add(m, "other", BLACK); f = Polygon(np.r_[q, [[q[-1, 0], .16], [q[0, 0], .16]]]).buffer(0); p2, t = G.tri2d(f); m = G.mesh(np.c_[p2, 0 * p2[:, 0] + .47 * sg], t); m = m if m["N"][0, 2] * sg > 0 else G.flip(m); car.add(m, "other", BLACK)
            for m, role, rgb in wheel(lod, sg): car.add(G.move(m, (W[0], W[1], sg * (.800 if W is WF else .795))), role, rgb, tag="wheel")
    wing(car, R)
    # ---- номер сзади, выхлоп, нижняя накладка
    f = G.rounded([(-.300, .628), (.300, .628), (.275, .470), (-.275, .470)], .02); bk = lambda c: c[:, 0] < -1.9
    if ld: car.carve(f, FRONT, bk, role="other", rgb=BLACK)
    else:
        hole = car.carve(f, FRONT, bk, drop=True); e = edge(R, f, FRONT, -5, .03); a, e1 = rim(e, (.022, 0, 0), .008); car.add(a, "paint", PAINT, tag="lip"); car.add(G.move(hole, (.022, 0, 0)), "other", BLACK)
    v = G.rounded([(-.62, .30), (.62, .30), (.56, .415), (-.56, .415)], .02); car.carve(v, FRONT, bk, role="other", rgb=BLACK, tag="trim")
    if not ld:
        for z in (-.36, -.18, 0, .18): car.add(G.box((-2.165, .315, z), (.16, .10, .010)), "other", TRIM)
    s = 28 if hd else 16 if not ld else 9; car.add(G.lathe([(.048, .02), (.048, -.30), (.0525, -.302), (.056, -.296), (.056, .02)], s, axis=0, c=(-1.985, .300, .47)), "chrome", ALU); car.add(G.lathe([(.049, -.18), (0, -.18)], s, axis=0, c=(-1.985, .300, .47)), "other", BLACK)
    prune(car); details(car, R)
    return car, R


def prune(car):
    """Внутри исходной сетки остались чужие стенки (бывшие ниши колёс и бампера): что не видно ни с одной стороны — выбрасываем."""
    r = G.Rays(*[i["m"] for i in car.items]); g = np.random.default_rng(4); D = g.normal(size=(140, 3)); D /= np.linalg.norm(D, axis=1, keepdims=True); D = D[D[:, 1] > -.35]
    for i in car.items:
        if i["role"] != "paint" or i["tag"]: continue
        c, n = G.center(i["m"]), G.face_n(i["m"]); seen = np.zeros(len(c), bool)
        for d in D:
            k = np.nonzero(~seen & (n @ d > .03))[0]
            if len(k): seen[k] = r.hit(c[k] + n[k] * 1e-3, d)[1] < 0
        m = G.pick(i["m"], seen); i["m"] = biggest(m) if i["panel"] is None else m                         # клочья, до которых луч дотянулся через арку, — тоже прочь


# ------------------------------------------------------------------ наклейки: свой рисунок, на настоящие ливреи не похож
LIME, WHITE, INK, VIOLET = (.60, .90, .10), (.93, .93, .92), (.025, .022, .035), (.20, .10, .52)
_spear = [(1.06, .742), (.86, .754), (.55, .752), (.20, .742), (-.15, .734), (-.42, .738), (-.655, .768), (-.560, .716), (-.665, .694), (-.500, .660), (-.655, .618), (-.440, .606), (-.560, .560), (-.250, .556),
          (.10, .560), (.42, .585), (.70, .640), (.90, .700)]


def stickers(sg, lod):
    """Наклейки борта в координатах машины (x, y): [(фигура, цвет)], следующие — поверх предыдущих. sg — борт: надписи читаются с обеих сторон."""
    spear = Polygon(G.smooth_loop([p if 1 <= i <= 5 or i > 13 else p + (1,) for i, p in enumerate(_spear)], 5)).buffer(0); out = []
    under = affinity.translate(affinity.scale(spear, 1.02, 1.06, origin=(.2, .64)), -.028, -.030)
    out.append((under, VIOLET))
    if lod != "ld": out.append((spear.buffer(.006, join_style="mitre"), INK))
    out.append((spear, LIME))
    put = lambda f, x, y: affinity.translate(affinity.scale(f, sg, 1, origin=(0, 0)), x, y)                    # x, y — начало надписи; на левом борту она идёт к корме
    big, small = G.text("10", .118, slant=.05, tol=.0015), G.text("СЕКУНД", .064, slant=.05, tol=.0015)
    w1, w2 = big.bounds[2], small.bounds[2]; x0 = .10 - sg * (w1 + .03 + w2) / 2; y0 = .603
    if lod != "ld": out.append((put(unary_union([big.buffer(.010, join_style="mitre", mitre_limit=2), affinity.translate(small, w1 + .030, 0).buffer(.008, join_style="mitre", mitre_limit=2)]), x0, y0), INK))
    out.append((put(big, x0, y0), WHITE)); out.append((put(affinity.translate(small, w1 + .030, 0), x0, y0), WHITE))
    if lod == "ld": return out
    # секундомер у передней арки
    c = Point(.785, .703); r = .034
    out.append((unary_union([c.buffer(r, 14), rect(c.x - .007, c.y + r - .004, c.x + .007, c.y + r + .014), rect(c.x - .014, c.y + r + .010, c.x + .014, c.y + r + .018), affinity.rotate(rect(c.x - .006, c.y + r - .002, c.x + .006, c.y + r + .010), -42, origin=c)]), INK))
    out.append((c.buffer(r - .009, 12), WHITE)); out.append((unary_union([Polygon([(c.x, c.y), (c.x, c.y + r - .010), *[(c.x + sg * (r - .010) * math.sin(q), c.y + (r - .010) * math.cos(q)) for q in np.linspace(0, 1.05, 6)]])]), (.86, .10, .05)))
    line = G.text("НЕ БИТ · НЕ КРАШЕН · 1 ХОЗЯИН", .034, spacing=.06, tol=.0012); w = line.bounds[2]; out.append((put(line, .02 - sg * w / 2, .452), WHITE))
    t = G.text("ПЕРЕКУП", .036, spacing=.04, tol=.0012); w = t.bounds[2]; out.append((put(t, -1.655 - sg * w / 2, .765), INK))
    return out


def ring(f, w=.0034): return f.buffer(w).difference(f.buffer(-w))


def details(car, R):
    """Зазоры, ручки, наклейки, дворники; потом — кто с какой дверью едет и номера панелей."""
    lod = car.lod; hd = lod == "hd"; ld = lod == "ld"; w = .0034 if hd else .0042
    for sg in (1, -1):
        where = side(sg)
        for f, rgb in stickers(sg, lod): car.carve(f, SIDE, lambda c: where(c) & (c[:, 1] < .90), only=("paint", "vinyl"), role="vinyl", rgb=rgb)
    # надпись на лобовом: читается спереди
    if not ld:
        band = WS.buffer(-.012).intersection(rect(.040, -.60, .178, .60)); t = G.text("ПЕРЕКУП", .062, spacing=.10, tol=.0012); b = t.bounds; t = affinity.affine_transform(t, [0, -1.22, -1, 0, .160, (b[2] + b[0]) / 2])
        up = lambda c: c[:, 1] > .84
        car.carve(band, TOP, up, only=("glass", "other"), role="vinyl", rgb=INK, tag="band", panel=20); car.carve(t, TOP, up, only=("vinyl",), role="vinyl", rgb=LIME, tag="band")
        for sg in (1, -1):                                       # ручки дверей
            f = G.rounded([(-.560, .790), (-.420, .796), (-.420, .838), (-.560, .832)], .018, 4); car.carve(f, SIDE, side(sg), only=("paint", "vinyl"), role="other", rgb=BLACK)
            car.carve(G.rounded([(-.553, .806), (-.427, .811), (-.427, .832), (-.553, .827)], .009, 3), SIDE, side(sg), only=("other",), role="paint", rgb=PAINT)
        # зазоры
        for sg in (1, -1):
            car.carve(ring(DOOR, w), SIDE, side(sg), only=("paint", "vinyl"), role="other", rgb=BLACK)
            car.carve(LineString([(1.560, .5615), (1.70, .5615), (1.90, .5615)]).buffer(w * .8, cap_style="flat"), SIDE, side(sg), only=("paint",), role="other", rgb=BLACK)
            car.carve(LineString([(-1.60, .640), (-1.86, .690), (-2.02, .704), (-2.60, .708)]).buffer(w, cap_style="flat"), SIDE, lambda c: (c[:, 2] * sg > .60) & (c[:, 0] < -1.5), only=("paint",), role="other", rgb=BLACK)
        car.carve(LineString([(-.70, .708), (.70, .708)]).buffer(w, cap_style="flat"), FRONT, lambda c: (c[:, 0] < -1.9) & (np.abs(c[:, 2]) < .66), only=("paint",), role="other", rgb=BLACK)
        car.carve(ring(HOOD, w), TOP, lambda c: c[:, 1] > .70, only=("paint",), role="other", rgb=BLACK)
        car.carve(ring(TRUNK, w), TOP, lambda c: c[:, 1] > .893, only=("paint",), role="other", rgb=BLACK)
        car.carve(LineString([(-.553, .893), (.553, .893)]).buffer(w, cap_style="flat"), FRONT, lambda c: (c[:, 0] < -1.9) & (c[:, 1] > .85), only=("paint",), role="other", rgb=BLACK)
        car.carve(ring(G.rounded([(-1.20, .745), (-1.335, .745), (-1.335, .860), (-1.20, .860)], .030, 5), w * .8), SIDE, side(-1), only=("paint",), role="other", rgb=BLACK)      # лючок бака
        # дворники лежат внизу лобового
        for z0, z1 in ((-.60, -.03), (-.02, .52)):
            q = np.linspace(0, 1, 9)[:, None]; uv = np.c_[np.interp(z0 + (z1 - z0) * q[:, 0], [-.7, -.4, 0, .4, .7], [.560, .705, .772, .705, .560]) - .030, z0 + (z1 - z0) * q[:, 0]]; P, N, ok = R.drop(uv, TOP, 5)
            car.add(G.loft([np.array([p + n * .004 + [.006, 0, 0], p + n * .016 + [.002, 0, 0], p + n * .016 - [.002, 0, 0], p + n * .004 - [.006, 0, 0]]) for p, n in zip(P, N)], 20), "other", BLACK, tag="wiper")
        # эмблема на носу — простой хромированный овал
        p, n, _ = R.drop([(2.10, 0)], TOP, 5); n = n[0]; X = np.array([0, 0, 1.]); M = np.stack([X, np.cross(n, X), n], 1); el = Point(0, 0).buffer(1, 12); f = affinity.scale(el, .036, .024).difference(affinity.scale(el, .028, .016))
        car.add(G.move(G.slab(f, (0, 1, 2), -.002, .004), p[0], M), "badge", ALU, tag="badge")
    # ---- двери, капот, багажник
    for sg, k, q in ((-1, 1, 8), (1, 2, 9)):
        z = side(sg); car.carve(rect(.78, .86, 1.2, 1.1) if sg > 0 else rect(-1.2, .86, -.78, 1.1), FRONT, lambda c: (c[:, 0] > .1) & (c[:, 0] < .5), only=SKIN, grp=k, panel=32, tag="mirror")
        for it in car.items:
            if it["tag"] == "mirror" and it["grp"] == 0: it["grp"] = k
        new = []
        for it in car.items:
            if it["role"] not in SKIN or it["tag"] not in ("", "trim", "band") or it["grp"]: new.append(it); continue
            c = G.center(it["m"]); a, b = G.cut(it["m"], DOOR, SIDE, z(c) & (c[:, 1] > .25) & (np.abs(c[:, 2]) > .52))
            if len(a["T"]): new.append({**it, "m": a, "grp": k, "panel": q})
            if len(b["T"]): new.append({**it, "m": b})
        car.items = new
    new = []
    for it in car.items:
        if it["role"] not in SKIN or it["tag"] not in ("", "trim", "band") or it["grp"]: new.append(it); continue
        c = G.center(it["m"]); a, b = G.cut(it["m"], HOOD, TOP, (c[:, 1] > .70) & (c[:, 0] > .5))
        if len(a["T"]): new.append({**it, "m": a, "grp": 3, "panel": 1})
        c = G.center(b); a, b = G.cut(b, TRUNK, TOP, (c[:, 1] > .80) & (c[:, 0] < -.9)); a, d = G.cut(a, rect(-3, .893, 0, 2), SIDE)
        if len(a["T"]): new.append({**it, "m": a, "grp": 4, "panel": 3})
        b = G.join(b, d)
        if len(b["T"]): new.append({**it, "m": G.weld(b)})
    car.items = new
    # ---- толщина дверей, капота и крышки: видна, когда они открыты
    if not ld:
        st = .03 if hd else .05
        for sg, k, q in ((-1, 1, 8), (1, 2, 9)):
            e = edge(R, _door.buffer(-w), SIDE, 5 * sg, st); m = G.bridge(e, np.c_[e[:, :2], 0 * e[:, 0] + .735 * sg], 40); c = np.r_[e[:, :2].mean(0), 0]; m = m if ((m["P"] - c) * m["N"] * [1, 1, 0]).sum(1).mean() > 0 else G.flip(m); car.add(m, "paint", PAINT, k, q, tag="lip")
        for f, k, q, dy in ((HOOD, 3, 1, .030), (TRUNK.intersection(rect(-2.02, -1, 0, 1)), 4, 3, .035)):
            e = edge(R, f.buffer(-w), TOP, 5, st); m = G.bridge(e, e - [0, dy, 0], 40); c = e.mean(0); m = m if ((m["P"] - c) * m["N"] * [1, 0, 1]).sum(1).mean() > 0 else G.flip(m); car.add(m, "paint", PAINT, k, q, tag="lip")
    # ---- номера остальных панелей: 2 крыша, 4–5 бамперы, 6–7 передние крылья, 12–13 задние, 27 пороги
    def split(fig, view, pid, where=None):
        new = []
        for it in car.items:
            if it["role"] not in ("paint", "vinyl") or it["panel"] is not None: new.append(it); continue
            c = G.center(it["m"]); a, b = G.cut(it["m"], fig, view, where(c) if where else None)
            if len(a["T"]): new.append({**it, "m": a, "panel": pid})
            if len(b["T"]): new.append({**it, "m": b})
        car.items = new
    split(Polygon([(-1.56, .632), (-1.86, .690), (-2.02, .704), (-2.6, .708), (-2.6, 0), (-1.56, 0)]), SIDE, 5)
    split(Polygon([(1.560, 0), (3, 0), (3, .5615), (1.560, .5615)]), SIDE, 4); split(Polygon([(1.93, -.40), (3, -1), (3, 1), (1.93, .40)]), TOP, 4)
    split(Polygon([(.86, .885), (-1.20, .905), (-1.90, 1.6), (.86, 1.6)]), SIDE, 2); split(rect(-.90, 0, .925, .312), SIDE, 27)
    for z, a, b in ((-1, 6, 12), (1, 7, 13)): split(rect(0, -3, 3, 0) if z < 0 else rect(0, 0, 3, 3), TOP, a); split(rect(-3, -3, 0, 0) if z < 0 else rect(-3, 0, 0, 3), TOP, b)


# ------------------------------------------------------------------ салон, мотор, свет и запись
def inside(car, R):
    """Салон и рядная «шестёрка» — из набора build_model, вписанные в пропорции этого кузова."""
    import build_model as B
    fit = lambda p: {"P": p["pos"] * [1, KY, KZ] + [0, DY, 0], "N": (lambda n: n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9))(p["nrm"] / [1, KY, KZ]), "T": np.asarray(p["tri"], np.int64)}
    soft, torus = B._soft, B._torus; k = {"hd": 12, "md": 8, "ld": 4}[car.lod]                               # в лёгких версиях подушки и руль проще
    B._soft = lambda c, size, R=None, n=5.0, seg=12: soft(c, size, R, n, k); B._torus = lambda c, R0, r, M, seg=40, segr=10: torus(c, R0, r, M, *{"hd": (40, 10), "md": (28, 7), "ld": (14, 4)}[car.lod])
    try: cabin = B.make_interior(CABIN)
    finally: B._soft, B._torus = soft, torus
    for p in cabin:
        d = p["info"]["node"][9:] if p["info"]["node"].startswith("interior_door") else ""; m = fit(p); m = G.move(m, (0, 0, .070 if d.endswith("r") else -.070)) if d else m                 # обивка — вплотную к двери
        car.add(m, p["role"], tuple(p["info"]["base"][:3]), KEYS.index(d) + 1 if d else 0, tag="in")
    hood = [i["m"] for i in car.items if i["grp"] == 3]
    if car.lod == "ld" or not hood: return
    r = G.Rays(*hood); q = np.stack(np.meshgrid(np.arange(.80, 2.02, .02), np.arange(-.66, .67, .02), indexing="ij"), -1); P, _, ok = r.drop(q.reshape(-1, 2), TOP, 5); H = np.where(ok, P[:, 1], np.nan).reshape(q.shape[:2])
    from scipy.ndimage import distance_transform_edt, minimum_filter
    H = H[tuple(distance_transform_edt(np.isnan(H), return_distances=False, return_indices=True))]; H = minimum_filter(H, 5) - .030
    lid = lambda x, z: (H[np.clip(np.round((x - .80) / .02).astype(int), 0, H.shape[0] - 1), np.clip(np.round((z * KZ + .66) / .02).astype(int), 0, H.shape[1] - 1)] - DY) / KY
    for p in B.make_engine(MOTOR, lid): car.add(fit(p), p["role"], tuple(p["info"]["base"][:3]), tag="in")


CABIN = {"x": [-1.2, .6], "y": .2, "w": .70, "z": -.37, "steer": [.40, .78, -.37, .5, .18], "rear": "2+2", "belt": .96, "doors": {"door_fl": [-.56, .54], "door_fr": [-.56, .54]}, "trunk": [-2.0, -1.25, .6],
         "color": [.20, .20, .21], "seat": [.26, .25, .24], "dash": [.17, .17, .18]}
MOTOR = {"x": [.88, 1.92], "y": .2, "w": 1.1, "kind": "i6"}
SHADE = {"paint": (.50, .50), "vinyl": (.50, .50), "other": (.40, .60), "tire": (.45, .55), "interior": (.35, .65), "chrome": (.62, .38), "badge": (.7, .3), "wing": (.62, .38)}             # сколько света остаётся в самой глубокой тени


def light(car):
    """Мягкие тени в щелях, арках и под бамперами — в цвет вершин: шейдеры игры теней не считают."""
    solid = [i["m"] for i in car.items if i["role"] != "glass"]; g = 12.; floor = G.mesh([[-g, 0, -g], [g, 0, -g], [g, 0, g], [-g, 0, g]], [[0, 2, 1], [0, 3, 2]]); r = G.Rays(floor, *solid); n = {"hd": 96, "md": 72, "ld": 48}[car.lod]
    for i in car.items:
        c = np.tile(np.array(i["rgb"], float), (len(i["m"]["P"]), 1)); k = SHADE.get(i["role"])
        if k: c *= (k[0] + k[1] * np.clip(G.occlusion(i["m"]["P"], i["m"]["N"], r, n, .8) * 1.25, 0, 1))[:, None]
        i["col"] = c


def export(car, R, out):
    """Запись в формат игры: те же номера материалов, что у остальных машин; наклейка — 128 + номер панели."""
    import build_model as B
    lod = car.lod; G_ = {}; ld = lod == "ld"
    for i in car.items:
        role = i["role"]; rid = (i["panel"] or 32) if role == "paint" else 128 + (i["panel"] or 32) if role == "vinyl" else B.ROLE_ID[role]
        g = G_.setdefault((rid, 0 if ld else i["grp"]), {"pos": [], "nrm": [], "col": [], "tri": [], "n": 0, "role": role, "rid": rid, "tex": None, "grp": 0 if ld else i["grp"]})
        m = i["m"]; g["pos"].append(m["P"]); g["nrm"].append(m["N"]); g["col"].append(i["col"]); g["tri"].append(m["T"] + g["n"]); g["n"] += len(m["P"])
    gs = [B.dedupe({**g, "pos": np.concatenate(g["pos"]), "nrm": np.concatenate(g["nrm"]), "col": np.concatenate(g["col"]), "uv": np.zeros((g["n"], 2)), "tri": np.concatenate(g["tri"])}) for g in G_.values()]
    B.WHEELS_CFG["wheels"] = [[WF[0], WF[1], -.80, RW], [WF[0], WF[1], .80, RW], [WR[0], WR[1], -.795, RW], [WR[0], WR[1], .795, RW]]; meta = B.meta_for(gs)
    if not ld:
        meta["hinges"] = [B.hinge_of(k, np.concatenate([g["pos"][g["tri"]].reshape(-1, 3) for g in gs if g["grp"] == n + 1 and g["rid"] != 32 and g["rid"] != 40])) for n, k in enumerate(KEYS)]; meta["parts"] = B.panel_boxes([g for g in gs if g["rid"] < 32])
        p, _, _ = R.drop([(0, .55)], FRONT, -5); f, _, _ = R.drop([(0, .20)], FRONT, 5)
        meta.update(arch=[round(RW + .06, 3)] * 2, heads=[[1.93, .665, -.575], [1.93, .665, .575]], tails=[[-2.12, .80, -.60], [-2.12, .80, .60]], seat=[-.15, .962, -.332], steer=[.40, .706, -.332, .5, .17],
                    plates=[[round(float(f[0, 0]) + .012, 3), .262, 0.0, 1], [round(float(p[0, 0]) + .014, 3), .55, 0.0, -1]])
    pr = B.paint_ref(gs)
    if pr: meta["paintRef"] = pr
    name = os.path.join(out, "supra" + {"hd": "", "md": "_md", "ld": "_ld"}[lod] + ".bin"); size = B.write_bin(name, gs, meta); print(f"  {os.path.basename(name)}: {sum(len(g['tri']) for g in gs):,} тр., {size / 1e6:.2f} МБ, paintRef {pr}".replace(",", " "))


SHOW = {"paint": None, "glass": (.03, .04, .05), "other": None, "chrome": (.75, .76, .78), "head": (.9, .92, .95), "tail": (.6, .02, .02), "tire": (.05, .05, .05), "vinyl": None, "interior": None, "badge": (.75, .76, .78), "wing": (.75, .76, .78)}


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description=__doc__); ap.add_argument("src"); ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "app", "static", "models", "legends")); ap.add_argument("--lod", default="hd,md,ld"); ap.add_argument("--npz", help="сохранить для просмотра")
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)
    for lod in a.lod.split(","):
        car, R = make(a.src, lod); inside(car, R); light(car); export(car, R, os.path.normpath(a.out))
        if a.npz:
            C = np.concatenate([np.tile(SHOW[i["role"]], (len(i["m"]["P"]), 1)) if SHOW[i["role"]] else i["col"] for i in car.items])
            np.savez(a.npz.replace("*", lod), C=C, R=np.concatenate([np.full(len(i["m"]["T"]), i["role"]) for i in car.items]), **G.join(*[i["m"] for i in car.items]))
