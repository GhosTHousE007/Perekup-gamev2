#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Общие 3D-модели по типу кузова (купе, универсал, внедорожник, хэтчбек, пикап, минивэн) → формат игры.

  python3 tools/models/build_bodies.py <папка с GLB> [coupe wagon suv hatch pickup van] [--out app/static/models/bodies]

GLB — исходник со Sketchfab, пересохранённый в Blender: нос в +X, верх +Y, метры, колёса на земле (blender_norm.py).
Правила сборки у каждой машины свои (функции ниже): какие материалы — кузов, стекло, свет; какие куски — двери, капот,
багажник (у пикапа — борт, у фургона — две распашные створки); что внутри не видно и не нужно.
Дальше — общая часть из build_model.py: панели как у E34, упрощение, петли, запись .bin. После сборки — pack.py pack.
"""
import math
import os
import re
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_model as B  # noqa: E402

DOORS = ("door_fl", "door_fr", "door_rl", "door_rr")
KEYS = ("hood", "trunk", "trunk2") + DOORS


class Car:
    """Машина, разобранная на связные куски: каждому — роль (цвет в шейдере) и открывающаяся деталь."""

    def __init__(self, path):
        parts, _ = B.load_any(path)
        self.dir = os.path.dirname(path)
        self.parts = []
        for p in parts:
            _, col = B.albedo(p)
            tri = p["tri"]
            tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]
            if not len(tri):
                continue
            lab, n = B.components(p["pos"], tri)
            tp = p["pos"][tri]
            area = B.tri_area(p["pos"], tri)
            alpha = None
            if p["img"] is not None and p["uv"] is not None:
                uvc = (p["uv"][tri[:, 0]] + p["uv"][tri[:, 1]] + p["uv"][tri[:, 2]]) / 3
                alpha = B.sample(p["img"], uvc)[:, 3]
            order = np.argsort(lab, kind="stable")
            cut = np.searchsorted(lab[order], np.arange(n + 1))
            for c in range(n):
                ix = order[cut[c]:cut[c + 1]]
                if not len(ix):
                    continue
                v = tp[ix].reshape(-1, 3)
                used, inv = np.unique(tri[ix].reshape(-1), return_inverse=True)
                q = {"mat": p["info"]["mat"], "node": p["info"].get("node", ""), "pos": p["pos"][used], "col": col[used],
                     "nrm": p["nrm"][used] if p["nrm"] is not None else None, "tri": inv.reshape(-1, 3),
                     "area": float(area[ix].sum()), "alpha": float(alpha[ix].mean()) if alpha is not None else 1.0,
                     "role": None, "g": np.zeros(len(ix), np.uint8), "cap": None}
                self._box(q)
                if q["nrm"] is not None:                  # зеркальные детали бывают вывернуты: лицо грани — туда же, куда нормаль
                    t = q["tri"]
                    P = q["pos"][t]
                    n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
                    if (n * q["nrm"][t].sum(1)).sum() < 0:
                        q["tri"] = t[:, [0, 2, 1]]
                self.parts.append(q)

    def orient(self):
        """Лицо граней — туда, откуда на них смотрят. Из каждой грани в обе стороны пускаем лучи (стёкла прозрачны):
        где свободнее, там и лицо. Сомнительные грани решают соседи по куску. Нужен embreex; без него всё остаётся как в исходнике."""
        try:
            from embreex import rtcore_scene as rtcs
            from embreex.mesh_construction import TriangleMesh
        except ImportError:
            B.log("нет embreex — изнанку граней не проверяю")
            return
        from collections import deque
        solid = [q for q in self.parts if q["role"] != "glass"]
        scene = rtcs.EmbreeScene()
        TriangleMesh(scene, np.concatenate([q["pos"][q["tri"]] for q in solid]).astype(np.float32))
        rng = np.random.default_rng(7)
        K = 24
        D = rng.normal(size=(K, 3)); D /= np.linalg.norm(D, axis=1, keepdims=True)
        fixed = 0
        for q in self.parts:
            t = q["tri"]
            n = len(t)
            P = q["pos"][t]
            N = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
            L = np.linalg.norm(N, axis=1, keepdims=True)
            N = N / np.maximum(L, 1e-12)
            cen = P.mean(1)
            d = np.zeros(n)
            for sgn in (1, -1):
                o = np.repeat(cen + sgn * N * 8e-4, K, 0)
                v = np.tile(D, (n, 1)) + np.repeat(sgn * N, K, 0) * 1.02       # по косинусу вокруг нормали
                v /= np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)
                r = scene.run(o.astype(np.float32), v.astype(np.float32), query="DISTANCE")
                r = np.minimum(np.where(r > 1e30, 6, r), 6).reshape(n, K)
                d += sgn * (np.sqrt(r).mean(1))
            first, w = B.weld(q["pos"], t, eps=1e-4)
            E = np.concatenate([w[:, [0, 1]], w[:, [1, 2]], w[:, [2, 0]]])
            face = np.tile(np.arange(n), 3)
            key = np.sort(E, 1)
            order = np.lexsort((key[:, 1], key[:, 0]))
            k = key[order]
            start = np.nonzero(np.r_[True, (k[1:] != k[:-1]).any(1)])[0]
            cnt = np.diff(np.r_[start, len(k)])
            nb = [[] for _ in range(n)]
            for s0 in start[cnt == 2]:
                e1, e2 = order[s0], order[s0 + 1]
                same = E[e1, 0] == E[e2, 0]                # общее ребро в одну сторону — соседи смотрят в разные
                nb[face[e1]].append((face[e2], same)); nb[face[e2]].append((face[e1], same))
            rel = np.zeros(n, bool); lab = np.full(n, -1); m = 0
            for i in range(n):
                if lab[i] >= 0:
                    continue
                dq = deque([i]); lab[i] = m
                while dq:
                    f = dq.popleft()
                    for g, same in nb[f]:
                        if lab[g] < 0:
                            lab[g] = m; rel[g] = rel[f] ^ same; dq.append(g)
                m += 1
            vote = np.bincount(lab, d * L[:, 0] * np.where(rel, -1, 1), m)
            flip = rel ^ (vote[lab] < 0)
            sure = np.abs(d) > .55
            flip = np.where(sure, d < 0, flip)
            fixed += int(flip.sum())
            q["tri"] = np.where(flip[:, None], t[:, [0, 2, 1]], t)
            if q["nrm"] is not None:                       # нормали — в ту же сторону, что и лицо
                T3 = q["tri"]
                PP = q["pos"][T3]
                fn = np.cross(PP[:, 1] - PP[:, 0], PP[:, 2] - PP[:, 0])
                acc = np.zeros_like(q["pos"])
                for j in range(3):
                    np.add.at(acc, T3[:, j], fn)
                bad = (acc * q["nrm"]).sum(1) < 0
                q["nrm"] = np.where(bad[:, None], -q["nrm"], q["nrm"])
        B.log(f"  развёрнуто граней: {fixed}")

    def single(self, inward=.0, **kw):
        """SketchUp даёт каждую грань дважды (лицо и изнанка): оставляем одну. inward — вдавить внутрь, чтобы подложка
        не проступала сквозь краску. Куда смотрит грань, решает orient()."""
        seen = set()
        mid = np.array([0, .75, 0.])
        for q in sorted(self.pick(**kw), key=lambda q: -q["area"]):
            P = q["pos"][q["tri"]]
            n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
            out = ((P.mean(1) - [0, 0, 0] - mid) * n * [.25, 1, 1]).sum(1)
            key = np.sort(np.round(P / 2e-4).astype(np.int64) @ np.array([73856093, 19349663, 83492791]), axis=1)
            keep = np.zeros(len(P), bool)
            for i in np.argsort(-out):
                k = (int(key[i, 0]), int(key[i, 1]), int(key[i, 2]))
                if k not in seen:
                    seen.add(k); keep[i] = True
            q["tri"], q["g"] = q["tri"][keep], q["g"][keep]
            if not keep.any():
                q["role"] = "dead"
                continue
            q["area"] = float(B.tri_area(q["pos"], q["tri"]).sum())
            if inward:
                P = q["pos"][q["tri"]]
                n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
                n[((P.mean(1) - mid) * n * [.25, 1, 1]).sum(1) < 0] *= -1
                fn = np.zeros_like(q["pos"])
                for j in range(3):
                    np.add.at(fn, q["tri"][:, j], n)
                first, inv = B.weld(q["pos"], np.arange(len(q["pos"])).reshape(-1, 1), eps=1e-4)
                acc = np.zeros((len(first), 3)); np.add.at(acc, inv[:, 0], fn)
                fn = acc[inv[:, 0]]
                q["pos"] = q["pos"] - inward * fn / np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
            self._box(q)
        self.drop(role="dead")

    @staticmethod
    def _box(q):
        v = q["pos"][q["tri"]].reshape(-1, 3)
        q["lo"], q["hi"] = v.min(0), v.max(0)
        q["c"] = (q["lo"] + q["hi"]) / 2
        q["size"] = q["hi"] - q["lo"]

    # ---------- выбор кусков
    def pick(self, mat=None, node=None, role=None, box=None, tol=.0, area=None, fn=None):
        rm, rn = mat and re.compile(mat), node and re.compile(node)
        for q in self.parts:
            if rm and not rm.search(q["mat"]):
                continue
            if rn and not rn.search(q["node"]):
                continue
            if role and q["role"] not in (role if isinstance(role, (list, tuple, set)) else (role,)):
                continue
            if box is not None and not ((q["lo"] >= np.array(box[0]) - tol).all() and (q["hi"] <= np.array(box[1]) + tol).all()):
                continue
            if area is not None and not (area[0] <= q["area"] < area[1]):
                continue
            if fn and not fn(q):
                continue
            yield q

    def role(self, r, color=None, cap=None, **kw):
        for q in list(self.pick(**kw)):
            q["role"] = r
            if color is not None:
                q["col"] = np.tile(np.array(B.hex_rgb(color) if isinstance(color, str) else color, float), (len(q["pos"]), 1))
            if cap is not None:
                q["cap"] = cap

    def drop(self, **kw):
        dead = {id(q) for q in self.pick(**kw)}
        self.parts = [q for q in self.parts if id(q) not in dead]
        return len(dead)

    def cap(self, share, **kw):
        """Сколько треугольников оставить куску: доля (<=1) или число."""
        for q in self.pick(**kw):
            q["cap"] = share

    # ---------- разрезать куски по признаку треугольника
    def split(self, test, **kw):
        """test(q, центры треугольников) → маска; куски делятся на две части, вторые возвращаются списком."""
        out, new = [], []
        chosen = {id(q) for q in self.pick(**kw)}
        for q in self.parts:
            if id(q) not in chosen:
                out.append(q)
                continue
            m = np.asarray(test(q, q["pos"][q["tri"]].mean(1)), bool)
            for mask, dst in ((~m, None), (m, new)):
                if not mask.any():
                    continue
                r = {**q, "tri": q["tri"][mask], "g": q["g"][mask], "area": float(B.tri_area(q["pos"], q["tri"][mask]).sum())}
                self._box(r)
                out.append(r)
                if dst is not None:
                    dst.append(r)
        self.parts = out
        return new

    def clip(self, key, planes, **kw):
        """Вырезать деталь плоскостями: n·p ≤ c для всех. Линия разреза ровная."""
        gid = KEYS.index(key) + 1
        P = [(np.array(pl[:3], float) / np.linalg.norm(pl[:3]), float(pl[3]) / np.linalg.norm(pl[:3])) for pl in planes]
        for q in self.pick(**kw):
            if any((q["pos"] @ n - c).min() > 0 for n, c in P):
                continue
            q["info"] = {}
            q["_mk"], q["uv"] = q["g"], None
            for n, c in P:
                B._split_plane(q, n, c)
            cen = q["pos"][q["tri"]].mean(1)
            inside = np.ones(len(cen), bool)
            for n, c in P:
                inside &= cen @ n <= c + 1e-6
            q["_mk"][inside & (q["_mk"] == 0)] = gid
            q["g"] = q.pop("_mk")

    def take(self, key, **kw):
        gid = KEYS.index(key) + 1
        for q in self.pick(**kw):
            q["g"][q["g"] == 0] = gid

    def mirror_doors(self, f):
        """Правило для левой и правой стороны: f(сторона, перед, зад) — сторона −1 слева, +1 справа."""
        f(-1, "door_fl", "door_rl")
        f(1, "door_fr", "door_rr")

    def wheels(self, tire_r, **kw):
        """Колесо одним материалом: шина — снаружи радиуса tire_r, диск — внутри. Центры — по самим колёсам."""
        qs = list(self.pick(**kw))
        P = np.concatenate([q["pos"] for q in qs])
        cen = []
        for sx in (1, -1):
            for sz in (-1, 1):
                w = P[(np.sign(P[:, 0]) == sx) & (np.sign(P[:, 2]) == sz)]
                a, b = w.min(0), w.max(0)
                cen.append(((a + b) / 2, (b[0] - a[0]) / 2))
        self.cen = cen

        def is_tire(q, c):
            d = np.min([np.where(np.sign(c[:, 2]) == np.sign(o[2]), np.hypot(c[:, 0] - o[0], c[:, 1] - o[1]), 9) for o, _ in cen], 0)
            return d > tire_r
        ids = {id(q) for q in qs}
        for q in self.split(is_tire, fn=lambda q: id(q) in ids):
            q["role"] = "tire"
        for q in self.parts:
            if id(q) in ids or q["role"] is None and any(q["mat"] == x["mat"] and q["node"] == x["node"] for x in qs):
                q["role"] = q["role"] or "rim"

    # ---------- в формат build_model
    def center(self, meta, hinges):
        """Середина машины — в нуле: в мастерской и меню она крутится вокруг своей середины."""
        x = np.concatenate([q["pos"][q["tri"], 0].ravel() for q in self.parts if q["area"] > .01])     # без случайных крошек
        cx = float(x.min() + x.max()) / 2
        if abs(cx) < .05:
            return
        for q in self.parts:
            q["pos"] = q["pos"] - [cx, 0, 0]
            self._box(q)
        for k in ("seat", "steer"):
            if meta.get(k):
                meta[k] = [round(meta[k][0] - cx, 4)] + list(meta[k][1:])
        if meta.get("plates"):
            meta["plates"] = [[round(p[0] - cx, 4)] + list(p[1:]) for p in meta["plates"]]
        for h in hinges.values():
            if h.get("o"):
                h["o"] = [h["o"][0] - cx] + list(h["o"][1:])

    def finish(self, key, out, budget, meta, hinges, roof=.7):
        self.center(meta, hinges)
        self.orient()
        parts = []
        by = {}
        for q in self.parts:
            if q["role"] is None:
                q["role"] = "other"
            by.setdefault(q["role"], [0, 0.0])
            by[q["role"]][0] += len(q["tri"]); by[q["role"]][1] += q["area"]
        for q in self.parts:
            n = len(q["tri"])
            cap = q["cap"]
            if cap is not None:
                want = int(n * cap) if cap <= 1 else int(cap)
                if want < n * .95:
                    first, t = B.weld(q["pos"], q["tri"])
                    old = q["pos"][q["tri"]].mean(1)
                    V, F = B.decimate(q["pos"][first], t, max(want, 8), border=False)
                    if not len(F):
                        continue
                    near = B.cKDTree(q["pos"]).query(V)[1]
                    g = q["g"][B.cKDTree(old).query(V[F].mean(1))[1]]
                    q = {**q, "pos": V, "tri": F, "col": q["col"][near], "nrm": None, "g": g}
            parts.append({"pos": q["pos"], "nrm": q["nrm"], "uv": None, "col": q["col"], "tri": q["tri"], "img": None, "role": q["role"],
                          "grp": q["g"], "info": {"mat": q["mat"], "name": q["mat"], "node": q["node"], "base": [1, 1, 1, 1], "tex_id": None}})
        B.log(f"{key}: " + ", ".join(f"{r} {n[0]}" for r, n in sorted(by.items(), key=lambda kv: -kv[1][0])))
        used = [k for i, k in enumerate(KEYS) if any((p["grp"] == i + 1).any() for p in parts)]
        ren = np.zeros(len(KEYS) + 1, np.uint8)
        for i, k in enumerate(used):
            ren[KEYS.index(k) + 1] = i + 1
        for p in parts:
            p["grp"] = ren[p["grp"]]
        H = []
        for i, k in enumerate(used):
            P = np.concatenate([p["pos"][p["tri"][p["grp"] == i + 1]].reshape(-1, 3) for p in parts if (p["grp"] == i + 1).any()])
            H.append(hinge(k, P, hinges.get(k) or {}))
            B.log(f"  «{k}»: {len(P) // 3} тр., петля {H[-1]['o']} ось {H[-1]['a']} угол {math.degrees(H[-1]['ang']):.0f}°")
        parts = B.split_panels(B.assign_panels(parts, H, roof, cut=True))
        groups = B.build_groups(parts, use_tex=False)
        # краска — главное, что видно: её не упрощаем (и нормали родные, блики ровные), остальное — до бюджета
        body = [g for g in groups if g["role"] == "paint"]
        rest = [g for g in groups if g["role"] != "paint"]
        n = sum(len(g["tri"]) for g in body)
        md = B.reduce_groups(body, 10 ** 9) + B.reduce_groups(rest, max(budget - n, 20_000), 2500)
        m = B.meta_for(md)
        m["hinges"] = H
        m["parts"] = B.panel_boxes(md)
        if meta.get("wheels"):
            m["wheels"] = meta["wheels"]
        if m.get("wheels"):
            m["arch"] = [round(m["wheels"][0][3] + .045, 3), round(m["wheels"][2][3] + .045, 3)]
        m["paintRef"] = B.paint_ref(groups)
        for k, v in meta.items():
            m[k] = v
        m["body"] = key
        path = os.path.join(out, f"{key}.bin")
        size = B.write_bin(path, md, m)
        B.log(f"  {key}.bin: {sum(len(g['tri']) for g in md)} тр., {size / 1e6:.2f} МБ")


def hinge(k, P, over):
    """Петля по габаритам детали (как в build_model.assign_movables); over — своя точка, ось, угол."""
    lo, hi = P.min(0), P.max(0)
    ang = math.radians(over.get("ang", B.HINGE.get(k, 62)))
    if k.startswith("door"):
        side = 1 if lo[2] + hi[2] > 0 else -1
        fr = P[(P[:, 0] > hi[0] - .15) & (P[:, 1] < lo[1] + .6 * (hi[1] - lo[1]))]      # по обшивке: зеркало не в счёт
        zo = fr[:, 2].max() if side > 0 else fr[:, 2].min()
        o, a, ang = [hi[0] - .025, (lo[1] + hi[1]) / 2, zo - .03 * side], [0, 1, 0], ang * side
    elif k == "hood":
        rear = P[P[:, 0] < lo[0] + .12]
        o, a = [lo[0] + .02, rear[:, 1].max(), 0], [0, 0, 1]
    else:
        front = P[P[:, 0] > hi[0] - .12]
        o, a, ang = [hi[0] - .02, front[:, 1].max(), 0], [0, 0, 1], -ang
    if "ang" in over and over.get("a"):
        ang = math.radians(over["ang"])
    o, a = over.get("o", o), over.get("a", a)
    return {"k": k, "o": [round(float(v), 4) for v in o], "a": [round(float(v), 4) for v in a], "ang": round(float(ang), 4)}


# =============================================================== машины
def tint(c, rgb, **kw):
    """Перекрасить, сохранив рисунок светлоты (фонари: детали видны, но красные)."""
    rgb = np.array(B.hex_rgb(rgb), float)
    for q in c.pick(**kw):
        l = np.clip(B.luma(q["col"]), 0, 1)[:, None]
        q["col"] = rgb * (.35 + .9 * l)


def lift(c, k, add, **kw):
    """Чёрный салон на телефоне сливается в пятно — чуть светлее."""
    for q in c.pick(**kw):
        q["col"] = np.clip(q["col"] * k + add, 0, 1)


def one_layer(c, **kw):
    """Стёкла часто двойные (снаружи и изнутри) — оставляем один слой."""
    keep = []
    for q in sorted(c.pick(**kw), key=lambda q: -q["area"]):
        if any(np.abs(q["c"] - k["c"]).max() < .035 and np.abs(q["size"] - k["size"]).max() < .06 for k in keep):
            q["role"] = "dead"
        else:
            keep.append(q)
    c.drop(role="dead")


def attach_doors(c, front, rear, y, zi, skip=None, zi_top=.54, tol=.09):
    """Всё, что целиком лежит в проёме двери у борта (обшивка, стекло, ручка, зеркало, карта двери), едет с дверью."""
    mid = (front[0] + rear[1]) / 2 if rear else None
    for q in c.parts:
        if q["role"] in ("tire", "rim", "head", "tail") or (skip and skip(q)):
            continue
        lo, hi = q["lo"], q["hi"]
        if lo[2] * hi[2] <= 0 or lo[1] < y[0] - .03 or hi[1] > y[1] + .03:
            continue
        zmin = min(abs(lo[2]), abs(hi[2]))
        if zmin < (zi_top if q["c"][1] > y[2] else zi):
            continue
        s = "l" if q["c"][2] < 0 else "r"
        inf = lo[0] > front[0] - tol and hi[0] < front[1] + .06
        inr = rear and lo[0] > rear[0] - .06 and hi[0] < rear[1] + tol
        if inf and inr:
            inf, inr = q["c"][0] >= mid, q["c"][0] < mid
        k = "door_f" + s if inf else "door_r" + s if inr else None
        if k:
            q["g"][q["g"] == 0] = KEYS.index(k) + 1


def add_engine(c, e):
    for p in B.make_engine(e):
        q = {"mat": p["info"]["mat"], "node": "engine", "pos": p["pos"], "nrm": p["nrm"], "tri": p["tri"], "role": p["role"], "alpha": 1.0,
             "col": p["col"][:, :3] if p.get("col") is not None else np.tile(np.array(p["info"]["base"][:3], float), (len(p["pos"]), 1)),
             "g": np.zeros(len(p["tri"]), np.uint8), "cap": None, "area": float(B.tri_area(p["pos"], p["tri"]).sum())}
        c._box(q)
        c.parts.append(q)


def borrow(c, path, paint, box, shift, scale):
    """Мотор из соседней модели: кладём в пустой моторный отсек."""
    src = Car(path)
    paint(src)
    for q in src.pick(box=box, fn=lambda q: q["role"] == "other"):
        q["pos"] = q["pos"] * scale + np.array(shift)
        q["nrm"], q["node"] = None, "engine"
        q["area"] *= scale * scale
        c._box(q)
        c.parts.append(q)


def audi_engine(c):
    # мотор в исходнике белый (заглушка вместо текстуры) — раскрашиваем
    c.role("other", "#1c1d20", mat="^Material_22$")
    c.role("other", "#50545a", mat="^Material_21$")
    c.role("other", "#8d9298", mat="^Material_2[12]$", fn=lambda q: len(q["tri"]) == 432)
    c.role("other", "#b9b7aa", mat="^Part5Mtl$")
    c.role("other", "#141517", mat="^Part64Mtl$")


def wagon(c):
    c.role("paint", mat="^Paint1Mtl$")
    calip = lambda q: q["area"] < .2 and q["hi"][1] < .6 and q["size"][0] < .2 and abs(q["c"][2]) > .7
    c.role("other", "#8f1512", mat="^Paint1Mtl$", fn=calip, cap=.5)
    c.role("trim", mat="^TintedPart1Mtl$")
    c.role("interior", mat=r"^(Material_(0|1|2|10|19)|InteriorColour1Mtl|Display21Mtl)$")
    c.role("chrome", mat=r"^(Rri21Mtl|Material_(6|15|29))$")
    c.role("other", mat=r"^(Material_(4|5|11|13|17|21|22|25|26)|Part\d+Mtl|Runner21Mtl|Lp1Mtl|DefaultMaterial.*)$")
    c.role("trim", "#101113", mat=r"^Material_(12|14)$")
    audi_engine(c)
    c.role("chrome", "#9a9da3", mat="^Material_22$", fn=lambda q: q["c"][0] < -2 and len(q["tri"]) > 900)
    c.role("other", "#a8232a", mat="^Material_(17|11|26|25)$")
    c.drop(mat="^Translucent$", fn=lambda q: q["hi"][1] < 1.0)      # прозрачные крышки фар и фонарей не нужны
    c.role("glass", mat="^Translucent$")
    one_layer(c, mat="^Translucent$")
    c.role("head", mat="^Material_9$", fn=lambda q: q["c"][0] > 0)
    c.role("tail", mat="^Material_9$", fn=lambda q: q["c"][0] < 0)
    tint(c, "#b5171b", role="tail")
    c.wheels(.262, mat="^Material_3$")
    # крышка багажника: всё, что у самой крышки (полка и ящики внутри остаются)
    lid = lambda q: q["c"][0] < np.interp(q["c"][1], [.6, .97, 1.12, 1.43], [-2.27, -2.27, -2.1, -1.5]) + .06
    c.take("trunk", role="paint", box=[[-2.45, .55, -.7], [-1.5, 1.46, .7]], area=(.5, 9))
    c.take("trunk", role=["glass", "trim", "other", "chrome", "tail", "interior", "head"], box=[[-2.47, .6, -.66], [-1.52, 1.47, .66]], fn=lid)
    c.take("hood", role="paint", box=[[.9, .6, -.9], [2.45, 1.05, .9]], area=(1, 9))
    c.take("hood", role="trim", box=[[.9, .68, -.84], [2.42, 1.03, .84]], area=(1, 9))
    # двери: наружная обшивка одна на переднюю и заднюю — режем по щели x + .12·y = −.103
    for s, f, r in ((-1, "door_fl", "door_rl"), (1, "door_fr", "door_rr")):
        whole = dict(box=[[-1.3, .2, min(s * .5, s * 1.1)], [1.05, 1.47, max(s * .5, s * 1.1)]], fn=lambda q: q["size"][0] > 1.2)
        c.clip(f, [[-1, -.12, 0, .103]], role=["paint", "glass", "chrome", "other", "trim"], **whole)
        c.clip(r, [[1, .12, 0, -.103]], role=["paint", "glass", "chrome", "other", "trim"], **whole)
        # чёрная подложка под краской — цельная: вырезаем проём
        for key, xs in ((f, [[1, 0, 0, .965], [-1, -.12, 0, .103]]), (r, [[1, .12, 0, -.103], [-1, 0, 0, 1.19], [-.56, -.32, 0, .372]])):
            c.clip(key, xs + [[0, -1, 0, -.275], [0, 1, 0, 1.39], [0, 0, -s, -.70]], role="trim", area=(5, 99))
    attach_doors(c, (-.16, .98), (-1.2, -.14), (.24, 1.42, 1.0), .66, skip=lambda q: calip(q) or (q["role"] == "trim" and q["hi"][0] < -.9 and q["hi"][1] < .95))
    lift(c, 1.25, .025, role="interior")
    c.cap(.35, role="head"); c.cap(.35, role="tail"); c.cap(.5, role="interior"); c.cap(.6, mat=r"^Material_2[12]$")
    c.cap(.75, role=["rim", "tire"])
    c.role("badge", "#b9bdc3", mat="^Material_21$", node="^Mesh_(39|75)$", fn=lambda q: len(q["tri"]) in (168, 144))   # четыре кольца
    return dict(budget=92_000, hinges={"trunk": {"ang": 72}},
                meta={"seat": [-.05, 1.14, -.38], "steer": [.42, .92, -.375, .42, .18], "engine": True,
                      "plates": [[2.503, .43, 0, 1], [-2.505, .84, 0, -1, "trunk"]]})


def suv(c):
    c.drop(mat="^(material|edge_|BMW_M8_2020_Modified__CSB_CalliperBadge)")
    n0 = sum(len(q["tri"]) for q in c.parts)
    for m in ("^Marina", "^Color_M08", "^Interior$", "^Interior1$", "^Grille1", "^Windows", "CSB_|^Rims1|Gains", "^(Color_[AHI]|Color_M0[123]|HeadL|Lights|Grille2|jean)"):
        c.single(mat=m)
    c.single(.012, mat="^UnderCarriage")
    B.log(f"  одинаковых граней убрано: {n0 - sum(len(q['tri']) for q in c.parts)}")
    c.role("paint", mat="^Marina")
    c.role("trim", "#1a1b1e", mat="^(Color_M08|UnderCarriage|Black|0136_Charcoal)")
    c.role("trim", "#0f1012", mat="^Grille")
    c.role("interior", "#2f2c2b", mat="^Interior$")
    c.role("interior", "#5a3b29", mat="^Interior1$")
    c.role("glass", mat="^Windows$")
    one_layer(c, mat="^Windows$")
    c.role("tire", "#1b1b1c", mat="CSB_Tire")
    c.role("rim", "#3a3c40", mat="CSB_Rim")
    c.role("rim", "#a9adb3", mat="^(Rims1|0130_Gainsboro|WhiteSmoke)")
    c.role("other", "#6d7075", mat="CSB_Rotor")
    c.role("other", "#1f57a8", mat="CSB_(paint1|Coloured)")
    c.role("trim", "#16171a", mat="^jean_blue$")
    front = lambda q: q["c"][0] > 1.2
    c.role("head", "#dfe4ea", mat="^Color_M0[12]$", fn=front)
    c.role("head", "#3f7fe0", mat="^(Color_I0|Color_H06|MediumBlue)", fn=front)
    c.role("chrome", "#c9ccd1", mat="^Color_M0[13]$", fn=lambda q: not front(q) and q["c"][0] > -1.5)
    c.role("tail", "#c8c9cc", mat="^Color_M0[12]$", fn=lambda q: q["c"][0] < -1.5)
    c.role("tail", "#b0161b", mat="^(Color_A0|Lights)")
    c.role("tail", "#7d0f14", mat="^HeadLights_Glass$", fn=lambda q: q["c"][0] < 0)
    c.drop(mat="^HeadLights_Glass$", fn=front)
    c.role("trim", "#121315", mat="^Color_M08$", fn=lambda q: front(q) and q["hi"][1] < 1.0)
    # багажник: крышка и кузов — одна сетка, режем по щелям
    c.clip("trunk", [[1, .62, 0, -1.02], [0, 0, 1, .60], [0, 0, -1, .60], [0, -1, 0, -.70], [0, 1, 0, 1.665], [1, 0, 0, -1.60]], role=["paint"], area=(4, 99))
    c.clip("trunk", [[1, .62, 0, -1.02], [0, 0, 1, .58], [0, 0, -1, .58], [0, -1, 0, -.72], [0, 1, 0, 1.655], [1, 0, 0, -1.60]], role=["interior", "trim"], area=(4, 99))
    c.clip("trunk", [[0, 0, 1, .60], [0, 0, -1, .60]], role="tail", fn=lambda q: q["lo"][1] > .9)
    lid = lambda q: q["c"][0] < np.interp(q["c"][1], [.7, 1.2, 1.65], [-2.2, -2.12, -1.72]) + .05
    c.take("trunk", role=["glass", "trim", "other", "chrome", "tail"], box=[[-2.5, .68, -.64], [-1.58, 1.72, .64]], fn=lid)
    # стекла в крышке багажника у исходной модели нет вовсе — ставим своё, сразу за рамкой проёма
    Y, Z = np.meshgrid(np.linspace(1.275, 1.60, 12), np.linspace(-1, 1, 21), indexing="ij")
    Z = Z * (.62 + (1.57 - Y) * .36)
    k = np.arange(Y.size).reshape(Y.shape)
    a, b, d, e = (q.ravel() for q in (k[:-1, :-1], k[:-1, 1:], k[1:, :-1], k[1:, 1:]))
    tri = np.concatenate([np.stack([a, b, e], 1), np.stack([a, e, d], 1)])
    pos = np.stack([-2.285 + (Y - 1.30) * .93 + .30 * Z ** 2, Y, Z], -1).reshape(-1, 3)
    w = next(q for q in c.parts if q["role"] == "glass")
    q = {**w, "pos": pos, "col": np.repeat(w["col"][:1], len(pos), 0), "nrm": None, "tri": tri, "g": np.full(len(tri), KEYS.index("trunk") + 1, np.uint8),
         "area": float(B.tri_area(pos, tri).sum()), "alpha": 1.0, "cap": None}
    c._box(q)
    c.parts.append(q)
    c.take("hood", role="paint", box=[[.9, .8, -.9], [2.46, 1.24, .9]], area=(1.5, 99))
    c.take("hood", role="trim", mat="UnderCarriage", box=[[.8, .8, -.9], [2.4, 1.24, .9]], area=(1.5, 99))
    c.role("trim", "#3b2f2c", node="", mat="^UnderCarriage$", area=(99, 999))
    attach_doors(c, (-.23, .93), (-1.35, -.19), (.33, 1.7, 1.1), .6, skip=lambda q: "CSB" in q["mat"] or q["role"] == "interior" and q["hi"][1] < .95)
    c.role("other", "#26282c", mat="^UnderCarriage$", box=[[1.2, .9, -.45], [2.05, 1.1, .45]])      # крышка мотора
    c.cap(3000, mat="^Grille2$", area=(.1, 9)); c.cap(700, mat="^Grille2$", area=(0, .1)); c.cap(.12, mat="^Color_A07$")
    c.cap(7000, mat="^Grille1$", area=(1.1, 1.2)); c.cap(.05, mat="^Color_M08$", box=[[.25, .9, -.65], [.5, 1.35, -.15]])
    c.cap(.45, role="interior"); c.cap(.5, role="head"); c.cap(.4, mat="^jean_blue$")
    for b in ([[2.30, .93, -.06], [2.40, 1.0, .06]], [[-2.39, 1.11, -.06], [-2.35, 1.23, .06]]):     # эмблемы на капоте и крышке
        c.role("badge", box=b)
    return dict(budget=96_000, hinges={"trunk": {"ang": 74, "o": [-1.9947, 1.6424, 0]}},
                meta={"seat": [-.08, 1.32, -.42], "steer": [.42, 1.12, -.405, .5, .19], "engine": True,
                      "plates": [[2.478, .49, 0, 1], [-2.36, 1.0, 0, -1, "trunk"]]})


def hatch(c):
    M = lambda n: "uniqueid" + n + "Mtl"
    c.role("paint", mat=M("1500011"))
    c.role("trim", "#141517", mat=M("1500121"))
    c.role("interior", mat=M("(1500071|1500131|1500181)"))
    c.role("trim", "#1b1c1f", mat=M("1500051"))
    c.role("glass", mat=M("1500081"))
    one_layer(c, role="glass")
    c.role("tire", mat=M("10560011"))
    c.role("rim", mat=M("10560021"))
    c.role("trim", "#17181b", mat=M("10560041"))
    c.role("other", mat=M("(10560001|1500151|1500161|1500091|1500171)"))
    c.role("head", mat=M("1500101"), fn=lambda q: q["c"][0] > 1.3 and .55 < q["c"][1] < .85 and abs(q["c"][2]) > .3)
    c.role("other", mat=M("1500101"), fn=lambda q: q["role"] is None)
    c.role("tail", mat=M("1500101"), fn=lambda q: q["c"][0] < -1.5 and .6 < q["c"][1] < 1.0 and abs(q["c"][2]) > .3)
    tint(c, "#c01a1e", role="tail")
    c.role("tail", "#c3181c", mat=M("(1500191|1500201)"))
    c.drop(mat=M("1500021"))
    c.role("chrome", "#c4c8cd", mat=M("1500211"))
    # чужие номерные таблички: на их месте — наши
    c.drop(mat=M("1500101"), fn=lambda q: q["size"][2] > .4 and q["size"][0] < .06 and q["size"][1] < .14 and abs(q["c"][2]) < .05)
    lid = lambda q: q["c"][0] < np.interp(q["c"][1], [.6, 1.0, 1.39], [-1.95, -1.93, -1.6]) + .05
    c.take("trunk", role="paint", box=[[-2.1, .6, -.73], [-1.5, 1.42, .73]], area=(.25, 9), fn=lambda q: q["c"][0] < -1.6)
    c.take("trunk", role=["glass", "trim", "other", "chrome", "tail", "interior", "paint"], box=[[-2.13, .6, -.72], [-1.5, 1.42, .72]], fn=lid)
    c.take("hood", role="paint", box=[[.9, .65, -.82], [2.08, 1.02, .82]], area=(1, 9))
    attach_doors(c, (-.33, .81), (-1.32, -.28), (.27, 1.4, .98), .655, skip=lambda q: len(q["tri"]) == 877 or (q["role"] == "paint" and q["c"][0] < -1.33))
    borrow(c, os.path.join(c.dir, "wagon.glb"), audi_engine, [[1.2, .4, -.65], [2.3, .96, .6]], [-.16, .075, 0], .93)
    lift(c, 1.2, .02, role="interior")
    c.cap(.6, role="head")
    c.role("badge", "#c2c6cb", box=[[2.04, .58, -.075], [2.12, .72, .075]], area=(.01, .02)); c.role("badge", "#c2c6cb", box=[[-2.08, .74, -.07], [-2.04, .92, .07]])
    return dict(budget=96_000, hinges={"trunk": {"ang": 74}},
                meta={"seat": [-.12, 1.13, -.355], "steer": [.40, .915, -.365, .42, .18], "engine": True,
                      "plates": [[2.15, .47, 0, 1], [-2.142, .5, 0, -1]]})


def coupe(c):
    c.role("paint", mat="^Paint$")
    c.role("other", "#d8b21c", node="caliper")
    c.role("trim", "#141519", mat="^Carbon$")
    c.role("interior", "#25262a", mat="^Carbon$", node="dash|console|floor|trunkliner|trunkbay|speaker|steering|pedal|doorcard|doorsill_a__slod")
    c.role("interior", "#7a2f1c", mat="^Interior$")
    c.role("rim", "#8f949b", mat="^Metal$", node="^(Tire|fer_812)")
    c.role("tire", "#1a1a1b", mat="^Rubber$")
    c.role("other", "#6a6d72", mat="^Aluminium")
    c.role("chrome", "#a9adb3", mat="^(Metal|Mirror|chrome|metal_|HDM_06_006_chrome)", fn=lambda q: q["role"] is None)
    c.role("other", "#e8c21a", mat="^Badge$")
    c.role("head", "#4b5057", node="^headlight")
    c.role("head", "#f4f7fb", mat="^HeadLight$")
    c.role("tail", "#c5161a", mat="^TailLight$")
    c.role("tail", "#8a8d92", node="^taillight[lr]_")
    c.role("glass", mat="^Glass$")
    c.drop(node="glass[lr]hl|glassfenders|glassbumper|glasschmsl|gaugecluster")
    c.drop(mat="^Glass$", node="glass[lr]tl")
    one_layer(c, role="glass")
    c.role("other", "#101113", fn=lambda q: q["role"] is None)
    # двери: наружная обшивка, торцы, карта, стекло, зеркало
    for s, k in ((-1, "door_fl"), (1, "door_fr")):
        side = lambda q, s=s: q["c"][2] * s > .3
        c.take(k, node="^(doorhandlelf_a|doorcardlf_a|doorjamblf_a|wingmirror)", fn=side)
        c.take(k, role="glass", box=[[-.86, .84, -1], [.2, 1.23, 1]], fn=side)
        c.clip(k, [[1, 0, 0, .38], [-1, 0, 0, .82], [0, 1, 0, .968], [0, 0, -s, -.7]], node="^body_a", mat="^Carbon$", area=(.05, .1), fn=side)
    c.take("hood", node="^hood_a")
    c.take("trunk", node="^trunk_a|^glassr_a|^glassrint")
    add_engine(c, {"x": [.68, 1.98], "y": .2, "w": 1.24, "kind": "v12"})
    c.cap(2600, node="^(Tire|fer_812)", role="tire"); c.cap(4200, node="^(Tire|fer_812)", role="rim")
    c.cap(260, node="brake_disc"); c.cap(420, node="caliper", area=(.02, 9)); c.cap(60, node="caliper", area=(0, .02))
    c.cap(3500, node="bumperfcustom", area=(.1, 9)); c.cap(400, node="bumperfcustom", area=(0, .1))
    c.cap(.35, role="interior"); c.cap(.35, node="doorjamb|doorsill|trunkliner|trunkbay"); c.cap(.5, role=["head", "tail", "chrome"])
    c.role("badge", "#c2c6cb", mat="^Mirror$", node="^bumper(fbadge|r)_a", fn=lambda q: len(q["tri"]) == 1699)
    c.role("badge", "#c2c6cb", mat="^Mirror$", node="^trunk_a", box=[[-1.91, 1.0, -.11], [-1.86, 1.03, .11]]); c.role("badge", mat="^Badge$")
    return dict(budget=96_000, hinges={"trunk": {"ang": 60}, "hood": {"ang": 46}},
                meta={"seat": [-.42, 1.0, -.37], "steer": [.115, .82, -.36, .36, .17], "engine": True,
                      "plates": [[2.335, .3, 0, 1], [-2.31, .55, 0, -1]]})


def pickup(c):
    c.drop(mat="^(LE Rim Logo|LUX ETHOS|Brembo|ZL1|vehicle_badges|Headlight & Taillights)")
    c.role("paint", mat="Vehicle Paint")
    c.role("glass", mat="^windows")
    c.role("tire", "#1b1b1c", mat="^vehicle_tire")
    c.role("rim", "#26272a", mat="^(Rim |Air Filler)")
    c.role("rim", "#c3c6cb", mat="^Bead Lock")
    c.role("interior", mat="Leather|Headliner|Infotainment|Stitching|Machined|Interior Color|Steering|Paddle|vehicle_mesh.0(09|10|07|08)$")
    c.role("trim", "#17181a", mat="Stock Black|Interior Carbon|TRX Decal|vehicle_mesh.0(24|05|22|16|04|19)$|Suspension|Supercharged")
    c.role("other", "#2b2d30", mat="^vehicle_mesh.0(02|17|18)$")
    c.role("chrome", "#8b8f95", mat="^Titanium")
    c.role("other", "#6d7075", mat="Discs")
    c.role("other", "#a3171b", mat="Calliper|Badge Red")
    c.role("other", "#2c4f8c", mat="Coil Gas")
    c.role("head", "#e7ebf0", mat="Front LED|Headlight DRL|Fog Lights")
    c.role("head", "#c77a2a", mat="Headlight Indicators|Hood Marker")
    c.role("head", "#6f757d", mat="Headlight Dark|vehicle_mesh.021$")
    c.role("tail", "#c5181c", mat="Rear (Tail|Indicator|Side Marker)")
    c.role("tail", "#d9dade", mat="Rear (Parking|Roof|Bed|Step|Bumper Lower)")
    c.role("tail", "#8f1216", mat="vehicle_mesh.012$", fn=lambda q: q["c"][0] < 0)
    c.role("head", "#aab0b8", mat="vehicle_mesh.012$", fn=lambda q: q["c"][0] > 0)
    c.role("tail", "#a8adb4", mat="lightsemissive", fn=lambda q: q["c"][0] < 0)
    c.role("head", "#eef1f5", mat="lightsemissive", fn=lambda q: q["c"][0] > 0)
    c.role("other", fn=lambda q: q["role"] is None)
    # откидной борт
    c.take("trunk", role=["paint", "trim", "other", "chrome"], box=[[-2.96, .9, -.82], [-2.66, 1.6, .82]])
    c.take("hood", role=["paint", "trim", "other"], box=[[1.5, 1.24, -.93], [2.9, 1.62, .93]], fn=lambda q: q["c"][1] > 1.34 and q["mat"].find("017") < 0)
    # передняя и задняя двери обшиты одним листом — режем по щели x = .16
    for s, f, r in ((-1, "door_fl", "door_rl"), (1, "door_fr", "door_rr")):
        whole = dict(box=[[-.9, .55, min(s * .6, s * 1.1)], [1.45, 2.05, max(s * .6, s * 1.1)]], fn=lambda q: q["size"][0] > 1.8)
        c.clip(f, [[-1, 0, 0, -.16]], role=["paint", "trim", "other"], **whole)
        c.clip(r, [[1, 0, 0, .16]], role=["paint", "trim", "other"], **whole)
    attach_doors(c, (.16, 1.39), (-.81, .16), (.6, 2.02, 1.42), .74, zi_top=.68, skip=lambda q: "Headliner" in q["mat"] or q["hi"][1] < .62)
    lift(c, 1.25, .03, role="interior")
    c.cap(3600, role="tire", area=(3, 99)); c.cap(300, role="tire", area=(0, 3)); c.cap(.5, role="rim")
    c.cap(.45, role="interior"); c.cap(.02, mat="Badge Red|Supercharged"); c.cap(.35, mat="vehicle_mesh.0(02|12)$"); c.cap(.3, mat="Coil|Machined|Paddle")
    c.role("badge", box=[[2.88, 1.13, -.095], [2.91, 1.21, .095]], fn=lambda q: len(q["tri"]) == 248)
    c.role("badge", mat="^DRTRX Interior Carbon", box=[[-2.91, 1.22, -.36], [-2.87, 1.32, .36]])
    return dict(budget=98_000, hinges={"trunk": {"o": [-2.78, .94, 0], "a": [0, 0, 1], "ang": 84}},
                meta={"seat": [.27, 1.66, -.46], "steer": [.83, 1.44, -.46, .42, .2], "engine": True,
                      "plates": [[2.93, .72, 0, 1], [-2.96, .8, 0, -1]]})


def van(c):
    c.role("paint", mat="^Carrosserie$")
    dark = c.split(lambda q, cen: B.luma(q["col"][q["tri"]].mean(1)) < .25, mat="^Carrosserie$")
    for q in dark:
        q["role"] = "trim"
    c.role("trim", mat="^(Chassis|Chassis 2|Carrosserie 5)$")
    c.role("other", mat="^Autre$")
    c.role("interior", mat="^Interrieur$")
    c.role("interior", mat="^Autre$", box=[[.95, .5, -.8], [1.7, 2.05, .8]])
    red = lambda q, cen: (q["col"][q["tri"]].mean(1)[:, 0] > .35) & (q["col"][q["tri"]].mean(1)[:, 0] > 1.7 * q["col"][q["tri"]].mean(1)[:, 1]) & (cen[:, 0] < -2.0)
    for q in c.split(red, mat="^Chassis$"):
        q["role"] = "tail"
    tint(c, "#c0171c", role="tail")
    c.role("glass", mat="^Vitre$")
    c.drop(mat="^Vitre$", fn=lambda q: q["hi"][1] < 1.2)
    c.role("head", mat="^Phare$")
    c.wheels(.225, mat="^Mat$")
    for q in c.pick(role="tire"):
        q["col"] = np.clip(q["col"] * .6, 0, .16)
    # чужие номера на бампере
    c.drop(mat="^Autre$", fn=lambda q: q["c"][0] > 3.3 and q["size"][2] > .45 and q["hi"][1] < .56 and q["size"][1] < .15)
    # двери: передние и две задние створки
    c.take("door_fl", node="^Porte_avnt_1"); c.take("door_fr", node="^Porte_avnt_2")
    c.take("trunk", node="^Porte_2"); c.take("trunk2", node="^Porte_1")
    c.clip("hood", [[-1, 0, 0, -2.56], [1, 0, 0, 3.32], [0, 0, 1, .7], [0, 0, -1, .7], [0, -1, 0, -.98], [-.55, 1, 0, 99]], node="^Carrosserie$", role=["paint", "trim"], area=(9, 99))
    borrow(c, os.path.join(c.dir, "wagon.glb"), audi_engine, [[1.2, .4, -.65], [2.3, .96, .6]], [1.79, .4, 0], .68)
    lift(c, 1.1, .02, role="interior")
    c.role("badge", mat="^Autre$", fn=lambda q: len(q["tri"]) in (72, 128) and abs(q["c"][2]) < .01 and q["c"][0] > 2 and q["size"].max() < .2
           or len(q["tri"]) in (110, 28, 27) and abs(q["c"][2]) < .05 and q["c"][0] < -2)            # звёзды
    return dict(budget=60_000, roof=.905, hinges={"trunk": {"o": [-2.33, 1.4, -.83], "a": [0, 1, 0], "ang": -112}, "trunk2": {"o": [-2.33, 1.4, .83], "a": [0, 1, 0], "ang": 112}, "hood": {"ang": 42}},
                meta={"seat": [1.33, 1.76, -.49], "steer": [1.84, 1.46, -.49, .75, .2], "engine": True,
                      "plates": [[3.462, .45, 0, 1], [-2.43, .62, .42, -1, "trunk2"]]})


def minivan(c):
    """Пассажирский минивэн из того же «Спринтера»: ниже и короче, окна по бортам и сзади, три ряда сидений."""
    cfg = van(c)
    c.drop(mat="^Autre$", fn=lambda q: q["c"][0] < -2.36 and q["hi"][1] < .45)      # подножка и фаркоп
    c.drop(fn=lambda q: q["c"][0] < -3.2 and q["area"] < .01)
    win = lambda x0, x1, y0, y1, r=.09: [[1, 0, 0, x1], [-1, 0, 0, -x0], [0, 1, 0, y1], [0, -1, 0, -y0], [1, 1, 0, x1 + y1 - r], [-1, 1, 0, y1 - x0 - r],
                                         [1, -1, 0, x1 - y0 - r], [-1, -1, 0, -x0 - y0 - r]]
    glass = []
    for s in (-1, 1):
        for x0, x1 in ((-.42, .86), (-1.98, -.55)):
            glass += cut(c, win(x0, x1, 1.36, 2.1) + [[0, 0, -s, -.8]], role="paint", node="^Carrosserie$", area=(5, 99))
            cut(c, win(x0 - .02, x1 + .02, 1.34, 2.12) + [[0, 0, -s, -.7]], role="interior", node="^Interieur$", area=(5, 99), kill=True)
    for node, s in (("^Porte_2", -1), ("^Porte_1", 1)):
        a, b = sorted((s * .1, s * .7))
        pl = [[0, 0, 1, b], [0, 0, -1, -a], [0, 1, 0, 2.1], [0, -1, 0, -1.55]]
        glass += cut(c, pl, role="paint", node=node, area=(.5, 9))
        cut(c, pl, role="interior", node=node, area=(.5, 9), kill=True)
    for q in glass:
        q["role"] = "glass"
        q["col"][:] = .06
    # второй и третий ряд — те же передние сиденья
    seats = [q for q in c.pick(role="interior", mat="^Autre$", box=[[.95, .5, -.8], [1.7, 2.05, .8]])]
    for dx in (-1.25, -2.35):
        for q in seats:
            r = {**q, "pos": q["pos"] + [dx, 0, 0], "g": q["g"].copy(), "node": "seats"}
            c._box(r)
            c.parts.append(r)
    # пропорции: низ почти прежний, верх сплющен, база короче; колёса — круглые
    ky = lambda y: np.where(y < 1.05, y * .93, 1.05 * .93 + (y - 1.05) * .66)
    kx, kz, wr = .87, .97, .90
    wheels = [np.array([w[0][0], w[0][1], w[0][2]]) for w in c.cen]
    for q in c.parts:
        P = q["pos"]
        if q["role"] in ("tire", "rim"):
            o = min(wheels, key=lambda w: np.linalg.norm(w - q["c"]))
            q["pos"] = (P - o) * wr + [o[0] * kx, (o[1] - .0) * wr, o[2] * kz]
        else:
            low = np.where(P[:, 1] > 1.85, .03, 0) if q["role"] == "interior" else 0      # потолок салона — ниже крыши, иначе проступает
            q["pos"] = np.stack([P[:, 0] * kx, ky(P[:, 1]) - low, P[:, 2] * kz], 1)
            q["nrm"] = None
        c._box(q)
    m, y = cfg["meta"], lambda v: float(ky(np.array(v)))
    m["seat"] = [m["seat"][0] * kx, y(1.72), m["seat"][2] * kz]
    m["steer"] = [m["steer"][0] * kx, y(1.46), m["steer"][2] * kz, .62, .185]
    m["plates"] = [[3.462 * kx, y(.45), 0, 1], [-2.43 * kx, y(.62), .42 * kz, -1, "trunk2"]]
    h = cfg["hinges"]
    for k in ("trunk", "trunk2"):
        h[k]["o"] = [h[k]["o"][0] * kx, 1.2, h[k]["o"][2] * kz]
    return cfg


def cut(c, planes, kill=False, **kw):
    """Вырезать кусок плоскостями и вернуть вырезанное отдельными кусками (или выбросить — kill)."""
    out = []
    P = [(np.array(pl[:3], float) / np.linalg.norm(pl[:3]), float(pl[3]) / np.linalg.norm(pl[:3])) for pl in planes]
    for q in list(c.pick(**kw)):
        q["info"], q["uv"], q["_mk"] = {}, None, q["g"]
        for n, k in P:
            B._split_plane(q, n, k)
        q["g"] = q.pop("_mk")
        cen = q["pos"][q["tri"]].mean(1)
        m = np.ones(len(cen), bool)
        for n, k in P:
            m &= cen @ n <= k + 1e-6
        if not m.any():
            continue
        r = {**q, "tri": q["tri"][m], "g": q["g"][m], "pos": q["pos"].copy(), "col": q["col"].copy()}
        q["tri"], q["g"] = q["tri"][~m], q["g"][~m]
        q["area"] = float(B.tri_area(q["pos"], q["tri"]).sum())
        r["area"] = float(B.tri_area(r["pos"], r["tri"]).sum())
        c._box(q)
        if not kill:
            c._box(r)
            c.parts.append(r)
            out.append(r)
    return out


CARS = {"minivan": minivan, "coupe": coupe, "wagon": wagon, "suv": suv, "hatch": hatch, "pickup": pickup, "van": van}


def more():
    """Девять машин второй очереди — в build_more.py."""
    import build_more as M
    me = sys.modules[__name__]
    return {k: (lambda c, f=getattr(M, k): f(c, me)) for k in M.NAMES}


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("keys", nargs="*")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "app", "static", "models", "bodies"))
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    CARS.update(more())
    for k in a.keys or CARS:
        c = Car(os.path.join(a.src, f"{'van' if k == 'minivan' else k}.glb"))
        cfg = CARS[k](c)
        c.finish(k, a.out, cfg["budget"], cfg["meta"], cfg.get("hinges") or {}, cfg.get("roof", .7))


if __name__ == "__main__":
    main()
