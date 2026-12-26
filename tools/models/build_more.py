#!/usr/bin/env python3
"""Ещё девять машин для сцен: Camry, Приора, ВАЗ-2115, Нива, Гелендваген, Land Cruiser 200, Porsche 911, Huracan, Alphard.

  python3 tools/models/build_bodies.py <папка с glb> camry priora samara niva gwagen lc200 p911 huracan alphard
  python3 tools/models/pack.py pack

Исходники — Sketchfab, CC BY 4.0, авторы в app/static/cars/credits.json. Приёмы те же, что в build_bodies.py."""
import numpy as np

import build_model as B

NAMES = ("camry", "priora", "samara", "niva", "gwagen", "lc200", "p911", "p911rs", "huracan", "alphard")


def shift(c, d):
    for q in c.parts:
        q["pos"] = q["pos"] + np.array(d, float)
        c._box(q)


def pane(BB, c, key=None, n=(12, 25), inset=.004, over=.02, z=None, **kw):
    """Стекло, которого в модели нет: гладкая поверхность по рамке проёма (рамку выбирают условия kw)."""
    P = np.concatenate([q["pos"][q["tri"]].reshape(-1, 3) for q in c.pick(**kw)])
    A = lambda y, z: np.stack([np.ones_like(y), y, y * y, z * z, y * z * z], -1)
    k = np.linalg.lstsq(A(P[:, 1], P[:, 2]), P[:, 0], rcond=None)[0]
    y0, y1 = P[:, 1].min(), P[:, 1].max()
    ys = np.linspace(y0 + .01, y1 - .01, n[0])
    half = np.array([np.abs(P[np.abs(P[:, 1] - y) < (y1 - y0) * .12, 2]).max() for y in ys]) - over
    half = np.poly1d(np.polyfit(ys, half, 2))(ys)
    Y, U = np.meshgrid(ys, np.linspace(-1, 1, n[1]), indexing="ij")
    Z = U * (half[:, None] if z is None else z)
    X = (A(Y, Z) @ k) - inset * np.sign(P[:, 0].mean())
    return sheet(BB, c, np.stack([X, Y, Z], -1), key)


def sheet(BB, c, G, key=None, role="glass", col=None):
    """Лист по сетке точек (n × m × 3) — новым куском модели."""
    i = np.arange(G.shape[0] * G.shape[1]).reshape(G.shape[:2])
    a, b, d, e = (q.ravel() for q in (i[:-1, :-1], i[:-1, 1:], i[1:, :-1], i[1:, 1:]))
    tri = np.concatenate([np.stack([a, b, e], 1), np.stack([a, e, d], 1)])
    pos = G.reshape(-1, 3).astype(float)
    q = {"mat": role, "node": "added", "pos": pos, "nrm": None, "tri": tri, "role": role, "alpha": 1.0, "cap": None,
         "col": np.tile(np.array(B.hex_rgb(col) if col else (.31, .31, .31), float), (len(pos), 1)),
         "g": np.full(len(tri), BB.KEYS.index(key) + 1 if key else 0, np.uint8), "area": float(B.tri_area(pos, tri).sum())}
    c._box(q)
    c.parts.append(q)
    return q


def tones(c, rules, **kw):
    """Родной мотор из исходника одного цвета — раскрашиваем по деталям. Правило: (x0, x1, y0, y1, z0, z1), цвет — по середине куска;
    что не названо: шланги чёрные, остальное — чередуем сталь, чёрный пластик и светлый алюминий."""
    for q in c.pick(**kw):
        col = None
        for b, rgb in rules:
            if all(b[2 * i] <= q["c"][i] <= b[2 * i + 1] for i in range(3)):
                col = rgb
                break
        if col is None:
            a = np.sort(q["size"])
            if a[1] < .06 or a[2] > 4 * a[1]:
                col = (.085, .087, .095)
            else:
                col = ((.30, .31, .33), (.15, .155, .165), (.46, .47, .50), (.22, .225, .235))[int(abs(q["c"]).sum() * 977) % 4]
        q["role"], q["col"] = "other", np.tile(np.array(col, float), (len(q["pos"]), 1))


def at_wheel(xs, r):
    """Мелочь у колёс: болты, колпачки — с дверью не едут."""
    return lambda q: q["size"].max() < 2.2 * r and min(np.hypot(q["c"][0] - x, q["c"][1] - r) for x in xs) < r * .9


def carve(c, key, planes, BB, **kw):
    """Как Car.clip, но режет только грани у самого проёма — остальной кузов не дробится."""
    gid = BB.KEYS.index(key) + 1
    P = [(np.array(p[:3], float) / np.linalg.norm(p[:3]), float(p[3]) / np.linalg.norm(p[:3])) for p in planes]
    for q in list(c.pick(**kw)):
        T = q["pos"][q["tri"]]
        near = np.ones(len(T), bool)
        for n, k in P:
            near &= (T @ n - k).min(1) < 0
        near &= q["g"] == 0
        if not near.any():
            continue
        r = {**q, "tri": q["tri"][near], "g": q["g"][near], "pos": q["pos"].copy(), "col": q["col"].copy(), "info": {}, "uv": None}
        r["nrm"] = None if q["nrm"] is None else q["nrm"].copy()
        r["_mk"] = r["g"]
        for n, k in P:
            B._split_plane(r, n, k)
        cen = r["pos"][r["tri"]].mean(1)
        inside = np.ones(len(cen), bool)
        for n, k in P:
            inside &= cen @ n <= k + 1e-6
        r["_mk"][inside] = gid
        r["g"] = r.pop("_mk")
        r["area"] = float(B.tri_area(r["pos"], r["tri"]).sum())
        c._box(r)
        c.parts.append(r)
        q["tri"], q["g"] = q["tri"][~near], q["g"][~near]
        q["area"] = float(B.tri_area(q["pos"], q["tri"]).sum())
        if len(q["tri"]):
            c._box(q)
    c.parts = [q for q in c.parts if len(q["tri"])]


def door_cards(c, front, rear, y, z, role="interior", **kw):
    """Салон одним куском: стенки в проёмах дверей уезжают вместе с дверьми. front, rear — (зад, перед)."""
    for s, f, r in ((-1, "door_fl", "door_rl"), (1, "door_fr", "door_rr")):
        for key, xs in ((f, front), (r, rear)):
            if xs:
                c.clip(key, [[-1, 0, 0, -xs[0]], [1, 0, 0, xs[1]], [0, -1, 0, -y[0]], [0, 1, 0, y[1]], [0, 0, -s, -z]], role=role, **kw)


# ---------- подкапотное пространство: стенки, щит, мотор под кожухом и всё, что вокруг него
BLACK, DARK, GREY, ALU, STEEL = (.075, .078, .085), (.13, .135, .145), (.22, .225, .235), (.64, .66, .69), (.42, .43, .45)
WHITE, RED, BLUE, YELLOW, RUST = (.80, .79, .74), (.66, .08, .06), (.13, .32, .68), (.86, .66, .10), (.38, .26, .19)


class Kit:
    """Собирает детали по цветам, потом кладёт их в машину обычными кусками."""

    def __init__(self):
        self.o = {}

    def add(self, geo, rgb, role="other"):
        P, T, N = geo
        d = self.o.setdefault((tuple(rgb), role), {"P": [], "T": [], "N": [], "n": 0})
        d["P"].append(P); d["N"].append(N); d["T"].append(T + d["n"]); d["n"] += len(P)

    def box(self, c, size, rgb, role="other", soft=0, R=None):
        self.add(B._soft(np.array(c, float), size, R, soft, 8) if soft else B._box(np.array(c, float), size, R), rgb, role)

    def cyl(self, c, r, h, rgb, ax="y", role="other", seg=18, r2=None):
        self.add(B._cyl(np.array(c, float), r, h, ax, seg, None, r2), rgb, role)

    def tube(self, pts, r, rgb, role="other", rib=0, seg=10):
        """Шланг по точкам; rib — гофра."""
        p = np.array(pts, float)
        d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
        n = max(int(d[-1] / (.012 if rib else .035)), 6)
        t = np.linspace(0, d[-1], n)
        q = np.stack([np.interp(t, d, p[:, i]) for i in range(3)], 1)
        for _ in range(3 if not rib else 9):                                                      # скруглить углы
            q[1:-1] = (q[:-2] + 2 * q[1:-1] + q[2:]) / 4
        f = np.gradient(q, axis=0); f /= np.maximum(np.linalg.norm(f, axis=1, keepdims=True), 1e-9)
        up = np.where(np.abs(f[:, 1:2]) > .9, [[1., 0, 0]], [[0, 1., 0]])
        u = np.cross(f, up); u /= np.linalg.norm(u, axis=1, keepdims=True)
        v = np.cross(u, f)
        a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
        rr = r * (1 + (rib * (np.arange(n) % 2) if rib else 0))
        N = np.cos(a)[None, :, None] * u[:, None] + np.sin(a)[None, :, None] * v[:, None]
        P = q[:, None] + N * (rr[:, None, None] if rib else rr)
        i = np.arange(n * seg).reshape(n, seg); j = np.roll(i, -1, 1)
        T = np.concatenate([np.stack([i[:-1], i[1:], j[:-1]], -1).reshape(-1, 3), np.stack([j[:-1], i[1:], j[1:]], -1).reshape(-1, 3)])
        self.add((P.reshape(-1, 3), T, N.reshape(-1, 3)), rgb, role)

    def grid(self, G, rgb, role="other"):
        """Гладкий лист по сетке точек."""
        G = np.array(G, float)
        i = np.arange(G.shape[0] * G.shape[1]).reshape(G.shape[:2])
        a, b, d, e = (k.ravel() for k in (i[:-1, :-1], i[:-1, 1:], i[1:, :-1], i[1:, 1:]))
        T = np.concatenate([np.stack([a, b, e], 1), np.stack([a, e, d], 1)])
        n = np.cross(np.gradient(G, axis=0), np.gradient(G, axis=1))
        self.add((G.reshape(-1, 3), T, (n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)).reshape(-1, 3)), rgb, role)

    def put(self, BB, c, key=None):
        for (rgb, role), d in self.o.items():
            P, T, N = np.concatenate(d["P"]), np.concatenate(d["T"]), np.concatenate(d["N"])
            q = {"mat": "bay", "node": "engine", "pos": P, "nrm": N, "tri": T, "role": role, "alpha": 1.0, "cap": None,
                 "col": np.tile(np.array(rgb, float), (len(P), 1)), "g": np.full(len(T), BB.KEYS.index(key) + 1 if key else 0, np.uint8),
                 "area": float(B.tri_area(P, T).sum())}
            c._box(q)
            c.parts.append(q)


