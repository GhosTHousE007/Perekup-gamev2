#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
3D-модели легенд для музея: GLB / glTF (в том числе zip с Sketchfab) / OBJ / наш .bin → формат игры.

  python3 tools/models/build_model.py <файл> <ключ> [--out app/static/models/legends] [--config tools/models/legends.json]
                                      [--hd 120000] [--ld 14000] [--ld-only] [-v]

На выходе в --out:
  <ключ>.bin      — полная модель для осмотра (с текстурой, если она есть: <ключ>.jpg — атлас всех текстур)
  <ключ>_ld.bin   — лёгкая модель для зала (только цвета в вершинах)
и короткий отчёт: какие материалы куда попали (кузов, стекло, фары…). Если что-то определилось не так —
поправь правило в legends.json (раздел roles: «регулярка по имени материала» → роль) и запусти ещё раз.

Формат .bin (CarModel.decode читает v1 и v2):
  uint32 длина заголовка, заголовок JSON (дополнен пробелами до кратного 4),
  позиции int16×3, нормали int8×4, цвет RGB + номер детали uint8×4, [UV uint16×2 — если uv], индексы uint16/uint32.
Номера деталей — как у E34, чтобы модель понимали все шейдеры игры:
  32 кузов (красится в цвет легенды), 20 стекло, 21 фары, 25 задние фонари, 29 шины, 30 хром и диски,
  100 всё остальное (пластик, салон, номера — свой цвет).
