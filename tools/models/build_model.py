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

После сборки: python3 tools/models/pack.py pack — игра грузит уложенные .pk.gz, а не .bin (вернуть .bin: pack.py unpack).

Формат .bin (CarModel.decode читает v1 и v2):
  uint32 длина заголовка, заголовок JSON (дополнен пробелами до кратного 4),
  позиции int16×3, нормали int8×4, цвет RGB + номер детали uint8×4, [UV uint16×2 — если uv], индексы uint16/uint32.
Номера деталей — как у E34, чтобы модель понимали все шейдеры игры:
  32 кузов (красится в цвет легенды), 20 стекло, 21 фары, 25 задние фонари, 29 шины, 30 хром и диски,
  40 салон (в тени крыши), 100 всё остальное (пластик, номера — свой цвет), 128 + n — наклейка на панели n (свой цвет под лаком).
v3: после UV — номер открывающейся детали на вершину (uint8), детали и петли — в meta.parts:
  [{"k": "hood" | "trunk" | "door_fl" | …, "o": точка петли, "a": ось, "ang": угол открытия в радианах}], k-й элемент — номер k+1.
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
           "trim": 100, "interior": 40, "other": 100, "badge": 45, "wing": 46}      # 45 — эмблема марки, 46 — навесное своей машины: клиент прячет их на чужой (carmodel.js)