def lid_edge(BB, c, key="hood", x=None):
    """Край проёма под крышкой: полуширина и высота кромки вдоль машины — по самой крышке."""
    gid = BB.KEYS.index(key) + 1
    P = np.concatenate([q["pos"][q["tri"][q["g"] == gid]].reshape(-1, 3) for q in c.parts if q["role"] == "paint" and (q["g"] == gid).any()])
    xs = np.linspace(x[0], x[1], 13)
    w, h = [], []
    for X in xs:
        m = np.abs(P[:, 0] - X) < .06
        z = np.abs(P[m, 2]) if m.any() else np.array([0.])
        w.append(z.max() if m.any() else np.nan)
        h.append(P[m][z > z.max() - .02, 1].min() if m.any() else np.nan)
    w, h = np.array(w), np.array(h)
    ok = np.isfinite(w)
    w, h = np.interp(xs, xs[ok], w[ok]), np.interp(xs, xs[ok], h[ok])
    w[1:-1] = np.maximum(w[1:-1], np.minimum(w[:-2], w[2:]))
    h = np.minimum.accumulate(h if key == "hood" else h[::-1])                                     # к носу (к корме) крышка только ниже
    h = h if key == "hood" else h[::-1]
    return (lambda X: np.interp(X, xs, w)), (lambda X: np.interp(X, xs, h))


