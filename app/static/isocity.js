// Город игрока: изометрический квартал на «парящей плите» — дома с окнами, река с мостами, вокзал с поездом,
// машины по дорогам, дым из трубы, искры в мастерской, день и ночь по игровому времени.
(() => {
    const TW = 64, TH = 32, HU = 22;
    // палитра: грани домов считаем сами (верх светлее, бока темнее), а вечером и ночью всё подкрашиваем
    let MODE = "day";
    const PAL = {
        ground: "#9fd486", "plate-l": "#8a6446", "plate-r": "#6e4f37", bank: "#e3d29c", ballast: "#a39a8e",
        road: "#5b6170", bridge: "#8d929c", park: "#86c970", yard: "#bfe09a", lot: "#d3d6dc", plaza: "#e8dcc0",
        tone0: "#f1e4cb", tone1: "#cddff0", tone2: "#f2c6b3", roofbox: "#bcc2cc",
        "home-wall": "#fff4de", "roof-b": "#b9472f", "roof-f": "#de5a40", gable: "#e9d3ad", chimney: "#a9583f", door: "#7d4c2b",
        "garage-box": "#dfe3ea", gdoor: "#95a0b0", "gdoor-in": "#262b33", "g-light": "#ffd27a",
        "ws-wall": "#eef1f5", "ws-band": "#ff9f32", skylight: "#a9d6f7", "ws-door": "#2b2622", "lift-arm": "#ffb454", "ws-win": "#8fb3d9",
        "st-wall": "#f3dbb6", "st-roof": "#6f819b", "st-tower": "#ecd3ab", "st-cap": "#5f7189", "st-spire": "#50617a",
        platform: "#bdb8ae", canopy: "#2f7393", board: "#1f2630",
        kreml: "#bc352b", "kreml-roof": "#33755a", "kreml-roof2": "#285c47", admir: "#f4da8c", "spire-gold": "#f6c744", "spire-gold2": "#d9a521",
        mosque: "#eef3f6", "mina-top": "#33a7cd", "mina-top2": "#2383a5", glass: "#78b0de", "tv-ball": "#e2513f",
        loco: "#cf4a3a", wagon: "#a5aebb", twin: "#2b3242", win: "#7f9cc2",
        "t-crown": "#55a65c", "t-hi": "#79c477", "t-pine": "#327f4e", water1: "#62c3ff", water2: "#2f86de",
        "au-wall": "#f3e4c8", "au-col": "#fffaf0", "au-ent": "#e6d2ad", "au-ped": "#efdcbb", "au-roof": "#8b2f3c", "au-roof2": "#6e2430",
        "au-sign": "#232634", "au-carpet": "#c62839", "au-door": "#3a2a1c",
    };
    const SPAL = { shimmer: "#e4f5ff", sleeper: "#6e5640", rail: "#d0d5dd", lane: "#f3efdf", railing: "#e1e5ea",
        zebra: "#f3efdf", "au-post": "#d9b24a", fence: "#fbf6ea", "gdoor-ln": "#7b8595", "t-trunk": "#7c5b3b", "t-frond": "#3f9a4a", "lamp-pole": "#4c525e",
        "canopy-pole": "#3d4552", antenna: "#d9dde3", "tv-mast": "#eef1f4", "tv-leg": "#cdd2d9", edge: "#c9ecab", path: "#eadfc2" };
    // зима: белая земля и крыши, лёд на реке, снег на ёлках (новогоднее оформление)
    const WIN = !!(window.NewYear && NewYear.on);
    if (WIN) {
        Object.assign(PAL, { ground: "#eef4fd", park: "#dfe9f9", yard: "#f6f9ff", lot: "#e3eaf5", plaza: "#ecf0f8", bank: "#ffffff", ballast: "#c9d0dc", road: "#737c90", bridge: "#a9b2c2",
            "plate-l": "#8f8fa6", "plate-r": "#6f7090", water1: "#b9e4fb", water2: "#7fbde8", "t-crown": "#d9e5f6", "t-hi": "#ffffff", "t-pine": "#2c7a57",
            "roof-b": "#e3ebf8", "roof-f": "#f8fbff", "st-roof": "#eef4ff", "st-cap": "#f4f8ff", "au-roof": "#f4f8ff", "au-roof2": "#dbe6f7", canopy: "#dfeaf8", platform: "#e6ecf6" });
        Object.assign(SPAL, { edge: "#ffffff", path: "#c9d6ea", shimmer: "#ffffff", lane: "#dfe5f0", zebra: "#eef2f9", "t-frond": "#5fae74" });
    }
    const SH = [1, 0.86, 0.71];
    function tint(hex, shade = 0) {
        if (!hex || hex[0] !== "#") return hex;
        let r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
        const k = SH[shade] ?? 1;
        r *= k; g *= k; b *= k;
        if (MODE === "dusk") { r = r * 0.8 + 24; g = g * 0.64 + 10; b = b * 0.66 + 30; }
        else if (MODE === "night") { r = r * 0.27 + 10; g = g * 0.31 + 15; b = b * 0.44 + 38; }
        return "#" + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
    }
    const C = (key, shade = 0) => tint(PAL[key], shade);
    const P = (x, y, h = 0) => [(x - y) * TW / 2, (x + y) * TH / 2 - h * HU];
    const f = v => Math.round(v * 10) / 10;
    const pts = a => a.map(p => f(p[0]) + "," + f(p[1])).join(" ");
    const poly = (a, cls, extra = "", shade = 0) => {
        const k = cls.split(" ")[0];
        return `<polygon class="${cls}" points="${pts(a)}"${PAL[k] ? ` fill="${C(k, shade)}"` : ""} ${extra}/>`;
    };
    const quad = (x0, y0, x1, y1, h = 0) => [P(x0, y0, h), P(x1, y0, h), P(x1, y1, h), P(x0, y1, h)];
    const line = (a, b, cls) => {
        const k = cls.split(" ")[0];
        return `<line class="${cls}" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}"${SPAL[k] ? ` stroke="${tint(SPAL[k])}"` : ""}/>`;
    };
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    function rng(seed) { let s = 7; for (const ch of seed) s = (s * 31 + ch.charCodeAt(0)) >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

    // ---------- план квартала (клетки 0..14) ----------
    const ROADS = [[6.5, -0.4, 7.5, 14.4, "v", 7], [-0.4, 3.5, 14.4, 4.5, "h", 4], [-0.4, 9.5, 14.4, 10.5, "h", 10], [11, 4.5, 12, 9.5, "v", 11.5]];
    const riverY = (x, side) => 7 + 0.38 * Math.sin(0.85 * x + 0.4) + side * 0.62;
    const PLACES = {
        home: { box: [1.2, 1.4, 3.0, 3.2], top: 2.6, door: [2.1, 3.25], node: [2.1, 4] },
        garage: { box: [4.0, 2.4, 6.3, 3.3], top: 1.2, door: [5.3, 3.4], node: [5.3, 4] },
        workshop: { box: [8.3, 1.0, 11.0, 3.3], top: 2.2, door: [9.65, 3.35], node: [9.65, 4] },
        station: { box: [8.0, 11.0, 11.2, 12.15], top: 3.3, door: [9.6, 10.95], node: [9.6, 10] },
        auction: { box: [7.9, 8.15, 10.8, 9.3], top: 2.95, door: [9.0, 9.42], node: [9.0, 10] },
    };
    // аукцион есть только в трёх городах — там вместо обычного дома стоит его здание
    const AUCTION_CITIES = ["Москва", "Санкт-Петербург", "Сочи"];
    const NODES = { H: [2.1, 4], G: [5.3, 4], AB: [7, 4], W: [9.65, 4], BD: [11.5, 4], AC: [7, 10], AU: [9.0, 10], S: [9.6, 10], CD: [11.5, 10] };
    const EDGES = [["H", "G"], ["G", "AB"], ["AB", "W"], ["W", "BD"], ["AB", "AC"], ["AC", "AU"], ["AU", "S"], ["S", "CD"], ["BD", "CD"]];
    const PLACE_NODE = { home: "H", garage: "G", workshop: "W", station: "S", auction: "AU" };
    const FILL = [
        [0.4, 5.0, 2.2, 6.0, 1.3], [3.2, 5.0, 6.1, 5.9, 2.3], [7.9, 4.9, 9.4, 6.0, 3.4], [9.8, 4.9, 10.8, 6.0, 2.6],
        [0.5, 8.1, 2.6, 9.3, 1.7], [3.4, 8.2, 6.2, 9.3, 2.9], [7.9, 8.2, 10.8, 9.3, 2.0], [12.3, 8.1, 13.7, 9.3, 3.8],
        [12.3, 1.0, 13.7, 3.2, 2.5], [3.5, 10.9, 6.3, 12.0, 1.2], [12.3, 10.8, 13.7, 12.2, 1.9], [4.2, 0.5, 6.3, 1.7, 1.0],
        [0.4, 12.9, 6.3, 12.3, 0],
    ].filter(b => b[4] > 0);

    // Где продавцы ждут покупателя: у тротуара перед домами (машина продавца — car, сам он — pin).
    const SPOTS = [
        { car: [2.3, 9.68], roadY: 10, pin: [2.05, 9.36], street: "ул. Садовая, 14" },
        { car: [4.0, 9.68], roadY: 10, pin: [3.75, 9.36], street: "ул. Победы, 40" },
        { car: [13.9, 3.68], roadY: 4, pin: [13.65, 3.36], street: "ул. Ленина, 8" },
        { car: [0.95, 10.32], roadY: 10, pin: [0.75, 10.68], street: "Набережная, 17" },
        { car: [3.2, 9.68], roadY: 10, pin: [2.95, 9.36], street: "ул. Гагарина, 3" },
    ];
    const roadYOf = id => id === "station" || id === "auction" ? 10 : 4;
    // Дороги — две улицы (y=4 и y=10) и две поперечные (x=7 и x=11.5, по мостам).
    function roadPath(p, q) {
        if (Math.abs(p[1] - q[1]) < 0.01) return [p, q];
        const cost = c => Math.abs(p[0] - c) + Math.abs(q[0] - c);
        const cx = cost(7) <= cost(11.5) ? 7 : 11.5;
        return [p, [cx, p[1]], [cx, q[1]], q];
    }

    function route(from, to) {
        const a = PLACE_NODE[from], b = PLACE_NODE[to];
        if (!a || !b) return null;
        const dist = (p, q) => Math.hypot(NODES[p][0] - NODES[q][0], NODES[p][1] - NODES[q][1]);
        const D = {}, prev = {}, Q = new Set(Object.keys(NODES));
        Object.keys(NODES).forEach(k => D[k] = Infinity); D[a] = 0;
        while (Q.size) {
            let u = null; Q.forEach(k => { if (u === null || D[k] < D[u]) u = k; });
            Q.delete(u);
            EDGES.forEach(([p, q]) => {
                const v = p === u ? q : q === u ? p : null;
                if (v && Q.has(v) && D[u] + dist(u, v) < D[v]) { D[v] = D[u] + dist(u, v); prev[v] = u; }
            });
        }
        const path = []; let k = b;
        while (k) { path.unshift(NODES[k]); k = prev[k]; }
        return [PLACES[from].door, ...path, PLACES[to].door];
    }

    // ---------- примитивы ----------
    function prism(x0, y0, x1, y1, h, cls = "", z = 0) {
        return poly([P(x0, y1, z), P(x1, y1, z), P(x1, y1, h), P(x0, y1, h)], `${cls} f-l`, "", 1) +
               poly([P(x1, y0, z), P(x1, y1, z), P(x1, y1, h), P(x1, y0, h)], `${cls} f-r`, "", 2) +
               (WIN && !z && x1 - x0 > .25 && !/loco|wagon|glass|skylight/.test(cls) || WIN && /home|garage-box|ws-wall|tone|roofbox|au-ent/.test(cls) && x1 - x0 > .25
                   ? `<polygon class="ny-roof" points="${pts(quad(x0, y0, x1, y1, h + 0.05))}" fill="${tint("#f8fbff")}" stroke="${tint("#dfe9f8")}" stroke-width="3.4" stroke-linejoin="round"/>`
                   : poly(quad(x0, y0, x1, y1, h), `${cls} f-t`));
    }
    function windows(x0, y0, x1, y1, h, R, litK, z = 0) {
        let s = "";
        const floors = Math.max(1, Math.floor((h - z) / 0.62));
        const faces = [["l", x1 - x0], ["r", y1 - y0]];
        for (const [side, len] of faces) {
            const cols = Math.max(1, Math.floor(len / 0.42));
            for (let i = 0; i < floors; i++) for (let j = 0; j < cols; j++) {
                const u0 = (j + 0.22) / cols, u1 = (j + 0.78) / cols;
                const v0 = z + (i + 0.28) / floors * (h - z), v1 = z + (i + 0.72) / floors * (h - z);
                const q = side === "l"
                    ? [P(x0 + u0 * (x1 - x0), y1, v0), P(x0 + u1 * (x1 - x0), y1, v0), P(x0 + u1 * (x1 - x0), y1, v1), P(x0 + u0 * (x1 - x0), y1, v1)]
                    : [P(x1, y0 + u0 * (y1 - y0), v0), P(x1, y0 + u1 * (y1 - y0), v0), P(x1, y0 + u1 * (y1 - y0), v1), P(x1, y0 + u0 * (y1 - y0), v1)];
                const r = R();
                const cls = r < litK ? (r < litK * 0.18 ? "win on tw" : "win on") : "win";
                s += poly(q, cls, r < litK * 0.18 ? `style="animation-delay:${(R() * 9).toFixed(1)}s"` : "", side === "l" ? 0 : 1);
            }
        }
        return s;
    }
    function tree(x, y, R, kind) {
        const base = P(x, y, 0), top = P(x, y, 0.55);
        let s = `<g class="tree" style="animation-delay:${(R() * 3).toFixed(2)}s">`;
        s += `<ellipse class="t-sh" cx="${f(base[0] + 6)}" cy="${f(base[1] + 2)}" rx="9" ry="4" fill="#000" fill-opacity=".16"/>`;
        s += line(base, top, "t-trunk");
        if (kind === "palm") {
            const c = P(x, y, 1.15);
            s += line(base, c, "t-trunk palm");
            for (let a = 0; a < 5; a++) {
                const ang = a / 5 * Math.PI * 2 + R();
                s += `<path class="t-frond" d="M${f(c[0])},${f(c[1])} q${f(Math.cos(ang) * 9)},${f(Math.sin(ang) * 4 - 6)} ${f(Math.cos(ang) * 17)},${f(Math.sin(ang) * 6 + 3)}"/>`;
            }
        } else if (kind === "pine") {
            const t = P(x, y, 1.5);
            s += `<polygon class="t-pine" points="${f(t[0])},${f(t[1])} ${f(top[0] - 9)},${f(top[1] + 2)} ${f(top[0] + 9)},${f(top[1] + 2)}" fill="${C("t-pine")}"/>`;
            s += `<polygon points="${f(t[0])},${f(t[1])} ${f(top[0] + 9)},${f(top[1] + 2)} ${f(top[0] + 1)},${f(top[1] + 2)}" fill="${C("t-pine", 2)}"/>`;
            if (WIN) s += `<path d="M${f(t[0])},${f(t[1])} l-5.2,13 q2.4,-2.6 4.2,0 q2,-3 4.4,0.4 q1.4,-1.8 1.8,-.2z" fill="${tint("#ffffff")}"/><path d="M${f(top[0] - 9)},${f(top[1] + 2)} l3,-7 q2.6,3 5,1.2 q3,2.4 6,-1.2 l4,7 q-9,3 -18,0z" fill="${tint("#e9f1ff")}" opacity=".9"/>`;
        } else {
            const c = P(x, y, 0.95);
            s += `<circle class="t-crown" cx="${f(c[0])}" cy="${f(c[1])}" r="${(8 + R() * 3).toFixed(1)}" fill="${C("t-crown")}"/>`;
            s += `<circle class="t-hi" cx="${f(c[0] - 3)}" cy="${f(c[1] - 3)}" r="4" fill="${C("t-hi")}"/>`;
        }
        return s + "</g>";
    }
    function lamp(x, y) {
        const b = P(x, y, 0), t = P(x, y, 0.95);
        return line(b, t, "lamp-pole") + `<circle class="lamp-glow" cx="${f(t[0])}" cy="${f(t[1])}" r="16"/><circle class="lamp-bulb" cx="${f(t[0])}" cy="${f(t[1])}" r="1.8"/>`;
    }

    // ---------- особые здания ----------
    function house(R, lit) {
        const [x0, y0, x1, y1] = PLACES.home.box, h = 1.4, ym = (y0 + y1) / 2, rh = 0.95;
        let s = `<g class="bld place-home" style="--d:0.04s">`;
        s += poly(quad(x0 - 0.5, y0 - 0.45, x1 + 0.35, y1 + 0.25), "yard");
        for (let i = 0; i <= 8; i++) { const xx = x0 - 0.5 + i * (x1 - x0 + 0.85) / 8; s += line(P(xx, y1 + 0.25, 0), P(xx, y1 + 0.25, 0.25), "fence"); }
        s += line(P(x0 - 0.5, y1 + 0.25, 0.2), P(x1 + 0.35, y1 + 0.25, 0.2), "fence");
        s += prism(x0, y0, x1, y1, h, "home-wall");
        s += windows(x0, y0, x1, y1, h, R, lit ? 0.9 : 0.25);
        s += poly([P(x0 + 0.75, y1, 0), P(x0 + 1.05, y1, 0), P(x0 + 1.05, y1, 0.85), P(x0 + 0.75, y1, 0.85)], "door");
        // двускатная крыша
        s += poly([P(x0 - 0.08, y0 - 0.1, h), P(x1 + 0.08, y0 - 0.1, h), P(x1 + 0.08, ym, h + rh), P(x0 - 0.08, ym, h + rh)], "roof-b roof");
        s += poly([P(x1 + 0.08, y0 - 0.1, h), P(x1 + 0.08, y1 + 0.1, h), P(x1 + 0.08, ym, h + rh)], "gable");
        s += poly([P(x0 - 0.08, y1 + 0.1, h), P(x1 + 0.08, y1 + 0.1, h), P(x1 + 0.08, ym, h + rh), P(x0 - 0.08, ym, h + rh)], "roof-f roof");
        s += prism(x1 - 0.55, y0 + 0.25, x1 - 0.3, y0 + 0.5, h + rh + 0.35, "chimney", h + 0.3);
        const c = P(x1 - 0.42, y0 + 0.38, h + rh + 0.4);
        s += `<g class="smoke">${[0, 1, 2].map(i => `<circle cx="${f(c[0])}" cy="${f(c[1])}" r="4" style="animation-delay:${i * 1.1}s"/>`).join("")}</g>`;
        return s + "</g>";
    }
    function garage(R, open) {
        const [x0, y0, x1, y1] = PLACES.garage.box, h = 0.85;
        let s = `<g class="bld place-garage" style="--d:0.08s">`;
        s += poly(quad(x0 - 0.2, y0 - 0.2, x1 + 0.15, y1 + 0.15), "lot");
        const n = 3, w = (x1 - x0) / n;
        for (let i = 0; i < n; i++) {
            const a = x0 + i * w + 0.03, b = a + w - 0.06;
            s += prism(a, y0, b, y1, h, "garage-box");
            const dq = (v1) => [P(a + 0.12, y1, 0), P(b - 0.12, y1, 0), P(b - 0.12, y1, v1), P(a + 0.12, y1, v1)];
            if (i === 0 && open) {
                s += poly(dq(0.66), "gdoor-in") + poly([P(a + 0.12, y1, 0.5), P(b - 0.12, y1, 0.5), P(b - 0.12, y1, 0.66), P(a + 0.12, y1, 0.66)], "gdoor");
            } else {
                s += poly(dq(0.66), "gdoor");
                for (let k = 1; k < 5; k++) s += line(P(a + 0.12, y1, k * 0.13), P(b - 0.12, y1, k * 0.13), "gdoor-ln");
            }
            s += poly([P(a + 0.12, y1, 0.74), P(b - 0.12, y1, 0.74), P(b - 0.12, y1, 0.8), P(a + 0.12, y1, 0.8)], "g-light");
        }
        return s + "</g>";
    }
    function workshop(R, lit) {
        const [x0, y0, x1, y1] = PLACES.workshop.box, h = 1.65;
        let s = `<g class="bld place-workshop" style="--d:0.12s">`;
        s += poly(quad(x0 - 0.3, y0 - 0.2, x1 + 0.3, y1 + 0.15), "lot");
        s += prism(x0, y0, x1, y1, h, "ws-wall");
        s += poly([P(x0, y1, h - 0.22), P(x1, y1, h - 0.22), P(x1, y1, h - 0.08), P(x0, y1, h - 0.08)], "ws-band");
        s += poly([P(x1, y0, h - 0.22), P(x1, y1, h - 0.22), P(x1, y1, h - 0.08), P(x1, y0, h - 0.08)], "ws-band");
        // световые фонари на крыше
        for (let i = 0; i < 3; i++) { const a = x0 + 0.3 + i * 0.85; s += prism(a, y0 + 0.3, a + 0.5, y1 - 0.3, h + 0.28, "skylight", h); }
        // большие ворота со светом внутри
        const d0 = x0 + 0.55, d1 = x0 + 1.55;
        s += poly([P(d0, y1, 0), P(d1, y1, 0), P(d1, y1, 1.15), P(d0, y1, 1.15)], "ws-door");
        s += `<g class="lift">${poly([P(d0 + 0.2, y1, 0.12), P(d1 - 0.2, y1, 0.12), P(d1 - 0.2, y1, 0.2), P(d0 + 0.2, y1, 0.2)], "lift-arm")}</g>`;
        const sp = P((d0 + d1) / 2, y1 + 0.05, 0.25);
        s += `<g class="sparks">${[...Array(7)].map((_, i) => `<circle cx="${f(sp[0])}" cy="${f(sp[1])}" r="1.4" style="--sx:${(Math.cos(i * 0.9) * 16).toFixed(1)}px;--sy:${(-8 - (i % 3) * 5).toFixed(1)}px;animation-delay:${(i * 0.13).toFixed(2)}s"/>`).join("")}</g>`;
        s += windows(d1 + 0.2, y0, x1, y1, 1.3, R, lit ? 0.7 : 0.15, 0.35);
        // вывеска-шестерёнка
        const g = P(x1 - 0.5, y0 + 0.4, h + 0.75);
        s += `<g class="gear" transform="translate(${f(g[0])},${f(g[1])})"><g class="gear-r" fill="${C("ws-band")}"><circle r="7.5"/>${[...Array(8)].map((_, i) => `<rect x="-1.6" y="-10" width="3.2" height="4" transform="rotate(${i * 45})"/>`).join("")}<circle r="2.6" fill="${C("ws-wall", 2)}"/></g></g>`;
        return s + "</g>";
    }
    function auctionHall(R, lit) {
        const [x0, y0, x1, y1] = PLACES.auction.box, h = 1.7, xm = PLACES.auction.door[0], xc = (x0 + x1) / 2;
        let s = `<g class="bld place-auction" style="--d:0.18s">`;
        s += poly(quad(x0 - 0.3, y0 - 0.2, x1 + 0.3, y1 + 0.2), "plaza lot");
        // ковровая дорожка и столбики с канатом
        s += poly(quad(xm - 0.2, y1, xm + 0.2, y1 + 0.2), "au-carpet");
        [-0.26, 0.26].forEach(dx => { s += line(P(xm + dx, y1 + 0.18, 0), P(xm + dx, y1 + 0.18, 0.22), "au-post"); });
        s += prism(x0, y0, x1, y1, h, "au-wall");
        s += windows(x0, y0, x1, y1, h, R, lit ? 0.97 : 0.3);
        s += poly([P(xm - 0.17, y1, 0), P(xm + 0.17, y1, 0), P(xm + 0.17, y1, 0.78), P(xm - 0.17, y1, 0.78)], "au-door");
        // колонны
        for (let i = 0; i < 7; i++) {
            const cx = x0 + 0.16 + i * (x1 - x0 - 0.32) / 6;
            if (Math.abs(cx - xm) < 0.24) continue;
            s += prism(cx - 0.05, y1 + 0.04, cx + 0.05, y1 + 0.14, h, "au-col");
        }
        // карниз, фронтон, двускатная крыша
        s += prism(x0 - 0.06, y0 - 0.06, x1 + 0.06, y1 + 0.18, h + 0.17, "au-ent", h);
        const rz = h + 0.17, ry = y1 + 0.18, top = rz + 0.62;
        s += poly([P(xc, ry, top), P(xc, y0 - 0.06, top), P(x0 - 0.06, y0 - 0.06, rz), P(x0 - 0.06, ry, rz)], "au-roof2");
        s += poly([P(xc, ry, top), P(x1 + 0.06, ry, rz), P(x1 + 0.06, y0 - 0.06, rz), P(xc, y0 - 0.06, top)], "au-roof");
        s += poly([P(x0 - 0.06, ry, rz), P(x1 + 0.06, ry, rz), P(xc, ry, top)], "au-ped");
        const gv = P(xc, ry, rz + 0.25);
        s += `<circle class="au-medal" cx="${f(gv[0])}" cy="${f(gv[1])}" r="4.2"/>`;
        // световое табло «АУКЦИОН» на крыше
        const bx0 = xc - 0.95, bx1 = xc + 0.95, by = y0 + 0.45, bz = top - 0.05;
        [bx0 + 0.25, bx1 - 0.25].forEach(x => { s += line(P(x, by, rz + 0.2), P(x, by, bz), "au-post"); });
        s += prism(bx0, by - 0.12, bx1, by, bz + 0.55, "au-sign", bz);
        const o = P(xc, by, bz + 0.13), k = Math.hypot(TW / 2, TH / 2);
        s += `<text class="au-txt" transform="matrix(${(TW / 2 / k).toFixed(3)},${(TH / 2 / k).toFixed(3)},0,1,${f(o[0])},${f(o[1])})" text-anchor="middle">АУКЦИОН</text>`;
        // прожекторы
        [[x0 + 0.35, -1], [x1 - 0.35, 1]].forEach(([x, d], i) => {
            const b = P(x, y0 + 0.4, rz);
            s += `<g transform="translate(${f(b[0])},${f(b[1])})"><polygon class="au-beam" style="--d:${d};animation-delay:${-i * 2.1}s" points="0,0 -16,-190 16,-190" fill="url(#auBeam)"/></g>`;
        });
        return s + "</g>";
    }
    function station(R, lit, hhmm) {
        const [x0, y0, x1, y1] = PLACES.station.box, h = 1.3;
        let s = `<g class="bld place-station" style="--d:0.16s">`;
        s += poly(quad(x0 - 0.2, y0 - 0.5, x1 + 0.2, y1 + 0.05), "lot");
        s += prism(x0, y0, x1, y1, h, "st-wall");
        s += windows(x0, y0, x1, y1, h, R, lit ? 0.8 : 0.2);
        s += poly([P(x0, y0 - 0.05, h + 0.15), P(x1, y0 - 0.05, h + 0.15), P(x1, y1 + 0.05, h + 0.15), P(x0, y1 + 0.05, h + 0.15)], "st-roof");
        // башня с часами
        const t0 = 9.25, t1 = 9.95;
        s += prism(t0, y0 + 0.05, t1, y0 + 0.75, 3.0, "st-tower", h);
        s += poly([P(t0 - 0.05, y0, 3.0), P(t1 + 0.05, y0, 3.0), P(t1 + 0.05, y0 + 0.8, 3.0), P(t0 - 0.05, y0 + 0.8, 3.0)], "st-cap");
        const tip = P((t0 + t1) / 2, y0 + 0.4, 3.8);
        s += `<polygon class="st-spire" points="${f(tip[0])},${f(tip[1])} ${pts([P(t0, y0 + 0.75, 3.0), P(t1, y0 + 0.75, 3.0)])}" fill="${C("st-spire")}"/>`;
        s += `<polygon points="${f(tip[0])},${f(tip[1])} ${pts([P(t1, y0 + 0.75, 3.0), P(t1, y0 + 0.05, 3.0)])}" fill="${C("st-spire", 2)}"/>`;
        const c = P((t0 + t1) / 2, y0 + 0.75, 2.45);
        const [hh, mm] = hhmm;
        s += `<g class="clock" transform="translate(${f(c[0])},${f(c[1])})"><ellipse rx="7" ry="7.5" fill="${MODE === "day" ? "#fffaf0" : "#ffe7a8"}"/>
              <line class="hand-h" x1="0" y1="0" x2="0" y2="-3.8" transform="rotate(${(hh % 12) * 30 + mm / 2})"/>
              <line class="hand-m" x1="0" y1="0" x2="0" y2="-5.6" transform="rotate(${mm * 6})"/></g>`;
        // перрон и навес
        s += prism(7.6, 12.3, 11.6, 12.7, 0.14, "platform");
        for (let i = 0; i < 5; i++) { const xx = 7.9 + i * 0.9; s += line(P(xx, 12.5, 0.14), P(xx, 12.5, 0.95), "canopy-pole"); }
        s += prism(7.6, 12.32, 11.6, 12.68, 1.02, "canopy", 0.95);
        // табло
        const b = P(8.4, y1, 0.95);
        s += `<rect class="board" x="${f(b[0] - 6)}" y="${f(b[1] - 3)}" width="13" height="5" rx="1" fill="#1f2630"/><rect class="board-t" x="${f(b[0] - 4.5)}" y="${f(b[1] - 1.6)}" width="10" height="1.4" fill="#ffb454"/>`;
        return s + "</g>";
    }
    function landmark(city, R) {
        const x0 = 12.35, y0 = 5.0, x1 = 13.2, y1 = 5.85;
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        let s = `<g class="bld landmark" style="--d:0.20s">`;
        s += poly(quad(x0 - 0.3, y0 - 0.3, x1 + 0.3, y1 + 0.15), "plaza lot");
        if (city === "Москва") {
            s += prism(x0, y0, x1, y1, 2.6, "kreml");
            s += prism(x0 + 0.15, y0 + 0.15, x1 - 0.15, y1 - 0.15, 3.6, "kreml", 2.6);
            const t = P(cx, cy, 5.2), a = P(x0 + 0.15, y1 - 0.15, 3.6), b = P(x1 - 0.15, y1 - 0.15, 3.6), c2 = P(x1 - 0.15, y0 + 0.15, 3.6);
            s += `<polygon class="kreml-roof" points="${pts([t, a, b])}" fill="${C("kreml-roof")}"/><polygon class="kreml-roof2" points="${pts([t, b, c2])}" fill="${C("kreml-roof2")}"/>`;
            s += `<text class="kstar" x="${f(t[0])}" y="${f(t[1] + 2)}">★</text>`;
        } else if (city === "Санкт-Петербург" || city === "Казань") {
            s += prism(x0, y0, x1, y1, 2.2, city === "Казань" ? "mosque" : "admir");
            const t = P(cx, cy, city === "Казань" ? 5.0 : 5.6);
            s += prism(cx - 0.17, cy - 0.17, cx + 0.17, cy + 0.17, 3.4, city === "Казань" ? "mosque" : "admir", 2.2);
            const k1 = city === "Казань" ? "mina-top" : "spire-gold", k2 = city === "Казань" ? "mina-top2" : "spire-gold2";
            s += `<polygon points="${pts([t, P(cx - 0.17, cy + 0.17, 3.4), P(cx + 0.17, cy + 0.17, 3.4)])}" fill="${C(k1)}"/>`;
            s += `<polygon points="${pts([t, P(cx + 0.17, cy + 0.17, 3.4), P(cx + 0.17, cy - 0.17, 3.4)])}" fill="${C(k2)}"/>`;
        } else if (city === "Екатеринбург" || city === "Нижний Новгород") {
            s += prism(x0, y0, x1, y1, 5.2, "glass");
            s += windows(x0, y0, x1, y1, 5.2, R, 0.5);
            const t = P(cx, cy, 6.1);
            s += line(P(cx, cy, 5.2), t, "antenna") + `<circle class="beacon" cx="${f(t[0])}" cy="${f(t[1])}" r="2.4"/>`;
        } else {
            // телебашня
            s += line(P(cx, cy, 0), P(cx, cy, 4.6), "tv-mast");
            const b1 = P(cx, cy, 3.6);
            s += `<ellipse class="tv-ball" cx="${f(b1[0])}" cy="${f(b1[1])}" rx="8" ry="6.5" fill="${C("tv-ball")}"/>`;
            const t = P(cx, cy, 5.6);
            s += line(P(cx, cy, 4.6), t, "antenna") + `<circle class="beacon" cx="${f(t[0])}" cy="${f(t[1])}" r="2.4"/>`;
            [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].forEach(([a, b]) => { s += line(P(a, b, 0), P(cx, cy, 2.6), "tv-leg"); });
        }
        return s + "</g>";
    }

    // ---------- вся сцена ----------
    function scene(o) {
        const R = rng(o.city || "x");
        const mode = o.mode;
        const lit = mode !== "day";
        const south = ["Сочи", "Краснодар"].includes(o.city);
        let s = "";
        // плита-остров и его тень
        const E = [-0.6, 14.6];
        const sh = P(7, 7, -0.9);
        s += `<ellipse cx="${f(sh[0])}" cy="${f(sh[1] + 150)}" rx="560" ry="150" fill="url(#icShadow)"/>`;
        s += poly([P(E[0], E[1], 0), P(E[1], E[1], 0), P(E[1], E[1], -0.9), P(E[0], E[1], -0.9)], "plate-l");
        s += poly([P(E[1], E[0], 0), P(E[1], E[1], 0), P(E[1], E[1], -0.9), P(E[1], E[0], -0.9)], "plate-r");
        s += poly(quad(E[0], E[0], E[1], E[1]), "ground");
        // кромка травы и пятна-полянки
        s += line(P(E[0], E[1]), P(E[1], E[1]), "edge") + line(P(E[1], E[0]), P(E[1], E[1]), "edge");
        for (let i = 0; i < 26; i++) {
            const x = E[0] + 0.4 + R() * 14.2, y = E[0] + 0.4 + R() * 14.2, c = P(x, y);
            s += `<ellipse cx="${f(c[0])}" cy="${f(c[1])}" rx="${(10 + R() * 18).toFixed(0)}" ry="${(5 + R() * 8).toFixed(0)}" fill="${C(R() < 0.5 ? "park" : "yard")}" opacity=".35"/>`;
        }
        // река
        const top = [], bot = [];
        for (let x = E[0]; x <= E[1] + 0.01; x += 0.35) { top.push(P(x, riverY(x, -1))); bot.push(P(x, riverY(x, 1))); }
        s += `<polygon class="bank"${WIN ? ` fill="${C("bank")}"` : ""} points="${pts([...top.map(p => [p[0], p[1] - 2]), ...bot.slice().reverse().map(p => [p[0], p[1] + 3])])}"/>`;
        s += `<polygon class="water" points="${pts([...top, ...bot.slice().reverse()])}" fill="url(#icWater)"/>`;
        for (let i = 0; i < 9; i++) { const x = 0.5 + i * 1.5 + R(); const a = P(x, riverY(x, 0) - 0.2), b = P(x + 0.7, riverY(x + 0.7, 0) - 0.2); s += line(a, b, "shimmer").replace("/>", ` style="animation-delay:${(R() * 3).toFixed(1)}s"/>`); }
        // железная дорога
        s += poly(quad(E[0], 12.78, E[1], 13.42), "ballast");
        for (let x = E[0]; x < E[1]; x += 0.32) s += line(P(x, 12.85), P(x, 13.35), "sleeper");
        s += line(P(E[0], 12.97), P(E[1], 12.97), "rail") + line(P(E[0], 13.23), P(E[1], 13.23), "rail");
        // дороги
        ROADS.forEach(([x0, y0, x1, y1, dir, c]) => {
            s += poly(quad(x0, y0, x1, y1), "road");
            s += dir === "v" ? line(P(c, y0), P(c, y1), "lane") : line(P(x0, c), P(x1, c), "lane");
        });
        // мосты
        [[7, "v"], [11.5, "v"]].forEach(([c]) => {
            const ya = riverY(c, -1) - 0.15, yb = riverY(c, 1) + 0.15;
            s += poly(quad(c - 0.55, ya, c + 0.55, yb), "bridge");
            s += line(P(c - 0.55, ya, 0.18), P(c - 0.55, yb, 0.18), "railing") + line(P(c + 0.55, ya, 0.18), P(c + 0.55, yb, 0.18), "railing");
            s += line(P(c, ya), P(c, yb), "lane");
        });
        // зебры
        [[7, 4], [7, 10], [11.5, 4], [11.5, 10]].forEach(([x, y]) => {
            for (let i = -2; i <= 2; i++) s += line(P(x + i * 0.16, y - 0.62), P(x + i * 0.16, y - 0.52), "zebra");
        });
        // парк с дорожкой и клумбой
        s += poly(quad(0.4, 10.9, 2.7, 12.3), "park");
        s += line(P(0.4, 11.6), P(2.7, 11.6), "path") ;
        const fl = P(1.55, 11.6);
        s += `<ellipse cx="${f(fl[0])}" cy="${f(fl[1])}" rx="9" ry="4.5" fill="${C("bank")}"/>${[0, 1, 2, 3, 4].map(i => `<circle cx="${f(fl[0] - 6 + i * 3)}" cy="${f(fl[1] - 1 + (i % 2) * 2)}" r="1.6" fill="${["#ff6b8a", "#ffd166", "#ff9f32", "#c77dff", "#ff6b8a"][i]}"/>`).join("")}`;
        // фонари
        const lamps = [[6.35, 1.5], [6.35, 6], [6.35, 11.6], [2, 3.35], [9, 4.65], [13, 3.35], [3, 10.65], [9.2, 9.35], [13, 10.65], [12.15, 7.5]];
        let lampsSvg = lamps.map(([x, y]) => lamp(x, y)).join("");
        // объекты по глубине
        const objs = [];
        const hasAuc = AUCTION_CITIES.includes(o.city);
        FILL.forEach(([x0, y0, x1, y1, h], i) => {
            if (hasAuc && x0 === 7.9 && y0 === 8.2) return;   // на этом месте — аукцион
            objs.push([x1 + y1, `<g class="bld" style="--d:${((x1 + y1) * 0.012).toFixed(2)}s">${poly(quad(x0 - 0.15, y0 - 0.15, x1 + 0.15, y1 + 0.15), "lot")}${prism(x0, y0, x1, y1, h, `tone${i % 3}`)}${windows(x0, y0, x1, y1, h, R, lit ? 0.55 : 0.12)}${h > 2 && R() < 0.6 ? prism(x0 + 0.2, y0 + 0.2, x0 + 0.55, y0 + 0.5, h + 0.25, "roofbox", h) : ""}</g>`]);
        });
        objs.push([PLACES.home.box[2] + PLACES.home.box[3], house(R, lit)]);
        objs.push([PLACES.garage.box[2] + PLACES.garage.box[3], garage(R, o.place === "garage")]);
        objs.push([PLACES.workshop.box[2] + PLACES.workshop.box[3], workshop(R, lit)]);
        objs.push([PLACES.station.box[2] + PLACES.station.box[3], station(R, lit, o.hhmm)]);
        if (hasAuc) objs.push([PLACES.auction.box[2] + PLACES.auction.box[3], auctionHall(R, lit)]);
        objs.push([13.2 + 5.85, landmark(o.city, R)]);
        const trees = [...(WIN ? [[0.6, 11.0], [2.55, 11.05]] : [[0.8, 11.2], [1.6, 11.5], [2.3, 11.1], [1.0, 12.0], [2.1, 11.9]]), [0.45, 3.2], [3.4, 0.7], [6.0, 7.9], [6.0, 6.0], [13.6, 7.9], [12.2, 12.55], [3.6, 6.2], [10.6, 6.25], [3.0, 7.85], [13.9, 3.35], [4.8, 12.5], [6.0, 12.5]];
        trees.forEach(([x, y]) => objs.push([x + y, tree(x, y, R, south ? (R() < 0.7 ? "palm" : "round") : (R() < (WIN ? 0.75 : 0.4) ? "pine" : "round"))]));
        if (WIN) { const c = P(1.55, 11.6); objs.push([1.55 + 11.75, NewYear.cityTree(f(c[0]), f(c[1]), .62)]); }   // главная ёлка города — в парке
        objs.sort((a, b) => a[0] - b[0]);
        s += `<g class="lamps">${lampsSvg}</g>`;
        s += `<g class="traffic"></g>`;
        s += `<g class="ic-route-g"><polyline class="ic-route-bg" points=""/><polyline class="ic-route" points=""/></g>`;
        s += objs.map(o2 => o2[1]).join("");
        s += `<g class="train"></g>`;
        return s;
    }

    // поезд: вагоны рисуем у x=0 и двигаем вдоль путей
    function trainSvg() {
        let s = "";
        for (let i = 0; i < 4; i++) {
            const a = -i * 1.05, b = a + 0.95;
            s += prism(a, 12.9, b, 13.3, 0.5, i === 0 ? "loco" : "wagon", 0.06);
            for (let k = 0; k < 4; k++) { const u = a + 0.12 + k * 0.2; s += poly([P(u, 13.3, 0.28), P(u + 0.12, 13.3, 0.28), P(u + 0.12, 13.3, 0.4), P(u, 13.3, 0.4)], "twin"); }
        }
        const hl = P(0.97, 13.1, 0.3);
        return s + `<circle class="hl-glow" cx="${f(hl[0])}" cy="${f(hl[1])}" r="12"/>`;
    }

    function carSvg(color) {
        return `<g class="car"><rect x="-8" y="-3.6" width="16" height="7.2" rx="2.4" fill="${color}"/><rect x="-2.5" y="-3" width="6" height="6" rx="1.4" class="car-glass"/>
            <circle class="hl" cx="8.2" cy="-2.2" r="1.3"/><circle class="hl" cx="8.2" cy="2.2" r="1.3"/><circle class="tl" cx="-8" cy="-2.2" r="1.1"/><circle class="tl" cx="-8" cy="2.2" r="1.1"/>
            <ellipse class="hl-beam" cx="18" cy="0" rx="12" ry="5"/></g>`;
    }

    function taxiSvg() {
        return carSvg(tint("#f5c518")).replace('class="car-glass"/>', 'class="car-glass"/><rect x="-0.9" y="-2.2" width="1.8" height="4.4" rx=".5" fill="#1b1f27"/><rect x="-0.9" y="-2.2" width=".9" height="1.1" fill="#fff"/><rect x="0" y="-1.1" width=".9" height="1.1" fill="#fff"/><rect x="-0.9" y="0" width=".9" height="1.1" fill="#fff"/><rect x="0" y="1.1" width=".9" height="1.1" fill="#fff"/>');
    }
    function busSvg() {
        return `<g class="car bus"><rect x="-14" y="-4.2" width="28" height="8.4" rx="2.2" fill="${tint("#e8742a")}"/><rect x="-12.5" y="-3" width="24" height="6" rx="1.4" fill="${tint("#f6f1e7")}"/>
            <rect x="-9" y="-1.4" width="4" height="2.8" rx=".6" fill="${tint("#9aa6b8")}"/><rect x="1" y="-1.4" width="4" height="2.8" rx=".6" fill="${tint("#9aa6b8")}"/>
            <circle class="hl" cx="14.2" cy="-2.6" r="1.3"/><circle class="hl" cx="14.2" cy="2.6" r="1.3"/><circle class="tl" cx="-14" cy="-2.6" r="1.1"/><circle class="tl" cx="-14" cy="2.6" r="1.1"/>
            <ellipse class="hl-beam" cx="24" cy="0" rx="12" ry="5"/></g>`;
    }
    function walkerSvg(color) {
        return `<g class="walker"><ellipse rx="5" ry="2" fill="#000" fill-opacity=".25"/><g class="w-body">
            <line class="w-leg l" x1="-1" y1="-5" x2="-1.6" y2="0" stroke="#2b3242" stroke-width="1.9" stroke-linecap="round"/>
            <line class="w-leg r" x1="1" y1="-5" x2="1.6" y2="0" stroke="#2b3242" stroke-width="1.9" stroke-linecap="round"/>
            <rect x="-2.6" y="-11.5" width="5.2" height="7.2" rx="2.2" fill="${color}"/>
            <circle cy="-14" r="2.6" fill="#f1c7a3"/><path d="M-2.6,-14.6 a2.6,2.6 0 0 1 5.2,0 z" fill="#3b2a20"/></g></g>`;
    }

    // ---------- монтирование ----------
    let cur = null;
    function mount(box, o) {
        if (cur) cur.destroy();
        const gd = window.gameNowDate ? new Date(gameNowDate().getTime() + 3 * 3600e3) : new Date();
        const hh = gd.getUTCHours(), mm = gd.getUTCMinutes();
        o.mode = o.mode || (hh >= 21 || hh < 5 ? "night" : (hh >= 18 || hh < 7) ? "dusk" : "day");
        o.hhmm = [hh, mm];
        MODE = o.mode;
        const SKY = { day: WIN ? ["#8fbcee", "#eef5ff"] : ["#7cc4ff", "#d4ecff"], dusk: ["#4b3d7a", "#ff9a6b"], night: ["#060b1a", "#1b2747"] }[MODE];
        const minX = P(-0.6, 14.6)[0] - 30, maxX = P(14.6, -0.6)[0] + 30, minY = P(-0.6, -0.6, 6)[1] - 20, maxY = P(14.6, 14.6, -0.9)[1] + 30;
        const W = maxX - minX, H = maxY - minY;
        if (o.cinematic) { o.places = []; o.intro = false; o.place = null; }
        box.className = `ic ic-${o.mode}${o.intro === false ? " ic-still" : ""}${o.cinematic ? " ic-cine" : ""}`;
        const SR = rng("sky" + (o.city || ""));
        const clouds = MODE === "night"
            ? [...Array(46)].map(() => `<circle class="star" cx="${(SR() * 100).toFixed(1)}%" cy="${(SR() * 70).toFixed(1)}%" r="${(0.6 + SR() * 1.1).toFixed(1)}" style="animation-delay:${(SR() * 4).toFixed(1)}s"/>`).join("")
            : [0, 1, 2, 3].map(i => `<g class="cloud" style="animation-duration:${70 + i * 23}s;animation-delay:-${(SR() * 80).toFixed(0)}s"><g transform="translate(0,${(8 + i * 17 + SR() * 6).toFixed(0)})">
                ${[[0, 0, 26, 11], [18, -6, 20, 12], [36, 0, 24, 10], [16, 5, 30, 9]].map(([x, y, rx, ry]) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"/>`).join("")}</g></g>`).join("");
        box.innerHTML = `<svg class="ic-svg" xmlns="http://www.w3.org/2000/svg"><defs>
                <linearGradient id="icSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${SKY[0]}"/><stop offset="1" stop-color="${SKY[1]}"/></linearGradient>
                <radialGradient id="icGlow"><stop offset="0" stop-color="#ffd27a" stop-opacity=".6"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>
                <radialGradient id="icBeam"><stop offset="0" stop-color="#fff3c4" stop-opacity=".55"/><stop offset="1" stop-color="#fff3c4" stop-opacity="0"/></radialGradient>
                <radialGradient id="icShadow"><stop offset="0" stop-color="#000" stop-opacity="${MODE === "day" ? ".22" : ".4"}"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
                <linearGradient id="auBeam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff2c2" stop-opacity=".7"/><stop offset="1" stop-color="#fff2c2" stop-opacity="0"/></linearGradient>
                <linearGradient id="icWater" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C("water1")}"/><stop offset="1" stop-color="${C("water2")}"/></linearGradient>
            ${WIN ? NewYear.cityDefs : ""}</defs><rect class="ic-sky" width="100%" height="100%" fill="url(#icSky)"/><g class="ic-clouds">${clouds}</g>
            <g class="ic-vp"><g transform="translate(${f(-minX)},${f(-minY)})"><g class="ic-world">${scene(o)}</g></g></g></svg>
            <div class="ic-over"></div><div class="rm-ctrl"><button data-z="in">+</button><button data-z="out">−</button><button data-z="me">⌖</button></div>
            <div class="ic-time">${o.mode === "night" ? "🌙" : o.mode === "dusk" ? "🌆" : "☀️"} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}</div>`;
        const vp = box.querySelector(".ic-vp"), over = box.querySelector(".ic-over"), world = box.querySelector(".ic-world");
        const toMap = (x, y, h = 0) => { const p = P(x, y, h); return [p[0] - minX, p[1] - minY]; };

        // метки мест
        const pins = (o.places || []).map((pl, i) => {
            const d = PLACES[pl.id]; if (!d) return null;
            const [x0, y0, x1, y1] = d.box;
            const el = document.createElement("div");
            el.className = `ic-pin pin-${pl.id}${pl.id === o.place && !(o.travel && o.travel.kind === "move") ? " here" : ""}`;
            el.style.setProperty("--pd", `${o.intro === false ? 0 : 0.15 + i * 0.06}s`);
            el.innerHTML = `<span class="ic-bub"><i>${pl.icon}</i><b>${esc(pl.title)}</b>${pl.tag ? `<em>${esc(pl.tag)}</em>` : ""}</span><span class="ic-stem"></span>`;
            over.appendChild(el);
            return { id: pl.id, el, bub: el.querySelector(".ic-bub"), at: toMap((x0 + x1) / 2, (y0 + y1) / 2, d.top + 0.3) };
        }).filter(Boolean);
        // кольцо «ты здесь»
        if (PLACES[o.place]) {
            const dd = PLACES[o.place].door, c = P(dd[0], dd[1] + 0.25);
            world.insertAdjacentHTML("beforeend", `<g class="me-ring"><ellipse cx="${f(c[0])}" cy="${f(c[1])}" rx="20" ry="10"/><ellipse class="r2" cx="${f(c[0])}" cy="${f(c[1])}" rx="20" ry="10"/></g>`);
        }
        // человечек у дверей того места, где ты сейчас
        let me = null;
        if (PLACES[o.place] && !(o.travel && o.travel.kind === "move")) {
            const dd = PLACES[o.place].door;
            me = { el: document.createElement("div"), at: toMap(dd[0] + 0.25, dd[1] + 0.3) };
            me.el.className = "ic-meav";
            me.el.innerHTML = `<span>🧍</span>`;
            over.appendChild(me.el);
        }
        const veh = document.createElement("div");
        veh.className = "ic-veh hidden";
        over.appendChild(veh);

        // машины
        const traffic = world.querySelector(".traffic");
        const LANES = [["x", 4.2, 1], ["x", 3.8, -1], ["x", 10.2, 1], ["x", 9.8, -1], ["y", 7.2, 1], ["y", 6.8, -1], ["y", 11.7, 1]];
        const COLORS = ["#e8eef7", "#c43a31", "#2f5fb3", "#f0b429", "#1f2329", "#8a96a8", "#2e7d4f", "#e8742a"];
        const R = rng((o.city || "") + "cars");
        const cars = [];
        LANES.forEach((ln, li) => {
            const n = ln[1] === 11.7 ? 1 : 2;
            for (let i = 0; i < n; i++) {
                const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
                g.innerHTML = carSvg(tint(COLORS[Math.floor(R() * COLORS.length)]));
                traffic.appendChild(g);
                const span = ln[1] === 11.7 ? [4.4, 9.6] : [-0.6, 14.6];
                cars.push({ g, ln, span, pos: span[0] + R() * (span[1] - span[0]), v: 0.9 + R() * 0.9, wait: 0 });
            }
        });
        const angX = Math.atan2(TH / 2, TW / 2) * 180 / Math.PI, angY = Math.atan2(TH / 2, -TW / 2) * 180 / Math.PI;
        function placeCar(c) {
            const [ax, val, dir] = c.ln;
            const p = ax === "x" ? P(c.pos, val) : P(val, c.pos);
            const ang = ax === "x" ? (dir > 0 ? angX : angX + 180) : (dir > 0 ? angY : angY + 180);
            c.g.setAttribute("transform", `translate(${f(p[0])},${f(p[1] - 3)}) rotate(${f(ang)}) scale(1,0.62)`);
        }
        // поезд
        const trainG = world.querySelector(".train");
        trainG.innerHTML = trainSvg();
        let trainX = -9, trainWait = 2 + R() * 4;

        // маршрут при поездке по городу
        const routeBg = world.querySelector(".ic-route-bg"), routeLn = world.querySelector(".ic-route");
        let rpts = null, rlen = 0;
        function setTrip(tr) {
            o.travel = tr;
            rpts = null;
            if (!tr || tr.kind !== "move") { routeBg.setAttribute("points", ""); routeLn.setAttribute("points", ""); veh.classList.add("hidden"); return; }
            const r = route(tr.from_place, tr.to_place);
            if (!r) return;
            rpts = r.map(p => P(p[0], p[1]));
            rlen = 0; for (let i = 1; i < rpts.length; i++) rlen += Math.hypot(rpts[i][0] - rpts[i - 1][0], rpts[i][1] - rpts[i - 1][1]);
            const ps = rpts.map(p => f(p[0]) + "," + f(p[1])).join(" ");
            routeBg.setAttribute("points", ps); routeLn.setAttribute("points", ps);
            veh.classList.remove("hidden");
            veh.innerHTML = `<span>${{ bus: "🚌", taxi: "🚕", car: "🚗", walk: "🚶" }[tr.mode] || "🧭"}</span>`;
        }
        function tripPos() {
            const tr = o.travel; if (!rpts) return null;
            const now = window.gameNowDate ? gameNowDate().getTime() : Date.now();
            const dep = new Date(tr.depart_at).getTime(), arr = new Date(tr.arrive_at).getTime();
            let d = Math.max(0, Math.min(1, (now - dep) / Math.max(1, arr - dep))) * rlen;
            for (let i = 1; i < rpts.length; i++) {
                const a = rpts[i - 1], b = rpts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
                if (d <= l) return [a[0] + (b[0] - a[0]) * d / l, a[1] + (b[1] - a[1]) * d / l];
                d -= l;
            }
            return rpts[rpts.length - 1];
        }

        function layout(pz) {
            const vw = box.clientWidth;
            if (!vw) return;
            // метки не налезают друг на друга: передние стоят как есть, задние поднимаем выше на длинной ножке
            const rects = [];
            pins.map(p => ({ p, sx: p.at[0] * pz.k + pz.x, sy: p.at[1] * pz.k + pz.y })).sort((a, b) => b.sy - a.sy).forEach(({ p, sx, sy }) => {
                if (!p.w) { p.w = p.bub.offsetWidth; p.h = p.bub.offsetHeight; }
                let left = sx - p.w / 2;
                const shift = Math.max(8 - left, Math.min(0, vw - 8 - (left + p.w)));
                left += shift;
                let bottom = sy - 20;
                for (let i = 0; i < 6; i++) {
                    const h = rects.find(r => left < r.r + 4 && left + p.w > r.l - 4 && bottom - p.h < r.b + 3 && bottom > r.t - 3);
                    if (!h) break;
                    bottom = h.t - 6;
                }
                rects.push({ l: left, r: left + p.w, t: bottom - p.h, b: bottom });
                p.el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`;
                p.el.classList.toggle("off", sx < -24 || sx > vw + 24 || sy < 10 || sy > box.clientHeight + 60);
                p.el.style.setProperty("--lift", `${Math.max(0, sy - 20 - bottom).toFixed(0)}px`);
                p.el.style.setProperty("--shift", `${shift.toFixed(0)}px`);
            });
            if (me) me.el.style.transform = `translate(${(me.at[0] * pz.k + pz.x).toFixed(1)}px,${(me.at[1] * pz.k + pz.y).toFixed(1)}px) scale(${Math.max(0.7, Math.min(1.25, pz.k / 0.5)).toFixed(2)})`;
            const vp2 = tripPos();
            if (vp2) veh.style.transform = `translate(${((vp2[0] - minX) * pz.k + pz.x).toFixed(1)}px,${((vp2[1] - minY) * pz.k + pz.y).toFixed(1)}px)`;
            cine.forEach(c => { c.el.style.transform = `translate(${(c.at[0] * pz.k + pz.x).toFixed(1)}px,${(c.at[1] * pz.k + pz.y).toFixed(1)}px)`; });
        }
        const cine = [];   // HTML-метки заставки: двигаются вместе с картой
        const pzObj = MapKit.PanZoom(box, vp, { w: W, h: H, maxZoom: 3.4, slack: 0.12, minFit: 0.92, onChange: layout });
        box.addEventListener("click", e => {   // по click, а не pointerup: иначе «призрачный» клик с пальца сразу закрывает открытую шторку
            if (e.target.closest(".rm-ctrl")) return;
            if (pzObj.moved() > 8) return;
            let best = null, bd = 46;
            pins.forEach(p => {
                if (p.el.classList.contains("off")) return;
                const r = p.bub.getBoundingClientRect();
                if (e.clientX >= r.left - 6 && e.clientX <= r.right + 6 && e.clientY >= r.top - 6 && e.clientY <= r.bottom + 14) { best = p; bd = 0; }
            });
            if (!best) {
                const rb = box.getBoundingClientRect(), pz = pzObj.state;
                pins.forEach(p => {
                    if (p.el.classList.contains("off")) return;
                    const d = Math.hypot(p.at[0] * pz.k + pz.x - (e.clientX - rb.left), p.at[1] * pz.k + pz.y + 30 - (e.clientY - rb.top));
                    if (d < bd) { bd = d; best = p; }
                });
            }
            if (best && o.onPlace) {
                best.el.classList.remove("tap"); void best.el.offsetWidth; best.el.classList.add("tap");
                o.onPlace(best.id);
            }
        });
        box.querySelector(".rm-ctrl").addEventListener("pointerdown", e => e.stopPropagation());
        box.querySelector(".rm-ctrl").addEventListener("click", e => {
            const z = e.target.dataset.z;
            if (z === "in") pzObj.zoomBy(1.6);
            if (z === "out") pzObj.zoomBy(1 / 1.6);
            if (z === "me") focus(o.place);
        });
        function focus(id, k) {
            const p = pins.find(x => x.id === id); if (!p) return;
            return pzObj.flyTo(p.at[0], p.at[1] + 30, k || pzObj.state.minK * 1.9, 800);
        }
        function fitRoute(ms = 900) {
            if (!rpts) return;
            const xs = rpts.map(p => p[0] - minX), ys = rpts.map(p => p[1] - minY);
            return pzObj.fitBox(Math.min(...xs) - 40, Math.min(...ys) - 110, Math.max(...xs) + 40, Math.max(...ys) + 30, ms, 24);
        }

        setTrip(o.travel);
        let raf = 0, t0 = performance.now();
        const loop = now => {
            if (!box.isConnected) { cancelAnimationFrame(raf); return; }
            const dt = Math.min(0.05, (now - t0) / 1000); t0 = now;
            cars.forEach(c => {
                c.pos += c.ln[2] * c.v * dt;
                if (c.pos > c.span[1]) c.pos = c.span[0];
                if (c.pos < c.span[0]) c.pos = c.span[1];
                placeCar(c);
            });
            if (trainWait > 0) trainWait -= dt;
            else {
                trainX += dt * 3.2;
                if (trainX > 19) { trainX = -6; trainWait = 7 + Math.random() * 8; }
                trainG.setAttribute("transform", `translate(${f(trainX * TW / 2)},${f(trainX * TH / 2)})`);
            }
            if (rpts) layout(pzObj.state);
            raf = requestAnimationFrame(loop);
        };
        trainG.setAttribute("transform", `translate(${f(trainX * TW / 2)},${f(trainX * TH / 2)})`);
        raf = requestAnimationFrame(loop);

        pzObj.reset();
        if (o.view && o.view.k) {
            // тот же экран перерисовали — камера остаётся, где была
            Object.assign(pzObj.state, { k: Math.max(pzObj.state.minK, Math.min(pzObj.state.maxK, o.view.k)), x: o.view.x, y: o.view.y });
            pzObj.apply();
            if (o.travel?.kind === "move" && o.travel.status === "road" && !o.view.trip) setTimeout(() => fitRoute(800), 120);
        } else if (o.intro !== false) {
            // камера подлетает сразу, пока дома «вырастают»
            if (o.travel?.kind === "move" && rpts) fitRoute(1000);
            else focus(o.place, pzObj.state.minK * 1.45);
        }
        // ---------- заставка «поездка»: машина едет по улицам, камера летит следом ----------
        function ride(opt) {
            const angOf = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
            const from = opt.from === "edge" ? null : PLACES[opt.from] ? opt.from : "station";
            const startDoor = from ? PLACES[from].door : [-0.5, 4];
            const startNode = from ? [startDoor[0], roadYOf(from)] : [-0.5, 4];
            let pts, park = null, spot = null, s = 1;
            if (opt.spot != null) {
                // продавец живёт не за углом: выбираем точку подальше, чтобы поездка была поездкой
                const far = SPOTS.filter(sp => Math.abs(sp.car[0] - startNode[0]) + Math.abs(sp.roadY - startNode[1]) >= 5);
                const list = far.length ? far : SPOTS;
                spot = list[((opt.spot % list.length) + list.length) % list.length];
                const a0 = [spot.car[0], spot.roadY];
                const p0 = roadPath(startNode, a0);
                s = Math.sign(a0[0] - p0[p0.length - 2][0]) || 1;
                park = [spot.car[0] - 1.05 * s, spot.car[1]];
                const appr = [park[0] - 0.9 * s, spot.roadY];
                pts = [startDoor, startNode, ...roadPath(startNode, appr).slice(1), park];
            } else {
                const to = PLACES[opt.toPlace] ? opt.toPlace : "garage";
                const door = PLACES[to].door, ry = roadYOf(to);
                const p0 = roadPath(startNode, [door[0], ry]);
                s = Math.sign(door[0] - p0[p0.length - 2][0]) || 1;
                const node = [door[0] - 0.9 * s, ry];
                const sg = Math.sign(ry - door[1]) || 1;
                park = [door[0], door[1] + sg * (to === "auction" ? 0.3 : 0.42)];
                if (opt.vehicle === "walk") park = [door[0], door[1] + sg * 0.2];
                pts = [startDoor, startNode, ...roadPath(startNode, node).slice(1), park];
            }
            pts = pts.filter((p, i) => !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.01);
            const mp = pts.map(p => toMap(p[0], p[1]));
            const segs = [];
            let L = 0;
            for (let i = 1; i < mp.length; i++) { const l = Math.hypot(mp[i][0] - mp[i - 1][0], mp[i][1] - mp[i - 1][1]); segs.push(l); L += l; }
            const at = d => {
                for (let i = 0; i < segs.length; i++) {
                    if (d <= segs[i] || i === segs.length - 1) {
                        const u = segs[i] ? Math.min(1, d / segs[i]) : 1;
                        return { p: [mp[i][0] + (mp[i + 1][0] - mp[i][0]) * u, mp[i][1] + (mp[i + 1][1] - mp[i][1]) * u], ang: angOf(mp[i], mp[i + 1]) };
                    }
                    d -= segs[i];
                }
                return { p: mp[mp.length - 1], ang: 0 };
            };
            const NS = "http://www.w3.org/2000/svg";
            const mk = (parent, html, cls) => { const g = document.createElementNS(NS, "g"); g.setAttribute("class", cls); g.innerHTML = html; parent.appendChild(g); return g; };
            const top = mk(world, "", "cine-top");
            // машина продавца у тротуара и кольцо-цель
            const goal = spot ? toMap(spot.car[0], spot.car[1]) : toMap(park[0], park[1]);
            const ring = mk(world.querySelector(".traffic"), `<ellipse rx="26" ry="13"/><ellipse class="r2" rx="26" ry="13"/>`, "cine-goal");
            ring.setAttribute("transform", `translate(${f(goal[0] + minX)},${f(goal[1] + minY)})`);
            if (spot) {
                const pg = mk(world.querySelector(".traffic"), carSvg(tint(opt.parkedColor || "#c43a31")), "cine-parked");
                pg.setAttribute("transform", `translate(${f(goal[0] + minX)},${f(goal[1] + minY - 3)}) rotate(${f(s > 0 ? angX : angX + 180)}) scale(1.6,0.95)`);
            }
            // наша машина + «призрак» поверх домов, чтобы не терялась за ними
            const walk = opt.vehicle === "walk";
            const body = c => walk ? walkerSvg(c) : opt.vehicle === "taxi" ? taxiSvg() : opt.vehicle === "bus" ? busSvg() : carSvg(c);
            const hero = mk(world.querySelector(".traffic"), `<ellipse class="hero-glow" rx="${walk ? 20 : 34}" ry="${walk ? 10 : 16}" cy="2" fill="url(#icGlow)"/>${walk ? "" : `<ellipse class="hero-sh" rx="${opt.vehicle === "bus" ? 26 : 18}" ry="7" cy="4"/>`}<g class="hero-car">${body(tint(opt.color || "#ff9f32"))}</g>`, `cine-hero${walk ? " walking" : ""}`);
            const ghost = mk(top, `<g class="hero-car">${body(opt.color || "#ff9f32")}</g>`, `cine-ghost${walk ? " walking" : ""}`);
            // метки: над машиной — «ты», над целью — флажок с адресом
            const tag = (html, cls, pos) => { const el = document.createElement("div"); el.className = cls; el.innerHTML = html; over.appendChild(el); const c = { el, at: pos }; cine.push(c); return c; };
            const meTag = tag(`<span>${opt.icon || "🚗"}</span>`, "cine-me", [0, 0]);
            const flag = tag(`<span class="cine-flag"><i>📍</i><b>${esc(opt.label || (spot ? spot.street : "Гараж"))}</b></span>`, "cine-dest", [goal[0], goal[1] - 34]);

            const vw = () => box.clientWidth, vh = () => box.clientHeight;
            const kDrive = opt.k || pzObj.state.minK * (walk ? 3.2 : 2.7);
            const dur = opt.duration || (walk ? Math.max(5200, Math.min(7500, L * 12)) : Math.max(4300, Math.min(6500, L * 9)));
            const delay = opt.delay ?? 650;
            let t0 = null, ang = at(0).ang, done = false, resolveFn;
            const finished = new Promise(r => { resolveFn = r; });
            const start = at(0).p;
            Object.assign(pzObj.state, { k: pzObj.state.minK * 1.25 });
            pzObj.state.x = vw() / 2 - start[0] * pzObj.state.k;
            pzObj.state.y = vh() * 0.55 - start[1] * pzObj.state.k;
            pzObj.apply();
            const ease = x => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
            let skipTo = null, prevNow = null, camGoal = null, doneAt = 0;
            const step = now => {
                if (!box.isConnected) return;
                if (t0 === null) t0 = now;
                const dt = Math.min(0.1, prevNow === null ? 0.016 : (now - prevNow) / 1000);
                prevNow = now;
                const lerp = rate => 1 - Math.exp(-rate * dt);   // одинаково плавно и на 60, и на 30 кадрах
                let t = Math.max(0, now - t0 - delay);
                if (skipTo !== null) { t = dur; }
                const u = Math.min(1, t / dur);
                const pos = at(ease(u) * L);
                // поворот плавно, по кратчайшей дуге
                let da = ((pos.ang - ang + 540) % 360) - 180;
                ang += da * lerp(11);
                const tr = `translate(${f(pos.p[0] + minX)},${f(pos.p[1] + minY - 3)})`;
                hero.setAttribute("transform", tr);
                // человек не поворачивается «боком к земле» — только смотрит влево/вправо
                const ht = walk ? `scale(${Math.cos(ang * Math.PI / 180) < 0 ? -1.5 : 1.5},1.5)` : `rotate(${f(ang)}) scale(1.6,0.95)`;
                hero.querySelector(".hero-car").setAttribute("transform", ht);
                ghost.setAttribute("transform", tr);
                ghost.querySelector(".hero-car").setAttribute("transform", ht);
                meTag.at = [pos.p[0], pos.p[1] - (walk ? 26 : 18)];
                // камера — следом, с мягким отставанием; на месте — плавный наезд на сцену
                // (без clamp: на высоком экране он прижимает карту к центру и сцена уезжает)
                const pz = pzObj.state;
                const tk = done ? kDrive * 1.5 : kDrive;
                const kk = pz.k + (tk - pz.k) * lerp(done ? 3.2 : 2.6);
                pz.k = kk;
                const cam = lerp(skipTo !== null && !done ? 30 : done ? 4 : 7);
                const fx = done ? camGoal[0] : pos.p[0], fy = done ? camGoal[1] : pos.p[1];
                const ay = done ? 0.36 : 0.55;   // снизу выедет карточка — сцена в верхней части экрана
                pz.x += (vw() / 2 - fx * kk - pz.x) * cam;
                pz.y += (vh() * ay - fy * kk - pz.y) * cam;
                pzObj.apply();
                if (!done) opt.onProgress && opt.onProgress(u, ease(u));
                if (u < 1 || (done && now - doneAt < 1600)) requestAnimationFrame(step);
                if (u >= 1 && !done) {
                    done = true;
                    hero.classList.add("hazard"); ghost.classList.add("hazard");
                    hero.classList.remove("walking"); ghost.classList.remove("walking");
                    flag.el.classList.add("hide");
                    ring.classList.add("hit");
                    camGoal = spot ? [(pos.p[0] + goal[0]) / 2, (pos.p[1] + goal[1]) / 2] : pos.p;
                    doneAt = now;
                    requestAnimationFrame(step);
                    if (opt.pin) {
                        const pp = spot ? toMap(spot.pin[0], spot.pin[1]) : [pos.p[0], pos.p[1]];
                        tag(`<span class="cine-who"><i style="background:${opt.pin.color || "#3ccf7a"}">${esc(String(opt.pin.name || "?")[0])}</i><b>👋 ${esc(opt.pin.name || "")}</b></span>`,
                            "cine-dest pop", [pp[0], pp[1] - 10]);
                    }
                    resolveFn({ street: spot ? spot.street : null });
                }
            };
            requestAnimationFrame(step);
            return {
                finished,
                minutes: Math.round(6 + L / 18),
                street: spot ? spot.street : null,
                skip: () => { skipTo = 1; },
            };
        }

        const api = { box, focus, setTrip, fitRoute, ride, destroy: () => { cancelAnimationFrame(raf); pzObj.destroy(); }, pz: pzObj,
            view: () => ({ k: pzObj.state.k, x: pzObj.state.x, y: pzObj.state.y, trip: !!(o.travel && o.travel.kind === "move") }) };
        cur = api;
        return api;
    }

    window.IsoCity = { mount, PLACES, SPOTS };
})();
