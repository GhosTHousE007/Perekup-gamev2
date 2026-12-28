// Номерные знаки: свой шрифт (линиями, без файлов), разбор номера и рисование — для карточек, фото машин, 3D и пресса.
//   Plate.canvas("А777АА 77", 1040)          — картинка номера
//   <plate-el n="А777АА 77"></plate-el>      — номер в разметке: рисует себя сам, когда попал на экран
//   Plate.layout("А777АА 77")                — где на пластине стоит каждый знак: по этим местам бьёт пресс
window.Plate = (() => {
    // ---------- шрифт: осевые линии знаков в клетке высотой 100, толщину задаёт обводка ----------
    const G = {
        0: [58, "M29 7C43 7 51 16 51 31V69C51 84 43 93 29 93C15 93 7 84 7 69V31C7 16 15 7 29 7Z"],
        1: [38, "M4 28L28 8.5V100"],
        2: [58, "M8 32C8 15 17 7 29 7C42 7 50 15 50 29C50 39 45 47 38 56L10 93H54"],
        3: [58, "M5 7H46L26 41C42 41 51 51 51 67C51 84 42 93 28 93C15 93 7 85 6 71"],
        4: [60, "M37 -8L9 73H60M44 44V100"],
        5: [58, "M49 7H14L11 47C16 41 22 38.500 29 38.500C43 38.500 51 48 51 65C51 84 43 93 28 93C15 93 7 85 6 73"],
        6: [58, "M44 -9L13 47C9 54 7 60 7 68C7 84 15 93 29 93C43 93 51 84 51 68C51 53 43 45 29 45C21 45 15 48 11 53"],
        7: [56, "M7 23V7H49L19 110"],
        8: [58, "M29 7C41 7 47 14 47 25C47 37 41 44 29 44C17 44 11 37 11 25C11 14 17 7 29 7ZM29 44C43 44 51 53 51 68C51 84 43 93 29 93C15 93 7 84 7 68C7 53 15 44 29 44Z"],
        9: [58, "M14 109L45 53C49 46 51 40 51 32C51 16 43 7 29 7C15 7 7 16 7 32C7 47 15 55 29 55C37 55 43 52 47 47"],
        "А": [78, "M4 110L36 3H42L74 110M18 70H60"], "В": [66, "M36 47C49 47 56 40 56 27C56 15 49 8 35 8H8V92H36C52 92 60 84 60 69C60 55 52 47 36 47H8"],
        "Е": [58, "M57 8H8V92H58M8 49H50"], "К": [70, "M8 0V100M72 -10L10 60M29 42L72.500 110"], "М": [80, "M8 100V0M72 100V0M8 3L40 64L72 3"], "Н": [68, "M8 0V100M60 0V100M8 49H60"],
        "О": [68, "M34 8C51 8 60 18 60 34V66C60 82 51 92 34 92C17 92 8 82 8 66V34C8 18 17 8 34 8Z"], "П": [68, "M8 100V8H60V100"],
        "Р": [64, "M8 100V8H35C51 8 58 17 58 32C58 47 51 56 35 56H8"], "С": [66, "M59 35C59 17 50 8 34 8C17 8 8 18 8 34V66C8 82 17 92 34 92C50 92 59 83 59 65"],
        "Т": [68, "M0 8H68M34 8V100"], "У": [70, "M1 -10L38 60M69 -10L31 83C28 90 23 92 15 92H8"], "Х": [72, "M0 -10L73 110M72 -10L-1 110"],
        // надпись RUS
        R: [68, "M8 100V8H35C51 8 58 16 58 30C58 45 51 53 35 53H8M34 53L69 110"], U: [66, "M8 0V66C8 83 17 92 33 92C49 92 58 83 58 66V0"],
        S: [62, "M55 29C54 14 46 8 31 8C15 8 7 16 7 28C7 41 16 45 31 49C47 53 56 58 56 72C56 85 47 92 31 92C15 92 6 85 5 70"], "-": [28, "M2 50H26"],
    };
    // латинские буквы, которые выглядят как русские
    Object.entries({ A: "А", B: "В", C: "С", E: "Е", H: "Н", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х" }).forEach(([a, b]) => { G[a] = G[b]; });
    const paths = {};
    const pathOf = ch => paths[ch] || (paths[ch] = new Path2D((G[ch] || G["-"])[1]));
    const widthOf = ch => (G[ch] || G["-"])[0];

    // ---------- разбор ----------
    const RU = /^([А-Я])(\d{3})([А-Я]{2})(?: ?(\d{2,3}))?$/;
    const OLD = /^([А-Я]{3}) ?(\d{3})(?: ?(\d{2,3}))?$/;                 // «ООМ 500»: буквы подряд, как говорят вслух
    const known = new Map();
    function parse(num) {
        const s = String(num || "").toUpperCase().trim();
        if (known.has(s)) return known.get(s);
        let m, p = null;
        if ((m = RU.exec(s))) p = { l: m[1] + m[3], d: m[2], reg: m[4] || "" };
        else if ((m = OLD.exec(s))) p = { l: m[1], d: m[2], reg: m[3] || "" };
        if (known.size > 3000) known.clear();
        known.set(s, p);
        return p;
    }

    // ---------- раскладка: пластина 520×112, как настоящая. cx — середина знака, base — низ, h — высота ----------
    const W0 = 520, H0 = 112;
    const DIG = 78, LET = 59;
    function layout(num) {
        const p = typeof num === "string" ? parse(num) : num;
        if (!p) return null;
        const cells = [], reg = [];
        const row = (list, from, to, gap, base) => {                      // знаки в ряд, посередине отрезка
            const w = list.map(([ch, h]) => widthOf(ch) * h / 100), sum = w.reduce((a, b) => a + b, 0), g = Math.min(gap, (to - from - sum) / Math.max(1, list.length - 1));
            let x = (from + to) / 2 - (sum + g * (list.length - 1)) / 2;
            return list.map(([ch, h, set], i) => { const c = { ch, set, cx: x + w[i] / 2, base, h, w: w[i] }; x += w[i] + g; return c; });
        };
        // у каждого знака своё место, какой бы он ни был: так штампы пресса не ездят
        const at = [[51, LET, "l"], [107, DIG, "d"], [161, DIG, "d"], [215, DIG, "d"], [276, LET, "l"], [335, LET, "l"]];
        [p.l[0], ...p.d, p.l[1], p.l[2]].forEach((ch, i) => cells.push({ ch, set: at[i][2], cx: at[i][0], base: 98, h: at[i][1], w: widthOf(ch) * at[i][1] / 100 }));
        if (p.reg) reg.push(...row([...p.reg].map(ch => [ch, p.reg.length > 2 ? 50 : 56, "d"]), 408, 512, p.reg.length > 2 ? 5 : 9, 68));
        return { cells, reg, p };
    }

    // ---------- рисование ----------
    const rr = (x, l, t, w, h, r) => { x.beginPath(); x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + h, r); x.arcTo(l + w, t + h, l, t + h, r); x.arcTo(l, t + h, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath(); };
    const BOLD = { l: 15.5, d: 13.6 };
    function glyph(x, c, extra = 0) {
        const k = c.h / 100, w = widthOf(c.ch), kx = c.w && c.w < w * k ? c.w / w : k;
        x.save();
        x.translate(c.cx - w * kx / 2, c.base - c.h); x.scale(kx, k);
        const more = Math.max(0, extra / k / 2);
        x.beginPath(); x.rect(-14 - more, -more, w + 28 + 2 * more, 100 + 2 * more); x.clip();
        x.lineWidth = (BOLD[c.set] || 14.5) + extra / k; x.lineJoin = "miter"; x.miterLimit = 2.2; x.lineCap = "butt";
        x.stroke(pathOf(c.ch));
        x.restore();
    }
    const S = { a: "#fdfdfb", b: "#e6e7e2", ink: "#0d0d0e", edge: "#141414" };
    let grain = null;
    function film(x) {                                              // световозвращающая плёнка: едва заметная сетка
        if (!grain) {
            grain = document.createElement("canvas"); grain.width = grain.height = 24;
            const g = grain.getContext("2d"); g.strokeStyle = "rgba(120,130,140,.16)"; g.lineWidth = 1;
            for (let i = -24; i < 48; i += 8) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 24, 24); g.moveTo(i + 24, 0); g.lineTo(i, 24); g.stroke(); }
        }
        x.save(); x.globalAlpha = .5; x.fillStyle = x.createPattern(grain, "repeat"); x.scale(.25, .25); x.fillRect(0, 0, W0 * 4, H0 * 4); x.restore();
    }
    function flag(x, l, t, w, h) {
        x.fillStyle = "#fff"; x.fillRect(l, t, w, h / 3); x.fillStyle = "#1a43b5"; x.fillRect(l, t + h / 3, w, h / 3); x.fillStyle = "#d3281c"; x.fillRect(l, t + h * 2 / 3, w, h / 3);
        x.strokeStyle = "rgba(0,0,0,.45)"; x.lineWidth = .6; x.strokeRect(l, t, w, h);
    }
    // Пластина без знаков: металл, кант, рамка, RUS и флаг
    function blank(x) {
        const g = x.createLinearGradient(0, 0, 0, H0);
        g.addColorStop(0, "#f7f8f9"); g.addColorStop(.5, "#aeb4ba"); g.addColorStop(1, "#7d848b");
        rr(x, 0, 0, W0, H0, 10); x.fillStyle = g; x.fill();
        const b = x.createLinearGradient(0, 0, 0, H0);
        b.addColorStop(0, S.a); b.addColorStop(1, S.b);
        rr(x, 1.6, 1.6, W0 - 3.2, H0 - 3.2, 8.6); x.fillStyle = b; x.fill();
        x.save(); rr(x, 1.6, 1.6, W0 - 3.2, H0 - 3.2, 8.6); x.clip(); film(x); x.restore();
        // рамка выдавлена: светлая кромка сверху, тёмная снизу
        const frame = (dx, dy, st, w) => { rr(x, 5.6 + dx, 5.6 + dy, W0 - 11.2, H0 - 11.2, 6.4); x.strokeStyle = st; x.lineWidth = w; x.stroke(); };
        frame(0, .9, "rgba(255,255,255,.95)", 3); frame(0, 0, S.edge, 2.6);
        x.fillStyle = S.edge; x.fillRect(403, 5.6, 2.6, H0 - 11.2);
    }
    function marks(x, hasReg) {
        [["R", 421, 435], ["U", 435.5, 459], ["S", 450, 482]].forEach(([ch, px, alone]) => glyph(x, { ch, cx: hasReg ? px : alone, base: hasReg ? 97 : 54, h: hasReg ? 17 : 28, set: "l" }));
        if (hasReg) flag(x, 465, 80.500, 33, 16); else flag(x, 434, 66, 50, 26);
    }
    // Номер целиком. o: {paint: false — без краски (только пластина), hide: [места] — эти знаки ещё не отпечатаны, dirty}
    function draw(x, num, o = {}) {
        const L = layout(num);
        if (!L) return false;
        const all = [...L.cells.filter((c, i) => !(o.hide && o.hide.includes(i))), ...(o.noReg ? [] : L.reg)];
        blank(x);
        x.strokeStyle = x.fillStyle = S.ink;
        marks(x, !!L.p.reg || o.noReg);
        const pass = (dx, dy, color, extra) => { x.save(); x.translate(dx, dy); x.strokeStyle = color; all.forEach(c => glyph(x, c, extra)); x.restore(); };
        // выпуклость: свет падает сверху слева
        pass(1.1, 1.5, "rgba(70,75,80,.38)", 1.6);
        pass(-.9, -1, "rgba(255,255,255,.95)", 1.4);
        pass(0, 0, o.paint === false ? "#eceded" : S.ink, o.paint === false ? .6 : 0);
        return true;
    }
    const cache = new Map();
    function canvas(num, w = 416, o) {
        const key = `${num}|${w}|${o ? JSON.stringify(o) : ""}`;
        let c = cache.get(key);
        if (c) return c;
        if (!parse(num)) return null;
        c = document.createElement("canvas"); c.width = w; c.height = Math.round(w * H0 / W0);
        const x = c.getContext("2d"); x.scale(w / W0, w / W0);
        draw(x, num, o || {});
        if (cache.size > 400) cache.clear();
        cache.set(key, c);
        return c;
    }

    // ---------- <plate-el n="…"> ----------
    const dpr = () => Math.min(3, window.devicePixelRatio || 1);
    const io = typeof IntersectionObserver === "function" ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); e.target.paint(); } }), { rootMargin: "200px" }) : null;
    if (window.customElements && !customElements.get("plate-el")) customElements.define("plate-el", class extends HTMLElement {
        static get observedAttributes() { return ["n"]; }
        connectedCallback() { if (io) io.observe(this); else this.paint(); }
        disconnectedCallback() { if (io) io.unobserve(this); }
        attributeChangedCallback() { if (this.isConnected && this.firstChild) this.paint(); }
        paint() {
            const n = this.getAttribute("n"), wide = Number(this.getAttribute("w")) || this.clientWidth || 130;
            const px = Math.min(1040, Math.max(64, Math.round(wide * dpr() / 8) * 8)), src = canvas(n, px);
            if (!src) { this.textContent = n || ""; return; }
            let c = this.querySelector("canvas");
            if (!c) { this.textContent = ""; c = document.createElement("canvas"); this.appendChild(c); }
            c.width = src.width; c.height = src.height; c.getContext("2d").drawImage(src, 0, 0);
            this.setAttribute("role", "img"); this.setAttribute("aria-label", n);
        }
    });
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const lat = s => window.I18N && I18N.lang === "en" ? I18N.look(s) : s;                     // английская версия: КОТ → KOT
    const html = (n, cls = "", w) => `<plate-el class="${cls}" n="${esc(n)}"${w ? ` w="${w}"` : ""}></plate-el>`;

    return { parse, layout, draw, canvas, html, lat, glyph, widthOf, W: W0, H: H0 };
})();