def bay(BB, c, x, y, half=None, top=None, kind="i4t", wheel=None, walls=True, dy=0.0, front=True, cap=ALU, key="hood", slam=1.0):
    """Моторный отсек. x — (щит, передок), y — дно, half — полуширина проёма (у щита, спереди), top — высота кромки крыльев
    (по умолчанию и то и другое — по капоту); kind: i4t — поперечная четвёрка под кожухом, v8 — продольный мотор,
    old — карбюраторная четвёрка с круглым фильтром."""
    K = Kit()
    x0, x1 = x
    L = x1 - x0
    ew, eh = lid_edge(BB, c, key, x)
    if half is None:
        half = float(ew(x0 + .1 * L)) - .01, float(ew(x1 - .08 * L)) - .01
    if top is None:
        top = float(eh(x0 + .55 * L)) - .02
    wr, wf = half
    hw = lambda X: wr + (wf - wr) * np.clip((X - x0) / L, 0, 1)
    if walls:
        xs = np.linspace(x0, x1 - .14 * L, 13)
        for s in (-1, 1):
            K.grid([[[X, eh(X) - .012, s * (ew(X) + .006 - .10 * max((X - x1 + .34 * L) / L, 0))], [X, min(eh(X) - .03, top), s * (ew(X) - .035)], [X, top - .06, s * (hw(X) - .085)], [X, top - .18, s * (hw(X) - .12)], [X, y, s * (hw(X) - .16)]]
                    for X in xs], GREY)
        K.grid([[[x0, top + .02 - (top + .02 - y) * v, z] for z in np.linspace(-wr, wr, 7)] for v in np.linspace(0, 1, 5)], DARK)
        K.grid([[[X, y, z * (hw(X) - .14)] for z in np.linspace(-1, 1, 5)] for X in np.linspace(x0, x1, 5)], BLACK)
        for i in range(5):                                                                         # шумоизоляция щита
            K.box([x0 + .012, top - .12 - .0 * i, (i - 2) * wr * .36], [.02, .2, wr * .33], (.10, .10, .105), soft=6)
    wx = wheel if wheel is not None else x0 + L * .36
    for s in (-1, 1):                                                                              # стаканы стоек
        z = s * (hw(wx) - .10)
        K.cyl([wx, top - .13, z], .125, .12, GREY, seg=24, r2=.105)
        K.cyl([wx, top - .064, z], .062, .016, BLACK, seg=20)
        K.cyl([wx, top - .050, z], .02, .03, STEEL, seg=10)
        for a in (.5, 2.6, 4.7):
            K.cyl([wx + np.cos(a) * .082, top - .062, z + np.sin(a) * .082], .011, .02, STEEL, seg=6)
    if front:                                                                                      # верхняя рамка, радиатор, вентиляторы
        K.box([x1 + .01, top - .055, 0], [.13, .035, wf * 1.72 * slam], BLACK, soft=7)
        for i in range(6):
            K.cyl([x1 + .02, top - .036, (i - 2.5) * wf * .3 * slam], .011, .008, GREY, seg=8)
        K.box([x1 - .06, (y + top) / 2 - .05, 0], [.05, (top - y) * .74, wf * 1.45], (.12, .125, .13))
        for s in (-1, 1):
            K.cyl([x1 - .115, (y + top) / 2 - .04, s * wf * .36], min(wf * .31, (top - y) * .33), .05, BLACK, "x", seg=24)
            K.cyl([x1 - .15, (y + top) / 2 - .04, s * wf * .36], .05, .05, DARK, "x", seg=14)
    h = top - .035 + dy                                                                            # верх мотора
    if kind == "i4t":
        ex, ez = x0 + L * .44, -.06
        K.box([ex, (y + h) / 2 - .12, ez], [L * .36, h - y - .2, .56], STEEL)
        K.box([ex, h - .14, ez], [L * .40, .12, .60], (.30, .31, .33), soft=9)
        K.box([ex, h - .055, ez], [L * .44, .075, .62], BLACK, soft=7)                             # кожух
        for i in range(5):
            K.box([ex + (i - 2) * L * .062, h - .017, ez], [L * .022, .016, .50], DARK, soft=8)
        K.box([ex, h - .012, ez], [L * .10, .02, .34], cap, "chrome", soft=8)
        K.cyl([ex - L * .15, h - .012, ez - .22], .034, .03, YELLOW, seg=16)
        for i in range(4):                                                                         # впуск
            z = ez - .21 + i * .14
            K.tube([[ex + L * .16, h - .09, z], [ex + L * .27, h - .10, z], [ex + L * .31, h - .20, z], [ex + L * .27, h - .32, z]], .034, BLACK)
        K.tube([[ex + L * .20, h - .07, ez + .30], [ex + L * .20, h - .30, ez + .31], [ex + L * .05, h - .42, ez + .33]], .012, YELLOW)
        az = hw(x1 - L * .24) - .30                                                                # фильтр, гофра, аккумулятор
        K.box([x1 - L * .26, h - .12, az], [L * .27, .20, .25], BLACK, soft=8)
        K.box([x1 - L * .26, h - .055, az], [L * .28, .02, .26], DARK, soft=9)
        K.tube([[x1 - L * .10, h - .06, az - .08], [x1 - L * .02, h - .045, az - .16], [x1 + .02, h - .03, az - .22]], .045, BLACK)
        K.tube([[x1 - L * .38, h - .09, az - .05], [ex + L * .22, h - .07, az - .10], [ex + L * .05, h - .075, ez + .34], [ex, h - .09, ez + .28]], .044, (.06, .06, .065), rib=.16)
        K.box([x0 + L * .21, h - .13, hw(x0 + .2) - .29], [L * .27, .2, .19], (.05, .05, .055), soft=12)
        K.box([x0 + L * .21, h - .028, hw(x0 + .2) - .29], [L * .27, .014, .19], (.17, .175, .18), soft=12)
        K.cyl([x0 + L * .11, h - .015, hw(x0 + .2) - .34], .018, .03, RED, seg=12); K.cyl([x0 + L * .31, h - .015, hw(x0 + .2) - .34], .014, .025, BLACK, seg=12)
        K.tube([[x0 + L * .11, h - .005, hw(x0 + .2) - .34], [x0 + L * .06, h + .0, hw(x0 + .2) - .42], [x0 + L * .10, h - .06, .22], [ex - .06, h - .14, ez + .32]], .010, RED)
        lz = -(hw(x1 - L * .2) - .23)                                                              # бачки и блок предохранителей
        K.box([x1 - L * .17, h - .11, lz], [L * .17, .16, .14], WHITE, soft=6); K.cyl([x1 - L * .17, h - .015, lz], .032, .035, BLACK, seg=16)
        K.box([x0 + L * .24, h - .10, -(hw(x0 + .2) - .22)], [L * .27, .14, .15], BLACK, soft=9)
        K.box([x0 + L * .24, h - .022, -(hw(x0 + .2) - .22)], [L * .28, .022, .16], DARK, soft=9)
        K.box([x0 + L * .07, h - .05, -wr * .52], [.10, .09, .09], WHITE, soft=6); K.cyl([x0 + L * .07, h + .008, -wr * .52], .026, .025, YELLOW, seg=14)
        K.cyl([x0 + L * .06, h - .13, -wr * .52], .095, .06, BLACK, "x", seg=20)
        K.cyl([x1 - L * .05, h - .02, lz - .05], .024, .03, BLUE, seg=14)
        K.tube([[ex + L * .1, h - .20, ez - .28], [x1 - L * .16, h - .16, lz + .16], [x1 - L * .05, h - .14, lz + .22]], .022, BLACK)
        K.tube([[ex - L * .12, h - .16, ez - .28], [x0 + L * .14, h - .14, -wr * .38], [x0 + .01, h - .16, -wr * .30]], .014, BLACK)
        K.tube([[ex - L * .18, h - .12, ez + .10], [x0 + L * .06, h - .10, .10], [x0 + .01, h - .12, .12]], .017, BLACK)
    elif kind == "v8":
        ex, l = x0 + L * .42, L * .66
        K.box([ex, (y + h) / 2 - .12, 0], [l * .9, h - y - .2, .46], STEEL)
        for s in (-1, 1):
            R = B._rot(rx=s * .42)
            K.box([ex, h - .15, s * .24], [l * .95, .11, .19], GREY, soft=9, R=R)
            K.box([ex, h - .095, s * .235], [l * .93, .035, .16], BLACK, soft=9, R=R)
            for i in range(4):
                K.cyl([ex + (i - 1.5) * l * .2, h - .10, s * .33], .018, .05, BLACK, "z", seg=10)
            K.tube([[ex + (i - 1.5) * l * .2, h - .05, 0] for i in (0, 3)], .001, BLACK)
            K.box([x1 - L * .20, h - .11, s * (hw(x1) - .24)], [L * .24, .17, .24], BLACK, soft=8)   # два фильтра
            K.box([x1 - L * .20, h - .045, s * (hw(x1) - .24)], [L * .25, .02, .25], DARK, soft=9)
            K.tube([[x1 - L * .30, h - .08, s * (hw(x1) - .33)], [x1 - L * .36, h - .055, s * .22], [ex + l * .42, h - .05, s * .10]], .046, BLACK, rib=.14)
        K.box([ex, h - .05, 0], [l * .86, .08, .34], BLACK, soft=7)
        for s in (-1, 1):
            K.box([ex, h - .012, s * .10], [l * .74, .02, .055], cap, "chrome", soft=8)
        for i in range(6):
            K.box([ex + (i - 2.5) * l * .12, h - .012, 0], [l * .03, .016, .10], DARK, soft=8)
        K.cyl([ex + l * .34, h - .008, .0], .034, .03, YELLOW, seg=16)
        bz = hw(x0 + .2) - .22
        K.box([x0 + L * .22, h - .12, bz], [L * .28, .19, .19], (.05, .05, .055), soft=12); K.box([x0 + L * .22, h - .025, bz], [L * .28, .014, .19], (.17, .175, .18), soft=12)
        K.cyl([x0 + L * .12, h - .012, bz - .05], .018, .03, RED, seg=12); K.cyl([x0 + L * .33, h - .012, bz - .05], .014, .025, BLACK, seg=12)
        K.box([x0 + L * .24, h - .10, -bz], [L * .28, .14, .16], BLACK, soft=9); K.box([x0 + L * .24, h - .022, -bz], [L * .29, .022, .17], DARK, soft=9)
        K.box([x0 + .06, h - .05, -wr * .50], [.10, .09, .09], WHITE, soft=6); K.cyl([x0 + .06, h + .008, -wr * .50], .026, .025, YELLOW, seg=14)
        K.box([x1 - L * .05, h - .09, -wf * .30], [.12, .12, .2], WHITE, soft=6); K.cyl([x1 - L * .05, h - .015, -wf * .30], .032, .035, BLACK, seg=16)
        K.cyl([x1 - L * .04, h - .02, wf * .30], .026, .035, BLUE, seg=14)
        K.tube([[ex + l * .45, h - .14, .12], [x1 - L * .10, h - .10, .16], [x1 - .06, h - .12, .18]], .024, BLACK)
    elif kind == "old":
        ex, l = x0 + L * .45, L * .70
        K.box([ex, (y + h) / 2 - .16, 0], [l, h - y - .28, .30], (.24, .27, .25))
        K.box([ex, h - .20, 0], [l * 1.02, .10, .27], STEEL, soft=10)
        K.box([ex, h - .13, -.01], [l * .96, .075, .19], ALU, "chrome", soft=7)
        for i in range(8):
            K.cyl([ex + (i % 4 - 1.5) * l * .27, h - .09, -.09 if i < 4 else .07], .009, .02, STEEL, seg=6)
        K.cyl([ex + l * .34, h - .085, -.01], .030, .035, BLACK, seg=14)
        K.cyl([ex - l * .02, h - .035, .16], .165, .085, (.05, .05, .055), seg=36); K.cyl([ex - l * .02, h + .011, .16], .150, .010, (.09, .09, .095), seg=36)
        K.cyl([ex - l * .02, h + .02, .16], .018, .02, STEEL, seg=6)
        K.tube([[ex - l * .02 + .13, h - .04, .20], [ex + l * .3, h - .06, .27], [ex + l * .55, h - .12, .28]], .038, (.05, .05, .055), rib=.14)
        K.box([ex, h - .30, .20], [l * .5, .10, .12], ALU, "chrome", soft=6)                        # коллекторы
        for i in range(4):
            K.tube([[ex + (i - 1.5) * l * .24, h - .22, -.12], [ex + (i - 1.5) * l * .20, h - .27, -.22], [ex + (i - 1.5) * l * .08, h - .42, -.24]], .024, RUST)
        K.cyl([ex - l * .52, h - .16, -.20], .045, .13, BLACK, seg=16)                              # трамблёр и провода
        for i in range(4):
            K.tube([[ex - l * .52, h - .09, -.20], [ex - l * .30, h - .06 + i * .006, -.24], [ex + (i - 1.5) * l * .24, h - .15, -.16]], .007, BLUE, seg=6)
        K.cyl([x1 - .20, y + .32, 0], .17, .02, STEEL, "x", seg=6)
        bz = hw(x0 + .2) - .22
        K.box([x0 + L * .28, h - .16, bz], [.25, .19, .17], (.05, .05, .055)); K.box([x0 + L * .28, h - .058, bz], [.25, .014, .17], (.16, .3, .22))
        K.cyl([x0 + L * .28 - .09, h - .04, bz], .015, .03, RED, seg=10); K.cyl([x0 + L * .28 + .09, h - .04, bz], .015, .03, STEEL, seg=10)
        K.box([x1 - L * .18, h - .13, -(hw(x1) - .22)], [.17, .17, .12], WHITE, soft=6); K.cyl([x1 - L * .18, h - .03, -(hw(x1) - .22)], .030, .03, BLACK, seg=14)
        K.box([x1 - L * .18, h - .14, hw(x1) - .22], [.13, .15, .12], WHITE, soft=6); K.cyl([x1 - L * .18, h - .05, hw(x1) - .22], .026, .03, BLUE, seg=14)
        K.cyl([x0 + .06, h - .06, -wr * .50], .034, .09, WHITE, seg=14); K.cyl([x0 + .06, h - .005, -wr * .50], .030, .02, BLACK, seg=14)
        K.tube([[ex + l * .5, h - .16, .05], [x1 - L * .16, h - .10, .10], [x1 - .07, h - .12, .14]], .022, BLACK)
        K.tube([[ex + l * .5, h - .34, .05], [x1 - L * .14, h - .40, -.10], [x1 - .07, h - .42, -.16]], .022, BLACK)
    K.put(BB, c)


