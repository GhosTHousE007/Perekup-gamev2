#!/usr/bin/env python3
"""Укладка 3D-моделей для сети: .bin (формат игры) ↔ .pk.gz (то, что качает телефон).

Те же числа, но разложены по столбцам и записаны разностями с соседом — так они сжимаются заметно лучше.
Машины восстанавливаются бит в бит; у людей координаты округляются до 0,02 мм.

  python3 tools/models/pack.py pack      — все .bin в app/static/models уложить и убрать (в репозитории живут только .pk.gz)
  python3 tools/models/pack.py unpack    — вернуть .bin рядом, например перед patch_meta.py или build_model.py

Рядом с .pk.gz кладётся .pk.br, если он хотя бы на 8% меньше. Распаковка на телефоне — CarModel.decode и People.parse.
Нужны numpy и brotli (только здесь, серверу — нет)."""
import glob
import gzip
import json
import os
import struct
import sys

import numpy as np

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "app", "static", "models"))


# ---- столбцы и разности ----
def put16(a, n):
    out = []
    for c in a.reshape(-1, n).astype(np.uint16).T:
        d = np.diff(c, prepend=np.uint16(0)).astype(np.int16)
        z = (d.astype(np.uint16) << 1) ^ (d >> 15).astype(np.uint16)
        out += [(z & 255).astype(np.uint8).tobytes(), (z >> 8).astype(np.uint8).tobytes()]
    return b"".join(out)


def put8(a, n):
    out = []
    for c in a.reshape(-1, n).astype(np.uint8).T:
        d = np.diff(c, prepend=np.uint8(0)).astype(np.int8)
        out.append(((d.astype(np.uint8) << 1) ^ (d >> 7).astype(np.uint8)).astype(np.uint8).tobytes())
    return b"".join(out)


