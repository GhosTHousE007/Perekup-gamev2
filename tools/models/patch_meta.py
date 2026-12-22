"""Поменять в готовых моделях (app/static/models/legends/<key>*.bin) только meta из legends.json — без пересборки.
Берёт seat, steer, heads, tails, plates. Пример: python3 tools/models/patch_meta.py kopeika supra"""
import json, os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "..", "app", "static", "models", "legends"))
KEYS = ("seat", "steer", "heads", "tails", "plates")


def patch(path, cfg):
    b = open(path, "rb").read()
    hl = struct.unpack_from("<I", b, 0)[0]
    head = json.loads(b[4:4 + hl])
    meta = head.setdefault("meta", {})
    for k in KEYS:
        if cfg.get(k):
            meta[k] = cfg[k]
    h = json.dumps(head, separators=(",", ":"), ensure_ascii=False).encode()
    pad = (-(4 + len(h))) % 4                 # данные после заголовка — с того же выравнивания, что раньше
    h += b" " * pad
    open(path, "wb").write(struct.pack("<I", len(h)) + h + b[4 + hl:])


def main():
    cfg = json.load(open(os.path.join(HERE, "legends.json"), encoding="utf-8"))
    for key in sys.argv[1:]:
        for suf in ("", "_md"):                   # в лёгкой версии салона и номеров не видно
            p = os.path.join(OUT, f"{key}{suf}.bin")
            if os.path.exists(p):
                patch(p, cfg.get(key, {}))
                print("ok", os.path.basename(p))


if __name__ == "__main__":
    main()