def camry(c, BB):
    A = "^Index_0_1$"
    c.drop(mat="^metal_white$")
    c.role("paint", mat="^Paint_Color")
    c.role("glass", mat="^Index_0_2$", fn=lambda q: q["hi"][1] > 1.02)
    BB.one_layer(c, role="glass")
    c.drop(mat="^Index_0_2$", fn=lambda q: q["c"][0] > 1.5)                                         # прозрачные крышки фар
    c.drop(mat="^Index_0_2$", box=[[-2.40, .70, .3], [-2.30, .80, .5]])                              # осколок шильдика
    c.role("tail", "#a81419", mat="^Index_0_2$", fn=lambda q: q["role"] is None)
    c.role("head", "#e6ebf1", mat="^Index_0_2_SS", fn=lambda q: q["c"][0] > 1)
    c.role("tail", "#d6202a", mat="^Index_0_2_SS", fn=lambda q: q["role"] is None)
    dist = lambda q: min(abs(q["c"][0] - x) for x in (1.47, -1.36))
    wheel = lambda q: dist(q) < .03 and abs(q["c"][2]) > .66 and q["hi"][1] < .68
    c.role("tire", "#1a1a1b", mat=A, fn=lambda q: wheel(q) and q["size"][0] > .57)
    c.role("rim", "#a7abb1", mat=A, fn=lambda q: wheel(q) and len(q["tri"]) > 5000)
    c.role("rim", "#2a2c30", mat=A, fn=lambda q: wheel(q) and q["role"] is None and q["size"][0] > .4)
    c.role("other", "#6d7075", mat=A, fn=lambda q: wheel(q) and q["role"] is None)
    c.role("head", "#24272c", mat=A, fn=lambda q: q["lo"][0] > 1.7 and q["size"][2] < .5 and .58 < q["lo"][1] < .7 and q["hi"][1] < .83)
    c.role("trim", "#141518", mat=A, fn=lambda q: q["lo"][0] > 1.6 or q["hi"][0] < -1.45 or q["hi"][1] < .5 or (q["size"][0] > 4))
    c.role("chrome", "#c3c7cc", mat=A, fn=lambda q: B.luma(q["col"]).mean() > .55 and q["role"] in (None, "trim"))
    c.role("trim", "#131417", mat=A, fn=lambda q: q["role"] is None and (q["lo"][0] > 1.0 or abs(q["c"][2]) > .62 and q["size"][2] < .3))
    c.role("interior", "#33363b", mat=A, fn=lambda q: q["role"] is None)
    c.role("interior", "#5b5148", mat=A, fn=lambda q: q["role"] == "interior" and len(q["tri"]) in (492, 718, 226, 246, 328))   # сиденья
    c.role("badge", "#24262a", mat=A, box=[[2.37, .59, -.085], [2.42, .72, .085]], area=(.01, .04)); c.role("badge", "#c6cacf", role="badge", fn=lambda q: len(q["tri"]) == 793); c.role("badge", "#c6cacf", mat=A, box=[[-2.41, .96, -.065], [-2.36, 1.07, .065]])
    c.take("hood", role="paint", box=[[1.05, .7, -.82], [2.4, 1.05, .82]], area=(1, 9))
    c.take("trunk", box=[[-2.45, .64, -.7], [-1.9, 1.2, .7]], role=["paint", "chrome"])
    c.take("trunk", box=[[-2.45, .8, -.6], [-1.9, 1.2, .6]], role=["tail", "trim", "badge"])
    BB.attach_doors(c, (-.24, 1.06), (-1.30, -.16), (.26, 1.43, .98), .70, zi_top=.56, skip=at_wheel((1.47, -1.36), .33))
    for s, f, r in ((-1, "door_fl", "door_rl"), (1, "door_fr", "door_rr")):                        # обшивка салона одним куском — режем по дверям
        for key, xs in ((f, (-.2, 1.0)), (r, (-1.2, -.2))):
            c.clip(key, [[-1, 0, 0, -xs[0]], [1, 0, 0, xs[1]], [0, -1, 0, -.42], [.03, 1, 0, 1.015], [0, 0, -s, -.60]], role="interior", area=(3, 99))
    lining(BB, c, "hood")
    bay(BB, c, (1.10, 2.14), .22, wheel=1.47, slam=.74)
    under_lid(BB, c)
    c.cap(3000, role="rim", area=(.2, .3)); c.cap(.4, mat="_SS$"); c.cap(4500, mat=A, role="trim", area=(1, 2))
    return dict(budget=92_000, hinges={"trunk": {"ang": 66}},
                meta={"seat": [-.08, 1.13, -.37], "steer": [.47, .88, -.375, .45, .19], "engine": True,
                      "plates": [[2.45, .37, 0, 1], [-2.405, .80, 0, -1, "trunk"]]})


def samara(c, BB):
    c.drop(node="^(nav|nomer)")                                                                    # подпись автора и чужие номера
    M = lambda n: f"Mat_sultan.({n})$"
    c.drop(mat=M("115"))                                                                           # буквы на шинах
    c.role("paint", mat=M("066|004|008|111|095|018|043|032|101"))
    c.role("trim", "#16171a", mat=M("067|019|044|033|102|096|097|020|045|023|048|009|011|022|047|035|104|057|002"))
    c.role("interior", "#24262a", mat=M("061|062|058|063|021|046|034|103|078|079|080|081"))
    c.role("interior", "#6a6d72", mat=M("064"))
    c.role("interior", "#4a4d52", mat=M("060|065"))
    c.role("interior", "#1a1b1e", mat=M("059"))
    tones(c, [((.9, 1.7, .3, 1.1, -1, -.59), GREY), ((.9, 1.7, .3, 1.1, .59, 1), GREY), ((.95, 1.03, .4, 1.1, -.2, .2), GREY),   # щит, арки, стаканы
              ((1.88, 2, .5, .95, -.4, .6), (.10, .105, .11)), ((1.4, 1.7, .4, .72, -.3, .4), (.33, .34, .36)), ((1.45, 1.6, .7, .85, .2, .35), (.60, .62, .65)),
              ((1.8, 2, .6, .845, -.5, -.35), BLACK), ((1.8, 2, .845, .9, -.6, -.28), (.17, .175, .18)), ((1.75, 1.95, .7, .95, .5, .7), WHITE),
              ((1.2, 1.36, .8, .97, -.02, .5), (.60, .62, .65)), ((1.0, 1.12, .6, .95, -.6, -.2), BLACK), ((1.13, 1.34, .82, .9, -.46, -.36), WHITE),
              ((1.1, 1.4, .4, .72, .05, .5), RUST), ((1.48, 1.68, .8, .9, -.1, .2), (.12, .15, .42)), ((1.3, 1.7, .7, .97, -.6, -.2), BLACK)], mat=M("003"))
    shift(c, [0, -.21, 0])                                                                         # подпись висела под машиной — опускаем на колёса
    c.role("glass", mat=M("069|024|049|036|105"))
    c.role("head", "#eef2f6", mat=M("070"))
    c.role("tail", "#c0151a", mat=M("071|010|012"))
    c.drop(mat=M("068"), fn=lambda q: q["c"][0] > 1.8 and abs(q["c"][2]) < .68)                    # оранжевая подложка поверх фар
    c.role("head", "#e07a1c", mat=M("068"), fn=lambda q: q["c"][0] > 1.8)
    c.role("tail", "#d8621a", mat=M("068"), fn=lambda q: q["c"][0] < -1.8)
    c.role("trim", "#101113", mat=M("068"), fn=lambda q: q["role"] is None)
    c.role("tire", "#1a1a1b", mat=M("114")); c.role("rim", "#a9adb3", mat=M("113"))
    c.role("other", "#1b1c1e", node="^wheel34", mat=M("074")); c.role("other", "#80848a", node="^wheel34", mat=M("07[23]"))
    pane(BB, c, mat=M("067"), box=[[.28, .86, -.78], [1.0, 1.33, .78]], area=(.2, 9))              # лобового в исходнике нет
    BB.cut(c, [[1, 0, 0, -1.5], [0, 1, 0, .11]], True, role="trim")                                      # брызговики до земли — подрезать
    for n, k in (("door_lf_ok", "door_fl"), ("door_rf_ok", "door_fr"), ("door_lr_ok", "door_rl"), ("door_rr_ok", "door_rr"), ("bonnet_ok", "hood"), ("boot_ok", "trunk")):
        c.take(k, node="^" + n)
    lining(BB, c, "hood"); under_lid(BB, c)
    c.cap(2600, mat=M("113")); c.cap(900, mat=M("114")); c.cap(.05, node="^wheel34")
    return dict(budget=80_000, hinges={"trunk": {"ang": 68}},
                meta={"seat": [-.06, 1.02, -.34], "steer": [.53, .75, -.34, .5, .19], "engine": True,
                      "plates": [[2.165, .425, 0, 1], [-2.135, .355, 0, -1]]})