def put_tri(idx):
    """Треугольник: первый угол — от первого угла прошлого, два других — от своего первого."""
    t = idx.reshape(-1, 3).astype(np.int64)
    cols = (np.diff(t[:, 0], prepend=0), t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    z = [np.where(v >= 0, v * 2, -v * 2 - 1).astype(np.uint32) for v in cols]
    return b"".join(((v >> s) & 255).astype(np.uint8).tobytes() for v in z for s in (0, 8, 16))


class Reader:
    def __init__(self, data):
        self.d, self.o = np.frombuffer(data, np.uint8), 0

    def take(self, n):
        self.o += n
        return self.d[self.o - n:self.o]

    def get16(self, nv, n):
        out = np.empty((nv, n), np.uint16)
        for k in range(n):
            z = self.take(nv).astype(np.uint16) | (self.take(nv).astype(np.uint16) << 8)
            out[:, k] = np.cumsum((z >> 1) ^ (0 - (z & 1)).astype(np.uint16), dtype=np.uint16)
        return out

    def get8(self, nv, n):
        out = np.empty((nv, n), np.uint8)
        for k in range(n):
            z = self.take(nv)
            out[:, k] = np.cumsum((z >> 1) ^ (0 - (z & 1)).astype(np.uint8), dtype=np.uint8)
        return out

    def get_tri(self, nt):
        c = []
        for _ in range(3):
            z = sum(self.take(nt).astype(np.int64) << s for s in (0, 8, 16))
            c.append(np.where(z & 1, -(z + 1) // 2, z // 2))
        a = np.cumsum(c[0])
        return np.stack([a, a + c[1], a + c[2]], 1).astype(np.uint32)


def split(data):
    hl = struct.unpack("<I", data[:4])[0]
    return json.loads(data[4:4 + hl]), data[4 + hl:], data[4:4 + hl]


def join(head, body):
    h = json.dumps(head, separators=(",", ":"), ensure_ascii=False).encode()
    h += b" " * (-(4 + len(h)) % 4)
    return struct.pack("<I", len(h)) + h + body


# ---- машины ----
def pack_car(data):
    head, b, _ = split(data)
    nv, ni, o, out = head["nv"], head["ni"], 0, []

    def arr(kind, n):
        nonlocal o
        a = np.frombuffer(b, kind, n, o)
        o += a.nbytes
        return a
    out.append(put16(arr(np.uint16, nv * 3), 3))
    out.append(put8(arr(np.uint8, nv * 4), 4))
    out.append(put8(arr(np.uint8, nv * 4), 4))
    if head.get("uv"):
        out.append(put16(arr(np.uint16, nv * 2), 2))
    if head.get("grp"):
        out.append(arr(np.uint8, nv).tobytes())
    out.append(put_tri(arr(np.uint16 if head.get("i16") else np.uint32, ni)))
    if o != len(b) or ni % 3:
        raise SystemExit("незнакомый файл модели")
    return join({**head, "pk": 1}, b"".join(out))


def unpack_car(data):
    head, b, _ = split(data)
    head.pop("pk")
    r, nv = Reader(b), head["nv"]
    out = [r.get16(nv, 3), r.get8(nv, 4), r.get8(nv, 4)]
    if head.get("uv"):
        out.append(r.get16(nv, 2))
    if head.get("grp"):
        out.append(r.take(nv))
    out.append(r.get_tri(head["ni"] // 3).astype(np.uint16 if head.get("i16") else np.uint32))
    return head, b"".join(a.tobytes() for a in out)


# ---- люди ----
def pack_people(data):
    head, b, _ = split(data)
    out = []
    for m in head["models"]:
        nv, nt = m["nv"], m["nt"]
        p = np.frombuffer(b, np.float32, nv * 3, m.pop("P")).reshape(-1, 3).astype(np.float64)
        lo, hi = p.min(0), p.max(0)
        m["lo"], m["hi"] = [round(float(v), 7) for v in lo], [round(float(v), 7) for v in hi]
        out.append(put16(np.clip(np.round((p - lo) / (hi - lo) * 65535), 0, 65535).astype(np.uint16), 3))
        if "N" in m:
            out.append(put8(np.frombuffer(b, np.uint8, nv * 3, m["N"]), 3))
            m["N"] = 1
        out.append(put_tri(np.frombuffer(b, np.uint32 if m.get("i32") else np.uint16, nt * 3, m.pop("T"))))
        out += [put8(np.frombuffer(b, np.uint8, nv * 4, m.pop(k)), 4) for k in ("SI", "SW")]
        out.append(np.frombuffer(b, np.uint8, nv, m.pop("R")).tobytes())
    return join({**head, "pk": 1}, b"".join(out))


def save(path, packed):
    import brotli
    gz, br = gzip.compress(packed, 9, mtime=0), brotli.compress(packed, quality=11)
    with open(path + ".gz", "wb") as f:
        f.write(gz)
    if len(br) < len(gz) * .92:
        with open(path + ".br", "wb") as f:
            f.write(br)
    elif os.path.exists(path + ".br"):
        os.remove(path + ".br")
    return len(gz), len(br)


def main():
    if sys.argv[1:] == ["pack"]:
        was = now = 0
        for f in sorted(glob.glob(ROOT + "/**/*.bin", recursive=True)):
            data = open(f, "rb").read()
            people = os.path.basename(f) == "people.bin"
            packed = pack_people(data) if people else pack_car(data)
            if not people:
                head, body = unpack_car(packed)
                want, raw, _ = split(data)
                assert head == want and body == raw, f"{f}: распаковка не совпала"
            g, b = save(f[:-4] + ".pk", packed)
            was, now = was + len(gzip.compress(data, 9)), now + g
            os.remove(f)
            print(f"{os.path.relpath(f, ROOT):32} {len(data) / 1e6:5.2f} МБ → {g / 1e6:5.2f} (br {b / 1e6:5.2f})")
        print(f"по сети было {was / 1e6:.1f} МБ, стало {now / 1e6:.1f} МБ")
    elif sys.argv[1:] == ["unpack"]:
        for f in sorted(glob.glob(ROOT + "/**/*.pk.gz", recursive=True)):
            if os.path.basename(f) == "people.pk.gz":
                continue                                   # людей собирает tools/people/build_people.py
            head, body = unpack_car(gzip.decompress(open(f, "rb").read()))
            with open(f[:-6] + ".bin", "wb") as out:
                out.write(join(head, body))
        print("готово: после правок — pack")
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
