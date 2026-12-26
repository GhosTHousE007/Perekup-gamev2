"""3D-модели машин: у чужой машины нет наклеек и антикрыла легенды, мотор не торчит сквозь капот."""
import json
import os
import shutil
import subprocess

import pytest

from conftest import ROOT

STATIC = os.path.join(ROOT, "app/static")
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="нет node")
HEAD = """
    const fs = require("fs"), zlib = require("zlib"), dir = process.argv[1];
    global.window = global; global.localStorage = { getItem: () => null, setItem() {} };
    for (const f of ["assets.js", "carmodel.js"]) eval(fs.readFileSync(`${dir}/${f}`, "utf8"));
    Assets.bin = async p => { const b = zlib.gunzipSync(fs.readFileSync(dir + p.replace(/^\\/static/, "").replace(/\\.bin.*$/, ".pk.gz"))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
"""


def node(js, *args):
    r = subprocess.run(["node", "-e", HEAD + js, STATIC, *args], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr[-1500:]
    return json.loads(r.stdout)


def test_livery_is_only_on_the_legend():
    """Наклейки «10 секунд» — на легенде. У обычной Supra борта чистые, у чужой марки нет ещё и антикрыла с эмблемой."""
    out = node("""(async () => {
        const cars = { legend: { legend: "supra", brand: "Toyota", model: "Supra A80" }, named: { brand: "Toyota", model: "Supra A80 «10 секунд»" }, bare: { name: "Toyota Supra A80 «10 секунд»", body: "coupe" },
                       stock: { brand: "Toyota", model: "Supra A80" }, other: { brand: "Mazda", model: "RX-7" }, bmw: { brand: "BMW", model: "7 серии E38" } }, out = {};
        for (const [k, c] of Object.entries(cars)) {
            const u = CarModel.urlFor(c), d = await CarModel.fetchModel(u); let vinyl = 0, top = 0;
            for (let t = 0; t < d.tid.length; t++) vinyl += d.tid[t] > 127;
            for (const i of d.idx) if (d.pos[i * 3 + 1] > top) top = d.pos[i * 3 + 1];
            let odd = 0; for (let i = 3; i < d.ci.length; i += 4) odd += d.ci[i] === 45 || d.ci[i] === 46;
            out[k] = { u, vinyl, n: d.tid.length, top, odd, group: d.tg ? d.tg.length : 0 };
        }
        console.log(JSON.stringify(out));
    })()""")
    assert out["legend"]["u"] == out["named"]["u"] == out["bare"]["u"] and "#" not in out["legend"]["u"]
    assert out["stock"]["u"] == out["legend"]["u"] + "#st" and out["other"]["u"] == out["legend"]["u"] + "#nb" and "#" not in out["bmw"]["u"]
    assert out["legend"]["vinyl"] > 500 and not out["stock"]["vinyl"] and not out["other"]["vinyl"] and not any(c["odd"] for c in out.values())
    assert out["stock"]["n"] == out["legend"]["n"] > out["other"]["n"] == out["other"]["group"]
    assert out["legend"]["top"] > 1.29 > 1.28 > out["other"]["top"]                          # антикрыло — выше крыши


@pytest.mark.parametrize("name", ["supra", "supra_md", "e38", "e38_md", "vladivostok", "vladivostok_md", "detochkin_md"])
def test_engine_stays_under_the_bonnet(name):
    """Мотор и бачки под закрытым капотом не видны: выше него ничего нет."""
    out = node("""(async () => {
        const d = await CarModel.fetchModel(`/static/models/legends/${process.argv[2]}.bin`), k = d.meta.hinges.findIndex(h => h.k === "hood") + 1, P = d.pos, C = .04, top = new Map(), key = (x, z) => Math.round(x / C) + "," + Math.round(z / C);
        // самая высокая точка капота в клетке 4×4 см (по точкам внутри его граней)
        for (let t = 0; t < d.tid.length; t++) {
            if (d.tg[t] !== k) continue;
            const v = [0, 1, 2].map(j => d.idx[t * 3 + j] * 3), n = Math.min(24, 1 + Math.ceil(Math.max(...[0, 1, 2].map(j => Math.hypot(P[v[j]] - P[v[(j + 1) % 3]], P[v[j] + 2] - P[v[(j + 1) % 3] + 2]))) / C * 1.5));
            for (let a = 0; a <= n; a++) for (let b = 0; a + b <= n; b++) {
                const w = [a / n, b / n, 1 - (a + b) / n], q = [0, 1, 2].map(i => P[v[0] + i] * w[0] + P[v[1] + i] * w[1] + P[v[2] + i] * w[2]), s = key(q[0], q[2]); if (!(top.get(s) >= q[1])) top.set(s, q[1]);
            }
        }
        const lid = (x, z) => { for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (!top.has(key(x + i * C, z + j * C))) return null; return top.get(key(x, z)); };          // не ближе 8 см к краю капота
        let worst = -1, n = 0;
        for (let t = 0; t < d.tid.length; t++) if (d.tg[t] === 0) for (let j = 0; j < 3; j++) { const v = d.idx[t * 3 + j] * 3, h = lid(P[v], P[v + 2]); if (h !== null) { n++; worst = Math.max(worst, P[v + 1] - h); } }
        console.log(JSON.stringify({ cells: top.size, n, worst }));
    })()""", name)
    assert out["cells"] > 200 and out["n"] > 50
    assert out["worst"] < .004, out