ID_ROLE = {32: "paint", 20: "glass", 21: "head", 22: "head", 25: "tail", 35: "tail", 29: "tire", 30: "chrome", 40: "interior"}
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
    parent_of = {c: i for i, n in enumerate(g.get("nodes", [])) for c in n.get("children", [])}

    def node_name(ni):
        # служебные узлы конвертеров ($AssimpFbx$, Sketchfab_model) пропускаем — берём ближайшее «человеческое» имя
        k = ni
        while k is not None:
            nm = g["nodes"][k].get("name", "")
            if nm and "$AssimpFbx$" not in nm and not nm.startswith(("Sketchfab_model", "RootNode", "Object_")):
                return nm
            k = parent_of.get(k)
        return g["nodes"][ni].get("name", "")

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
                base = [float(v) ** (1 / 2.2) for v in base[:3]] + [base[3]]   # в glTF множитель линейный, у нас цвета — как в текстурах
                tinfo = pbr.get("baseColorTexture")
                if sg:
                    base = list(sg.get("diffuseFactor", base))
                    tinfo = sg.get("diffuseTexture", tinfo)
                uv = None
                key = f"TEXCOORD_{(tinfo or {}).get('texCoord', 0)}"
                if key in at:
                    uv = accessor(g, bins, at[key])[:, :2]
                    if tinfo is not None:
                        uv = tex_transform(tinfo, uv)
                img = load_image(g, bins, base_dir, tinfo["index"] if tinfo else None, cache) if uv is not None else None
                exts = mat.get("extensions") or {}
                info = {
                    "node": node_name(ni),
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
    V, VT, VN, mats, cur, faces, grp = [], [], [], {}, "default", {}, "-" 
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
        elif p[0] in ("g", "o"):
            grp = " ".join(p[1:]) or "-" 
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
                        mats[name]["d"] = float(q[1]); mats[name]["hasd"] = True
                    elif name and q[0] == "Tr" and not mats[name].get("hasd"):
                        mats[name]["d"] = 1 - float(q[1])
                    elif name and q[0] == "map_Kd":
                        mats[name]["map"] = os.path.normpath(os.path.join(os.path.dirname(mp), q[-1]))
        elif p[0] == "f":
            ids = []
            for t in p[1:]:
                s = t.split("/")
                ids.append((int(s[0]), int(s[1]) if len(s) > 1 and s[1] else 0, int(s[2]) if len(s) > 2 and s[2] else 0))
            for i in range(1, len(ids) - 1):
                faces.setdefault((cur, grp), []).append((ids[0], ids[i], ids[i + 1]))
    V, VT, VN = np.array(V or [[0, 0, 0]]), np.array(VT or [[0, 0]]), np.array(VN or [[0, 1, 0]])
    fix = lambda k, n: k - 1 if k > 0 else n + k
    parts = []
    for (name, grp), fl in faces.items():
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
        parts.append({"pos": pos, "nrm": nrm, "uv": uv, "col": None,
                      "tri": np.arange(len(pos)).reshape(-1, 3), "img": img,
                      "info": {"node": grp, "name": name + " | " + grp, "mat": name, "base": mt["Kd"] + [mt["d"]], "metal": 0, "rough": 1,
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
    if low.endswith(".fbx"):
        # FBX читает assimp (apt install assimp-utils): переводим во временный GLB
        import shutil, subprocess
        if not shutil.which("assimp"):
            raise SystemExit("Для FBX нужен assimp: apt install assimp-utils (или скачай с Sketchfab вариант GLB)")
        out = os.path.join(tempfile.mkdtemp(prefix="fbx-"), "model.glb")
        subprocess.run(["assimp", "export", path, out, "-fglb2"], check=True, stdout=subprocess.DEVNULL)
        return load_gltf(out), {}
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



# =============================================================== текстуры из папки, хром по карте металла, лимиты узлов
def find_tex(d, mat, kinds):
    """Файл <материал>_<вид>.(jpg|png) в папке текстур, без учёта регистра."""
    if not d or not os.path.isdir(d):
        return None
    files = {f.lower(): f for f in os.listdir(d)}
    for k in kinds:
        for ext in (".jpg", ".jpeg", ".png", ".webp", ".tga"):
            f = files.get(f"{mat}_{k}{ext}".lower())
            if f:
                return os.path.join(d, f)
    return None


def hex_rgb(h):
    h = h.lstrip("#")
    return [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]


def apply_textures(parts, cfg):
    # свои цвета материалов (colors: «регулярка» → "#rrggbb"): у моделей без текстур часть деталей — серые заглушки
    cols = [(re.compile(rx, re.I), hex_rgb(c)) for rx, c in (cfg.get("colors") or {}).items()]
    for p in parts:
        for rx, c in cols:
            if rx.search(p["info"]["mat"]) or rx.search(p["info"].get("node", "")):
                p["info"]["base"] = c + [p["info"]["base"][3]]
                break
    base = cfg.get("_src_dir", ".")
    rel = lambda f: f and (f if os.path.isabs(f) else os.path.normpath(os.path.join(base, f)))
    d = rel(cfg.get("tex_dir"))
    one = rel(cfg.get("tex"))                         # одна текстура на всю модель (Sketchfab «model + texture_diffuse.png»)
    cache = {}
    def img(path):
        if path not in cache:
            try:
                cache[path] = Image.open(path).convert("RGBA"); cache[path].load()
            except Exception as e:
                log(f"  ! {path}: {e}"); cache[path] = None
        return cache[path]
    for p in parts:
        if p["uv"] is None:
            continue
        mat = p["info"]["mat"]
        if p["img"] is None:
            f = one or find_tex(d, mat, ("albedo", "diffuse", "basecolor", "base_color", "color", "diff"))
            if f and img(f) is not None:
                p["img"] = img(f); p["info"]["tex_id"] = f
                p["info"]["base"] = [1, 1, 1, p["info"]["base"][3]]
        if p["img"] is not None and d:
            ao = find_tex(d, mat, ("ao", "ambientocclusion", "occlusion"))
            if ao and img(ao) is not None and p["info"]["tex_id"] and not p["info"].get("ao"):
                key = p["info"]["tex_id"] + "+ao"
                if key not in cache:
                    a, b = cache[p["info"]["tex_id"]] if p["info"]["tex_id"] in cache else p["img"], img(ao)
                    b = b.convert("L").resize(a.size)
                    arr = np.asarray(a, dtype=np.float32)
                    k = (np.asarray(b, dtype=np.float32) / 255.0) * .75 + .25
                    arr[..., :3] *= k[..., None]
                    cache[key] = Image.fromarray(arr.clip(0, 255).astype(np.uint8), "RGBA")
                p["img"] = cache[key]; p["info"]["tex_id"] = key; p["info"]["ao"] = True
            mt = find_tex(d, mat, ("metallic", "metalness", "metal"))
            if mt and img(mt) is not None:
                p["metal_img"] = img(mt)


def split_metal(parts, cfg=None):
    """Хромированные места по карте металла: бамперы, ручки, молдинги — отдельной ролью «хром».
    cfg["solid"] — материалы, которые хромом не становятся (пол багажника с «металлической» текстурой)."""
    solid = [re.compile(rx, re.I) for rx in ((cfg or {}).get("solid") or [])]
    for p in parts:
        if any(rx.search(p["info"]["mat"]) for rx in solid):
            p["solid"] = True
    out = []
    for p in parts:
        mi = p.pop("metal_img", None)
        if mi is None or p["uv"] is None or p["role"] in ("glass", "head", "tail", "chrome") or p.get("solid"):
            out.append(p); continue
        t = p["tri"]
        m = sample(mi.convert("RGBA"), (p["uv"][t[:, 0]] + p["uv"][t[:, 1]] + p["uv"][t[:, 2]]) / 3)[:, 0]
        mask = m >= .55
        if p["role"] == "paint" and mask.any():
            # краска «металлик» (крыша, панели — крупные куски) остаётся кузовом; хром — мелкие куски: рамки, ручки
            area = tri_area(p["pos"], t)
            lab, k = components(p["pos"], t[mask])
            big = np.bincount(lab, weights=area[mask], minlength=k) > .06 * area.sum()
            idx = np.nonzero(mask)[0]
            mask[idx[big[lab]]] = False
        if not mask.any() or mask.all():
            if mask.all():
                p["role"] = "chrome"
            out.append(p); continue
        out.append({**p, "tri": t[~mask]})
        out.append({**p, "tri": t[mask], "role": "chrome", "info": {**p["info"], "mat": p["info"]["mat"] + " (хром)"}})
    return out


def cap_nodes(parts, cfg):
    """Узлы, где треугольников неоправданно много (руль на 300 тыс.), упрощаем заранее до лимита."""
    caps = [(re.compile(rx, re.I), int(n)) for rx, n in (cfg.get("caps") or {}).items()]
    if not caps:
        return parts
    for p in parts:
        for rx, n in caps:
            if rx.search(p["info"].get("node", "")) and len(p["tri"]) > n:
                first, t = weld(p["pos"], p["tri"])
                share = n
                V, F = decimate(p["pos"][first], t, share, border=False)
                near = cKDTree(p["pos"]).query(V)[1]
                p["pos"], p["tri"] = V, F
                for k in ("nrm", "uv", "col"):
                    if p.get(k) is not None:
                        p[k] = p[k][near]
                p["nrm"] = None
                log(f"  {p['info'].get('node')}: {len(t)} → {len(F)} треугольников")
                break
    return parts


# =============================================================== открывающиеся двери, капот, багажник
def components(pos, tri):
    """Связные куски сетки (по совпадающим вершинам): двери и капот обычно не сварены с кузовом."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    first, t = weld(pos, tri, eps=1e-4)
    n = len(first)
    r = np.concatenate([t[:, 0], t[:, 1], t[:, 2]]); c = np.concatenate([t[:, 1], t[:, 2], t[:, 0]])
    m = coo_matrix((np.ones(len(r)), (r, c)), shape=(n, n))
    k, lab = connected_components(m, directed=False)
    return lab[t[:, 0]], k


HINGE = {"hood": 50, "trunk": 62, "door_fl": 62, "door_fr": 62, "door_rl": 58, "door_rr": 58}


def _split_plane(p, n, c):
    """Режем треугольники куска плоскостью n·x = c: каждый пересекающий — на три, каждый по одну сторону.
    Цвет, нормаль, uv новых вершин — по ребру; метка детали (p["_mk"]) переходит кусочкам."""
    pos, tri = p["pos"], p["tri"]
    d = pos @ n - c
    side = d[tri] > 0
    cross = side.any(1) & (~side).any(1)
    if not cross.any():
        return
    newv, new_t, new_mk = [], [], []
    nv, mk = len(pos), p.get("_mk")
    for t in np.nonzero(cross)[0]:
        s3 = side[t]
        li = int(np.argmax(s3)) if s3.sum() == 1 else int(np.argmin(s3))      # вершина, что по свою сторону одна
        v = tri[t]
        L, P, Q = int(v[li]), int(v[(li + 1) % 3]), int(v[(li + 2) % 3])
        i1, i2 = nv + len(newv), nv + len(newv) + 1
        newv += [(L, P, d[L] / (d[L] - d[P])), (L, Q, d[L] / (d[L] - d[Q]))]
        new_t += [(L, i1, i2), (i1, P, Q), (i1, Q, i2)]
        if mk is not None:
            new_mk += [mk[t]] * 3
    a = np.array([x[0] for x in newv]); b = np.array([x[1] for x in newv]); k = np.array([x[2] for x in newv])[:, None]
    lerp = lambda A: A[a] * (1 - k) + A[b] * k
    p["pos"] = np.concatenate([pos, lerp(pos)])
    if p["nrm"] is not None:
        nn = lerp(p["nrm"]); p["nrm"] = np.concatenate([p["nrm"], nn / np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-12)])
    for key in ("uv", "col", "_col"):
        if p.get(key) is not None and len(p[key]) == nv:
            p[key] = np.concatenate([p[key], lerp(p[key])])
    p["tri"] = np.concatenate([tri[~cross], np.array(new_t, dtype=tri.dtype).reshape(-1, 3)])
    if mk is not None:
        p["_mk"] = np.concatenate([mk[~cross], np.array(new_mk, dtype=mk.dtype)])


def clip_movables(parts, rules, gid):
    """Правила с clip — деталь вырезается из цельного кузова: область — пересечение полупространств n·x ≤ c
    ([nx, ny, nz, c]). Треугольники на границе режутся по ней, линия разреза ровная, как зазор настоящей двери."""
    for r in rules:
        if not r.get("clip"):
            continue
        planes = [(np.array(pl[:3], float) / np.linalg.norm(pl[:3]), float(pl[3]) / np.linalg.norm(pl[:3])) for pl in r["clip"]]
        for p in parts:
            if "mat" in r and not re.search(r["mat"], p["info"]["mat"], re.I):
                continue
            if "node" in r and not re.search(r["node"], p["info"].get("node", ""), re.I):
                continue
            if "role" in r and p["role"] not in r["role"]:
                continue
            if any((p["pos"] @ n - c).min() > 0 for n, c in planes):
                continue                              # кусок целиком снаружи
            if p.get("_mk") is None:
                p["_mk"] = np.zeros(len(p["tri"]), np.uint8)
            for n, c in planes:
                _split_plane(p, n, c)
            cen = p["pos"][p["tri"]].mean(1)
            inside = np.ones(len(cen), bool)
            for n, c in planes:
                inside &= cen @ n <= c + 1e-6
            p["_mk"][inside & (p["_mk"] == 0)] = gid[r["key"]]


def hinge_of(k, P, over=None):
    """Петля детали по её точкам P: точка на оси, ось, угол открытия. over — поправки из legends.json (hinge)."""
    over = over or {}; lo, hi = P.min(0), P.max(0)
    ang = math.radians(over.get("ang", HINGE.get(k, 55)))
    if k.startswith("door"):
        # петля — у переднего края по наружной обшивке (зеркало и ручка не в счёт)
        side = 1 if (lo[2] + hi[2]) > 0 else -1
        fr = P[P[:, 0] > hi[0] - .15]
        zo = fr[:, 2].max() if side > 0 else fr[:, 2].min()
        o = [hi[0] - .025, (lo[1] + hi[1]) / 2, zo - .03 * side]
        a, ang = [0, 1, 0], ang * side
    elif k == "hood":
        # петли у лобового стекла: верх заднего края
        rear = P[P[:, 0] < lo[0] + .12]
        o, a = [lo[0] + .02, rear[:, 1].max() if len(rear) else hi[1], 0], [0, 0, 1]
    else:
        front = P[P[:, 0] > hi[0] - .12]
        o, a, ang = [hi[0] - .02, front[:, 1].max() if len(front) else hi[1], 0], [0, 0, 1], -ang
    o = over.get("o", o); a = over.get("a", a)
    return {"k": k, "o": [round(float(v), 4) for v in o], "a": [round(float(v), 4) for v in a], "ang": round(float(ang), 4)}


def assign_movables(parts, cfg):
    """Правила cfg["open"]: какие куски — капот, багажник, двери. На выходе у кусков p["grp"] (номер для каждого
    треугольника, 0 — неподвижное) и описание петель для meta.parts."""
    rules = cfg.get("open") or []
    if not rules:
        return []
    keys = []
    for r in rules:
        for k in (["door_fl", "door_fr", "door_rl", "door_rr"] if r.get("quadrant") else [r["key"]]):
            if k not in keys:
                keys.append(k)
    gid = {k: i + 1 for i, k in enumerate(keys)}
    clip_movables(parts, rules, gid)
    comps = []                                    # (part, mask треугольников, lo, hi, центр)
    for p in parts:
        p["grp"] = p.pop("_mk", None) if p.get("_mk") is not None else np.zeros(len(p["tri"]), np.uint8)
        lab, k = components(p["pos"], p["tri"])
        tp = p["pos"][p["tri"]]
        for c in range(k):
            m = lab == c
            if not m.any():
                continue                              # вершина без треугольников
            v = tp[m].reshape(-1, 3)
            comps.append((p, m, v.min(0), v.max(0)))
    split_x = cfg.get("door_split_x", 0.0)
    def inside(lo, hi, box, tol=.03):
        b0, b1 = np.array(box[0]) - tol, np.array(box[1]) + tol
        return bool((lo >= b0).all() and (hi <= b1).all())
    quad = lambda c: ("door_f" if c[0] > split_x else "door_r") + ("r" if c[2] > 0 else "l")

    def by_tri(p, idx, r):
        """Каждый треугольник — в свою дверь по центру; кто лежит на стыке передней и задней — остаётся на кузове."""
        tp = p["pos"][p["tri"][idx]]
        c, x0, x1 = tp.mean(1), tp[:, :, 0].min(1), tp[:, :, 0].max(1)
        ok = np.ones(len(idx), bool)
        if "box" in r:
            b0, b1 = np.array(r["box"][0]), np.array(r["box"][1])
            ok &= ((c >= b0) & (c <= b1)).all(1)
        if r.get("zmin"):
            ok &= np.abs(c[:, 2]) >= r["zmin"]
        if r.get("quadrant"):
            ok &= ~((x0 < split_x - .06) & (x1 > split_x + .06))
        for t, cc in zip(idx[ok], c[ok]):
            p["grp"][t] = gid[quad(cc) if r.get("quadrant") else r["key"]]
        return ok.all()

    for p, m, lo, hi in comps:
        nd, mat = p["info"].get("node", ""), p["info"]["mat"]
        for r in rules:
            if r.get("clip"):
                continue
            if "node" in r and not re.search(r["node"], nd, re.I):
                continue
            if "mat" in r and not re.search(r["mat"], mat, re.I):
                continue
            if "role" in r and p["role"] not in r["role"]:
                continue
            if "size" in r and ((hi - lo) < np.array(r["size"])).any():
                continue                              # только крупные панели (капот, а не мотор под ним)
            if "cbox" in r and not inside(lo, hi, r["cbox"], r.get("tol", .03)):
                continue                              # весь кусок — в этих габаритах
            if r.get("per") == "tri":
                # по треугольникам: центр внутри коробки (длинная хромированная полоса режется по дверям)
                idx = np.nonzero(m & (p["grp"] == 0))[0]
                if len(idx) and by_tri(p, idx, r):
                    break
                continue
            if "box" in r and not inside(lo, hi, r["box"], r.get("tol", .03)):
                continue
            if r.get("zmin") and (lo[2] * hi[2] <= 0 or min(abs(lo[2]), abs(hi[2])) < r["zmin"]):
                continue                              # только то, что целиком сбоку (не сиденья и не торпедо)
            if r.get("quadrant") and lo[0] < split_x - .08 and hi[0] > split_x + .08:
                by_tri(p, np.nonzero(m)[0], {k: v for k, v in r.items() if k != "box"})   # кусок через обе двери — режем
                break
            key = quad((lo + hi) / 2) if r.get("quadrant") else r["key"]
            p["grp"][m] = gid[key]
            break
    # петли: по габаритам всего, что попало в деталь
    hinges = []
    for k in keys:
        pts = [p["pos"][p["tri"][p["grp"] == gid[k]]].reshape(-1, 3) for p in parts if (p["grp"] == gid[k]).any()]
        if not pts:
            hinges.append({"k": k, "o": [0, 0, 0], "a": [0, 1, 0], "ang": 0, "empty": True})
            log(f"  ! «{k}»: ничего не нашлось"); continue
        P = np.concatenate(pts)
        h = hinge_of(k, P, next((r.get("hinge") for r in rules if r.get("key") == k and r.get("hinge")), None))
        n = sum(int((p["grp"] == gid[k]).sum()) for p in parts)
        log(f"  открывается «{k}»: {n} треугольников, петля {np.round(h['o'], 2).tolist()}")
        hinges.append(h)
    return hinges

# =============================================================== мотор для моделей с пустым подкапотным
def _mk_part(name, pos, tri, nrm, rgb, role):
    return {"pos": pos, "nrm": nrm, "uv": None, "col": None, "tri": tri, "img": None, "role": role,
            "info": {"node": "engine", "name": "engine_" + name, "mat": "engine_" + name, "base": list(rgb) + [1.0], "metal": 0, "rough": 1,
                     "alpha": "OPAQUE", "trans": 0, "emis": [0, 0, 0], "tex_id": None}}


def _rot(rx=0.0, ry=0.0, rz=0.0):
    cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]); Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return Rz @ Ry @ Rx


def _box(c, size, R=None):
    """Коробка: 12 треугольников с плоскими нормалями (вершины не общие — рёбра острые)."""
    h = np.array(size) / 2
    P, T, N = [], [], []
    for ax in range(3):
        for sgn in (-1, 1):
            n = np.zeros(3); n[ax] = sgn
            u, v = [a for a in range(3) if a != ax]
            q = []
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                pt = np.zeros(3); pt[ax] = sgn * h[ax]; pt[u] = a * h[u]; pt[v] = b * h[v]
                q.append(pt)
            i = len(P)
            P += q; N += [n] * 4
            T += [[i, i + 1, i + 2], [i, i + 2, i + 3]] if sgn * (1 if (u, v) in ((1, 2), (2, 0), (0, 1)) else -1) > 0 else [[i, i + 2, i + 1], [i, i + 3, i + 2]]
    P, N = np.array(P), np.array(N)
    if R is not None:
        P, N = P @ R.T, N @ R.T
    return P + c, np.array(T), N


def _cyl(c, r, length, axis="y", seg=20, R=None, r2=None):
    """Цилиндр с крышками вдоль оси axis (x/y/z)."""
    r2 = r if r2 is None else r2
    a = np.linspace(0, 2 * math.pi, seg, endpoint=False)
    ring = lambda rr, y: np.stack([np.cos(a) * rr, np.full(seg, y), np.sin(a) * rr], 1)
    lo, hi = ring(r, -length / 2), ring(r2, length / 2)
    P = np.concatenate([lo, hi, lo, hi, [[0, -length / 2, 0], [0, length / 2, 0]]])
    nside = np.stack([np.cos(a), np.zeros(seg), np.sin(a)], 1)
    N = np.concatenate([nside, nside, np.tile([0, -1, 0], (seg, 1)), np.tile([0, 1, 0], (seg, 1)), [[0, -1, 0], [0, 1, 0]]]).astype(float)
    T = []
    for i in range(seg):
        j = (i + 1) % seg
        T += [[i, seg + j, j], [i, seg + i, seg + j]]
        T += [[4 * seg, 2 * seg + i, 2 * seg + j], [4 * seg + 1, 3 * seg + j, 3 * seg + i]]
    M = {"y": np.eye(3), "x": _rot(rz=-math.pi / 2), "z": _rot(rx=math.pi / 2)}[axis]
    if R is not None:
        M = R @ M
    return P @ M.T + c, np.array(T), N @ M.T


def _soft(c, size, R=None, n=5.0, seg=12):
    """Мягкая коробка (суперэллипсоид): подушки сидений, торпедо. n — насколько квадратная (2 — шар)."""
    a = np.array(size, float) / 2
    th = np.linspace(-math.pi / 2, math.pi / 2, seg + 1)
    ph = np.linspace(-math.pi, math.pi, 2 * seg, endpoint=False)
    sp = lambda v, k: np.sign(v) * np.abs(v) ** k
    k = 2.0 / n
    T_, P_ = np.meshgrid(th, ph, indexing="ij")
    x = a[0] * sp(np.cos(T_), k) * sp(np.cos(P_), k)
    y = a[1] * sp(np.sin(T_), k) * np.ones_like(P_)
    z = a[2] * sp(np.cos(T_), k) * sp(np.sin(P_), k)
    P = np.stack([x, y, z], -1).reshape(-1, 3)
    N = np.sign(P) * np.abs(P / a) ** (n - 1) / a
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    N[~np.isfinite(N).all(1)] = [0, 1, 0]
    T = []
    L = 2 * seg
    for i in range(seg):
        for j in range(L):
            a0, a1, b0, b1 = i * L + j, i * L + (j + 1) % L, (i + 1) * L + j, (i + 1) * L + (j + 1) % L
            T += [[a0, b0, a1], [a1, b0, b1]]
    if R is not None:
        P, N = P @ R.T, N @ R.T
    return P + c, np.array(T), N


def _torus(c, R0, r, M, seg=40, segr=10):
    """Бублик в плоскости XZ (ось Y), повёрнутый матрицей M: обод руля."""
    u = np.linspace(0, 2 * math.pi, seg, endpoint=False)
    v = np.linspace(0, 2 * math.pi, segr, endpoint=False)
    U, V = np.meshgrid(u, v, indexing="ij")
    cx, cz = np.cos(U), np.sin(U)
    P = np.stack([(R0 + r * np.cos(V)) * cx, r * np.sin(V), (R0 + r * np.cos(V)) * cz], -1).reshape(-1, 3)
    N = np.stack([np.cos(V) * cx, np.sin(V), np.cos(V) * cz], -1).reshape(-1, 3)
    T = []
    for i in range(seg):
        for j in range(segr):
            a0, a1 = i * segr + j, i * segr + (j + 1) % segr
            b0, b1 = ((i + 1) % seg) * segr + j, ((i + 1) % seg) * segr + (j + 1) % segr
            T += [[a0, a1, b0], [a1, b1, b0]]
    return P @ M.T + c, np.array(T), N @ M.T


def make_interior(e):
    """Салон для модели, где внутри пусто: пол, сиденья, торпедо с приборами, руль, тоннель с ручкой КПП, педали,
    обивка дверей (уезжает вместе с дверью: узлы interior_door_*), пол багажника.
    e: {"x": [зад салона, торпедо], "y": пол, "w": половина ширины салона, "z": водитель по z (− слева, + справа),
        "steer": [x, y, z, наклон, радиус], "rear": "2+2" | "bench" | "", "doors": {"door_fl": [x0, x1], ...},
        "belt": высота подоконной линии, "trunk": [x0, x1, y] — пол багажника, цвета: color, seat, dash}."""
    xr, xd = e["x"]; y0 = e["y"]; w = e["w"]; zd = e["z"]; belt = e.get("belt", y0 + .62)
    col = tuple(e.get("color", (.1, .1, .11))); seatc = tuple(e.get("seat", (.13, .13, .14))); dashc = tuple(e.get("dash", (.08, .08, .09)))
    fab = tuple(min(1, v * 1.5 + .03) for v in seatc)
    out = {}

    def add(node, geo, rgb, role="interior"):
        P, T, N = geo
        o = out.setdefault((node, rgb, role), {"P": [], "T": [], "N": [], "n": 0})
        o["P"].append(P); o["N"].append(N); o["T"].append(T + o["n"]); o["n"] += len(P)

    L = xd - xr
    add("interior", _box([xr + L / 2, y0 + .01, 0], [L, .02, 2 * w]), tuple(v * .8 for v in col))        # ковёр
    add("interior", _soft([xr + L * .62, y0 + .07, 0], [L * .62, .14, .24], n=6), col)                     # тоннель
    # передние сиденья: подушка, спинка с боковинами, подголовник. hx — точка «таз водителя»: руль в 0,47 м перед ней
    hx = (e["steer"][0] if e.get("steer") else xd - .2) - .47
    xs = hx + .1
    for zs in (zd, -zd):
        add("interior", _soft([xs, y0 + .25, zs], [.5, .13, .5], n=5), seatc)
        add("interior", _soft([xs + .02, y0 + .32, zs], [.42, .04, .3], n=4), fab)
        Rb = _rot(rz=.28)
        add("interior", _soft([hx - .14, y0 + .58, zs], [.13, .6, .5], Rb, n=5), seatc)
        add("interior", _soft([hx - .09, y0 + .58, zs], [.05, .48, .3], Rb, n=4), fab)
        for sb in (-1, 1):
            add("interior", _soft([hx - .11, y0 + .53, zs + sb * .22], [.16, .5, .08], Rb, n=4), seatc)
        add("interior", _soft([hx - .25, y0 + .97, zs], [.09, .2, .26], _rot(rz=.2), n=4), seatc)
        add("interior", _cyl([hx - .22, y0 + .85, zs - .07], .008, .14, "y", 6, R=_rot(rz=.2)), (.5, .5, .52), "chrome")
        add("interior", _cyl([hx - .22, y0 + .85, zs + .07], .008, .14, "y", 6, R=_rot(rz=.2)), (.5, .5, .52), "chrome")
    # задние сиденья
    if e.get("rear"):
        xq = hx - .72
        wide = e["rear"] == "bench"
        for zs in ((0,) if wide else (zd * .92, -zd * .92)):
            ww = 2 * w - .2 if wide else .44
            add("interior", _soft([xq, y0 + .26, zs], [.46, .12, ww], n=5), seatc)
            add("interior", _soft([xq - .25, y0 + .55, zs], [.12, .52, ww], _rot(rz=.32), n=5), seatc)
    # торпедо: основание, козырёк над приборами, центральная консоль к тоннелю
    yd = belt - .02
    add("interior", _soft([xd + .1, yd - .2, 0], [.42, .4, 2 * w - .02], n=6), dashc)
    add("interior", _soft([xd - .02, yd - .03, 0], [.3, .08, 2 * w - .06], n=5), tuple(v * 1.2 for v in dashc))
    add("interior", _soft([xd - .06, yd - .28, 0], [.22, .42, .32], _rot(rz=-.35), n=5), dashc)
    for i in range(3):                                                         # климат и магнитола
        add("interior", _box([xd - .15 + i * .015, yd - .2 - i * .1, 0], [.02, .05, .22], _rot(rz=-.35)), (.03, .03, .035))
    add("interior", _box([xd - .2, yd - .38, 0], [.02, .035, .18], _rot(rz=-.35)), (.35, .55, .3))     # подсветка
    if e.get("steer"):
        sx, sy, sz, tilt, r = e["steer"]
        # козырёк приборов и три шкалы перед водителем
        gx = min(sx + .23, xd - .13)                 # шкалы — на лицевой стороне торпедо, за ободом руля
        # глаз водителя видит шкалы в просвет между ступицей и верхом обода: козырёк не ниже линии взгляда
        add("interior", _soft([gx - .005, sy + .175, sz], [.07, .05, .46], n=5), tuple(v * 1.1 for v in dashc))
        add("interior", _box([gx + .012, sy + .08, sz], [.012, .17, .44]), tuple(v * .7 for v in dashc))
        for k, dz in enumerate((-.12, 0, .12)):
            rr = .05 if k == 1 else .04
            c3 = np.array([gx, sy + .08 + (.01 if k == 1 else 0), sz + dz])
            add("interior", _cyl(c3, rr, .012, "x", 22), (.02, .02, .025))                       # ободок
            add("interior", _cyl(c3 + [-.007, 0, 0], rr * .86, .004, "x", 22), (.62, .62, .6))   # светлая шкала
            add("interior", _cyl(c3 + [-.01, 0, 0], rr * .18, .004, "x", 12), (.05, .05, .05))
            add("interior", _box(c3 + [-.011, rr * .32, 0], [.003, rr * .66, .007], _rot(rx=.7)), (.95, .35, .1))
        # руль: обод, три спицы, ступица, колонка в торпедо
        M = _rot(rz=math.pi / 2 - tilt)                # ось руля — к водителю и вверх, верх обода дальше от него
        add("interior", _torus(np.array([sx, sy, sz]), r, .017, M), (.05, .05, .055))
        hub = np.array([sx + .02 * math.cos(tilt), sy - .02 * math.sin(tilt), sz])
        add("interior", _cyl(hub, .06, .05, "y", 20, R=M), (.06, .06, .065))
        for ang in (math.pi / 2, -math.pi / 2, math.pi):
            d = M @ np.array([math.cos(ang), 0, math.sin(ang)])
            add("interior", _box(hub + d * r * .5, [r * .9 if abs(math.cos(ang)) > .5 else .03, .015, .03 if abs(math.cos(ang)) > .5 else r * .9], M), (.07, .07, .075))
        add("interior", _cyl([sx + .16, sy - .07, sz], .035, .28, "x", 12, R=_rot(rz=-tilt * .9)), (.04, .04, .045))
        # педали
        for k, dz in enumerate((-.09, 0, .09)):
            add("interior", _box([xd + .05, y0 + .14, sz + dz * (1 if zd < 0 else -1) + (.04 if zd < 0 else -.04)], [.02, .08, .06 if k else .09], _rot(rz=.5)), (.2, .2, .22))
    # ручка КПП и ручник
    add("interior", _cyl([hx + .45, y0 + .28, 0], .012, .2, "y", 8, R=_rot(rz=-.2)), (.1, .1, .1))
    add("interior", _soft([hx + .47, y0 + .39, 0], [.06, .06, .06], n=2.4), (.05, .05, .05))
    add("interior", _box([hx + .16, y0 + .2, 0], [.2, .03, .04], _rot(rz=.25)), (.08, .08, .09))
    # обивка дверей: панель, подлокотник, ручка — едут с дверью
    for k, (x0, x1) in (e.get("doors") or {}).items():
        sgn = 1 if k.endswith("r") else -1
        zc = sgn * (w + .02)
        node = "interior_" + k
        add(node, _box([(x0 + x1) / 2, y0 + .1 + (belt - y0 - .12) / 2, zc], [x1 - x0, belt - y0 - .12, .04]), tuple(v * 1.15 for v in col))
        add(node, _soft([(x0 + x1) / 2 - .05, y0 + .35, zc - sgn * .04], [(x1 - x0) * .55, .05, .07], n=5), seatc)
        add(node, _box([x1 - .12, y0 + .5, zc - sgn * .025], [.1, .025, .02]), (.6, .6, .62), "chrome")
    if e.get("trunk"):
        t0, t1, ty = e["trunk"]
        add("interior", _box([(t0 + t1) / 2, ty, 0], [t1 - t0, .02, 2 * w - .05]), tuple(v * .8 for v in col))
    parts = []
    for (node, rgb, role), o in out.items():
        pr = _mk_part(node, np.concatenate(o["P"]), np.concatenate(o["T"]), np.concatenate(o["N"]), rgb, role)
        pr["info"]["node"] = node
        parts.append(pr)
    return parts


def glass_from_tex(parts, cfg):
    """Окна, нарисованные на текстуре (модель — одна сетка): тёмные треугольники в области окна дают его контур
    (выпуклая оболочка), по нему кузов режется ровно, внутри — стекло. regions: [{"box": [[x0,y0,z0],[x1,y1,z1]],
    "plane": "xy" | "xz", "luma": порог, "inset": отступ}]."""
    from scipy.spatial import ConvexHull
    for reg in cfg.get("glass_tex") or []:
        b0, b1 = np.array(reg["box"][0], float), np.array(reg["box"][1], float)
        ax = (0, 1) if reg.get("plane", "xy") == "xy" else (0, 2)
        other = 2 if ax == (0, 1) else 1
        pts = []
        for p in parts:
            if p["img"] is None or p["uv"] is None or p["role"] in ("tire", "rim", "interior"):
                continue
            cen = p["pos"][p["tri"]].mean(1)
            ins = ((cen >= b0) & (cen <= b1)).all(1)
            if not ins.any():
                continue
            lum = luma(sample(p["img"], p["uv"][p["tri"][ins]].mean(1))[:, :3])
            dark = np.nonzero(ins)[0][lum < reg.get("luma", .1)]
            if len(dark):
                pts.append(p["pos"][p["tri"][dark]].reshape(-1, 3)[:, ax])
        if not pts:
            log(f"  ! окно {reg.get('name', '')}: тёмного не нашлось"); continue
        P2 = np.concatenate(pts)
        hull = ConvexHull(P2)
        poly = P2[hull.vertices]                                   # против часовой
        # упрощаем оболочку: почти прямые углы выкидываем
        keep = []
        for i in range(len(poly)):
            a, b, c = poly[i - 1], poly[i], poly[(i + 1) % len(poly)]
            u, v = b - a, c - b
            if abs(math.atan2(u[0] * v[1] - u[1] * v[0], u @ v)) > math.radians(reg.get("angle", 6)):
                keep.append(b)
        poly = np.array(keep)
        planes = []
        inset = reg.get("inset", .008)
        for i in range(len(poly)):
            a, b = poly[i], poly[(i + 1) % len(poly)]
            d = b - a
            n2 = np.array([d[1], -d[0]]) / max(np.linalg.norm(d), 1e-9)       # наружу (обход против часовой)
            n3 = np.zeros(3); n3[ax[0]], n3[ax[1]] = n2
            planes.append(list(n3) + [float(n2 @ a) - inset])
        e3 = np.zeros(3); e3[other] = 1
        planes.append(list(e3) + [float(b1[other])]); planes.append(list(-e3) + [float(-b0[other])])
        n_in = 0
        out = []
        for p in parts:
            if p["role"] in ("tire", "rim", "interior", "glass") or (p["pos"] @ e3).max() < b0[other] or (p["pos"] @ e3).min() > b1[other]:
                out.append(p); continue
            for pl in planes:
                n = np.array(pl[:3]); nn = np.linalg.norm(n); _split_plane(p, n / nn, pl[3] / nn)
            cen = p["pos"][p["tri"]].mean(1)
            m = np.ones(len(cen), bool)
            for pl in planes:
                m &= cen @ np.array(pl[:3]) <= pl[3] + 1e-6
            if m.any():
                n_in += int(m.sum())
                out.append({**p, "tri": p["tri"][m], "role": "glass", "info": {**p["info"], "mat": p["info"]["mat"] + " (стекло)"}})
                if (~m).any():
                    out.append({**p, "tri": p["tri"][~m]})
            else:
                out.append(p)
        parts[:] = out
        log(f"  окно {reg.get('name', '')}: контур из {len(poly)} сторон, {n_in} треугольников стекла")


def lid_height(parts, e, step=.02):
    """Низ капота над моторным отсеком: y(x, z). Берём самую нижнюю точку крышки над клеткой (у капота есть изнанка)
    и расширяем на соседние клетки — деталь мотора не заденет её и краем."""
    from scipy.ndimage import minimum_filter
    x0, x1 = e["x"][0] - .15, e["x"][1] + .15; w = e.get("w", 1.2) / 2 + .1
    nx, nz = int((x1 - x0) / step) + 1, int(2 * w / step) + 1
    H = np.full((nx, nz), np.inf)
    P = np.concatenate([p["pos"][p["tri"]] for p in parts if p["role"] in ("paint", "other", "trim")])
    P = P[(P[:, :, 0].max(1) > x0) & (P[:, :, 0].min(1) < x1) & (np.abs(P[:, :, 2]).min(1) < w)]
    n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    P = P[(np.abs(n[:, 1]) > .5) & (P[:, :, 1].mean(1) > e["y"] + .25)]          # только лежачие грани: борта и щиток не в счёт
    # самая высокая поверхность в клетке — капот; то, что ниже неё не больше чем на 9 см, — его изнанка
    k = np.arange(1, 7) / 7
    a, b = np.meshgrid(k, k); m = a + b <= 1; a, b = a[m], b[m]
    q = (P[:, None, 0] * (1 - a - b)[None, :, None] + P[:, None, 1] * a[None, :, None] + P[:, None, 2] * b[None, :, None]).reshape(-1, 3)
    q = np.concatenate([q, P.reshape(-1, 3)])
    i, j = ((q[:, 0] - x0) / step).astype(int), ((q[:, 2] + w) / step).astype(int)
    ok = (i >= 0) & (i < nx) & (j >= 0) & (j < nz); i, j, y = i[ok], j[ok], q[ok, 1]
    top = np.full((nx, nz), -np.inf); np.maximum.at(top, (i, j), y)
    near = y > top[i, j] - .09
    np.minimum.at(H, (i[near], j[near]), y[near])
    H = minimum_filter(H, 3)
    def f(x, z):
        i = np.clip(((x - x0) / step).astype(int), 0, nx - 1); j = np.clip(((z + w) / step).astype(int), 0, nz - 1)
        return H[i, j]
    return f


def make_engine(e, lid=None):
    """Простой, но узнаваемый мотор в пустой моторный отсек: блок, головка, крышки, фильтр, радиатор, АКБ, бачки, шланги.
    e: {"x": [зад, перед], "y": пол, "w": ширина отсека, "kind": "i4" | "i6" | "v12"}."""
    x0, x1 = e["x"]; y0 = e["y"]; w = e.get("w", 1.2); L = x1 - x0
    cx = x0 + L * .44
    out = {}

    def add(key, geo, rgb, role="other"):
        P, T, N = geo
        if lid is not None:
            P = under(P)
        o = out.setdefault(key, {"P": [], "T": [], "N": [], "n": 0, "rgb": rgb, "role": role})
        o["P"].append(P); o["N"].append(N); o["T"].append(T + o["n"]); o["n"] += len(P)

    def under(P, gap=.02):
        """Деталь мотора выше капота — опускаем: иначе она торчит из капота «клапаном»."""
        up = float((P[:, 1] - (lid(P[:, 0], P[:, 2]) - gap)).max())
        if up <= 0:
            return P
        moved.append(up)
        return P - [0, up, 0]

    moved = []
    blk, dark, alu, black, rust = (.27, .29, .31), (.16, .17, .19), (.62, .64, .67), (.07, .07, .08), (.36, .24, .17)
    if e.get("kind", "i4") == "v12":
        add("block", _box([cx, y0 + .2, 0], [.78, .3, .42]), blk)
        add("block", _box([cx, y0 + .04, 0], [.7, .08, .36]), dark)
        for s in (-1, 1):
            R = _rot(rx=s * .55)
            add("head", _box([cx, y0 + .4, s * .19], [.76, .12, .2], R), dark)
            add("cover", _box([cx, y0 + .49, s * .17], [.72, .07, .15], R), alu, "chrome")
            for i in range(6):
                add("black", _cyl([cx - .3 + i * .12, y0 + .53, s * .2], .018, .05, "y"), black)
            add("intake", _cyl([cx + .02, y0 + .56, s * .07], .05, .66, "x", 16), alu, "chrome")
            add("black", _cyl([x1 - .28, y0 + .5, s * (w * .32)], .11, .26, "x", 18), black)
            add("rust", _box([cx, y0 + .25, s * .34], [.66, .07, .07]), rust)
        add("black", _box([cx - .05, y0 + .6, 0], [.46, .04, .16]), black)
    elif e.get("kind") == "i6":
        # рядная «шестёрка» с турбонаддувом (1JZ/2JZ): длинный блок, серебристая крышка, шесть катушек, интеркулер
        add("block", _box([cx, y0 + .2, 0], [.8, .34, .3]), (.25, .26, .28))
        add("block", _box([cx, y0 + .02, 0], [.72, .08, .26]), dark)
        add("head", _box([cx, y0 + .42, 0], [.8, .11, .27]), (.3, .31, .33))
        add("cover", _box([cx, y0 + .51, -.03], [.76, .07, .19]), alu, "chrome")
        add("black", _box([cx, y0 + .555, -.03], [.5, .02, .07]), black)
        for i in range(6):
            add("black", _cyl([cx - .3 + i * .12, y0 + .57, -.03], .016, .05, "y"), black)
        add("intake", _box([cx, y0 + .5, .17], [.66, .12, .1]), alu, "chrome")
        for i in range(6):
            add("intake", _cyl([cx - .3 + i * .12, y0 + .44, .12], .02, .1, "z"), alu, "chrome")
        add("filter", _cyl([cx + .3, y0 + .44, -.3], .12, .22, "z", 24), (.12, .12, .14))
        add("rust", _box([cx - .05, y0 + .32, -.21], [.7, .08, .08]), rust)
        add("rust", _cyl([cx - .3, y0 + .3, -.3], .08, .14, "y", 18), (.45, .3, .2))       # турбина
        add("intake", _cyl([x1 - .22, y0 + .2, 0], .05, w * .55, "z", 14), alu, "chrome")
    else:
        add("block", _box([cx, y0 + .19, 0], [.62, .34, .32]), (.24, .29, .26))
        add("block", _box([cx, y0 + .02, 0], [.55, .08, .26]), dark)
        add("head", _box([cx, y0 + .41, 0], [.62, .1, .28]), (.3, .33, .32))
        add("cover", _box([cx, y0 + .5, -.02], [.58, .07, .2]), (.2, .26, .22))
        add("cover", _cyl([cx + .2, y0 + .55, -.02], .025, .04, "y"), black)
        add("intake", _box([cx, y0 + .5, .17], [.2, .1, .1]), alu, "chrome")
        add("filter", _cyl([cx, y0 + .62, .1], .19, .1, "y", 32), (.16, .2, .17))
        add("filter", _cyl([cx, y0 + .68, .1], .025, .03, "y"), alu, "chrome")
        add("rust", _box([cx, y0 + .3, -.2], [.56, .07, .07]), rust)
        for i in range(4):
            add("black", _cyl([cx - .22 + i * .145, y0 + .48, -.14], .014, .06, "z"), black)
    # радиатор, вентилятор, шланги
    add("rad", _box([x1 - .1, y0 + .3, 0], [.05, .42, w * .6]), (.12, .13, .14))
    add("black", _cyl([x1 - .2, y0 + .3, 0], .19, .02, "x", 7), (.2, .21, .23))
    add("black", _cyl([x1 - .18, y0 + .46, -.08], .022, (x1 - .18) - (cx + .25), "x", 10, R=None), black)
    # АКБ, бачки, стаканы стоек
    add("battery", _box([x0 + .2, y0 + .32, w * .34], [.26, .19, .17]), (.05, .05, .06))
    add("red", _cyl([x0 + .13, y0 + .43, w * .34], .015, .03, "y"), (.7, .08, .06))
    add("white", _box([x0 + .12, y0 + .44, -w * .34], [.1, .11, .08]), (.82, .8, .74))
    add("white", _box([x1 - .3, y0 + .44, w * .3], [.16, .13, .1]), (.82, .8, .74))
    add("blue", _cyl([x1 - .3, y0 + .52, w * .3], .03, .02, "y"), (.15, .35, .75))
    for s in (-1, 1):
        add("tower", _cyl([cx + .12, y0 + .42, s * w * .42], .09, .12, "y", 18), dark)
    parts = []
    for k, o in out.items():
        parts.append(_mk_part(k, np.concatenate(o["P"]), np.concatenate(o["T"]), np.concatenate(o["N"]), o["rgb"], o["role"]))
    if moved:
        log(f"  мотор: {len(moved)} деталей были выше капота — опущены (до {max(moved) * 100:.0f} см)")
    return parts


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


# =============================================================== панели кузова как у E34
PANEL_ID = {"hood": 1, "roof": 2, "trunk": 3, "fbumper": 4, "rbumper": 5, "fl_fender": 6, "fr_fender": 7,
            "door_fl": 8, "door_fr": 9, "door_rl": 10, "door_rr": 11, "rl_fender": 12, "rr_fender": 13, "sill": 27}


def assign_panels(parts, hinges, roof=.7, cut=False):
    """Каждому треугольнику краски — номер панели, как у E34 (по ним мастерская ставит дефекты, а толщиномер — замеры):
    открывающиеся детали — по своим петлям, остальное — по месту на кузове. roof — с какой доли высоты начинается крыша;
    cut — резать краску по границам панелей, чтобы линия между ними была ровной (у крупных треугольников — «пила»)."""
    paint = [p for p in parts if p["role"] == "paint"]
    if not paint:
        return parts
    allp = np.concatenate([p["pos"] for p in parts])
    lo, hi = allp.min(0), allp.max(0)
    H, L = hi[1], hi[0] - lo[0]
    keys = [h["k"] for h in hinges]
    door_x = [p["pos"][p["tri"][p["grp"] == keys.index(k) + 1]].reshape(-1, 3)[:, 0] for k in keys if k.startswith("door")
              for p in parts if p.get("grp") is not None and (p["grp"] == keys.index(k) + 1).any()]
    if door_x:
        xs = np.concatenate(door_x); xf, xr = xs.max(), xs.min()
    else:
        xf, xr = hi[0] - .44 * L, lo[0] + .3 * L
    if cut:
        for p in paint:
            p["_mk"] = p["grp"] if p.get("grp") is not None else np.zeros(len(p["tri"]), np.uint8)
            for n, k in (((0, 1, 0), roof * H), ((0, 1, 0), .3 * H), ((0, 1, 0), .62 * H), ((1, 0, 0), xf - .05), ((1, 0, 0), xr + .05),
                         ((1, 0, 0), hi[0] - .32), ((1, 0, 0), lo[0] + .32)):
                _split_plane(p, np.array(n, float), float(k))
            p["grp"] = p.pop("_mk")
    for p in paint:
        t = p["tri"]
        c = p["pos"][t].mean(1)
        pid = np.full(len(t), 32, np.int64)
        left = c[:, 2] < 0
        pid[c[:, 1] > roof * H] = 2
        pid[(c[:, 0] > xf - .05) & (c[:, 1] <= roof * H)] = np.where(left, 6, 7)[(c[:, 0] > xf - .05) & (c[:, 1] <= roof * H)]
        pid[(c[:, 0] < xr + .05) & (c[:, 1] <= roof * H)] = np.where(left, 12, 13)[(c[:, 0] < xr + .05) & (c[:, 1] <= roof * H)]
        pid[(c[:, 0] > xr) & (c[:, 0] < xf) & (c[:, 1] < .3 * H)] = 27
        pid[(c[:, 0] > hi[0] - .32) & (c[:, 1] < .62 * H)] = 4
        pid[(c[:, 0] < lo[0] + .32) & (c[:, 1] < .62 * H)] = 5
        g = p.get("grp")
        if g is not None:
            for i, k in enumerate(keys):
                if k in PANEL_ID:
                    pid[g == i + 1] = PANEL_ID[k]
        p["panel"] = pid
    return parts


def split_panels(parts):
    """Куски краски — по номерам панелей (номер уходит в цвет вершины, как роль)."""
    out = []
    for p in parts:
        pid = p.pop("panel", None)
        if pid is None:
            out.append(p); continue
        for v in np.unique(pid):
            m = pid == v
            q = {**p, "tri": p["tri"][m], "panel_id": int(v)}
            if p.get("grp") is not None:
                q["grp"] = p["grp"][m]
            out.append(q)
    return out


def panel_boxes(groups):
    """Габариты панелей (как meta.parts у E34): [мин, макс, точка на панели]."""
    out = {}
    for pid in sorted({g["rid"] for g in groups if g["rid"] < 32 and g["rid"] not in (20, 21, 22, 25, 29, 30, 31)}):
        P = np.concatenate([g["pos"][g["tri"]].reshape(-1, 3) for g in groups if g["rid"] == pid])
        c = P.mean(0)
        pt = P[np.argmin(((P - c) ** 2).sum(1))]
        out[str(pid)] = [[round(float(v), 3) for v in P.min(0)], [round(float(v), 3) for v in P.max(0)], [round(float(v), 3) for v in pt]]
    return out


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


def decimate(pos, tri, target, border=False, lod="hd"):
    """border=True — края не трогаем (швы текстуры); иначе модели из отдельных кусков почти не упростить.
    meshoptimizer (pip install meshoptimizer) — быстрее и не «застревает» на моделях из тысяч кусков;
    полная версия — с малой ошибкой (детали важнее бюджета), лёгкая — до бюджета, мелочь убираем."""
    try:
        import meshoptimizer as mo
    except ImportError:
        mo = None
    if mo is not None:
        P = np.ascontiguousarray(pos, dtype=np.float32)
        I = np.ascontiguousarray(tri.reshape(-1), dtype=np.uint32)
        dst = np.zeros_like(I)
        opts = (mo.SIMPLIFY_LOCK_BORDER if border else 0) | (mo.SIMPLIFY_PRUNE if lod == "ld" else 0)
        err = .08 if lod == "ld" else .004
        n = mo.simplify(dst, I, P, target_index_count=int(target) * 3, target_error=err, options=opts)
        if lod == "ld" and n > target * 3 * 1.3:
            n = mo.simplify_sloppy(dst, I, P, target_index_count=int(target) * 3, target_error=err)
        f = dst[:n].reshape(-1, 3).astype(np.int64)
        used, inv = np.unique(f.reshape(-1), return_inverse=True)
        return np.asarray(pos, dtype=np.float64)[used], inv.reshape(-1, 3)
    import pyfqmr
    s = pyfqmr.Simplify()
    s.setMesh(pos.astype(np.float64), tri.astype(np.int32))
    s.simplify_mesh(target_count=int(target), aggressiveness=6, preserve_border=border, verbose=False, max_iterations=150)
    v, f, _ = s.getMesh()
    return np.asarray(v, dtype=np.float64), np.asarray(f, dtype=np.int64)


def build_groups(parts, use_tex):
    """Сливаем куски по (роль, текстура, открывающаяся деталь): в группе — общие вершины, цвет, uv."""
    groups = {}
    for p in parts:
        rid = p.get("keep_id") or p.get("panel_id") or ROLE_ID[p["role"]]
        flat, col = albedo(p) if "keep_id" not in p else (p["col"], p["col"])
        tex = p["info"]["tex_id"] if (use_tex and p.get("atlas") is not None) else None
        grp = p.get("grp")
        for gv in (np.unique(grp) if grp is not None else [0]):
            tri = p["tri"] if grp is None else p["tri"][grp == gv]
            if not len(tri):
                continue
            used, inv = np.unique(tri.reshape(-1), return_inverse=True)
            key = (rid, tex, int(gv))
            g = groups.setdefault(key, {"pos": [], "nrm": [], "col": [], "uv": [], "tri": [], "n": 0, "role": p["role"], "rid": rid,
                                        "tex": tex, "grp": int(gv)})
            g["pos"].append(p["pos"][used])
            g["nrm"].append(p["nrm"][used] if p["nrm"] is not None else np.zeros((len(used), 3)))
            g["col"].append((flat if tex is not None else col)[used])
            g["uv"].append(p["atlas"][used] if tex is not None else np.zeros((len(used), 2)))
            g["tri"].append(inv.reshape(-1, 3) + g["n"])
            g["n"] += len(used)
    out = []
    for g in groups.values():
        out.append({**g, "pos": np.concatenate(g["pos"]), "nrm": np.concatenate(g["nrm"]), "col": np.concatenate(g["col"]),
                    "uv": np.concatenate(g["uv"]), "tri": np.concatenate(g["tri"])})
    return out


def dedupe(g):
    """Одинаковые вершины (позиция, нормаль, цвет, uv) — одна: FBX и OBJ часто дают по три вершины на треугольник."""
    key = np.concatenate([np.round(g["pos"] / 2e-5), np.round(g["nrm"] * 127), np.round(g["col"] * 255), np.round(g["uv"] * 65535)], 1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    t = inv.reshape(-1)[g["tri"]]
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    return {**g, "pos": g["pos"][first], "nrm": g["nrm"][first], "col": g["col"][first], "uv": g["uv"][first], "tri": t}


def reduce_groups(groups, budget, keep_border=2500, lod="hd"):
    total = sum(len(g["tri"]) for g in groups)
    return [dedupe(g) for g in _reduce_groups(groups, total, budget, keep_border, lod)]


SMOOTH_CFG = {}                                        # smooth из legends.json: роли, которым пересчитать нормали


def _reduce_groups(groups, total, budget, keep_border, lod):
    out = []
    sm = SMOOTH_CFG.get("smooth") or {}
    for g in groups:
        nt = len(g["tri"])
        if total <= budget:
            nrm = g["nrm"]
            if g["role"] in sm.get("roles", []):
                # у исходника нормали «пятнами» (блики на краске рябят): сшиваем вершины и считаем заново
                first, t = weld(g["pos"], g["tri"], g["uv"] if g["tex"] is not None else None)
                vi, nrm, t2 = smooth_normals(g["pos"][first], t, sm.get("crease", 40))
                vi = first[vi]
                out.append({**g, "pos": g["pos"][vi], "nrm": nrm, "col": g["col"][vi], "uv": g["uv"][vi], "tri": t2})
                continue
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
        V, F = decimate(P, t, want, border=g["tex"] is not None or (nt < keep_border and lod == "hd"), lod=lod) if want < nt * 0.95 else (P, t)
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
WHEELS_CFG = {}                                        # колёса из legends.json, если по модели их не найти


def meta_for(groups):
    pos = {r: np.concatenate([g["pos"] for g in groups if g["role"] in r] or [np.zeros((0, 3))])
           for r in [("tire", "rim"), ("tire",), ("head",), ("tail",), ("paint",)]}
    allp = np.concatenate([g["pos"] for g in groups])
    lo, hi = allp.min(0), allp.max(0)
    meta = {"dims": [round(float(v), 3) for v in hi - lo]}
    wp = pos[("tire",)] if len(pos[("tire",)]) > 40 else pos[("tire", "rim")]   # по шинам: «дисковый» материал бывает и на решётке
    wp = wp[wp[:, 1] < .5 * (hi[1] - lo[1])]          # только низ: «резину» модели ставят и на уплотнители стёкол
    if len(wp) > 40:
        wheels = []
        for sx in (1, -1):
            for sz in (-1, 1):
                q = wp[(np.sign(wp[:, 0]) == sx) & (np.sign(wp[:, 2]) == sz)]
                if len(q) < 10:
                    continue
                a, b = q.min(0), q.max(0)
                r = (b[0] - a[0]) / 2                   # радиус — по длине шины (сверху её могли обрезать)
                wheels.append([round(float((a[0] + b[0]) / 2), 3), round(float(a[1] + r), 3),
                               round(float((a[2] + b[2]) / 2), 3), round(float(r), 3)])
        if len(wheels) == 4:
            meta["wheels"] = wheels
    if WHEELS_CFG.get("wheels"):
        meta["wheels"] = WHEELS_CFG["wheels"]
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
    grp = np.concatenate([np.full(len(g["pos"]), g.get("grp", 0)) for g in groups]).astype(np.uint8)
    has_grp = bool(grp.any())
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
    head = {"v": 3 if has_grp else 2, "nv": int(len(pos)), "ni": int(tri.size), "lo": [round(float(v), 5) for v in lo],
            "hi": [round(float(v), 5) for v in hi], "uv": bool(uv), "i16": i16, "grp": has_grp, "meta": meta}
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
        if has_grp:
            f.write(grp.tobytes())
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
    if cfg.get("custom"):
        raise SystemExit(f"{a.key}: эту модель собирает свой скрипт — tools/models/{cfg['custom']}")
    out = os.path.normpath(a.out)
    os.makedirs(out, exist_ok=True)
    hd_budget, ld_budget = a.hd or cfg.get("hd", 120_000), a.ld or cfg.get("ld", 14_000)
    WHEELS_CFG["wheels"] = cfg.get("wheels")
    SMOOTH_CFG["smooth"] = cfg.get("smooth")
    log(f"{a.key}: читаю {a.src}")
    cfg = dict(cfg, _src_dir=os.path.dirname(os.path.abspath(a.src)))
    parts, src_meta = load_any(a.src)
    drop = [re.compile(rx, re.I) for rx in cfg.get("drop", [])]
    parts = [p for p in parts if len(p["tri"]) and not any(rx.search(p["info"]["mat"]) or rx.search(p["info"]["name"])
                                                          or rx.search(p["info"].get("node", "")) for rx in drop)]
    if not parts:
        raise SystemExit("В модели нет треугольников")
    parts = cap_nodes(parts, cfg)
    apply_textures(parts, cfg)
    if any("role" not in p["info"] for p in parts):
        assign_roles(parts, cfg)
    else:
        for p in parts:
            p["role"] = p["info"]["role"]
    parts = split_metal(parts, cfg)
    if not src_meta and cfg.get("split_paint", True):
        parts = split_paint(parts, cfg)
    if not src_meta:
        orient(parts, cfg)
    if cfg.get("glass_tex"):
        glass_from_tex(parts, cfg)                    # окна нарисованы на текстуре — делаем настоящие стёкла
    if cfg.get("engine"):
        parts += make_engine(cfg["engine"], lid_height(parts, cfg["engine"]))           # в модели нет мотора — ставим свой, капот открывается не в пустоту
    if cfg.get("interior"):
        parts += make_interior(cfg["interior"])       # внутри пусто — ставим салон
    hinges = assign_movables(parts, cfg)
    parts = split_panels(assign_panels(parts, hinges))
    nt = sum(len(p["tri"]) for p in parts)
    report = {}
    for p in parts:
        r = report.setdefault(p["info"]["mat"] if not a.v else p["info"]["mat"] + " @ " + p["info"].get("node", ""), [p["role"], 0, p["img"] is not None])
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
        def extra(meta, gs):
            if hinges:
                meta["hinges"] = hinges
            meta["parts"] = panel_boxes(gs)
            if meta.get("wheels"):
                meta["arch"] = [round(meta["wheels"][0][3] + .045, 3), round(meta["wheels"][2][3] + .045, 3)]
            for k in ("heads", "tails", "seat", "steer", "plates"):
                if cfg.get(k):
                    meta[k] = cfg[k]
            return meta
        meta = extra(meta, hd)
        if atlas:
            atlas["img"].save(os.path.join(out, f"{a.key}.jpg"), quality=86, progressive=True)
            meta["tex"] = f"{a.key}.jpg"
            written.append(f"{a.key}.jpg")
        pr = paint_ref(build_groups(parts, use_tex=False))
        if pr:
            meta["paintRef"] = pr
        size = write_bin(os.path.join(out, f"{a.key}.bin"), hd, meta, uv=bool(atlas))
        written.append(f"{a.key}.bin ({fmt_n(sum(len(g['tri']) for g in hd))} тр., {fmt_mb(size)} МБ)")
        # средняя версия для игры (покупка, осмотр, ремонт, тест-драйв): двери открываются, панели размечены,
        # текстура запечена в цвета вершин — шейдерам меню, мастерской и осмотра текстура не нужна
        # md_drop — прозрачные крышки фар: в этих сценах стёкла глухие, и отражателей за ними было бы не видно
        md = reduce_groups(build_groups([p for p in parts if not (cfg.get("md_drop") and re.search(cfg["md_drop"], p["info"]["name"], re.I))], use_tex=False), min(cfg.get("md", 90_000), hd_budget), cfg.get("keep_border", 2500))
        meta_md = extra({**meta_for(md), **({"paintRef": meta["paintRef"]} if meta.get("paintRef") else {})}, md)
        size = write_bin(os.path.join(out, f"{a.key}_md.bin"), md, meta_md, uv=False)
        written.append(f"{a.key}_md.bin ({fmt_n(sum(len(g['tri']) for g in md))} тр., {fmt_mb(size)} МБ)")
    for p in parts:
        p["atlas"] = None
        p["grp"] = None                           # в лёгкой версии ничего не открывается
    ld = reduce_groups(build_groups(parts, use_tex=False), ld_budget, cfg.get("keep_border", 2500), lod="ld")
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