Ось X — вперёд (нос машины в +X), Y — вверх (колёса стоят на y=0), Z — вбок, размеры в метрах.
"""
import io
import json
import math
import os
import re
import struct
import sys
import tempfile
import zipfile

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

ROLE_ID = {"paint": 32, "glass": 20, "head": 21, "tail": 25, "tire": 29, "chrome": 30, "rim": 30,
           "trim": 100, "interior": 100, "other": 100}
ID_ROLE = {32: "paint", 20: "glass", 21: "head", 22: "head", 25: "tail", 35: "tail", 29: "tire", 30: "chrome"}
RULES = [  # (роль, регулярка по имени материала/сетки) — по порядку, первое совпадение
    ("glass", r"glass|window|windshield|windscreen|стекл|vidro|glas\b|okno"),
    ("tail", r"tail|rear.?light|brake|stop.?l|back.?light|задн|taillight|reverse"),
    ("head", r"head.?l|headlight|front.?light|фар|high.?beam|low.?beam"),
    ("tire", r"tire|tyre|rubber|шин|резин|reifen|pneu"),
    ("rim", r"\brim|rims|disc|disk|wheel|диск|колес|hub|felge"),
    ("chrome", r"chrome|chrom|хром|silver|alumin|mirror"),
    ("interior", r"interior|seat|dash|salon|cabin|steer|inside|салон|сиден|torpedo|carpet|leather"),
    ("paint", r"body|paint|carpaint|car_paint|кузов|colou?r|exterior|karosser|shell"),
]
VERBOSE = "-v" in sys.argv


def log(*a):
    print(*a, file=sys.stderr)


# =============================================================== загрузка glTF / GLB
COMP = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
NORM = {np.int8: 127.0, np.uint8: 255.0, np.int16: 32767.0, np.uint16: 65535.0, np.uint32: 4294967295.0}


def _read_view(g, bins, bv_i, dtype, n, count, extra=0):
    bv = g["bufferViews"][bv_i]
    buf = bins[bv["buffer"]]
    off = bv.get("byteOffset", 0) + extra
    dt = np.dtype(dtype)
    stride = bv.get("byteStride") or dt.itemsize * n
    return np.ndarray((count, n), dtype=dt, buffer=buf, offset=off, strides=(stride, dt.itemsize)).copy()


def accessor(g, bins, i):
    a = g["accessors"][i]
    dtype, n, cnt = COMP[a["componentType"]], NCOMP[a["type"]], a["count"]
    if "bufferView" in a:
        arr = _read_view(g, bins, a["bufferView"], dtype, n, cnt, a.get("byteOffset", 0))
    else:
        arr = np.zeros((cnt, n), dtype=dtype)
    if "sparse" in a:
        sp = a["sparse"]
        idx = _read_view(g, bins, sp["indices"]["bufferView"], COMP[sp["indices"]["componentType"]], 1, sp["count"],
                         sp["indices"].get("byteOffset", 0))[:, 0]
        val = _read_view(g, bins, sp["values"]["bufferView"], dtype, n, sp["count"], sp["values"].get("byteOffset", 0))
        arr[idx.astype(np.int64)] = val
    if dtype != np.float32:
        if a.get("normalized"):
            arr = np.maximum(arr.astype(np.float64) / NORM[dtype], -1.0)
        else:
            arr = arr.astype(np.float64)
    return arr.astype(np.float64)


def quat_mat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def node_matrix(nd):
    if "matrix" in nd:
        return np.array(nd["matrix"], dtype=np.float64).reshape(4, 4).T
    m = np.eye(4)
    s = np.array(nd.get("scale", [1, 1, 1]), dtype=np.float64)
    m[:3, :3] = quat_mat(nd.get("rotation", [0, 0, 0, 1])) * s
    m[:3, 3] = nd.get("translation", [0, 0, 0])
    return m


def load_image(g, bins, base_dir, tex_i, cache):
    if tex_i is None:
        return None
    if tex_i in cache:
        return cache[tex_i]
    t = g.get("textures", [])[tex_i]
    src = t.get("source")
    for ext in (t.get("extensions") or {}).values():
        if isinstance(ext, dict) and "source" in ext:
            src = ext["source"] if src is None else src
    img = None
    if src is not None:
        im = g["images"][src]
        try:
            if "bufferView" in im:
                bv = g["bufferViews"][im["bufferView"]]
                data = bytes(bins[bv["buffer"]][bv.get("byteOffset", 0): bv.get("byteOffset", 0) + bv["byteLength"]])
            elif im.get("uri", "").startswith("data:"):
                import base64
                data = base64.b64decode(im["uri"].split(",", 1)[1])
            else:
                from urllib.parse import unquote
                p = os.path.normpath(os.path.join(base_dir, unquote(im["uri"])))
                if not p.startswith(os.path.normpath(base_dir)):
                    raise ValueError("путь за пределами папки модели")
                data = open(p, "rb").read()
            img = Image.open(io.BytesIO(data)).convert("RGBA")
            img.load()
        except Exception as e:
            log(f"  ! текстура {src} не читается: {e}")
            img = None
    cache[tex_i] = img
    return img


def tex_transform(info, uv):
    tt = (info.get("extensions") or {}).get("KHR_texture_transform")
    if not tt or uv is None:
        return uv
    o, s, r = tt.get("offset", [0, 0]), tt.get("scale", [1, 1]), tt.get("rotation", 0)
    c, sn = math.cos(r), math.sin(r)
    u, v = uv[:, 0] * s[0], uv[:, 1] * s[1]
    return np.stack([c * u + sn * v + o[0], -sn * u + c * v + o[1]], 1)


def load_gltf(path):
    raw = open(path, "rb").read()
    bins = []
    if raw[:4] == b"glTF":
        off, js = 12, None
        while off < len(raw):
            ln, kind = struct.unpack_from("<II", raw, off)
            chunk = raw[off + 8: off + 8 + ln]
            if kind == 0x4E4F534A:
                js = json.loads(chunk.decode("utf-8"))
            elif kind == 0x004E4942:
                bins.append(chunk)
            off += 8 + ln
        g = js
        base_dir = os.path.dirname(os.path.abspath(path))
        if g.get("buffers") and "uri" in g["buffers"][0]:
            bins = []
    else:
        g = json.loads(raw.decode("utf-8"))
        base_dir = os.path.dirname(os.path.abspath(path))
    if not bins:
        for b in g.get("buffers", []):
            uri = b.get("uri", "")
            if uri.startswith("data:"):
                import base64
                bins.append(base64.b64decode(uri.split(",", 1)[1]))
            else:
                from urllib.parse import unquote
                p = os.path.normpath(os.path.join(base_dir, unquote(uri)))
                if not p.startswith(os.path.normpath(base_dir)):
                    raise ValueError("буфер за пределами папки модели")
                bins.append(open(p, "rb").read())
    for ext in g.get("extensionsRequired", []):
        if ext in ("KHR_draco_mesh_compression", "EXT_meshopt_compression"):
            raise SystemExit(f"Модель сжата ({ext}) — скачай с Sketchfab вариант glTF/GLB без сжатия")
    cache, parts = {}, []

    def walk(ni, parent):
        nd = g["nodes"][ni]
        m = parent @ node_matrix(nd)
        if "mesh" in nd:
            mesh = g["meshes"][nd["mesh"]]
            for pi, pr in enumerate(mesh["primitives"]):
                mode = pr.get("mode", 4)
                if mode not in (4, 5, 6) or "POSITION" not in pr["attributes"]:
                    continue
                at = pr["attributes"]
                pos = accessor(g, bins, at["POSITION"])[:, :3]
                n = len(pos)
                idx = accessor(g, bins, pr["indices"])[:, 0].astype(np.int64) if "indices" in pr else np.arange(n)
                if mode == 5:
                    tri = [(idx[i], idx[i + 1], idx[i + 2]) if i % 2 == 0 else (idx[i + 1], idx[i], idx[i + 2]) for i in range(len(idx) - 2)]
                    idx = np.array(tri, dtype=np.int64).reshape(-1)
                elif mode == 6:
                    idx = np.array([(idx[0], idx[i], idx[i + 1]) for i in range(1, len(idx) - 1)], dtype=np.int64).reshape(-1)
                tris = idx.reshape(-1, 3)
                nrm = accessor(g, bins, at["NORMAL"])[:, :3] if "NORMAL" in at else None
                col = accessor(g, bins, at["COLOR_0"]) if "COLOR_0" in at else None
                mat = g.get("materials", [])[pr["material"]] if "material" in pr else {}
                pbr = mat.get("pbrMetallicRoughness", {})
                sg = (mat.get("extensions") or {}).get("KHR_materials_pbrSpecularGlossiness")
                base = list(pbr.get("baseColorFactor", [1, 1, 1, 1]))
                tinfo = pbr.get("baseColorTexture")
                if sg:
                    base = list(sg.get("diffuseFactor", base))
                    tinfo = sg.get("diffuseTexture", tinfo)
                uv = None
                if tinfo is not None:
                    key = f"TEXCOORD_{tinfo.get('texCoord', 0)}"
                    if key in at:
                        uv = tex_transform(tinfo, accessor(g, bins, at[key])[:, :2])
                img = load_image(g, bins, base_dir, tinfo["index"] if tinfo else None, cache) if uv is not None else None
                exts = mat.get("extensions") or {}
                info = {
                    "name": (mat.get("name") or "") + " | " + (mesh.get("name") or "") + " | " + (nd.get("name") or ""),
                    "mat": mat.get("name") or f"material_{pr.get('material', 'none')}",
                    "base": base, "metal": pbr.get("metallicFactor", 1.0), "rough": pbr.get("roughnessFactor", 1.0),
                    "alpha": mat.get("alphaMode", "OPAQUE"),
                    "trans": (exts.get("KHR_materials_transmission") or {}).get("transmissionFactor", 0.0),
                    "emis": [0, 0, 0] if "emissiveTexture" in mat else mat.get("emissiveFactor", [0, 0, 0]),
                    "tex_id": tinfo["index"] if (tinfo and img is not None) else None,
                }
                wp = (m[:3, :3] @ pos.T).T + m[:3, 3]
                if nrm is not None:
                    nm = np.linalg.inv(m[:3, :3]).T
                    nrm = (nm @ nrm.T).T
                    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
                if np.linalg.det(m[:3, :3]) < 0:
                    tris = tris[:, [0, 2, 1]]
                parts.append({"pos": wp, "nrm": nrm, "uv": uv, "col": col, "tri": tris, "img": img, "info": info})
        for c in nd.get("children", []):
            walk(c, m)

    scene = g.get("scenes", [{}])[g.get("scene", 0)] if g.get("scenes") else {"nodes": list(range(len(g.get("nodes", []))))}
    for r in scene.get("nodes", []):
        walk(r, np.eye(4))
    return parts


# =============================================================== OBJ
def load_obj(path):
    base_dir = os.path.dirname(os.path.abspath(path))
    V, VT, VN, mats, cur, faces = [], [], [], {}, "default", {}
    for line in open(path, encoding="utf-8", errors="replace"):
        p = line.split()
        if not p:
            continue
        if p[0] == "v":
            V.append([float(x) for x in p[1:4]])
        elif p[0] == "vt":
            VT.append([float(p[1]), 1.0 - float(p[2]) if len(p) > 2 else 0.0])
        elif p[0] == "vn":
            VN.append([float(x) for x in p[1:4]])
        elif p[0] == "usemtl":
            cur = " ".join(p[1:])
        elif p[0] == "mtllib":
            mp = os.path.normpath(os.path.join(base_dir, " ".join(p[1:])))
            if mp.startswith(os.path.normpath(base_dir)) and os.path.exists(mp):
                name = None
                for ml in open(mp, encoding="utf-8", errors="replace"):
                    q = ml.split()
                    if not q:
                        continue
                    if q[0] == "newmtl":
                        name = " ".join(q[1:])
                        mats[name] = {"Kd": [0.8, 0.8, 0.8], "d": 1.0, "map": None}
                    elif name and q[0] == "Kd":
                        mats[name]["Kd"] = [float(x) for x in q[1:4]]
                    elif name and q[0] in ("d",):
                        mats[name]["d"] = float(q[1])
                    elif name and q[0] == "Tr":
                        mats[name]["d"] = 1 - float(q[1])
                    elif name and q[0] == "map_Kd":
                        mats[name]["map"] = os.path.normpath(os.path.join(os.path.dirname(mp), q[-1]))
        elif p[0] == "f":
            ids = []
            for t in p[1:]:
                s = t.split("/")
                ids.append((int(s[0]), int(s[1]) if len(s) > 1 and s[1] else 0, int(s[2]) if len(s) > 2 and s[2] else 0))
            for i in range(1, len(ids) - 1):
                faces.setdefault(cur, []).append((ids[0], ids[i], ids[i + 1]))
    V, VT, VN = np.array(V or [[0, 0, 0]]), np.array(VT or [[0, 0]]), np.array(VN or [[0, 1, 0]])
    fix = lambda k, n: k - 1 if k > 0 else n + k
    parts = []
    for name, fl in faces.items():
        corners = np.array([c for f in fl for c in f])
        pos = V[[fix(k, len(V)) for k in corners[:, 0]]]
        uv = VT[[fix(k, len(VT)) for k in corners[:, 1]]] if (corners[:, 1] != 0).all() else None
        nrm = VN[[fix(k, len(VN)) for k in corners[:, 2]]] if (corners[:, 2] != 0).all() else None
        mt = mats.get(name, {"Kd": [0.8, 0.8, 0.8], "d": 1.0, "map": None})
        img = None
        if uv is not None and mt["map"] and mt["map"].startswith(os.path.normpath(base_dir)) and os.path.exists(mt["map"]):
            try:
                img = Image.open(mt["map"]).convert("RGBA")
            except Exception:
                img = None
        parts.append({"pos": pos, "nrm": nrm, "uv": uv if img is not None else None, "col": None,
                      "tri": np.arange(len(pos)).reshape(-1, 3), "img": img,
                      "info": {"name": name, "mat": name, "base": mt["Kd"] + [mt["d"]], "metal": 0, "rough": 1,
                               "alpha": "BLEND" if mt["d"] < 0.9 else "OPAQUE", "trans": 0, "emis": [0, 0, 0],
                               "tex_id": mt["map"] if img is not None else None}})
    return parts


# =============================================================== наш .bin (например e34.bin → лёгкая версия)
def load_bin(path):
    b = open(path, "rb").read()
    hl = struct.unpack_from("<I", b, 0)[0]
    h = json.loads(b[4:4 + hl])
    nv, ni, o = h["nv"], h["ni"], 4 + hl
    q = np.frombuffer(b, np.int16, nv * 3, o).reshape(nv, 3).astype(np.float64); o += nv * 6
    n8 = np.frombuffer(b, np.int8, nv * 4, o).reshape(nv, 4)[:, :3] / 127.0; o += nv * 4
    ci = np.frombuffer(b, np.uint8, nv * 4, o).reshape(nv, 4); o += nv * 4
    uv = None
    if h.get("uv"):
        uv = np.frombuffer(b, np.uint16, nv * 2, o).reshape(nv, 2) / 65535.0; o += nv * 4
    idx = np.frombuffer(b[o:o + ni * (2 if h.get("i16") else 4)], np.uint16 if h.get("i16") else np.uint32).astype(np.int64)
    lo, hi = np.array(h["lo"]), np.array(h["hi"])
    pos = lo + (q + 32768) * (hi - lo) / 65535
    tri = idx.reshape(-1, 3)
    tid = ci[tri[:, 0], 3]
    parts = []
    for pid in np.unique(tid):
        t = tri[tid == pid]
        used, inv = np.unique(t.reshape(-1), return_inverse=True)
        b, v = int(pid) % 64, int(pid) // 64
        role = ("paint" if v == 0 and (b < 14 or b in (27, 32, 34, 36)) else "glass" if b == 20 else
                "head" if b in (21, 22) else "tail" if b in (25, 35) else "tire" if b == 29 else "rim" if b == 30 else "other")
        parts.append({"pos": pos[used], "nrm": n8[used], "uv": None, "col": ci[used, :3] / 255.0, "tri": inv.reshape(-1, 3),
                      "img": None, "keep_id": int(pid), "info": {"name": f"id{pid}", "mat": f"id{pid}", "base": [1, 1, 1, 1], "metal": 0,
                                                              "rough": 1, "alpha": "OPAQUE", "trans": 0, "emis": [0, 0, 0],
                                                              "tex_id": None, "role": role or "other"}})
    return parts, h.get("meta", {})


def load_any(path):
    low = path.lower()
    if low.endswith(".zip"):
        tmp = tempfile.mkdtemp(prefix="model-")
        with zipfile.ZipFile(path) as z:
            for nm in z.namelist():
                dst = os.path.normpath(os.path.join(tmp, nm))
                if not dst.startswith(tmp + os.sep) and dst != tmp:
                    raise SystemExit(f"Подозрительный путь в архиве: {nm}")
            z.extractall(tmp)
        found = [os.path.join(r, f) for r, _, fs in os.walk(tmp) for f in fs if f.lower().endswith((".glb", ".gltf", ".obj"))]
        found.sort(key=lambda p: (not p.lower().endswith((".glb", ".gltf")), len(p)))
        if not found:
            raise SystemExit("В архиве нет .glb/.gltf/.obj")
        log(f"  из архива: {os.path.relpath(found[0], tmp)}")
        return load_any(found[0])
    if low.endswith((".glb", ".gltf")):
        return load_gltf(path), {}
    if low.endswith(".obj"):
        return load_obj(path), {}
    if low.endswith(".bin"):
        return load_bin(path)
    raise SystemExit("Нужен .glb, .gltf, .zip, .obj или .bin")


# =============================================================== цвета и роли
def luma(c):
    c = np.asarray(c, dtype=np.float64)
    return c[..., 0] * 0.2126 + c[..., 1] * 0.7152 + c[..., 2] * 0.0722


def sample(img, uv, wrap=True):
    """Цвет текстуры (RGBA 0…1) в точках uv, билинейно."""
    a = np.asarray(img, dtype=np.float32) / 255.0
    h, w = a.shape[:2]
    u = uv[:, 0] % 1.0 if wrap else np.clip(uv[:, 0], 0, 1)
    v = uv[:, 1] % 1.0 if wrap else np.clip(uv[:, 1], 0, 1)
    x, y = u * w - 0.5, v * h - 0.5
    x0, y0 = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    X = lambda k: k % w if wrap else np.clip(k, 0, w - 1)
    Y = lambda k: k % h if wrap else np.clip(k, 0, h - 1)
    c00, c10 = a[Y(y0), X(x0)], a[Y(y0), X(x0 + 1)]
    c01, c11 = a[Y(y0 + 1), X(x0)], a[Y(y0 + 1), X(x0 + 1)]
    return (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy


def tri_area(p, t):
    return 0.5 * np.linalg.norm(np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]), axis=1)


def albedo(part):
    """Цвет каждой вершины без текстуры (множитель материала × цвет вершин) и с текстурой (для лёгкой версии)."""
    base = np.array(part["info"]["base"][:3], dtype=np.float64)
    c = np.tile(base, (len(part["pos"]), 1))
    if part["col"] is not None:
        c = c * part["col"][:, :3]
    flat = c.copy()
    if part["img"] is not None and part["uv"] is not None:
        c = c * sample(part["img"], part["uv"])[:, :3]
    return flat, c


def assign_roles(parts, cfg):
    rules = [(r, re.compile(rx, re.I)) for rx, r in (cfg.get("roles") or {}).items()] + [(r, re.compile(rx, re.I)) for r, rx in RULES]
    area_by_mat = {}
    for p in parts:
        if "role" in p["info"]:
            p["role"] = p["info"]["role"]
            continue
        nm, role = p["info"]["name"], None
        for r, rx in rules[:len(cfg.get("roles") or {})]:
            if rx.search(p["info"]["mat"]) or rx.search(nm):
                role = r
                break
        _, col = albedo(p)
        p["_col"] = col
        a = tri_area(p["pos"], p["tri"]).sum()
        area_by_mat[p["info"]["mat"]] = area_by_mat.get(p["info"]["mat"], 0) + a
        if role is None:
            inf = p["info"]
            ta = sample(p["img"], p["uv"])[:, 3].mean() if (p["img"] is not None and inf["alpha"] == "BLEND") else 1.0
            if inf["trans"] > 0.3 or (inf["alpha"] == "BLEND" and min(inf["base"][3], ta) < 0.85):
                role = "glass"
        if role is None:
            for r, rx in rules[len(cfg.get("roles") or {}):]:
                if rx.search(p["info"]["mat"]) or rx.search(nm):
                    role = r
                    break
        if role is None and (re.search(r"light|lamp|lens|фонар|свет", nm, re.I) or max(p["info"]["emis"] or [0]) > 0.3):
            c = col.mean(0)
            role = "tail" if (c[0] > 0.3 and c[0] > 1.6 * c[1]) or (p["info"]["emis"][0] > 1.6 * p["info"]["emis"][1] + .1) else "light?"
        p["role"] = role
    # кузов: если ни один материал не назван «кузовом», берём самый большой по площади цветной материал
    if not any(p["role"] == "paint" for p in parts):
        cand = {}
        for p in parts:
            if p["role"] is None:
                c = p["_col"].mean(0)
                if luma(c) > 0.06 or (c.max() - c.min()) > 0.08:
                    cand[p["info"]["mat"]] = cand.get(p["info"]["mat"], 0) + tri_area(p["pos"], p["tri"]).sum()
        if cand:
            best = max(cand, key=cand.get)
            log(f"  кузов не назван — беру самый большой материал «{best}»")
            for p in parts:
                if p["info"]["mat"] == best and p["role"] is None:
                    p["role"] = "paint"
    for p in parts:
        if p["role"] is None:
            c = p["_col"].mean(0) if "_col" in p else np.array([0.5, 0.5, 0.5])
            p["role"] = "trim" if luma(c) < 0.07 else "other"
        if p["info"]["alpha"] == "MASK" and p["img"] is not None and p["uv"] is not None:
            t = p["tri"]
            a = sample(p["img"], (p["uv"][t[:, 0]] + p["uv"][t[:, 1]] + p["uv"][t[:, 2]]) / 3)[:, 3]
            p["tri"] = t[a >= 0.5]


def split_paint(parts, cfg):
    """Модель одним материалом (весь кузов, шины и стёкла в одной текстуре): кузовом считаем только треугольники
    цвета краски — самого частого по площади цвета (или paint_color из legends.json). Остальное остаётся своего цвета."""
    paint = [p for p in parts if p["role"] == "paint"]
    total = sum(len(p["tri"]) for p in parts)
    if not paint or (sum(len(p["tri"]) for p in paint) < 0.6 * total and not cfg.get("paint_color")):
        return parts
    out = []
    for p in parts:
        if p["role"] != "paint" or p["img"] is None:
            out.append(p)
            continue
        t = p["tri"]
        _, col = albedo(p)
        tc = (col[t[:, 0]] + col[t[:, 1]] + col[t[:, 2]]) / 3
        area = tri_area(p["pos"], t)
        if cfg.get("paint_color"):
            h = cfg["paint_color"].lstrip("#")
            ref = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
        else:
            q = np.round(tc * 8).astype(np.int64)
            keys, inv = np.unique(q, axis=0, return_inverse=True)
            w = np.bincount(inv.reshape(-1), weights=area * (luma(tc) > 0.06), minlength=len(keys))
            ref = tc[inv.reshape(-1) == np.argmax(w)].mean(0)
        d = np.linalg.norm((tc - ref) * [1.2, 1.5, 0.9], axis=1)
        dl = np.abs(luma(tc) - luma(ref))
        mask = (d < 0.16) | ((d < 0.3) & (dl < 0.18) & (np.ptp(tc, axis=1) - np.ptp(ref) < 0.12))
        log(f"  кузов по цвету #{''.join(f'{int(v * 255):02x}' for v in ref)}: {int(mask.sum())} из {len(t)} треугольников")
        for m, role in ((mask, "paint"), (~mask, "other")):
            if m.any():
                out.append({**p, "tri": t[m], "role": role, "info": {**p["info"], "mat": p["info"]["mat"] + ("" if role == "paint" else " (не кузов)")}})
    return out


# =============================================================== ориентация, размер
def orient(parts, cfg):
    allp = np.concatenate([p["pos"] for p in parts])
    rot = cfg.get("rotate")                       # [x, y, z] в градусах
    if rot:
        rx, ry, rz = [math.radians(a) for a in rot]
        Rx = np.array([[1, 0, 0], [0, math.cos(rx), -math.sin(rx)], [0, math.sin(rx), math.cos(rx)]])
        Ry = np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]])
        Rz = np.array([[math.cos(rz), -math.sin(rz), 0], [math.sin(rz), math.cos(rz), 0], [0, 0, 1]])
        R = Rz @ Ry @ Rx
        for p in parts:
            p["pos"] = p["pos"] @ R.T
            if p["nrm"] is not None:
                p["nrm"] = p["nrm"] @ R.T
        allp = np.concatenate([p["pos"] for p in parts])
    ext = allp.max(0) - allp.min(0)
    if ext[1] > ext[0] and ext[1] > ext[2] and not rot:
        log("  ! самая длинная ось — Y: модель, похоже, стоит «на попа». Задай rotate в legends.json")
    if ext[2] > ext[0]:                            # длина — вдоль X
        for p in parts:
            p["pos"] = p["pos"][:, [2, 1, 0]] * [1, 1, -1]
            if p["nrm"] is not None:
                p["nrm"] = p["nrm"][:, [2, 1, 0]] * [1, 1, -1]
    allp = np.concatenate([p["pos"] for p in parts])
    cx = (allp[:, 0].max() + allp[:, 0].min()) / 2
    front = cfg.get("front")
    if front not in ("+x", "-x"):
        heads = [p["pos"][:, 0] for p in parts if p["role"] in ("head", "light?")]
        tails = [p["pos"][:, 0] for p in parts if p["role"] == "tail"]
        if heads and tails:
            front = "+x" if np.concatenate(heads).mean() > np.concatenate(tails).mean() else "-x"
        else:
            glass = [p for p in parts if p["role"] == "glass"]
            gx = np.concatenate([p["pos"][:, 0] for p in glass]).mean() if glass else cx
            front = "+x" if gx < cx else "-x"  # салон обычно ближе к корме
            log(f"  перед машины угадан по стёклам: {front} (проверь превью; задай front в legends.json)")
    if front == "-x":
        for p in parts:
            p["pos"] = p["pos"] * [-1, 1, -1]
            if p["nrm"] is not None:
                p["nrm"] = p["nrm"] * [-1, 1, -1]
    for p in parts:
        if p["role"] == "light?":
            p["role"] = "head" if p["pos"][:, 0].mean() > cx else "tail"
    allp = np.concatenate([p["pos"] for p in parts])
    lo, hi = allp.min(0), allp.max(0)
    L = hi[0] - lo[0]
    want = cfg.get("length")
    k = (want / L) if want else (1.0 if 3.0 < L < 6.5 else 4.6 / L)
    if not want and k != 1.0:
        log(f"  длина {L:.3g} — непохоже на метры, масштабирую до 4,6 м (задай length в legends.json)")
    ground = min([p["pos"][:, 1].min() for p in parts if p["role"] in ("tire", "rim")] or [lo[1]])
    shift = np.array([(hi[0] + lo[0]) / 2, ground, (hi[2] + lo[2]) / 2])
    for p in parts:
        p["pos"] = (p["pos"] - shift) * k


# =============================================================== вершины, нормали, упрощение
def weld(pos, tri, uv=None, eps=1e-5):
    key = np.round(pos / eps).astype(np.int64)
    if uv is not None:
        key = np.concatenate([key, np.round(uv / 1e-4).astype(np.int64)], 1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return first, inv.reshape(-1)[tri]


def smooth_normals(pos, tri, crease=48.0):
    """Нормали с острыми рёбрами: вершина делится, если соседние грани расходятся больше crease градусов."""
    fn = np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]])
    fa = np.linalg.norm(fn, axis=1, keepdims=True)
    fn = fn / np.maximum(fa, 1e-20)
    nv, nt = len(pos), len(tri)
    corner_v = tri.reshape(-1)
    corner_f = np.repeat(np.arange(nt), 3)
    order = np.argsort(corner_v, kind="stable")
    cos_c = math.cos(math.radians(crease))
    out_n = np.zeros((nt * 3, 3))
    starts = np.searchsorted(corner_v[order], np.arange(nv + 1))
    w = fa[:, 0]
    for v in range(nv):
        cs = order[starts[v]:starts[v + 1]]
        if len(cs) == 0:
            continue
        fs = corner_f[cs]
        N = fn[fs]
        if len(cs) == 1:
            out_n[cs] = N
            continue
        dots = N @ N.T
        acc = (dots >= cos_c).astype(np.float64) * w[fs][None, :]
        res = acc @ N
        res /= np.maximum(np.linalg.norm(res, axis=1, keepdims=True), 1e-20)
        out_n[cs] = res
    q = np.round(out_n * 64).astype(np.int64)
    key = np.concatenate([corner_v[:, None], q], 1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return corner_v[first], out_n[first], inv.reshape(-1, 3)


def decimate(pos, tri, target, border=False):
    """border=True — края не трогаем (швы текстуры); иначе модели из отдельных кусков почти не упростить."""
    import pyfqmr
    s = pyfqmr.Simplify()
    s.setMesh(pos.astype(np.float64), tri.astype(np.int32))
    s.simplify_mesh(target_count=int(target), aggressiveness=6, preserve_border=border, verbose=False, max_iterations=150)
    v, f, _ = s.getMesh()
    return np.asarray(v, dtype=np.float64), np.asarray(f, dtype=np.int64)


def build_groups(parts, use_tex):
    """Сливаем куски по (роль, текстура): в группе — общие вершины, цвет, uv."""
    groups = {}
    for p in parts:
        rid = p.get("keep_id") or ROLE_ID[p["role"]]
        flat, col = albedo(p) if "keep_id" not in p else (p["col"], p["col"])
        tex = p["info"]["tex_id"] if (use_tex and p.get("atlas") is not None) else None
        key = (rid, tex)
        g = groups.setdefault(key, {"pos": [], "nrm": [], "col": [], "uv": [], "tri": [], "n": 0, "role": p["role"], "rid": rid,
                                    "tex": tex})
        g["pos"].append(p["pos"])
        g["nrm"].append(p["nrm"] if p["nrm"] is not None else np.zeros_like(p["pos"]))
        g["col"].append(flat if tex is not None else col)
        g["uv"].append(p["atlas"] if tex is not None else np.zeros((len(p["pos"]), 2)))
        g["tri"].append(p["tri"] + g["n"])
        g["n"] += len(p["pos"])
    out = []
    for g in groups.values():
        out.append({**g, "pos": np.concatenate(g["pos"]), "nrm": np.concatenate(g["nrm"]), "col": np.concatenate(g["col"]),
                    "uv": np.concatenate(g["uv"]), "tri": np.concatenate(g["tri"])})
    return out


def reduce_groups(groups, budget, keep_border=2500):
    total = sum(len(g["tri"]) for g in groups)
    out = []
    for g in groups:
        nt = len(g["tri"])
        if total <= budget:
            nrm = g["nrm"]
            if not np.any(nrm):
                vi, nrm, t = smooth_normals(g["pos"], g["tri"])
                out.append({**g, "pos": g["pos"][vi], "nrm": nrm, "col": g["col"][vi], "uv": g["uv"][vi], "tri": t})
            else:
                out.append(g)
            continue
        want = max(min(nt, 60), int(nt * budget / total))
        first, t = weld(g["pos"], g["tri"], g["uv"] if g["tex"] is not None else None)
        P = g["pos"][first]
        # швы текстуры и небольшие отдельные детали (капот, двери, решётка) держим за края — иначе в них дыры
        V, F = decimate(P, t, want, border=g["tex"] is not None or nt < keep_border) if want < nt * 0.95 else (P, t)
        tree = cKDTree(g["pos"])
        _, near = tree.query(V)
        vi, nrm, t2 = smooth_normals(V, F)
        out.append({**g, "pos": V[vi], "nrm": nrm, "col": g["col"][near][vi], "uv": g["uv"][near][vi], "tri": t2})
    return out


# =============================================================== атлас текстур
def make_atlas(parts, max_size=2048):
    """Все текстуры, которые лежат в [0,1] без повтора, — в один атлас. Остальное запекаем в цвет вершин."""
    imgs, users = {}, {}
    for p in parts:
        if p["img"] is None or p["uv"] is None:
            continue
        uv = p["uv"]
        if uv.min() < -0.02 or uv.max() > 1.02:
            continue                                   # текстура с повтором — только в цвет вершин
        tid = p["info"]["tex_id"]
        imgs[tid] = p["img"]
        users.setdefault(tid, 0.0)
        users[tid] += tri_area(p["pos"], p["tri"]).sum()
    if not imgs:
        return None
    # размер кусочка — от площади, которую текстура покрывает на машине
    tot = sum(users.values()) or 1.0
    sizes = {}
    for tid, a in users.items():
        w0, h0 = imgs[tid].size
        s = max_size * math.sqrt(a / tot) * 0.9
        s = int(2 ** round(math.log2(max(64, min(1024, s)))))
        k = s / max(w0, h0)
        sizes[tid] = (max(16, int(w0 * k)), max(16, int(h0 * k)))
    for _ in range(8):                                 # полки слева направо; не влезло — всё мельче
        pad, x, y, row, place, ok = 4, 0, 0, 0, {}, True
        order = sorted(sizes, key=lambda t: -sizes[t][1])
        for tid in order:
            w, h = sizes[tid]
            if x + w + 2 * pad > max_size:
                x, y, row = 0, y + row, 0
            if y + h + 2 * pad > max_size - 24:
                ok = False
                break
            place[tid] = (x + pad, y + pad, w, h)
            x += w + 2 * pad
            row = max(row, h + 2 * pad)
        if ok:
            break
        sizes = {t: (max(16, w * 3 // 4), max(16, h * 3 // 4)) for t, (w, h) in sizes.items()}
    used_h = max(py + h + 4 for (px, py, w, h) in place.values())
    AH = int(2 ** math.ceil(math.log2(max(64, used_h + 24))))
    AW = max_size if AH > 256 else 1024
    atlas = Image.new("RGB", (AW, AH), (255, 255, 255))
    for tid, (px, py, w, h) in place.items():
        im = imgs[tid].convert("RGB").resize((w, h), Image.LANCZOS)
        big = im.resize((w + 8, h + 8), Image.NEAREST)          # поля вокруг — от размытия мипмапов
        atlas.paste(big, (px - 4, py - 4))
        atlas.paste(im, (px, py))
    white_uv = ((AW - 8) / AW, (AH - 8) / AH)                  # белый угол — для деталей без текстуры
    atlas.paste((255, 255, 255), (AW - 16, AH - 16, AW, AH))
    for p in parts:
        tid = p["info"]["tex_id"]
        if tid in place and p["uv"] is not None and not (p["uv"].min() < -0.02 or p["uv"].max() > 1.02):
            px, py, w, h = place[tid]
            uv = np.clip(p["uv"], 0, 1)
            p["atlas"] = np.stack([(px + uv[:, 0] * w) / AW, (py + uv[:, 1] * h) / AH], 1)
        else:
            p["atlas"] = None
    return {"img": atlas, "white": white_uv}


# =============================================================== служебные данные
def meta_for(groups):
    pos = {r: np.concatenate([g["pos"] for g in groups if g["role"] in r] or [np.zeros((0, 3))])
           for r in [("tire", "rim"), ("head",), ("tail",), ("paint",)]}
    allp = np.concatenate([g["pos"] for g in groups])
    lo, hi = allp.min(0), allp.max(0)
    meta = {"dims": [round(float(v), 3) for v in hi - lo]}
    wp = pos[("tire", "rim")]
    if len(wp) > 40:
        wheels = []
        for sx in (1, -1):
            for sz in (-1, 1):
                q = wp[(np.sign(wp[:, 0]) == sx) & (np.sign(wp[:, 2]) == sz)]
                if len(q) < 10:
                    continue
                a, b = q.min(0), q.max(0)
                wheels.append([round(float((a[0] + b[0]) / 2), 3), round(float((a[1] + b[1]) / 2), 3),
                               round(float((a[2] + b[2]) / 2), 3), round(float((b[1] - a[1]) / 2), 3)])
        if len(wheels) == 4:
            meta["wheels"] = wheels
    for role, key in ((("head",), "heads"), (("tail",), "tails")):
        q = pos[role]
        if len(q) > 6:
            meta[key] = [[round(float(v), 3) for v in q[q[:, 2] * s > 0].mean(0)] for s in (-1, 1) if (q[:, 2] * s > 0).sum() > 3]
    # точки силуэта для кадрирования камерой: крайние вершины по 26 направлениям
    dirs = np.array([[x, y, z] for x in (-1, 0, 1) for y in (-1, 0, 1) for z in (-1, 0, 1) if (x, y, z) != (0, 0, 0)], dtype=np.float64)
    c = (lo + hi) / 2
    pts = {tuple(np.round(allp[np.argmax((allp - c) @ d)], 3)) for d in dirs}
    meta["pts"] = [list(map(float, p)) for p in sorted(pts)]
    return meta


def write_bin(path, groups, meta, uv=False):
    pos = np.concatenate([g["pos"] for g in groups])
    nrm = np.concatenate([g["nrm"] for g in groups])
    col = np.concatenate([g["col"] for g in groups])
    uvs = np.concatenate([g["uv"] for g in groups]) if uv else None
    ids = np.concatenate([np.full(len(g["pos"]), g["rid"]) for g in groups])
    tris, off = [], 0
    for g in groups:
        tris.append(g["tri"] + off)
        off += len(g["pos"])
    tri = np.concatenate(tris)
    lo, hi = pos.min(0), pos.max(0)
    span = np.maximum(hi - lo, 1e-9)
    q = np.round((pos - lo) / span * 65535 - 32768).clip(-32768, 32767).astype(np.int16)
    n = nrm / np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
    n8 = np.zeros((len(pos), 4), np.int8)
    n8[:, :3] = np.round(n * 127).clip(-127, 127)
    ci = np.zeros((len(pos), 4), np.uint8)
    ci[:, :3] = np.round(np.clip(col, 0, 1) * 255)
    ci[:, 3] = ids
    i16 = len(pos) < 65536
    head = {"v": 2, "nv": int(len(pos)), "ni": int(tri.size), "lo": [round(float(v), 5) for v in lo],
            "hi": [round(float(v), 5) for v in hi], "uv": bool(uv), "i16": i16, "meta": meta}
    hj = json.dumps(head, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    hj += b" " * ((4 - len(hj) % 4) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<I", len(hj)))
        f.write(hj)
        f.write(q.tobytes())
        f.write(n8.tobytes())
        f.write(ci.tobytes())
        if uv:
            f.write(np.round(np.clip(uvs, 0, 1) * 65535).astype(np.uint16).tobytes())
        f.write(tri.astype(np.uint16 if i16 else np.uint32).tobytes())
    return os.path.getsize(path)


def paint_ref(groups):
    """Средняя яркость «родной» краски: шейдер красит кузов в цвет легенды, сохраняя тени и наклейки."""
    p = [g for g in groups if g["role"] == "paint"]
    if not p:
        return None
    c = np.concatenate([g["col"] for g in p])
    return round(float(np.median(luma(c))), 4)


# =============================================================== main
fmt_n = lambda n: f"{n:,}".replace(",", " ")
fmt_mb = lambda b: f"{b / 1e6:.2f}".replace(".", ",")


def main():
    import argparse
    ap = argparse.ArgumentParser(description="3D-модель легенды → формат игры")
    ap.add_argument("src")
    ap.add_argument("key")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "app", "static", "models", "legends"))
    ap.add_argument("--config", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "legends.json"))
    ap.add_argument("--hd", type=int)
    ap.add_argument("--ld", type=int)
    ap.add_argument("--ld-only", action="store_true")
    ap.add_argument("-v", action="store_true")
    a = ap.parse_args()
    cfg = (json.load(open(a.config, encoding="utf-8")) if os.path.exists(a.config) else {}).get(a.key, {})
    out = os.path.normpath(a.out)
    os.makedirs(out, exist_ok=True)
    hd_budget, ld_budget = a.hd or cfg.get("hd", 120_000), a.ld or cfg.get("ld", 14_000)
    log(f"{a.key}: читаю {a.src}")
    parts, src_meta = load_any(a.src)
    parts = [p for p in parts if len(p["tri"])]
    if not parts:
        raise SystemExit("В модели нет треугольников")
    if any("role" not in p["info"] for p in parts):
        assign_roles(parts, cfg)
    else:
        for p in parts:
            p["role"] = p["info"]["role"]
    if not src_meta and cfg.get("split_paint", True):
        parts = split_paint(parts, cfg)
    drop = [re.compile(rx, re.I) for rx in cfg.get("drop", [])]
    parts = [p for p in parts if len(p["tri"]) and not any(rx.search(p["info"]["mat"]) or rx.search(p["info"]["name"]) for rx in drop)]
    if not src_meta:
        orient(parts, cfg)
    nt = sum(len(p["tri"]) for p in parts)
    report = {}
    for p in parts:
        r = report.setdefault(p["info"]["mat"], [p["role"], 0, p["img"] is not None])
        r[1] += len(p["tri"])
    log(f"  треугольников: {fmt_n(nt)}")
    for m, (r, n, tx) in sorted(report.items(), key=lambda kv: -kv[1][1]):
        log(f"    {r:9s} {n:8d}  {'[текстура] ' if tx else ''}{m}")

    written = []
    if not a.ld_only:
        atlas = make_atlas(parts)
        groups = build_groups(parts, use_tex=bool(atlas))
        if atlas:
            for g in groups:
                if g["tex"] is None:
                    g["uv"] = np.tile(atlas["white"], (len(g["pos"]), 1))
        hd = reduce_groups(groups, hd_budget, cfg.get("keep_border", 2500))
        meta = meta_for(hd)
        if atlas:
            atlas["img"].save(os.path.join(out, f"{a.key}.jpg"), quality=86, progressive=True)
            meta["tex"] = f"{a.key}.jpg"
            written.append(f"{a.key}.jpg")
        pr = paint_ref(build_groups(parts, use_tex=False))
        if pr:
            meta["paintRef"] = pr
        size = write_bin(os.path.join(out, f"{a.key}.bin"), hd, meta, uv=bool(atlas))
        written.append(f"{a.key}.bin ({fmt_n(sum(len(g['tri']) for g in hd))} тр., {fmt_mb(size)} МБ)")
    for p in parts:
        p["atlas"] = None
    ld = reduce_groups(build_groups(parts, use_tex=False), ld_budget, cfg.get("keep_border", 2500))
    meta_ld = {**{k: v for k, v in (src_meta or {}).items() if k in ("wheels",)}, **meta_for(ld)}
    if not src_meta:
        pr = paint_ref(build_groups(parts, use_tex=False))
        if pr:
            meta_ld["paintRef"] = pr
    size = write_bin(os.path.join(out, f"{a.key}_ld.bin"), ld, meta_ld)
    written.append(f"{a.key}_ld.bin ({fmt_n(sum(len(g['tri']) for g in ld))} тр., {fmt_mb(size)} МБ)")
    log("  готово: " + ", ".join(written))


if __name__ == "__main__":
    main()