def priora(c, BB):
    c.drop(node="headlightglass")
    c.role("paint", mat="^priora_skin$")
    c.role("interior", "#2b2d31", mat="^priora_(leather1|leather1_1|leather1_1.001|polik|salon11|prib)$")
    c.role("interior", "#3c3f45", mat="^priora_(obivka[123]|tor|tor.001|pedals)$")
    c.role("interior", mat="^priora_(salon[12]|prib_1|prib2|prib2_1|misc|misc_1)$")
    c.role("trim", "#17181b", mat="^priora_(black_1|black_dirt|karter|glush)$")
    tones(c, [((1.5, 1.8, .74, .8, 0, .2), (.095, .097, .105)), ((1.55, 1.8, .6, .8, -.34, -.12), BLACK), ((1.38, 1.52, .66, .82, -.3, -.02), BLACK),
              ((1.48, 1.78, .55, .73, -.52, -.32), BLACK), ((1.6, 1.8, .55, .8, .4, .56), WHITE), ((1.45, 1.75, .6, .86, -.63, -.46), WHITE),
              ((1.3, 1.6, .6, .85, -.1, .3), (.50, .51, .54)), ((.9, 2, .1, .55, -.6, .6), (.24, .25, .26))], node="^priora_engine", mat="^priora_(black_1|karter|leather1)$")
    c.role("other", "#a3171b", mat="^priora_red$", node="engine"); c.role("other", "#3a3d42", mat="^priora_red$", fn=lambda q: q["role"] is None)
    c.role("other", "#6d7075", mat="^priora_(bar|klasika)$")
    c.role("glass", mat="vehglass")
    BB.one_layer(c, role="glass")
    c.role("chrome", "#c4c8cd", mat="^priora_mirr_1")
    c.role("head", "#e3e8ee", node="headlight", mat="mirr|Материал"); c.role("head", "#e3e8ee", mat="^Материал$")
    c.role("trim", "#17181b", node="headlight", mat="black")
    c.role("tail", mat="optik_rear"); BB.tint(c, "#c0171c", role="tail")
    c.wheels(.205, mat="^priora_wheel2$")
    c.role("tire", "#1a1a1b", mat="^priora_wheel2$", fn=lambda q: q["role"] == "tire")
    c.role("rim", "#a9adb3", mat="^priora_wheel(2|5)$", fn=lambda q: q["role"] != "tire")
    for n, k in (("(doorglass|door)_FL", "door_fl"), ("(doorglass|door)_FR", "door_fr"), ("(doorglass|door)_RL", "door_rl"), ("(doorglass|door)_RR", "door_rr"), ("hood", "hood"), ("trunk", "trunk")):
        c.take(k, node="^priora_" + n)
    under_lid(BB, c)
    c.role("other", fn=lambda q: q["role"] is None)
    c.role("badge", "#c6cacf", box=[[2.08, .60, -.065], [2.13, .67, .065]], role=["chrome", "paint"], area=(0, .02))                # ладья на решётке и крышке, надписи
    c.role("badge", "#c6cacf", node="^priora_trunk", role="chrome", box=[[-2.08, .85, -.6], [-2.03, .92, .6]], area=(0, .02))
    c.cap(.12, role="badge", fn=lambda q: len(q["tri"]) > 1500)
    dark_arches(c, [(1.335, .30, .45), (-1.205, .30, .45)], .762, node="^priora_body")
    c.cap(3200, mat="wheel2"); c.cap(.35, mat="wheel5"); c.cap(.5, node="priora_trunk", role="chrome"); c.cap(.6, node="bumper_F", role="chrome")
    return dict(budget=82_000, hinges={"trunk": {"ang": 66}},
                meta={"seat": [-.02, 1.09, -.37], "steer": [.46, .83, -.38, .45, .19], "engine": True,
                      "plates": [[2.175, .43, 0, 1], [-2.085, .765, 0, -1, "trunk"]]})


def niva(c, BB):
    c.role("paint", mat="^kuzov$")
    c.role("glass", mat="^(steklo|stecloTon)$"); BB.one_layer(c, role="glass")
    c.role("tire", "#1b1b1c", mat="^plast$", node="^wheel", area=(.9, 9)); c.role("rim", "#b3b7bc", mat="^disk$", node="^wheel")
    c.role("other", "#3a3c40", node="^wheel", fn=lambda q: q["role"] is None)
    c.role("interior", "#6f7278", mat="^SvetPlast$"); c.role("interior", "#2a2b2e", mat="^kovr$")
    c.role("chrome", "#c4c8cd", mat="^(hrom|zerkalo)$")
    c.role("head", "#e8ecf1", mat="^(f1|FZ)$", fn=lambda q: q["c"][0] > 0); c.role("head", "#e07a1c", mat="^pov$", fn=lambda q: q["c"][0] > 0)
    c.role("tail", "#d6d9dd", mat="^(f1|FZ)$", fn=lambda q: q["c"][0] < 0); c.role("tail", "#d8621a", mat="^pov$", fn=lambda q: q["c"][0] < 0)
    c.role("tail", "#c0151a", mat="^(z|RED)$", fn=lambda q: q["c"][0] < -1.2); c.role("other", "#b0181c", mat="^RED$", fn=lambda q: q["role"] is None)
    c.role("trim", "#141518", mat="^chernot$")
    inside = lambda q: q["lo"][0] > -1.6 and q["hi"][0] < .95 and q["lo"][1] > .38 and abs(q["c"][2]) < .72 and q["hi"][2] < .80 and q["lo"][2] > -.80
    c.role("interior", "#34363b", mat="^plast$", fn=lambda q: q["role"] is None and q["node"] in ("Kuzov",) and inside(q))
    c.role("interior", "#34363b", mat="^plast$", node="^(dooP|doorL)", fn=lambda q: q["role"] is None and q["area"] > .3)
    tones(c, [((.98, 1.7, .3, .9, -.9, -.55), DARK), ((.98, 1.7, .3, .9, .55, .9), DARK), ((1.58, 1.7, .5, .75, -.2, .2), (.10, .105, .11)), ((1.1, 1.4, .4, .66, -.05, .05), (.27, .29, .30)),
              ((1.2, 1.3, .75, .9, 0, .1), (.60, .62, .65)), ((1.1, 1.3, .7, .9, .2, .3), BLACK), ((.8, 1.0, .7, 1.0, .4, .65), BLACK), ((1.0, 1.2, .7, .9, .42, .56), WHITE),
              ((.95, 1.08, .5, .8, -.46, -.2), BLACK), ((1.05, 1.4, .65, .92, .1, .35), (.42, .43, .46))],
          mat="^plast$", box=[[.80, .24, -.87], [1.72, .99, .87]], node="^Kuzov", fn=lambda q: q["role"] is None and q["area"] < 1.2)
    c.role("other", "#1c4f9c", mat="^kuzov$", node="^Kuzov", box=[[.85, .6, -.64], [1.55, 1.0, .64]], area=(0, .1))         # крышка бачка
    c.role("trim", "#1a1b1e", fn=lambda q: q["role"] is None)
    for n, k in (("doorL", "door_fl"), ("dooP", "door_fr"), ("Capot", "hood"), ("Bag", "trunk")):
        c.take(k, node="^" + n)
    lining(BB, c, "hood"); under_lid(BB, c)
    c.cap(.5, mat="^disk$"); c.cap(.5, role="interior")
    return dict(budget=84_000, hinges={"trunk": {"ang": 74}, "door_fl": {"ang": 58}, "door_fr": {"ang": 58}},
                meta={"seat": [-.2, 1.24, -.37], "steer": [.32, .99, -.355, .5, .2], "engine": True,
                      "plates": [[1.875, .44, 0, 1], [-1.838, .745, 0, -1, "trunk"]]})


