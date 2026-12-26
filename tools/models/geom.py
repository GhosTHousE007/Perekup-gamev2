#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Инструменты для ручной доводки 3D-моделей: вырезать по контуру, залатать гладкой заплаткой, выдавить, обточить, спроецировать надпись.
Сетка — словарь {"P": точки, "N": нормали, "T": треугольники}. Ось x — вперёд, y — вверх, z — вправо, метры. Нужны numpy, scipy, shapely."""
import math

import numpy as np
import shapely
import shapely.affinity
import shapely.ops
from scipy.interpolate import RBFInterpolator
from scipy.spatial import Delaunay
from shapely.geometry import Point, Polygon

# виды: какие две координаты видны (u, v) и какая — глубина
SIDE, FRONT, TOP = (0, 1, 2), (2, 1, 0), (0, 2, 1)


def mesh(P, T, N=None):
    P, T = np.asarray(P, float).reshape(-1, 3), np.asarray(T, np.int64).reshape(-1, 3)
    return {"P": P, "T": T, "N": np.asarray(N, float).reshape(-1, 3) if N is not None else normals(P, T)}


def normals(P, T):
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    N = np.zeros_like(P)
    for k in range(3):
        np.add.at(N, T[:, k], f)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-20)


def join(*ms):
    ms = [m for m in ms if m is not None and len(m["T"])]
    if not ms:
        return mesh(np.zeros((0, 3)), np.zeros((0, 3)), np.zeros((0, 3)))
    o, T = 0, []
    for m in ms:
        T.append(m["T"] + o); o += len(m["P"])
    return {"P": np.concatenate([m["P"] for m in ms]), "N": np.concatenate([m["N"] for m in ms]), "T": np.concatenate(T)}


def pick(m, mask):
    """Только эти треугольники, лишние вершины — прочь."""
    T = m["T"][mask]
    if not len(T):
        return mesh(np.zeros((0, 3)), np.zeros((0, 3)), np.zeros((0, 3)))
    u, inv = np.unique(T.reshape(-1), return_inverse=True)
    return {"P": m["P"][u], "N": m["N"][u], "T": inv.reshape(-1, 3)}


def weld(m, eps=1e-6, ang=.02):
    """Одинаковые точки с одинаковыми нормалями — одна вершина; вырожденные треугольники — прочь."""
    k = np.concatenate([np.round(m["P"] / eps), np.round(m["N"] / ang)], 1).astype(np.int64)
    _, f, inv = np.unique(k, axis=0, return_index=True, return_inverse=True)
    T = inv.reshape(-1)[m["T"]]
    P = m["P"][f]
    ok = (T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])
    T = T[ok]
    a = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1)
    return pick({"P": P, "N": m["N"][f], "T": T}, a > 1e-10)


def center(m):
    return m["P"][m["T"]].mean(1)


def face_n(m):
    P, T = m["P"], m["T"]
    n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-20)


def mirror(m):
    """Вторая половина машины: z → −z."""
    return {"P": m["P"] * [1, 1, -1], "N": m["N"] * [1, 1, -1], "T": m["T"][:, ::-1]}


def flip(m):
    return {"P": m["P"], "N": -m["N"], "T": m["T"][:, ::-1]}


def move(m, d=(0, 0, 0), R=None, s=None):
    P, N, T = m["P"], m["N"], m["T"]
    if s is not None:
        s = np.array(s, float) * np.ones(3)
        P = P * s; N = N / s; N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        if np.prod(s) < 0:
            T = T[:, ::-1]
    if R is not None:
        P, N = P @ np.asarray(R).T, N @ np.asarray(R).T
    return {"P": P + np.array(d, float), "N": N, "T": T}


def rot(rx=0., ry=0., rz=0.):
    c, s = math.cos, math.sin
    X = np.array([[1, 0, 0], [0, c(rx), -s(rx)], [0, s(rx), c(rx)]]); Y = np.array([[c(ry), 0, s(ry)], [0, 1, 0], [-s(ry), 0, c(ry)]])
    Z = np.array([[c(rz), -s(rz), 0], [s(rz), c(rz), 0], [0, 0, 1]])
    return Z @ Y @ X


# ------------------------------------------------------------------ контуры
def smooth_loop(pts, n=12, tension=.5, closed=True):
    """Гладкая кривая через точки (Катмулл — Ром). Точка с третьим числом 1 — острый угол."""
    q = [tuple(p) for p in pts]; c = [len(p) > 2 and p[2] for p in q]; X = np.array([p[:2] for p in q], float); k = len(X); out = []
    for i in range(k if closed else k - 1):
        p0, p1, p2, p3 = X[(i - 1) % k], X[i], X[(i + 1) % k], X[(i + 2) % k]
        if not closed and i == 0: p0 = p1
        if not closed and i == k - 2: p3 = p2
        m1 = (p2 - p0) * tension; m2 = (p3 - p1) * tension; L = np.linalg.norm(p2 - p1)
        if c[i]: m1 = (p2 - p1)
        if c[(i + 1) % k]: m2 = (p2 - p1)
        for m in (m1, m2):                                       # длинный сосед не должен закручивать петлю
            l = np.linalg.norm(m)
            if l > 1.6 * L: m *= 1.6 * L / l
        t = np.linspace(0, 1, n, endpoint=False)[:, None]
        out.append((2 * t**3 - 3 * t**2 + 1) * p1 + (t**3 - 2 * t**2 + t) * m1 + (-2 * t**3 + 3 * t**2) * p2 + (t**3 - t**2) * m2)
    if not closed: out.append(X[-1:])
    return np.concatenate(out)


def poly(pts, n=8, **k):
    p = Polygon(smooth_loop(pts, n, **k))
    return p if p.is_valid else p.buffer(0)


def rounded(pts, r, seg=6):
    """Многоугольник со скруглёнными углами: r — радиус (число или список)."""
    p = Polygon(pts)
    return p.buffer(-r, join_style="mitre").buffer(r, quad_segs=seg) if not hasattr(r, "__len__") else _corner(pts, r, seg)


def _corner(pts, r, seg):
    X = np.array(pts, float); n = len(X); out = []
    for i in range(n):
        a, b, c = X[i - 1], X[i], X[(i + 1) % n]; u, v = a - b, c - b; lu, lv = np.linalg.norm(u), np.linalg.norm(v); u, v = u / lu, v / lv
        w = math.acos(np.clip(u @ v, -1, 1)); d = min(r[i] / math.tan(w / 2), lu * .48, lv * .48)
        if d < 1e-4: out.append(b[None]); continue
        t = np.linspace(0, 1, seg + 1)[:, None]; p, q = b + u * d, b + v * d
        out.append((1 - t)**2 * p + 2 * t * (1 - t) * b + t**2 * q)
    return Polygon(np.concatenate(out))


def polys(g):
    if g.is_empty: return []
    if isinstance(g, Polygon): return [g] if g.area > 1e-10 else []
    return [q for p in getattr(g, "geoms", []) for q in polys(p)]


def tri2d(g):
    """Треугольники плоской фигуры (с дырами): точки и номера."""
    P, T = [], []
    for p in polys(g):
        for t in shapely.constrained_delaunay_triangles(p).geoms:
            c = np.array(t.exterior.coords)[:3]
            if abs((c[1, 0] - c[0, 0]) * (c[2, 1] - c[0, 1]) - (c[1, 1] - c[0, 1]) * (c[2, 0] - c[0, 0])) < 1e-12: continue
            if (c[1, 0] - c[0, 0]) * (c[2, 1] - c[0, 1]) - (c[1, 1] - c[0, 1]) * (c[2, 0] - c[0, 0]) < 0: c = c[::-1]
            T.append([len(P), len(P) + 1, len(P) + 2]); P += list(c)
    return np.array(P).reshape(-1, 2), np.array(T, np.int64).reshape(-1, 3)


# ------------------------------------------------------------------ разрезание по контуру
def cut(m, fig, view, sel=None):
    """Режет выбранные треугольники (sel — маска) точно по контуру fig (в проекции view). → (внутри, снаружи)."""
    P, N, T = m["P"], m["N"], m["T"]
    u, v = view[0], view[1]; Q = P[:, [u, v]]; sel = np.ones(len(T), bool) if sel is None else np.asarray(sel).copy()
    b = fig.bounds; lo, hi = Q[T].min(1), Q[T].max(1)
    sel &= (hi[:, 0] > b[0]) & (lo[:, 0] < b[2]) & (hi[:, 1] > b[1]) & (lo[:, 1] < b[3])
    idx = np.nonzero(sel)[0]
    if not len(idx): return pick(m, np.zeros(len(T), bool)), m
    c = Q[T[idx]]; ring = np.concatenate([c, c[:, :1]], 1); g = shapely.polygons(ring); shapely.prepare(fig)
    ok = np.abs((c[:, 1, 0] - c[:, 0, 0]) * (c[:, 2, 1] - c[:, 0, 1]) - (c[:, 1, 1] - c[:, 0, 1]) * (c[:, 2, 0] - c[:, 0, 0])) > 1e-11
    ins = np.zeros(len(idx), bool); crs = np.zeros(len(idx), bool)
    ins[ok] = shapely.covers(fig, g[ok]); crs[ok] = ~ins[ok] & shapely.intersects(fig, g[ok])
    e = np.nonzero(~ok)[0]
    if len(e): ins[e] = shapely.contains_xy(fig, c[e].mean(1)[:, 0], c[e].mean(1)[:, 1])                   # грань видна ребром — целиком туда, где её середина
    new = {True: [[], [], []], False: [[], [], []]}
    for k in np.nonzero(crs)[0]:
        t = T[idx[k]]; a, d1, d2 = c[k, 0], c[k, 1] - c[k, 0], c[k, 2] - c[k, 0]; det = d1[0] * d2[1] - d1[1] * d2[0]
        for inside, part in ((True, g[k].intersection(fig)), (False, g[k].difference(fig))):
            p2, t2 = tri2d(part)
            if not len(t2): continue
            w = p2 - a; s = (w[:, 0] * d2[1] - w[:, 1] * d2[0]) / det; r = (d1[0] * w[:, 1] - d1[1] * w[:, 0]) / det; B = np.stack([1 - s - r, s, r], 1)
            p3 = B @ P[t]; n3 = B @ N[t]; n3 /= np.maximum(np.linalg.norm(n3, axis=1, keepdims=True), 1e-12)
            o = new[inside]; base = sum(len(x) for x in o[0]); o[0].append(p3); o[1].append(n3); o[2].append((t2 if det > 0 else t2[:, ::-1]) + base)
    full = np.zeros(len(T), bool); full[idx[ins]] = True; gone = full.copy(); gone[idx[crs]] = True
    mk = lambda o: {"P": np.concatenate(o[0]), "N": np.concatenate(o[1]), "T": np.concatenate(o[2])} if o[0] else None
    return weld(join(pick(m, full), mk(new[True]))), weld(join(pick(m, ~gone), mk(new[False])))


def half(m, axis, c, keep=1):
    """По одну сторону плоскости: axis — номер координаты, c — где, keep — 1 больше, −1 меньше."""
    view = {0: SIDE, 1: SIDE, 2: TOP}[axis]; k = view.index(axis); big = 50
    r = [[-big, big], [-big, big]]; r[k] = [c, big] if keep > 0 else [-big, c]
    return cut(m, shapely.box(r[0][0], r[1][0], r[0][1], r[1][1]), view)[0]


# ------------------------------------------------------------------ гладкая заплатка
def triangles(A):
    """Делоне без потерь: Qhull на ровных сетках теряет клетки — тогда чуть сдвигаем точки."""
    hull = shapely.MultiPoint(A).convex_hull.area; g = np.random.default_rng(5); best = None
    for k in range(8):
        T = Delaunay(A + (g.normal(0, 1e-7 * 4 ** k, A.shape) if k else 0)).simplices
        a = np.abs((A[T[:, 1], 0] - A[T[:, 0], 0]) * (A[T[:, 2], 1] - A[T[:, 0], 1]) - (A[T[:, 1], 1] - A[T[:, 0], 1]) * (A[T[:, 2], 0] - A[T[:, 0], 0])).sum() / 2
        if best is None or abs(a - hull) < best[0]: best = (abs(a - hull), T)
        if best[0] < 1e-5 * hull: break
    return best[1]


def patch(m, fig, view, start, sel=None, step=.025, ring=.12, extra=None, smooth=1e-7, trust=1.):
    """Стереть место внутри контура и затянуть гладкой поверхностью (тонкая пластина по окрестности).
    start — с какой стороны смотрим (глубина камеры): верим только видимой оттуда шкурке. extra — свои опорные точки [(u, v, глубина)]."""
    a, b, d = view; side = np.sign(start); look = Rays(m)
    ins, out = cut(m, fig, view, sel)
    P, N = out["P"], out["N"]; uv = P[:, [a, b]]; dist = shapely.distance(fig, shapely.points(uv))
    front = look.drop(uv, view, start)[0][:, d] * side                                                     # что видно с этой стороны
    seen = P[:, d] * side > front - .004
    if len(ins["P"]): seen |= look.drop(uv + 1e-4 * np.sign(uv - np.array(fig.centroid.coords)[0]), view, start)[0][:, d] * side < P[:, d] * side + .004
    near = np.nonzero(seen & (dist < ring) & (N[:, d] * side > .12))[0]; _, f = np.unique(np.round(P[near] / 1e-3), axis=0, return_index=True); near = near[f]
    if len(near) > 900: near = np.random.default_rng(1).permutation(near)[:900]
    X, Y = uv[near], P[near, d]
    if extra is not None and len(extra): E = np.array(extra, float); X, Y = np.concatenate([X, E[:, :2]]), np.concatenate([Y, E[:, 2]])
    f = RBFInterpolator(X, Y, kernel="thin_plate_spline", smoothing=smooth)
    key = lambda X: np.ascontiguousarray(np.round(X / 2e-6).astype(np.int64)).view("i8,i8,i8").reshape(-1)
    eb = np.nonzero(seen & np.isin(key(P), key(ins["P"])))[0]                                              # общий край с вырезанным куском
    eb = eb[np.argsort(-P[eb, d] * side, kind="stable")]; _, u = np.unique(np.round(uv[eb] / 2e-6), axis=0, return_index=True); eb = eb[u]
    L = fig.exterior.length; q = np.array([fig.exterior.interpolate(t).coords[0] for t in np.arange(0, L, step * .8)])   # где соседей нет — край свободный
    q = np.concatenate([q, np.array(fig.exterior.coords)[:-1]]); free = q[np.min(np.linalg.norm(q[:, None] - uv[eb][None], axis=2), 1) > step * .45] if len(eb) else q
    if len(free): free = free[np.unique(np.round(free / 1e-3), axis=0, return_index=True)[1]]
    x0, y0, x1, y1 = fig.bounds; gx, gy = np.meshgrid(np.arange(x0 + step / 2, x1, step), np.arange(y0 + step / 2, y1, step)); G = np.stack([gx.ravel(), gy.ravel()], 1)
    G = G[shapely.contains_xy(fig.buffer(-step * .45), G[:, 0], G[:, 1])]; G = G + np.random.default_rng(2).normal(0, step * .04, G.shape); G = np.concatenate([free, G])
    A = np.concatenate([uv[eb], G]); T = triangles(A); c = A[T].mean(1); T = T[shapely.contains_xy(fig.buffer(1e-7), c[:, 0], c[:, 1])]
    ar = (A[T[:, 1], 0] - A[T[:, 0], 0]) * (A[T[:, 2], 1] - A[T[:, 0], 1]) - (A[T[:, 1], 1] - A[T[:, 0], 1]) * (A[T[:, 2], 0] - A[T[:, 0], 0]); T = T[np.abs(ar) > 1e-9]
    p3 = np.zeros((len(A), 3)); p3[:, a], p3[:, b] = A[:, 0], A[:, 1]; p3[len(eb):, d] = f(G) if len(G) else 0; p3[:len(eb), d] = P[eb, d]
    h = 2e-3; gu = (f(A + [h, 0]) - f(A - [h, 0])) / (2 * h); gv = (f(A + [0, h]) - f(A - [0, h])) / (2 * h); n = np.zeros_like(p3); n[:, a], n[:, b], n[:, d] = -gu, -gv, 1; n *= side
    n /= np.linalg.norm(n, axis=1, keepdims=True); n[:len(eb)] = n[:len(eb)] * (1 - trust) + N[eb] * trust; n /= np.linalg.norm(n, axis=1, keepdims=True)
    q = np.cross(p3[T[:, 1]] - p3[T[:, 0]], p3[T[:, 2]] - p3[T[:, 0]]); bad = q[:, d] * side < 0; T[bad] = T[bad][:, ::-1]
    return weld(join(out, {"P": p3, "N": n, "T": T}))


# ------------------------------------------------------------------ простые тела
def lathe(prof, seg=48, axis=2, c=(0, 0, 0), a0=0., a1=2 * math.pi, crease=35):
    """Обточка: профиль [(радиус, вдоль оси)], ось — номер координаты. Острые углы профиля остаются острыми."""
    prof = np.array(prof, float); full = abs(a1 - a0 - 2 * math.pi) < 1e-9; ang = np.linspace(a0, a1, seg + (0 if full else 1), endpoint=not full); P, N, T = [], [], []
    d = np.diff(prof, axis=0); L = np.linalg.norm(d, axis=1); ok = L > 1e-9; d, L = d[ok], L[ok]; prof = np.concatenate([prof[:-1][ok], prof[-1:]]); fn = np.stack([d[:, 1], -d[:, 0]], 1) / L[:, None]
    n = len(ang); o = 0; rows = []
    for i in range(len(d)):
        def nn(j):
            if j < 0 or j >= len(d) or fn[i] @ fn[j] < math.cos(math.radians(crease)): return fn[i]
            q = fn[i] * L[i] + fn[j] * L[j]; return q / np.linalg.norm(q)
        rows.append((prof[i], prof[i + 1], nn(i - 1), nn(i + 1)))
    ca, sa = np.cos(ang), np.sin(ang)
    for p0, p1, n0, n1 in rows:
        for p, q in ((p0, n0), (p1, n1)):
            P.append(np.stack([p[0] * ca, p[0] * sa, np.full(n, p[1])], 1)); N.append(np.stack([q[0] * ca, q[0] * sa, np.full(n, q[1])], 1))
        for i in range(n if full else n - 1):
            j = (i + 1) % n; T += [[o + i, o + j, o + n + j], [o + i, o + n + j, o + n + i]]
        o += 2 * n
    m = {"P": np.concatenate(P), "N": np.concatenate(N), "T": np.array(T)}
    if axis == 0: m = move(m, R=np.array([[0, 0, 1], [1, 0, 0], [0, 1, 0]]))
    if axis == 1: m = move(m, R=np.array([[0, 1, 0], [0, 0, 1], [1, 0, 0]]))
    return weld(move(m, c))


def box(c, size, R=None):
    h = np.array(size, float) / 2; P, N, T = [], [], []
    for a in range(3):
        for s in (-1, 1):
            u, v = (a + 1) % 3, (a + 2) % 3; n = np.zeros(3); n[a] = s; i = len(P)
            for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = np.zeros(3); p[a] = s * h[a]; p[u] = x * h[u]; p[v] = y * h[v]; P.append(p); N.append(n)
            T += [[i, i + 1, i + 2], [i, i + 2, i + 3]] if s > 0 else [[i, i + 2, i + 1], [i, i + 3, i + 2]]
    return move(mesh(P, T, N), c, R)


def slab(fig, view, d0, d1, bevel=0., crease=30):
    """Плоская фигура, выдавленная по глубине от d0 до d1 (с торцами). bevel — фаска на лицевой стороне d1."""
    a, b, d = view; ms = []; sg = 1 if d1 > d0 else -1; odd = np.linalg.det(np.eye(3)[[a, b, d]]) < 0
    def put(p2, dep): p = np.zeros((len(p2), 3)); p[:, a], p[:, b], p[:, d] = p2[:, 0], p2[:, 1], dep; return p
    for q in polys(fig):
        top = q.buffer(-bevel, join_style="mitre") if bevel else q
        for f, dep, s in ((q, d0, -sg), (top, d1, sg)):
            p2, t = tri2d(f)
            if len(t): n = np.zeros((len(p2), 3)); n[:, d] = s; ms.append({"P": put(p2, dep), "N": n, "T": t if (s > 0) != odd else t[:, ::-1]})
        for ring in [q.exterior, *q.interiors]: ms.append(wall(np.array(ring.coords)[:-1], view, d0, d1 - sg * bevel, crease))
        if bevel:
            for r in [q.exterior, *q.interiors]:
                X = np.array(r.coords)[:-1]; i = np.array([list(shapely.ops.nearest_points(top.boundary, Point(p))[0].coords)[0] for p in X]); ms.append(bridge(put(X, d1 - sg * bevel), put(i, d1), crease))
    return weld(join(*ms))


def bridge(A, B, crease=30, closed=True):
    """Лента между двумя кривыми с одинаковым числом точек."""
    n = len(A); k = n if closed else n - 1; P, N, T = [], [], []; i = np.arange(k); j = (i + 1) % n
    f = np.cross(A[j] - A[i], B[i] - A[i]); f2 = np.cross(B[j] - B[i], A[j] - B[j]); f = np.where((np.linalg.norm(f, axis=1) > 1e-14)[:, None], f, -f2); f /= np.maximum(np.linalg.norm(f, axis=1, keepdims=True), 1e-20)
    c = math.cos(math.radians(crease))
    for e in range(k):
        p = f[(e - 1) % k] if closed or e else f[e]; q = f[(e + 1) % k] if closed or e < k - 1 else f[e]
        n0 = f[e] + p if f[e] @ p > c else f[e]; n1 = f[e] + q if f[e] @ q > c else f[e]; n0, n1 = n0 / np.linalg.norm(n0), n1 / np.linalg.norm(n1)
        o = len(P); P += [A[e], A[(e + 1) % n], B[(e + 1) % n], B[e]]; N += [n0, n1, n1, n0]; T += [[o, o + 1, o + 2], [o, o + 2, o + 3]]
    return weld(mesh(P, T, N))


def wall(X, view, d0, d1, crease=30):
    a, b, d = view
    def put(dep): p = np.zeros((len(X), 3)); p[:, a], p[:, b], p[:, d] = X[:, 0], X[:, 1], dep; return p
    m = bridge(put(d0), put(d1), crease)
    c = center(m)[:, [a, b]]; n = m["N"][m["T"][:, 0]][:, [a, b]]                                               # наружу от фигуры
    p = c + n * 1e-4; out = ~shapely.contains_xy(Polygon(X), p[:, 0], p[:, 1])
    return m if out.mean() > .5 else flip(m)


def loft(rings, crease=40, cap=(True, True)):
    """Тело по сечениям (одинаковое число точек, обход один и тот же)."""
    ms = [bridge(rings[i], rings[i + 1], crease) for i in range(len(rings) - 1)]
    for k, r in ((0, rings[0]), (1, rings[-1])):
        if cap[k]:
            c = r.mean(0); n = len(r); P = np.concatenate([r, c[None]]); T = [[i, (i + 1) % n, n] for i in range(n)]; q = mesh(P, T); d = (rings[1].mean(0) - rings[0].mean(0)) if k == 0 else (rings[-2].mean(0) - rings[-1].mean(0))
            q["N"][:] = q["N"].mean(0) / np.linalg.norm(q["N"].mean(0))
            if q["N"][0] @ d > 0: q = flip(q)
            ms.append(q)
    m = join(*ms); return m


def round_up(m, ang=7., length=.055):
    """Скругляет грубую сетку: где соседние нормали расходятся, ребро делится пополам, а середина выгибается по нормалям (PN-треугольники)."""
    P, N, T = m["P"], m["N"], m["T"]; e = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), 1); u, inv = np.unique(e, axis=0, return_inverse=True); inv = inv.reshape(-1).reshape(3, -1).T
    a, b = u[:, 0], u[:, 1]; d = P[b] - P[a]; L = np.linalg.norm(d, axis=1); c = np.degrees(np.arccos(np.clip((N[a] * N[b]).sum(1), -1, 1))); on = (L > .012) & ((c > ang) | ((L > length) & (c > ang * .4)))
    k = np.full(len(u), -1); k[on] = len(P) + np.arange(on.sum()); a, b, d = a[on], b[on], d[on]; wa, wb = (d * N[a]).sum(1)[:, None], (-d * N[b]).sum(1)[:, None]
    mid = (P[a] + (2 * P[a] + P[b] - wa * N[a]) + (2 * P[b] + P[a] - wb * N[b]) + P[b]) / 8; n = N[a] + N[b]; n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9); out = []
    for t, (x, y, z) in zip(T, k[inv]):
        A, B, C = t; q = (x >= 0) + 2 * (y >= 0) + 4 * (z >= 0)
        out += {0: [(A, B, C)], 1: [(A, x, C), (x, B, C)], 2: [(A, B, y), (A, y, C)], 4: [(A, B, z), (z, B, C)], 3: [(x, B, y), (A, x, y), (A, y, C)], 6: [(y, C, z), (A, B, y), (A, y, z)],
                5: [(A, x, z), (x, B, C), (x, C, z)], 7: [(A, x, z), (x, B, y), (z, y, C), (x, y, z)]}[q]
    return {"P": np.concatenate([P, mid]), "N": np.concatenate([N, n]), "T": np.array(out)}


def simplify(m, target, err=.0008):
    """Меньше треугольников на ровных местах; края и нормали остаются."""
    import meshoptimizer as mo
    k = np.round(m["P"] / 2e-6).astype(np.int64); _, f, inv = np.unique(k, axis=0, return_index=True, return_inverse=True); T = inv.reshape(-1)[m["T"]].astype(np.uint32); P = m["P"][f].astype(np.float32)
    I = np.ascontiguousarray(T.reshape(-1)); dst = np.zeros_like(I); n = mo.simplify(dst, I, np.ascontiguousarray(P), target_index_count=int(target) * 3, target_error=err / float(np.ptp(P, axis=0).max()), options=mo.SIMPLIFY_LOCK_BORDER)
    return pick({"P": m["P"][f], "N": m["N"][f], "T": dst[:n].reshape(-1, 3).astype(np.int64)}, np.ones(n // 3, bool))


# ------------------------------------------------------------------ лучи
class Rays:
    def __init__(s, *ms):
        from embreex import rtcore_scene as rtcs
        from embreex.mesh_construction import TriangleMesh
        m = join(*ms); s.m = m; s.s = rtcs.EmbreeScene(); TriangleMesh(s.s, m["P"][m["T"]].astype(np.float32))

    def hit(s, O, D):
        O = np.asarray(O, np.float32).reshape(-1, 3); D = np.broadcast_to(np.asarray(D, np.float32), O.shape).copy()
        r = s.s.run(O, D, query="DISTANCE").astype(float); i = s.s.run(O, D); r[i < 0] = np.inf
        return r, i

    def drop(s, uv, view, start):
        """Точки на поверхности: луч вдоль глубины со стороны start. → точки и нормали."""
        a, b, d = view; uv = np.asarray(uv, float); O = np.zeros((len(uv), 3)); O[:, a], O[:, b], O[:, d] = uv[:, 0], uv[:, 1], start; D = np.zeros(3); D[d] = -np.sign(start)
        r, i = s.hit(O, D); P = O + D * np.where(np.isfinite(r), r, 0)[:, None]; N = np.zeros_like(P); ok = i >= 0
        t = s.m["T"][i[ok]]; A, B, C = (s.m["P"][t[:, k]] for k in range(3)); n = np.cross(B - A, C - A); n2 = (n * n).sum(1); q = P[ok]
        w1 = (np.cross(C - B, q - B) * n).sum(1) / n2; w2 = (np.cross(A - C, q - C) * n).sum(1) / n2; w = np.clip(np.stack([w1, w2, 1 - w1 - w2], 1), 0, 1)
        v = (s.m["N"][t] * w[:, :, None]).sum(1); N[ok] = v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)
        return P, N, ok


def text(t, size, font="/usr/share/fonts/opentype/inter/Inter-ExtraBoldItalic.otf", spacing=0., tol=.004, slant=0.):
    """Надпись — плоская фигура: высота прописной буквы = size, начало слева внизу."""
    from fontTools.pens.basePen import BasePen
    from fontTools.ttLib import TTFont
    f = TTFont(font); gs, cmap = f.getGlyphSet(), f.getBestCmap(); cap = getattr(f["OS/2"], "sCapHeight", 0) or f["head"].unitsPerEm * .7; k = size / cap; x = 0; out = []
    class Pen(BasePen):
        def __init__(s): super().__init__(gs); s.c = []
        def _moveTo(s, p): s.c.append([p])
        def _lineTo(s, p): s.c[-1].append(p)
        def _curveToOne(s, a, b, c):
            p = np.array(s.c[-1][-1], float); a, b, c = (np.array(q, float) for q in (a, b, c)); n = max(2, int(math.ceil(math.sqrt(max(np.linalg.norm(p - 2 * a + b), np.linalg.norm(a - 2 * b + c)) * .75 / (tol / k))))); t = np.linspace(0, 1, n + 1)[1:, None]
            s.c[-1] += [tuple(q) for q in (1 - t)**3 * p + 3 * t * (1 - t)**2 * a + 3 * t * t * (1 - t) * b + t**3 * c]
    for ch in t:
        g = cmap.get(ord(ch))
        if g is None: x += cap * .4; continue
        pen = Pen(); gs[g].draw(pen); fig = None
        for c in pen.c:
            if len(c) < 3: continue
            q = Polygon(c).buffer(0); fig = q if fig is None else fig.symmetric_difference(q)
        if fig is not None: out.append(shapely.affinity.translate(fig, x, 0))
        x += gs[g].width + spacing * cap
    if not out: return Polygon()
    fig = shapely.unary_union(out); return shapely.affinity.affine_transform(fig, [k, k * slant, 0, k, 0, 0])


def occlusion(P, N, rays, k=64, far=.9, seed=3):
    """Насколько точка открыта свету (0…1): лучи в полусферу с весом косинуса; сверху света больше, чем снизу."""
    g = np.random.default_rng(seed); u, v = g.random(k), g.random(k); r, a = np.sqrt(u), 2 * math.pi * v; L = np.stack([r * np.cos(a), r * np.sin(a), np.sqrt(1 - u)], 1)
    t = np.where(np.abs(N[:, 1:2]) < .9, [[0., 1, 0]], [[1., 0, 0]]); X = np.cross(t, N); X /= np.maximum(np.linalg.norm(X, axis=1, keepdims=True), 1e-9); Y = np.cross(N, X); s = np.zeros(len(P)); w = np.zeros(len(P))
    for l in L:
        D = X * l[0] + Y * l[1] + N * l[2]; r, _ = rays.hit(P + N * 2e-3, D); q = .35 + .65 * (D[:, 1] * .5 + .5); s += q * np.clip(r / far, 0, 1) ** .7; w += q
    return s / w
