#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Люди для 3D-сцены осмотра (meet3d.js): реалистичное тело MakeHuman + одежда-«оболочки».

Источник: MakeHuman (https://github.com/makehumancommunity/makehuman), папка makehuman/data:
  3dobjs/base.obj            — базовая сетка hm08 (CC0)
  targets/macrodetails/*.target — формы тела: мужчина/женщина, возраст, вес (CC0)
  rigs/default.mhskel + default_weights.mhw — скелет и веса (CC0)
Всё это выпущено под CC0, см. заголовки файлов.

Что делает скрипт:
  1. Собирает тело по смеси форм (мужчина, женщина, крупнее…).
  2. Сворачивает скелет MakeHuman (163 кости) до 20 костей для позы в игре.
  3. Опускает руки из A-позы вниз (запекает новую позу покоя).
  4. Делит поверхность на области (кожа, верх, низ, обувь), раздувает одежду
     над телом и сглаживает её, отдельной оболочкой делает волосы.
  5. Пишет models/people.bin: JSON-заголовок + массивы (координаты, индексы, веса, области).

Запуск (нужна выгрузка makehuman с data/targets, data/rigs, data/3dobjs):
  git clone --depth 1 --filter=blob:none --sparse https://github.com/makehumancommunity/makehuman mh
  (cd mh && git sparse-checkout set makehuman/data/3dobjs makehuman/data/rigs makehuman/data/targets/macrodetails)
  python3 tools/people/build_people.py mh/makehuman/data app/static/models/people.bin
"""
import json
import struct
import sys

import numpy as np
from scipy.spatial import cKDTree

DATA, OUT = sys.argv[1], sys.argv[2]
DEBUG = '-v' in sys.argv

# ---------------------------------------------------------------- сетка
def load_obj(path):
    V, F, G = [], [], []
    cur = None
    for line in open(path, encoding="utf-8"):
        if line.startswith("v "):
            V.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("g "):
            cur = line.split()[1]
        elif line.startswith("f "):
            F.append([int(t.split("/")[0]) - 1 for t in line.split()[1:]])
            G.append(cur)
    return np.array(V, dtype=np.float64), F, G


V0, FACES, FGROUP = load_obj(f"{DATA}/3dobjs/base.obj")
BODY_Q = np.array([f for f, g in zip(FACES, FGROUP) if g == "body"], dtype=np.int64)   # четырёхугольники
NB = int(BODY_Q.max()) + 1                                                              # 13380 вершин тела
GROUP_VERTS = {}
for f, g in zip(FACES, FGROUP):
    GROUP_VERTS.setdefault(g, set()).update(f)


def target(name):
    idx, d = [], []
    for line in open(f"{DATA}/targets/macrodetails/{name}.target", encoding="utf-8"):
        if not line.strip() or line.startswith("#"):
            continue
        p = line.split()
        idx.append(int(p[0]))
        d.append([float(p[1]), float(p[2]), float(p[3])])
    return np.array(idx, dtype=np.int64), np.array(d).reshape(-1, 3)


def morph(spec):
    V = V0.copy()
    for name, w in spec:
        i, d = target(name)
        V[i] += w * d
    return V


# ---------------------------------------------------------------- скелет
SK = json.load(open(f"{DATA}/rigs/default.mhskel", encoding="utf-8"))
BONES = SK["bones"]
KEEP = ["root", "spine05", "spine03", "spine01", "neck01", "head",
        "shoulder01.L", "upperarm01.L", "lowerarm01.L", "wrist.L",
        "shoulder01.R", "upperarm01.R", "lowerarm01.R", "wrist.R",
        "upperleg01.L", "lowerleg01.L", "foot.L",
        "upperleg01.R", "lowerleg01.R", "foot.R"]
# имена в игре
NAMES = {"root": "hips", "spine05": "spine1", "spine03": "spine2", "spine01": "chest", "neck01": "neck", "head": "head",
         "shoulder01.L": "shoulderL", "upperarm01.L": "armL", "lowerarm01.L": "forearmL", "wrist.L": "handL",
         "shoulder01.R": "shoulderR", "upperarm01.R": "armR", "lowerarm01.R": "forearmR", "wrist.R": "handR",
         "upperleg01.L": "thighL", "lowerleg01.L": "shinL", "foot.L": "footL",
         "upperleg01.R": "thighR", "lowerleg01.R": "shinR", "foot.R": "footR"}
KI = {n: i for i, n in enumerate(KEEP)}


def kept_of(b):
    while b not in KI:
        b = BONES[b]["parent"]
    return b


KPARENT = [KI[kept_of(BONES[n]["parent"])] if BONES[n]["parent"] else -1 for n in KEEP]


def joint(V, name):
    return V[SK["joints"][name]].mean(0)


WRAW = json.load(open(f"{DATA}/rigs/default_weights.mhw", encoding="utf-8"))["weights"]
WK = np.zeros((NB, len(KEEP)))
for b, lst in WRAW.items():
    k = KI[kept_of(b)]
    for v, w in lst:
        if v < NB:
            WK[v, k] += w
s = WK.sum(1, keepdims=True)
s[s == 0] = 1
WK /= s
DOM = WK.argmax(1)


KIDS = {}
for _n, _b in BONES.items():
    KIDS.setdefault(_b["parent"], []).append(_n)
FULL = []


def _visit(n):
    FULL.append(n)
    for c in KIDS.get(n, []):
        _visit(c)


_visit("root")
WFULL = {}
_tot = np.zeros(NB)
for b, lst in WRAW.items():
    idx = np.array([v for v, w in lst if v < NB], dtype=np.int64)
    w = np.array([w for v, w in lst if v < NB])
    WFULL[b] = (idx, w)
    np.add.at(_tot, idx, w)
_tot[_tot == 0] = 1


def curl_fingers(V):
    """Расслабленная кисть: фаланги чуть согнуты к ладони (поза запекается в сетку)."""
    h = {n: joint(V, BONES[n]["head"]) for n in FULL}
    t = {n: joint(V, BONES[n]["tail"]) for n in FULL}
    local = {n: np.eye(3) for n in FULL}
    for side, sg in (("L", 1), ("R", -1)):
        W_, I_, P_, M_ = h[f"wrist.{side}"], h[f"finger2-1.{side}"], h[f"finger5-1.{side}"], h[f"finger3-1.{side}"]
        f = M_ - W_
        a = I_ - P_
        n = sg * np.cross(f, a)
        n /= np.linalg.norm(n)
        for fi in range(1, 6):
            for seg, ang in ((1, 16), (2, 30), (3, 18)):
                bn = f"finger{fi}-{seg}.{side}"
                d = t[bn] - h[bn]
                k = np.cross(d, n)
                if np.linalg.norm(k) < 1e-9:
                    continue
                angle = ang * (.45 if fi == 1 else 1) * (1.15 if fi == 5 else 1)
                local[bn] = rot(k, np.radians(angle))
    Rw, Hw = {}, {}
    for nme in FULL:
        p = BONES[nme]["parent"]
        if not p:
            Rw[nme], Hw[nme] = local[nme], h[nme]
        else:
            Rw[nme] = Rw[p] @ local[nme]
            Hw[nme] = Rw[p] @ (h[nme] - h[p]) + Hw[p]
    out = np.zeros((NB, 3))
    for b, (idx, w) in WFULL.items():
        if b not in Rw or not len(idx):
            continue
        out[idx] += (w / _tot[idx])[:, None] * ((V[idx] - h[b]) @ Rw[b].T + Hw[b])
    V = V.copy()
    V[:NB] = out
    return V


def rot(axis, ang):
    a = np.asarray(axis, float)
    a = a / np.linalg.norm(a)
    c, s_, t = np.cos(ang), np.sin(ang), 1 - np.cos(ang)
    x, y, z = a
    return np.array([[t * x * x + c, t * x * y - s_ * z, t * x * z + s_ * y],
                     [t * x * y + s_ * z, t * y * y + c, t * y * z - s_ * x],
                     [t * x * z - s_ * y, t * y * z + s_ * x, t * z * z + c]])


def rot_between(a, b):
    a = a / np.linalg.norm(a)
    b = b / np.linalg.norm(b)
    ax = np.cross(a, b)
    n = np.linalg.norm(ax)
    if n < 1e-9:
        return np.eye(3)
    return rot(ax, np.arctan2(n, np.dot(a, b)))


def lbs(V, heads, local):
    """Поза по прямой кинематике: local[k] — поворот кости k (в мировых осях покоя) вокруг её головы."""
    K = len(KEEP)
    Rw = [None] * K
    Hw = [None] * K
    for k in range(K):
        p = KPARENT[k]
        if p < 0:
            Rw[k] = local[k]
            Hw[k] = heads[k]
        else:
            Rw[k] = Rw[p] @ local[k]
            Hw[k] = Rw[p] @ (heads[k] - heads[p]) + Hw[p]
    out = np.zeros_like(V[:NB])
    for k in range(K):
        w = WK[:, k:k + 1]
        if not w.any():
            continue
        out += w * ((V[:NB] - heads[k]) @ Rw[k].T + Hw[k])
    return out, np.array(Hw)


# ---------------------------------------------------------------- топология
QUADS = BODY_Q
TRIS = np.concatenate([QUADS[:, [0, 1, 2]], QUADS[:, [0, 2, 3]]])


def neighbours(tris, n):
    nb = [set() for _ in range(n)]
    for a, b, c in tris:
        nb[a].update((b, c)); nb[b].update((a, c)); nb[c].update((a, b))
    return [np.array(sorted(x), dtype=np.int64) for x in nb]


def vertex_normals(P, tris):
    fn = np.cross(P[tris[:, 1]] - P[tris[:, 0]], P[tris[:, 2]] - P[tris[:, 0]])
    vn = np.zeros_like(P)
    for i in range(3):
        np.add.at(vn, tris[:, i], fn)
    vn /= np.linalg.norm(vn, axis=1, keepdims=True) + 1e-12
    return vn


def taubin(P, nb, mask, it, lam=.55, mu=-.58):
    """Сглаживание Таубина (без усадки) по вершинам mask; соседи — из nb."""
    P = P.copy()
    idx = np.nonzero(mask)[0]
    if not len(idx):
        return P
    rows = np.concatenate([np.full(len(nb[i]), i) for i in idx])
    cols = np.concatenate([nb[i] for i in idx])
    deg = np.array([max(1, len(nb[i])) for i in idx], dtype=np.float64)
    pos = {v: k for k, v in enumerate(idx)}
    r_local = np.array([pos[r] for r in rows])
    for _ in range(it):
        for f in ((lam, mu) if mu else (lam,)):
            acc = np.zeros((len(idx), 3))
            np.add.at(acc, r_local, P[cols])
            P[idx] += f * (acc / deg[:, None] - P[idx])
    return P


NBR = neighbours(TRIS, NB)

# ---------------------------------------------------------------- модели
REG = {"skin": 0, "top": 1, "bottom": 2, "shoes": 3, "hair": 4, "brow": 5, "lips": 6, "sole": 7, "inner": 8}


def ring_dist(nbr, inside, seeds, maxd=4):
    """Расстояние в «кольцах» рёбер от seeds внутри маски inside (до maxd)."""
    d = np.full(len(nbr), maxd, dtype=np.float64)
    frontier = list(np.nonzero(seeds)[0])
    d[frontier] = 0
    for k in range(1, maxd):
        nxt = []
        for v in frontier:
            for u in nbr[v]:
                if inside[u] and d[u] > k:
                    d[u] = k
                    nxt.append(u)
        frontier = nxt
    return d


def build(name, spec, top_off, bottom_off, sleeves="long", hair="short", jacket=False):
    V = curl_fingers(morph(spec))
    heads = np.array([joint(V, BONES[n]["head"]) for n in KEEP])
    # руки из A-позы вниз: плечо берёт треть поворота, рука — остальное; локоть чуть согнут
    local = [np.eye(3) for _ in KEEP]
    for side, sx in (("L", 1), ("R", -1)):
        sh, ua, la = KI[f"shoulder01.{side}"], KI[f"upperarm01.{side}"], KI[f"lowerarm01.{side}"]
        d = heads[la] - heads[ua]
        want = np.array([sx * np.sin(np.radians(9)), -np.cos(np.radians(9)), .03])
        ax = np.cross(d, want); ax /= np.linalg.norm(ax)
        ang = np.arccos(np.clip(np.dot(d / np.linalg.norm(d), want / np.linalg.norm(want)), -1, 1))
        local[sh] = rot(ax, ang * .3)
        local[ua] = rot(ax, ang * .7)
        local[la] = rot([1, 0, 0], -np.radians(12))   # локоть: предплечье чуть вперёд
    P, H = lbs(V, heads, local)
    # соски и пупок на сетке — кольца из крошечных граней; под одеждой их «заливаем» плоско
    tmask = np.isin(DOM, [KI[x] for x in ("root", "spine05", "spine03", "spine01")])
    elen = np.array([np.linalg.norm(P[NBR[i]] - P[i], axis=1).mean() if len(NBR[i]) else 1 for i in range(NB)])
    micro = tmask & (elen < .1)
    seen = np.zeros(NB, bool)
    for i0 in np.nonzero(micro)[0]:
        if seen[i0]:
            continue
        stack, comp = [i0], []
        seen[i0] = True
        while stack:
            v = stack.pop(); comp.append(v)
            for u in NBR[v]:
                if micro[u] and not seen[u]:
                    seen[u] = True; stack.append(u)
        ring = sorted(set(int(u) for v in comp for u in NBR[v] if not micro[u]))
        if ring:
            P[comp] = P[ring].mean(0)
    if DEBUG:
        print("  micro verts flattened", int(micro.sum()))
    BN = vertex_normals(P, TRIS)

    hipY = H[KI["upperleg01.L"]][1]
    hemY = hipY + .45                     # низ верха — чуть ниже ремня
    ankY = H[KI["foot.L"]][1] + .45        # низ брюк — над ботинком
    neckY = H[KI["neck01"]][1]
    names = [KEEP[i] for i in DOM]
    arms = {"shoulder01.L", "shoulder01.R", "upperarm01.L", "upperarm01.R", "lowerarm01.L", "lowerarm01.R"}
    torso = {"root", "spine05", "spine03", "spine01"}
    thighs = {"upperleg01.L", "upperleg01.R"}
    legs = thighs | {"lowerleg01.L", "lowerleg01.R", "foot.L", "foot.R"}
    reg = np.zeros(NB, dtype=np.int64)
    for i, n in enumerate(names):
        y = P[i, 1]
        if n in arms:
            reg[i] = REG["top"]
        elif n in torso or n in thighs:
            reg[i] = REG["top"] if y > hemY else REG["bottom"]
        elif n in legs:
            reg[i] = REG["bottom"]
        if n in legs and y < ankY:
            reg[i] = REG["shoes"]
    # ворот: всё, что ниже наклонной плоскости, — одежда; выше — шея
    zN = P[DOM == KI["neck01"]][:, 2]
    zf_, zb_ = zN.max(), zN.min()
    neck_line = lambda p: neckY - .42 + .36 * np.clip((zf_ - p[..., 2]) / (zf_ - zb_ + 1e-9), 0, 1)
    nb_bones = [KI[x] for x in ("neck01", "spine01", "shoulder01.L", "shoulder01.R")]
    m = np.isin(DOM, nb_bones) & (np.abs(P[:, 0]) < 1.25)
    reg[m & (P[:, 1] > neck_line(P))] = REG["skin"]
    reg[m & (P[:, 1] <= neck_line(P)) & (DOM == KI["neck01"])] = REG["top"]
    # рукава
    sleeve_cut = {}
    for side in ("L", "R"):
        a_, b_, c_ = H[KI[f"upperarm01.{side}"]], H[KI[f"lowerarm01.{side}"]], H[KI[f"wrist.{side}"]]
        if sleeves == "short":
            ax = (b_ - a_) / np.linalg.norm(b_ - a_)
            cut = a_ + ax * .5 * np.linalg.norm(b_ - a_)
        else:
            ax = (c_ - b_) / np.linalg.norm(c_ - b_)
            cut = c_ - ax * .25
        t = (P - cut) @ ax
        m = np.isin(DOM, [KI[f"upperarm01.{side}"], KI[f"lowerarm01.{side}"], KI[f"wrist.{side}"]]) & (t > 0)
        reg[m & (reg == REG["top"])] = REG["skin"]
        sleeve_cut[side] = (cut, ax)
    # куртка: спереди видна футболка (V до груди)
    if jacket:
        zmax = P[(reg == REG["top"]) & (np.abs(P[:, 0]) < .3)][:, 2].max()
        wid = lambda y: .38 + .42 * np.clip((y - hemY) / (neckY - hemY), 0, 1) ** 2
        m = (reg == REG["top"]) & (np.abs(P[:, 0]) < wid(P[:, 1])) & (P[:, 2] > zmax - 1.2) & (P[:, 1] < neckY + .1)
        m &= ~np.isin(DOM, [KI[x] for x in arms])
        reg[m] = REG["inner"]
    # брови и губы — по положению на лице
    eyeL = V[list(GROUP_VERTS["helper-l-eye"])].mean(0)
    eyeR = V[list(GROUP_VERTS["helper-r-eye"])].mean(0)
    eyes_r = np.linalg.norm(V[list(GROUP_VERTS["helper-l-eye"])] - eyeL, axis=1).mean()
    face = DOM == KI["head"]
    for e in (eyeL, eyeR):
        dx = np.abs(P[:, 0] - e[0])
        dy = P[:, 1] - (e[1] + eyes_r * 1.35)
        m = face & (dx < eyes_r * 1.45) & (np.abs(dy) < eyes_r * .28) & (P[:, 2] > e[2] - eyes_r * .2)
        reg[m] = REG["brow"]
    mouth_y = eyeL[1] - eyes_r * 5.1
    m = face & (np.abs(P[:, 0]) < eyes_r * 1.75) & (np.abs(P[:, 1] - mouth_y) < eyes_r * .45) & (P[:, 2] > eyeL[2] - eyes_r * .9)
    reg[m] = REG["lips"]

    CLOTH = (REG["top"], REG["bottom"], REG["inner"])
    prio = {REG["skin"]: 0, REG["brow"]: 0, REG["lips"]: 0, REG["shoes"]: 0, REG["bottom"]: 1, REG["inner"]: 2, REG["top"]: 3}
    freg = []
    for q in QUADS:
        vals, cnt = np.unique(reg[q], return_counts=True)
        best = vals[cnt == cnt.max()]
        freg.append(max(best, key=lambda x: prio.get(int(x), 0)))
    freg = np.array(freg)
    keepq = freg != REG["shoes"]            # ступни спрятаны в ботинки (их строит игра)

    # ровные края: вершины на границах подтянуть к плоскостям среза
    Pz = P.copy()
    vreg_faces = [set() for _ in range(NB)]
    for q, r in zip(QUADS, freg):
        for v in q:
            vreg_faces[v].add(int(r))
    for v in range(NB):
        rs = vreg_faces[v]
        if len(rs) < 2:
            continue
        if {REG["top"], REG["bottom"]} <= rs:
            Pz[v, 1] = hemY
        elif REG["shoes"] in rs and REG["bottom"] in rs:
            Pz[v, 1] = ankY
        elif REG["top"] in rs and (REG["skin"] in rs) and DOM[v] in [KI[f"{b}.{s}"] for b in ("upperarm01", "lowerarm01", "wrist") for s in "LR"]:
            side = "L" if P[v, 0] > 0 else "R"
            cut, ax = sleeve_cut[side]
            Pz[v] -= ax * ((P[v] - cut) @ ax)
        elif REG["skin"] in rs and (REG["top"] in rs or REG["inner"] in rs) and DOM[v] in nb_bones:
            Pz[v, 1] = neck_line(P[v])
        elif jacket and {REG["top"], REG["inner"]} <= rs:
            w = .38 + .42 * np.clip((P[v, 1] - hemY) / (neckY - hemY), 0, 1) ** 2
            Pz[v, 0] = np.sign(P[v, 0]) * w
    P = Pz

    # расщепить вершины по областям граней
    key_to_new = {}
    newP, newSrc, newReg, quads = [], [], [], []
    for q, r, k in zip(QUADS, freg, keepq):
        if not k:
            continue
        cloth = int(r) in CLOTH
        nq = []
        for v in q:
            kk = (int(v), int(r) if cloth else -1)
            if kk not in key_to_new:
                key_to_new[kk] = len(newP)
                newP.append(P[v]); newSrc.append(int(v)); newReg.append(int(r) if cloth else int(reg[v]))
            nq.append(key_to_new[kk])
        quads.append(nq)
    newP = np.array(newP); newSrc = np.array(newSrc); newReg = np.array(newReg); quads = np.array(quads)
    tris = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    nbr = neighbours(tris, len(newP))
    # граничные вершины одежды (у них есть «двойник» в другой области)
    count = {}
    for (v, r) in key_to_new:
        count[v] = count.get(v, 0) + 1
    shared = np.array([count[s] > 1 for s in newSrc])
    # открытый край (подол брюк над ботинком) — тоже граница
    edge_use = {}
    for t_ in tris:
        for j in range(3):
            a_, b_ = int(t_[j]), int(t_[(j + 1) % 3])
            e = (min(a_, b_), max(a_, b_))
            edge_use[e] = edge_use.get(e, 0) + 1
    openv = np.zeros(len(newP), bool)
    for (a_, b_), c in edge_use.items():
        if c == 1:
            openv[a_] = openv[b_] = True
    border = shared | openv

    # одежда: сгладить анатомию (края на месте), раздуть по нормали тела; у краёв — плавно к соседу
    out = newP.copy()
    off = np.zeros(len(newP))
    floor0 = P[:, 1].min()
    kneeY = H[KI["lowerleg01.L"]][1]
    sm_all = newP.copy()
    for rnames, it in (((REG["top"], REG["inner"]), 260), ((REG["bottom"],), 120)):
        m = np.isin(newReg, rnames)
        if not m.any():
            continue
        sm = taubin(newP, nbr, m & ~border, it)
        # мелкие бугры (соски, рельеф мышц): сглаживание по соседям в радиусе, а не по рёбрам —
        # у сосков сетка очень мелкая, рёберное сглаживание их почти не берёт
        if rnames[0] == REG["top"]:
            body = m & ~border & np.isin(DOM[newSrc], [KI[x] for x in ("root", "spine05", "spine03", "spine01")])
            ids = np.nonzero(m)[0]
            tree = cKDTree(sm[ids])
            for _ in range(4):
                pts = sm[ids]
                new = sm.copy()
                for i in np.nonzero(body)[0]:
                    nn = tree.query_ball_point(sm[i], .42)
                    q = pts[nn]
                    w = np.exp(-np.sum((q - sm[i]) ** 2, 1) / (2 * .2 ** 2))
                    new[i] = (q * w[:, None]).sum(0) / w.sum()
                sm = new
                tree = cKDTree(sm[ids])
            sm = taubin(sm, nbr, m & ~border, 30)
        sm_all[m] = sm[m]
        if DEBUG:
            d = np.linalg.norm(sm[m] - newP[m], axis=1)
            print("  smooth", rnames, "verts", int(m.sum()), "border", int((m & border).sum()), "disp mean/max", round(float(d.mean()), 4), round(float(d.max()), 4))
    for i in range(len(newP)):
        r = newReg[i]
        if r == REG["top"]:
            off[i] = top_off
        elif r == REG["inner"]:
            off[i] = top_off * .6
        elif r == REG["bottom"]:
            off[i] = bottom_off + .2 * np.clip((kneeY + .6 - newP[i, 1]) / (kneeY + .6 - floor0), 0, 1) ** 1.3
    clothm = np.isin(newReg, CLOTH)
    dist = ring_dist(nbr, clothm, border & clothm, 4)
    # на общей границе — меньший из двух отступов (обе копии совпадают)
    edge_off = {}
    for i in np.nonzero(border & clothm)[0]:
        s_ = int(newSrc[i])
        edge_off[s_] = min(edge_off.get(s_, 9), off[i])
    for i in np.nonzero(border)[0]:
        s_ = int(newSrc[i])
        if count[s_] > 1 and not all(r in CLOTH for (v, r) in [(s_, rr) for rr in vreg_faces[s_]]):
            edge_off[s_] = 0.0       # граница с кожей
    base_off = np.array([edge_off.get(int(s_), 0.0) for s_ in newSrc])
    k = np.clip(dist / 3, 0, 1)
    k = k * k * (3 - 2 * k)
    final = np.where(clothm, base_off + (off - base_off) * k, 0.0)
    SN = vertex_normals(sm_all, tris)
    nrm = BN[newSrc] * (1 - k[:, None]) + SN * k[:, None]
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12
    out = sm_all + nrm * final[:, None]

    # волосы: отдельная оболочка над черепом
    hair_tris = np.zeros((0, 3), dtype=np.int64)
    hairP = np.zeros((0, 3))
    hairSrc = np.zeros(0, dtype=np.int64)
    if hair:
        hc = H[KI["head"]]
        top = P[face][:, 1].max()
        front_y = eyeL[1] + eyes_r * 3.0
        back_y = hc[1] - (.55 if hair == "long" else .1)
        zf, zb = P[face][:, 2].max(), P[face][:, 2].min()
        def lim(p):
            t = np.clip((p[:, 2] - zb) / (zf - zb), 0, 1)     # 0 — затылок, 1 — лицо
            l = back_y + (front_y - back_y) * t ** (1.3 if hair == "long" else 1.7)
            side = np.abs(p[:, 0]) > eyes_r * 3.6
            ear = eyeL[1] + eyes_r * (1.6 if hair != "long" else -2.2)
            return np.where(side & (t > .25) & (t < .78), np.maximum(l, ear) if hair != "long" else np.minimum(l, ear + 0 * l), l)
        sv = (DOM[newSrc] == KI["head"]) | ((DOM[newSrc] == KI["neck01"]) & (hair == "long"))
        sv &= newReg != REG["brow"]
        sv &= newP[:, 1] > lim(newP)
        ht = tris[sv[tris].all(1)]
        used = np.unique(ht)
        remap = -np.ones(len(newP), dtype=np.int64)
        remap[used] = np.arange(len(used))
        t2 = remap[ht]
        hp = newP[used].copy()
        hnb = neighbours(t2, len(used))
        # край волос
        eu = {}
        for t_ in t2:
            for j in range(3):
                a_, b_ = int(t_[j]), int(t_[(j + 1) % 3])
                e = (min(a_, b_), max(a_, b_))
                eu[e] = eu.get(e, 0) + 1
        hb = np.zeros(len(used), bool)
        for (a_, b_), c in eu.items():
            if c == 1:
                hb[a_] = hb[b_] = True
        hp = taubin(hp, hnb, np.ones(len(used), bool), 14)
        hn = BN[newSrc[used]]
        thick = .09 + .17 * np.clip((hp[:, 1] - front_y) / (top - front_y + 1e-9), 0, 1)
        if hair == "long":
            thick = thick + .12 * np.clip((hc[1] + .6 - hp[:, 1]) / 1.2, 0, 1) + .04
        hd = ring_dist(hnb, np.ones(len(used), bool), hb, 3)
        kk = np.clip(hd / 2, 0, 1)
        thick = thick * (.35 + .65 * kk)
        hp = hp + hn * thick[:, None]
        hairP, hairSrc = hp, newSrc[used]
        hair_tris = t2                                      # двусторонний материал в игре

    allP = np.concatenate([out, hairP])
    allSrc = np.concatenate([newSrc, hairSrc])
    allReg = np.concatenate([newReg, np.full(len(hairP), REG["hair"])])
    allT = np.concatenate([tris, hair_tris + len(out)])
    # нормали: сумма нормалей граней (с весом площади) в радиусе вокруг вершины, внутри той же области —
    # крошечные треугольники (соски, складки) почти не влияют
    FN = np.cross(allP[allT[:, 1]] - allP[allT[:, 0]], allP[allT[:, 2]] - allP[allT[:, 0]])
    FC = allP[allT].mean(1)
    FR = allReg[allT[:, 0]]
    N = vertex_normals(allP, allT)
    Ns = N.copy()
    for rr in np.unique(allReg):
        ids = np.nonzero(allReg == rr)[0]
        fids = np.nonzero(FR == rr)[0]
        if not len(fids):
            continue
        if rr not in (REG["top"], REG["inner"], REG["bottom"], REG["hair"]):
            continue                                  # кожа: обычные нормали
        rad = .26
        tree = cKDTree(FC[fids])
        for i in ids:
            nn = fids[tree.query_ball_point(allP[i], rad)]
            if len(nn):
                v = FN[nn].sum(0)
                if np.linalg.norm(v) > 1e-9:
                    Ns[i] = v
    Ns /= np.linalg.norm(Ns, axis=1, keepdims=True) + 1e-12

    # перевод в игровые оси: вперёд +X, вверх +Y, вправо +Z; метры; ступни на нуле
    def conv(p):
        p = np.asarray(p) * .1
        return np.stack([p[..., 2], p[..., 1], -p[..., 0]], -1)
    A = conv(allP)
    An = conv(Ns) * 10
    Hc = conv(H)
    y0 = conv(P)[:, 1].min()
    A[:, 1] -= y0; Hc[:, 1] -= y0
    eyes = []
    for e in (eyeL, eyeR):
        ce = conv(e); ce[1] -= y0
        eyes.append([*map(float, ce), float(eyes_r * .1)])
    # ступни: для ботинок — щиколотка, носок, пятка, ширина (в осях игры)
    feet = []
    for side in ("L", "R"):
        fm = np.isin(DOM, [KI[f"foot.{side}"]]) | ((DOM == KI[f"lowerleg01.{side}"]) & (P[:, 1] < ankY))
        fp = conv(P[fm]); fp[:, 1] -= y0
        ank = Hc[KI[f"foot.{side}"]]
        feet.append({"ank": [round(float(x), 4) for x in ank], "toe": round(float(fp[:, 0].max()), 4), "heel": round(float(fp[:, 0].min()), 4),
                     "zmin": round(float(fp[:, 2].min()), 4), "zmax": round(float(fp[:, 2].max()), 4), "top": round(float(ankY * .1 - y0), 4)})

    W = WK[allSrc]
    order = np.argsort(-W, axis=1)[:, :4]
    w4 = np.take_along_axis(W, order, 1)
    w4 = w4 / (w4.sum(1, keepdims=True) + 1e-12)
    wq = np.round(w4 * 255).astype(np.int64)
    wq[np.arange(len(wq)), 0] += 255 - wq.sum(1)
    if DEBUG:
        print(name, "verts", len(A), "hem", round(hemY * .1 - y0, 3), "ankle cut", round(ankY * .1 - y0, 3))
    return {
        "name": name, "P": A.astype(np.float32), "N": np.clip(np.round(An * 127), -127, 127).astype(np.int8),
        "T": allT.astype(np.uint16 if len(A) < 65536 else np.uint32),
        "SI": order.astype(np.uint8), "SW": wq.astype(np.uint8), "R": allReg.astype(np.uint8),
        "bones": [{"n": NAMES[KEEP[k]], "p": KPARENT[k], "h": [round(float(x), 5) for x in Hc[k]]} for k in range(len(KEEP))],
        "eyes": eyes, "feet": feet, "nbt": int(len(tris)),
    }


MODELS = [
    build("male", [("caucasian-male-young", 1.0), ("universal-male-young-averagemuscle-maxweight", .12)],
          top_off=.26, bottom_off=.18, hair="short", jacket=True),
    build("heavy", [("caucasian-male-young", .55), ("caucasian-male-old", .45), ("universal-male-young-averagemuscle-maxweight", .55)],
          top_off=.16, bottom_off=.18, sleeves="short", hair="short"),
    build("female", [("caucasian-female-young", 1.0)], top_off=.16, bottom_off=.15, hair="long"),
]

# ---------------------------------------------------------------- запись
blobs, header = [], {"v": 1, "regions": REG, "models": []}
off = 0


def add(arr):
    global off
    b = arr.tobytes()
    pad = (-len(b)) % 4
    blobs.append(b + b"\0" * pad)
    o = off
    off += len(b) + pad
    return o


for m in MODELS:
    header["models"].append({
        "name": m["name"], "nv": len(m["P"]), "nt": len(m["T"]), "i32": m["T"].dtype == np.uint32,
        "bones": m["bones"], "eyes": m["eyes"], "feet": m["feet"], "nbt": m["nbt"],
        "P": add(m["P"]), "N": add(m["N"]), "T": add(m["T"]), "SI": add(m["SI"]), "SW": add(m["SW"]), "R": add(m["R"]),
    })
    print(m["name"], "verts", len(m["P"]), "tris", len(m["T"]), "height", round(float(m["P"][:, 1].max()), 3))

hj = json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode()
hj += b" " * ((-len(hj) - 4) % 4)
with open(OUT, "wb") as f:
    f.write(struct.pack("<I", len(hj)))
    f.write(hj)
    for b in blobs:
        f.write(b)
print("wrote", OUT, sum(len(b) for b in blobs) + len(hj) + 4, "bytes")