def gwagen(c, BB):
    M = lambda n: f"^({n})Mtl$"
    c.role("paint", mat=M("Doorpaint1"))
    c.role("glass", mat=M("Trunkglass1|Windscreen1"), area=(.2, 9))
    c.drop(mat=M("Trunkglass1"), fn=lambda q: q["role"] is None)                                   # крышки фар
    c.role("tire", "#1a1a1b", mat=M("Wheel0191")); c.role("rim", "#9b9fa6", mat=M("Wheel0171")); c.role("other", "#74777c", mat=M("Wheel0031"))
    c.role("other", "#9c161a", mat=M("Wheel0161"), fn=lambda q: q["col"][:, 0].mean() > .3 and q["col"][:, 1].mean() < .1)
    c.role("tail", "#b5161b", mat=M("Glass1")); c.role("tail", "#8e1216", mat=M("Trunkrearlight1"), fn=lambda q: q["c"][0] < 0)
    c.role("head", "#dfe5ec", mat=M("Trunkrearlight1|Front1"), fn=lambda q: q["c"][0] > 1.5); c.role("head", "#e07a1c", mat=M("Glass003"))
    c.role("chrome", "#c3c7cc", mat=M("Handle1|Mirror1|Logogrille1"))
    c.role("interior", mat=M("Something2|Interior16|Interior1|Interior14|Interior18|Something1|Something15|Carbon1|Harmankardon1|Buttons1"))
    c.role("trim", "#17181b", fn=lambda q: q["role"] is None)
    for q in c.pick(role="interior"):
        q["col"] = np.maximum(q["col"], .13)
    c.drop(role=["trim", "chrome", "other"], box=[[.90, .78, -.96], [1.08, .90, .96]], area=(0, .02))   # «V12 BITURBO» на крыльях, «G 65» и «AMG» сзади
    c.drop(role=["trim", "chrome", "other"], area=(0, .02), fn=lambda q: q["hi"][0] < -1.9 and .85 < q["c"][1] < .97 and abs(q["c"][2]) > .52)
    c.role("badge", "#c6cacf", role=["trim", "chrome"], box=[[2.24, .75, -.10], [2.32, .95, .10]], area=(.002, .03), fn=lambda q: q["size"][2] < .17)           # звезда
    c.role("badge", "#c6cacf", mat=M("Wheel0161"), box=[[-2.40, 1.04, -.21], [-2.37, 1.17, -.08]])
    F = [[-1, 0, 0, .10], [1, 0, 0, .868], [0, -1, 0, -.479], [0, 1, 0, 1.752], [.583, .325, 0, .885]]    # проёмы дверей — по щелям кузова
    R = [[1, 0, 0, -.155], [-1, 0, 0, .975], [0, -1, 0, -.479], [0, 1, 0, 1.752], [-.446, -.283, 0, .1731], [-.519, .047, 0, .5638]]
    for s, f, r in ((-1, "door_fl", "door_rl"), (1, "door_fr", "door_rr")):
        for key, pl in ((f, F), (r, R)):
            carve(c, key, pl + [[0, 0, -s, -.66]], BB, role="paint", area=(.5, 99))
            carve(c, key, pl + [[0, 0, -s, -.70]], BB, role=["trim", "chrome"], area=(.2, 1.2), fn=lambda q: q["size"][0] > 1.5)
    BB.attach_doors(c, (-.13, .90), (-1.0, -.14), (.46, 1.78, 1.2), .66, zi_top=.62, tol=.03, skip=at_wheel((1.58, -1.31), .41))
    bay_junk = lambda q: q["lo"][0] > .94 and q["hi"][0] < 2.22 and q["lo"][1] > .82 and q["hi"][1] < 1.16 and abs(q["c"][2]) < .6 and q["mat"][:5] in ("Wheel", "Somet", "Suspe", "Engin")
    c.drop(fn=lambda q: bay_junk(q) and q["role"] != "paint" and not (q["lo"][1] > 1.02 and q["size"][2] > 1.2))   # плоский поднос вместо мотора
    c.take("hood", box=[[.93, 1.02, -.82], [2.24, 1.26, .82]], role=["paint", "trim", "chrome", "other"], fn=lambda q: abs(q["c"][2]) < .66)
    bay(BB, c, (1.0, 2.16), .42, kind="v8", wheel=1.60)
    under_lid(BB, c)
    c.take("trunk", box=[[-2.5, .6, -.56], [-1.86, 1.86, .56]])
    c.cap(2400, role="rim")
    return dict(budget=92_000, hinges={"trunk": {"a": [0, 1, 0], "o": [-2.03, 1.2, -.53], "ang": -96}},
                meta={"seat": [.02, 1.42, -.40], "steer": [.46, 1.17, -.40, .45, .2], "engine": True, "plates": [[2.39, .5, 0, 1], [-2.13, .50, 0, -1]]})


def undouble(c, mat):
    """SketchUp: материал mat повторяет изнанкой чужие грани — оставляем в нём только своё."""
    key = lambda q: np.sort(np.round(q["pos"][q["tri"]] / 3e-4).astype(np.int64) @ np.array([73856093, 19349663, 83492791]), axis=1)
    seen = set()
    for q in c.parts:
        if q["mat"] != mat:
            seen.update(map(tuple, key(q).tolist()))
    for q in c.parts:
        if q["mat"] == mat:
            keep = np.array([tuple(k) not in seen for k in key(q).tolist()], bool)
            q["tri"], q["g"] = q["tri"][keep], q["g"][keep]
            q["area"] = float(B.tri_area(q["pos"], q["tri"]).sum())
            if len(q["tri"]):
                c._box(q)
    c.parts = [q for q in c.parts if len(q["tri"])]


def twins(c, tol=.02):
    """Одна и та же деталь, положенная дважды, — оставить одну."""
    seen, dead = [], set()
    for q in c.parts:
        k = (q["mat"], len(q["tri"]))
        for k2, lo, hi in seen:
            if k == k2 and k[1] > 1 and np.abs(q["lo"] - lo).max() < tol and np.abs(q["hi"] - hi).max() < tol and abs(q["lo"][2] + q["hi"][2]) > .1:
                dead.add(id(q))
                break
        else:
            seen.append((k, q["lo"], q["hi"]))
    c.parts = [q for q in c.parts if id(q) not in dead]
    return len(dead)


def lc200(c, BB):
    M = lambda n: f"^Material__({n})$"
    undouble(c, "tinted_window")
    c.drop(mat=M("1434|1435|1438"))                                                                # чужие номера
    twins(c)                                                                                       # левая задняя дверь положена дважды
    c.drop(node="^n(1007|971)$")                                                                   # заглушки вместо моторного отсека
    c.role("paint", mat="^body$")
    c.role("glass", mat="^(windows|tinted_window)$"); BB.one_layer(c, role="glass")
    wheel = lambda q: min(abs(q["c"][0] - x) for x in (1.535, -1.305)) < .46 and q["hi"][1] < .83 and abs(q["c"][2]) > .6 and q["size"][0] < .85
    c.role("tire", "#1a1a1b", mat=M("1388"), area=(1.0, 1.2), fn=lambda q: q["hi"][1] < .83 and q["lo"][1] < .03)
    c.role("rim", "#33363a", mat=M("1390"), fn=wheel); c.role("rim", "#aeb2b8", mat=M("1389"), fn=wheel); c.role("other", "#6d7075", mat=M("1390"), fn=lambda q: q["role"] is None)
    c.drop(mat=M("1498"), fn=lambda q: abs(q["c"][0]) > 1.5)                                       # прозрачные крышки фар
    c.role("head", "#e8edf2", mat=M("1398|1437|1412|1411|1440|1408|1399|1436"), fn=lambda q: q["c"][0] > 1.5)
    c.role("head", "#e07a1c", mat=M("1498"))
    c.role("tail", "#b0161b", mat=M("1567|1460|1400|1409|1410")); c.role("tail", "#cfd2d6", mat=M("1399|1408|1436"), fn=lambda q: q["c"][0] < -1.5)
    c.role("chrome", "#c3c7cc", mat=M("1389|1402|1458|1404|1393|1428") + "|^Color_001$", fn=lambda q: q["role"] is None)
    c.role("other", "#8d98ab", mat=M("1572")); c.role("interior", "#5b5e64", mat=M("1415"))
    D = lambda n: f"^n({n})$"
    c.role("interior", "#25272b", node=D("1401|1389|1403|1521|466|464")); c.role("interior", "#34302c", node=D("338|2281|2191|2219|2378"))
    c.role("interior", "#7d6d5a", mat=M("1388"), fn=lambda q: q["role"] is None and -1.3 < q["lo"][0] and q["hi"][0] < .7 and abs(q["c"][2]) < .5 and q["hi"][2] - q["lo"][2] > .2 and .4 < q["lo"][1] and q["hi"][1] < 1.6)
    c.role("trim", "#17181b", fn=lambda q: q["role"] is None)
    c.role("badge", "#c6cacf", mat="^Color_001$"); c.role("badge", "#c6cacf", role="chrome", box=[[2.38, .93, -.085], [2.45, 1.06, .085]]); c.role("badge", "#c6cacf", role="chrome", box=[[-2.39, 1.11, -.095], [-2.34, 1.24, .095]])
    BB.cut(c, [[0, 1, 0, 1.035]], node=D("466"))                                                   # обшивка — на верхнюю и нижнюю створки
    BB.attach_doors(c, (-.15, 1.03), (-1.17, -.05), (.44, 1.80, 1.26), .66, zi_top=.64, tol=.02,
                    skip=lambda q: q["node"] in ("n1449", "n1469", "n1891", "n1803") or at_wheel((1.535, -1.305), .405)(q) or q["role"] != "paint" and
                    (q["hi"][0] < -.055 and q["lo"][0] > -.16 and abs(q["c"][2]) < .74 or q["lo"][0] > .76 and .95 < q["lo"][1] and q["hi"][1] < 1.27 and abs(q["c"][2]) < .75))    # стойка с ремнём, края торпедо
    c.take("hood", role=["paint", "trim"], box=[[1.08, 1.0, -.86], [2.42, 1.3, .86]], area=(1.5, 9))
    c.take("trunk", box=[[-2.6, 1.02, -.80], [-1.9, 1.86, .80]])
    c.take("trunk2", box=[[-2.6, .63, -.80], [-2.15, 1.05, .80]], fn=lambda q: q["size"][1] > .02)
    bay(BB, c, (1.12, 2.17), .45, kind="v8", wheel=1.55, slam=.72)
    under_lid(BB, c)
    c.cap(.35, node=D("1521")); c.cap(.5, role="rim"); c.cap(.6, node=D("1401|1389"))
    return dict(budget=96_000, hinges={"trunk": {"o": [-1.97, 1.79, 0], "ang": 74}, "trunk2": {"a": [0, 0, 1], "o": [-2.31, .66, 0], "ang": 86}},
                meta={"seat": [.15, 1.45, -.45], "steer": [.59, 1.09, -.45, .5, .2], "engine": True, "plates": [[2.47, .685, 0, 1], [-2.375, .925, 0, -1, "trunk2"]]})


def under_lid(BB, c, key="hood", pad=.014, zone=.15):
    """Ничего не торчит сквозь закрытую крышку: верх деталей поджимаем под её изнанку (порядок «крышка бачка выше бачка» сохраняется)."""
    try:
        from embreex import rtcore_scene as rtcs
        from embreex.mesh_construction import TriangleMesh
    except ImportError:
        return
    gid = BB.KEYS.index(key) + 1
    T = np.concatenate([q["pos"][q["tri"][q["g"] == gid]] for q in c.parts if (q["g"] == gid).any() and q["role"] != "badge"])
    lo, hi = T.reshape(-1, 3).min(0), T.reshape(-1, 3).max(0)
    sc = rtcs.EmbreeScene()
    TriangleMesh(sc, T.astype(np.float32))
    n = 0
    for q in c.parts:
        if q["role"] in ("paint", "glass", "head", "tail", "tire", "rim", "badge") or (q["g"] != 0).any() or (q["hi"] < lo).any() or (q["lo"] > hi).any():
            continue
        if q["mat"] != "bay" and q["lo"][0] > hi[0] - .16:                                          # корпуса фар и решётка — на своём месте
            continue
        P = q["pos"]
        o = np.stack([P[:, 0], np.full(len(P), .25), P[:, 2]], 1).astype(np.float32)
        r = sc.run(o, np.tile(np.array([0, 1, 0], np.float32), (len(P), 1)), query="DISTANCE")
        H = np.where(r < 1e6, .25 + r, np.inf)
        over = float((P[:, 1] - (H - pad)).max())
        if over <= 0 or over > .30 or q["lo"][1] > hi[1] - .02:
            continue
        y0 = H - zone
        m = P[:, 1] > y0
        q["pos"] = P.copy()
        q["pos"][m, 1] = y0[m] + (P[m, 1] - y0[m]) * (zone - pad) / (zone + over)
        q["nrm"] = None if q["mat"] != "bay" else q["nrm"]
        c._box(q)
        n += 1
    B.log(f"  под крышку поджато кусков: {n}")


def frunk(BB, c, x, y, deep=.0, key="hood"):
    """Передний багажник у заднемоторной машины: ковровая ванна, сумка с инструментом, бачки у щита."""
    K = Kit()
    x0, x1 = x
    ew, eh = lid_edge(BB, c, key, x)
    CARPET, RIM = (.075, .077, .083), (.12, .125, .135)
    xs = np.linspace(x0, x1, 11)
    f = lambda X: np.clip(min((X - x0) / .06, (x1 - X) / .06), 0, 1)
    for s in (-1, 1):
        K.grid([[[X, eh(X) - .012, s * (ew(X) + .004)], [X, eh(X) - .045, s * (ew(X) - .05)], [X, eh(X) - .06, s * (ew(X) - .12)], [X, eh(X) - .10, s * (ew(X) - .17)],
                 [X, y + .05, s * (ew(X) - .20)], [X, y + .01, s * (ew(X) - .25)], [X, y, 0]] for X in xs], CARPET)
    for X, s in ((x0, 1), (x1, -1)):
        w = float(ew(X)) - .02
        K.grid([[[X + s * d, yy, z] for z in np.linspace(-w, w, 7)] for d, yy in ((0, float(eh(X)) - .02), (.05, float(eh(X)) - .06), (.07, y + .04), (.12, y))], CARPET)
    L = x1 - x0
    top = float(eh(x0 + .15 * L))
    K.box([x0 + .10, top - .075, 0], [.17, .05, float(ew(x0 + .1)) * 1.45], RIM, soft=8)          # кожух у щита
    K.cyl([x0 + .10, top - .045, -.30], .028, .03, BLUE, seg=16); K.cyl([x0 + .10, top - .045, .30], .026, .03, YELLOW, seg=16)
    K.box([x0 + .42 * L, y + .09, .16], [.30, .15, .26], (.10, .10, .105), soft=4)                 # сумка
    K.tube([[x0 + .42 * L - .08, y + .155, .10], [x0 + .42 * L - .06, y + .20, .16], [x0 + .42 * L - .08, y + .155, .22]], .010, (.25, .18, .12))
    K.box([x0 + .42 * L, y + .165, .16], [.27, .006, .012], STEEL, soft=8)
    K.box([x0 + .40 * L, y + .045, -.20], [.34, .07, .22], (.36, .06, .06), soft=5)                # аптечка и знак
    K.box([x0 + .40 * L, y + .082, -.20], [.10, .004, .035], WHITE); K.box([x0 + .40 * L, y + .0825, -.20], [.035, .004, .10], WHITE)
    K.put(BB, c)


def scoop(BB, c, x, deep=.30, **kw):
    """Вычистить место под крышкой: заглушки и усилители, которые закрыли бы багажник."""
    ew, eh = lid_edge(BB, c, "hood", x)
    for q in c.split(lambda q, p: (p[:, 0] > x[0] + .01) & (p[:, 0] < x[1] - .01) & (np.abs(p[:, 2]) < ew(p[:, 0]) - .035) & (p[:, 1] > eh(p[:, 0]) - deep), **kw):
        q["role"] = "dead"
    c.drop(role="dead")


def p911(c, BB, rs=False):
    c.drop(node="blur|^DamageGlass|CINTURE_OFF"); c.drop(mat="^INT_Windows|^INT_Extra_Belts", fn=lambda q: q["mat"].startswith("INT_W") or not rs)
    if not rs:                                                                                     # гражданская: без антикрыла и каркаса
        c.drop(node="^(GEO_Wing|GEO_Body_SUB2|Rollbar)"); c.drop(node="CINTURE|^polymsh_extracted24|^RearSpoiler")
    front = lambda q: q["c"][0] > 0
    c.role("paint", mat="^(EXT|INT)_Carpaint\\.")
    c.role("trim", "#17181b", mat="^EXT_(Carpaint_Plast|Mechanics_Flat|grid)")
    c.role("other", "#8d9197", mat="^EXT_(Mechanics_alum|Carpaint_Alumi)")
    c.role("glass", mat="^EXT_Glass_Windows"); BB.one_layer(c, role="glass")
    c.drop(mat="^EXT_Glass_light_EX", fn=front)
    c.role("tail", "#a5141a", mat="^EXT_(Glass_light_EX|Glass_Light_IN|Front_Light|Flat_Light)", fn=lambda q: not front(q))
    c.role("head", "#e3e8ee", mat="^EXT_(Front_Light|Flat_Light)", fn=front)
    c.role("tire", "#1a1a1b", mat="^EXT_Tyre"); c.role("rim", "#2b2d31" if rs else "#a4a8ae", mat="^EXT_Rim")
    c.role("other", "#74777c", mat="^EXT_Disc"); c.role("other", "#c79a12" if rs else "#a3171b", mat="^Brake_Caliper")
    c.role("chrome", "#c3c7cc", mat="^(MIRROR|INT_Metal_Alu)")
    c.role("paint" if rs else "trim", mat="^INT_Metal_Rollbar")
    c.role("interior", "#24262a", mat="^INT_(Alcantara|Carpet|Plastic|Carbon|DECALS_(Flat|Rubber))"); c.role("interior", "#3a3c41", mat="^INT_Skin_Grey")
    c.role("interior", "#8c1d20", mat="^INT_(Skin_White|Extra_Belts|Stich|Belts)")
    c.role("interior", fn=lambda q: q["role"] is None and q["mat"].startswith("INT")); c.role("trim", "#17181b", fn=lambda q: q["role"] is None)
    c.take("door_fl", node="^GEO_(Door_L|window_L\\.|Door_HR|Mirror_L|stich1)"); c.take("door_fr", node="^(GEO_(Door_R|window_L1|Mirror_R|Stich2)|INT_Plastic_Flat2)")
    c.take("hood", node="^GEO_MotorHood")
    if not rs:
        c.drop(fn=lambda q: q["hi"][0] < -1.7 and q["lo"][1] > .93 and q["area"] < .02)            # болты от антикрыла
    scoop(BB, c, (.74, 2.06), node="^GEO_Body_SUB3")
    frunk(BB, c, (.79, 2.02), .42)
    c.cap(2200, role="rim"); c.cap(.35, role="interior", fn=lambda q: len(q["tri"]) > 400); c.cap(.5, role="chrome", fn=lambda q: len(q["tri"]) > 200)
    return dict(budget=92_000, hinges={"hood": {"ang": 62}},
                meta={"seat": [-.22, 1.06, -.36], "steer": [.23, .79, -.335, .45, .18], "engine": True, "frunk": True, "plates": [[2.285, .33, 0, 1], [-2.285, .50, 0, -1]]})


def p911rs(c, BB):
    return p911(c, BB, rs=True)


def huracan(c, BB):
    c.drop(mat="^(HuracanPlate|BadgeMat|HeadrestLogo|GlassGoogle_1)"); c.drop(node="Logo|_TextSeats|InteriorTilling")
    c.drop(fn=lambda q: q["hi"][1] < .06)                                                          # обрывки у начала координат
    front = lambda q: q["c"][0] > 0
    c.role("paint", mat="^CarPaint03", fn=lambda q: q["col"][:, 1].mean() > .3 or q["node"].startswith("HU_EVO_FLUO_CarbodyTop"))
    c.role("trim", "#141518", mat="^CarPaint03", fn=lambda q: q["role"] is None)
    c.role("trim", "#17181b", mat="^(BlackShader|Griglia)")
    c.role("glass", mat="^GlassGoogle$"); BB.one_layer(c, role="glass")
    c.wheels(.258, mat="^Wheel$"); BB.tint(c, "#1a1a1b", role="tire"); c.role("rim", "#8f939a", role="rim")
    c.role("other", "#c79a12", mat="^BrakeShdr"); c.role("chrome", "#c3c7cc", mat="^SilverMetal")
    c.role("head", mat="^Light", fn=front); c.role("tail", mat="^Light", fn=lambda q: not front(q))
    for q in c.pick(role="head"):
        q["col"] = np.clip(.20 + q["col"] * 1.1, 0, 1)
    for q in c.pick(role="tail"):
        q["col"] = np.clip(np.stack([.30 + q["col"].max(1) * .7, q["col"][:, 1] * .15, q["col"][:, 2] * .15], 1), 0, 1)
    c.role("other", mat="^Engine")
    c.role("interior", "#2a2c30", node="^(BlackLeather|SeatsUnder|Seats_Black|Object)"); c.role("interior", "#8f6a45", node="^YellowLeather")
    c.role("interior", "#22242a", mat="^HMI"); c.role("interior", "#26282c", mat="^BlackShader", node="Int_(Cockpit|Framing)|^Door|LeveCambio|RearGear")
    c.role("interior", fn=lambda q: q["role"] is None)
    c.take("hood", role="paint", box=[[1.1, .5, -.8], [2.1, .86, .8]], area=(1, 3))
    scoop(BB, c, (1.17, 2.06), .46, fn=lambda q: not (q["g"] == 1).any() and "Wiper" not in q["node"] and (q["role"] in ("trim", "interior") or q["role"] == "paint" and q["area"] < .1))
    frunk(BB, c, (1.20, 2.02), .34)
    BB.attach_doors(c, (-.62, .82), None, (.19, 1.10, .84), .60, zi_top=.60, tol=.0, skip=lambda q: "Contrast" in q["node"] and "Door" not in q["node"] or "Seal" in q["node"] and "Window" not in q["node"])
    c.cap(.12, mat="^Engine"); c.cap(.08, mat="^BrakeShdr"); c.cap(.10, node="InnerMisc_A|Seals_black"); c.cap(.3, mat="^SeatsShdr"); c.cap(.45, mat="^Interior$"); c.cap(.3, node="BackDamper|Int_Framing")
    return dict(budget=95_000, hinges={"hood": {"ang": 58}},
                meta={"seat": [-.20, 1.0, -.38], "steer": [.42, .76, -.36, .42, .18], "engine": True, "frunk": True, "plates": [[2.265, .28, 0, 1], [-2.175, .58, 0, -1]]})


def dark_arches(c, wheels, zmax, **kw):
    """Внутри колёсных арок темно, а не в цвет кузова. wheels — [(x, радиус арки)], ось на высоте радиуса колеса."""
    for q in c.split(lambda q, p: np.any([(np.hypot(p[:, 0] - x, p[:, 1] - y) < r) & (np.abs(p[:, 2]) < zmax) for x, y, r in wheels], 0), role="paint", **kw):
        q["role"], q["col"] = "trim", np.tile(np.array([.085, .087, .095]), (len(q["pos"]), 1))


def lining(BB, c, key, d=.012, col=(.17, .172, .18)):
    """У однослойной крышки нет изнанки — кладём подкладку на d ниже."""
    gid = BB.KEYS.index(key) + 1
    for q in [q for q in c.parts if q["role"] == "paint" and (q["g"] == gid).any()]:
        P = q["pos"][q["tri"]]
        n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
        n[n[:, 1] < 0] *= -1
        acc = np.zeros_like(q["pos"])
        for j in range(3):
            np.add.at(acc, q["tri"][:, j], n)
        first, inv = B.weld(q["pos"], np.arange(len(q["pos"])).reshape(-1, 1), eps=1e-4)
        s = np.zeros((len(first), 3)); np.add.at(s, inv[:, 0], acc)
        n = s[inv[:, 0]]
        r = {**q, "role": "trim", "mat": "lining", "nrm": None, "tri": q["tri"][:, [0, 2, 1]], "g": q["g"].copy(), "cap": .5,
             "pos": q["pos"] - d * n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12), "col": np.tile(np.array(col), (len(q["pos"]), 1))}
        c._box(r)
        c.parts.append(r)


def alphard(c, BB):
    M = lambda n: f"^({n})$"
    c.drop(mat=M("Metallic_5|Metallic_9|Material_34|Metallic_10"))                                 # чужие номера
    front = lambda q: q["c"][0] > 1.5
    c.role("paint", mat=M("Metallic|Metallic\\.001"))
    c.role("glass", mat=M("Glass|Metallic_7|Metallic_4|glass7")); BB.one_layer(c, role="glass")
    c.role("tire", "#1a1a1b", mat=M("tyre1")); c.role("rim", "#a4a8ae", mat=M("Metallic_13")); c.role("other", "#74777c", mat=M("Metallic_1"))
    c.drop(mat=M("Metallic_8"), fn=front)                                                          # матовые колпаки поверх фар
    c.role("head", "#dfe5ec", mat=M("chrome_1"), fn=lambda q: front(q) and abs(q["c"][2]) > .4)
    c.role("tail", "#b0161b", mat=M("plt4|Translucent|chrome_1|chrome_2|Metallic_8"), fn=lambda q: q["c"][0] < -1.5)
    c.role("chrome", "#c3c7cc", mat=M("Chrome|chrome_1|chrome_2"))
    c.role("interior", "#8d8577", mat=M("Color_M053")); c.role("interior", "#5d5850", mat=M("0131_Silver3")); c.role("interior", "#2b2c30", mat=M("Color_M051|Metallic_11|Metallic_12"))
    c.role("interior", "#6b4a2e", mat=M("0034_Wheat"))
    c.role("trim", "#17181b", fn=lambda q: q["role"] is None)
    c.role("badge", "#c6cacf", node="^Mesh_(317|319|96|40|53|55|51)$")
    c.take("hood", role="paint", box=[[1.5, .98, -.76], [2.26, 1.27, .76]], area=(.4, 1))
    lining(BB, c, "hood")
    BB.attach_doors(c, (.07, 1.18), None, (.22, 1.76, 1.24), .66, zi_top=.68, tol=.02, skip=at_wheel((1.535, -1.34), .335))
    bay(BB, c, (1.60, 2.10), .32, wheel=1.78, slam=.62)
    under_lid(BB, c)
    c.take("trunk", box=[[-2.45, .52, -.80], [-2.02, 1.80, .80]], fn=lambda q: q["hi"][1] > .8 and q["mat"] != "Metallic" or q["c"][1] > .6 and q["size"][1] > .1)
    c.take("trunk", box=[[-2.45, 1.74, -.72], [-1.92, 1.92, .72]])
    c.cap(.35, role=["chrome", "head", "tail", "badge"], fn=lambda q: len(q["tri"]) > 250); c.cap(.5, role="rim"); c.cap(400, mat=M("Black_Plastic1"), fn=lambda q: len(q["tri"]) > 1000)
    return dict(budget=90_000, hinges={"trunk": {"o": [-1.95, 1.81, 0], "ang": 80}},
                meta={"seat": [.26, 1.42, -.40], "steer": [.72, 1.16, -.40, .55, .2], "engine": True, "plates": [[2.43, .42, 0, 1], [-2.40, .95, 0, -1, "trunk"]]})
