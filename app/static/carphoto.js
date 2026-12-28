// Фото машин в объявлениях: у каждой модели каталога — своё, спереди и сзади (tools/photos). Список готовых — carphotos.js.
// Файл — два слоя рядом: слева отражения и фон, справа свет на краске. Цвет кузова — цвет фона блока, слои складывает браузер:
// цвет × свет, сверху экраном — отражения. Поэтому одна картинка годится для машины любого цвета.
window.CarPhoto = (() => {
    const SET = window.CAR_PHOTOS || { dir: "", front: "", back: "" };
    const list = s => { const out = new Set(); for (let i = 0; i < s.length; i += 6) out.add(s.slice(i, i + 6)); return out; };
    const FRONT = list(SET.front), BACK = list(SET.back === "=" ? SET.front : SET.back);
    // отдельные машины пересняты: их снимки в своей папке, остальной каталог телефон заново не качает
    const REDO = new Map(); Object.entries(SET.redo || {}).forEach(([dir, s]) => list(s).forEach(h => REDO.set(h, dir)));
    const enc = typeof TextEncoder === "function" ? new TextEncoder() : null;
    let works = !!enc && !!(window.CSS && CSS.supports && CSS.supports("background-blend-mode", "multiply"));
    // старый телефон без WebP — останутся рисованные силуэты
    if (works && typeof Image === "function") { const t = new Image(); t.onerror = () => { works = false; }; t.src = "data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"; }

    // имя файла: FNV-1a от «марка|модель», как в tools/photos/batch.py
    const memo = new Map();
    function hash(s) {
        let h = memo.get(s);
        if (h === undefined) {
            h = 0x811c9dc5;
            for (const b of enc.encode(s)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
            memo.set(s, h = h.toString(16).padStart(8, "0"));
        }
        return h;
    }
    const has = h => FRONT.has(h.slice(0, 6));
    // Ключ фото машины: по марке и модели, а если их не дали — по названию («Toyota Camry XV70»)
    function key(c) {
        if (!works || !c || c.hidden) return null;
        if (c.brand && c.model) { const h = hash(`${c.brand}|${c.model}`); return has(h) ? h : null; }
        const w = String(c.name || c.car_name || "").trim().split(/\s+/);
        for (let i = 1; i < w.length && i < 4; i++) { const h = hash(`${w.slice(0, i).join(" ")}|${w.slice(i).join(" ")}`); if (has(h)) return h; }
        return null;
    }
    // ---------- номер на фото ----------
    // На снимке машина с чужим номером. Где он и какой там свет, посчитал tools/photos/plates.py (platespots.js), а игра
    // рисует поверх настоящий: со своим наклоном и перспективой. Файл едет один раз, когда понадобился.
    let spots = null, wait = null;
    function loadSpots() {
        return wait || (wait = new Promise((res, rej) => {
            const s = document.createElement("script"); s.src = Assets.url("platespots.js"); s.onerror = () => { wait = null; rej(new Error("platespots")); };
            s.onload = () => { const P = window.PLATE_SPOTS, raw = k => Uint8Array.from(atob(P[k]), c => c.charCodeAt(0)); spots = { at: new Map([...FRONT].map((h, i) => [h, i])), f: raw("front"), b: raw("back") }; res(); };
            document.head.appendChild(s);
        }));
    }
    // запись — 15 байт: четыре угла по 12 бит на координату (доли кадра) и цвет белого поля в этом свете
    function spot(h, side) {
        const i = spots.at.get(h.slice(0, 6)), a = spots[side === "b" ? "b" : "f"], o = i * 15;
        if (i === undefined || !a[o + 12]) return null;
        const v = []; for (let k = 0; k < 12; k += 3) { const x = a[o + k], y = a[o + k + 1], z = a[o + k + 2]; v.push([(x << 4 | y >> 4) / 4095, ((y & 15) << 8 | z) / 4095]); }
        return { q: v, c: [a[o + 12], a[o + 13], a[o + 14]] };
    }
    function blank(w) {                                        // номера нет: чёрная рамка из автосалона
        const c = document.createElement("canvas"); c.width = w; c.height = Math.round(w * 112 / 520); const x = c.getContext("2d"), k = w / 520;
        x.scale(k, k); x.fillStyle = "#15171b"; x.fillRect(0, 0, 520, 112); x.strokeStyle = "#3a3f48"; x.lineWidth = 6; x.strokeRect(8, 8, 504, 96);
        x.fillStyle = "#8d95a3"; x.font = "800 58px Arial, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("ПЕРЕКУП", 260, 60); return c;
    }
    // положить картинку в четырёхугольник: узкими полосками, каждая — со своим наклоном
    function warp(x, im, q) {
        const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q, W = im.width, H = im.height;
        const dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3, D = dx1 * dy2 - dx2 * dy1;
        const g = (sx * dy2 - dx2 * sy) / D, h = (dx1 * sy - sx * dy1) / D, a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
        const at = (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + x0) / w, (d * u + e * v + y0) / w]; };
        const N = 18;
        for (let i = 0; i < N; i++) {
            const u0 = i / N, u1 = (i + 1) / N, A = at(u0, 0), B = at(u1, 0), C = at(u0, 1), sw = W / N;
            x.setTransform((B[0] - A[0]) / sw, (B[1] - A[1]) / sw, (C[0] - A[0]) / H, (C[1] - A[1]) / H, A[0], A[1]);
            x.drawImage(im, u0 * W, 0, Math.min(sw + 1.2, W - u0 * W), H, 0, 0, Math.min(sw + 1.2, W - u0 * W), H);
        }
        x.setTransform(1, 0, 0, 1, 0, 0);
    }
    const io = typeof IntersectionObserver === "function" ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); e.target.paint(); } }), { rootMargin: "300px" }) : null;
    if (window.customElements && !customElements.get("plate-on")) customElements.define("plate-on", class extends HTMLElement {
        connectedCallback() { if (io) io.observe(this); else this.paint(); }
        disconnectedCallback() { if (io) io.unobserve(this); }
        paint() {
            const w = this.clientWidth, num = this.getAttribute("n");
            if (w < 96 || !window.Plate) return;                // на крошечной картинке номер не разобрать
            loadSpots().then(() => {
                const s = this.isConnected && spot(this.getAttribute("k"), this.getAttribute("s"));
                if (!s) return;
                const r = Math.min(3, window.devicePixelRatio || 1), X = s.q.map(p => p[0]), Y = s.q.map(p => p[1]), pad = 1.5 / w;
                const l = Math.min(...X) - pad, t = Math.min(...Y) - pad, W = Math.max(...X) + pad - l, H = Math.max(...Y) + pad - t;
                const c = document.createElement("canvas"); c.width = Math.ceil(W * w * r); c.height = Math.ceil(H * w * r);
                const px = Math.min(1040, Math.max(64, Math.round(c.width * 1.6 / 8) * 8)), src = num ? Plate.canvas(num, px) : blank(px);
                if (!src) return;
                // тот же свет, что падал на номер при съёмке
                const lit = document.createElement("canvas"); lit.width = src.width; lit.height = src.height; const y = lit.getContext("2d");
                y.drawImage(src, 0, 0); y.globalCompositeOperation = "multiply"; y.fillStyle = `rgb(${s.c.join(",")})`; y.fillRect(0, 0, lit.width, lit.height); y.globalCompositeOperation = "destination-in"; y.drawImage(src, 0, 0);
                const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; warp(x, lit, s.q.map(p => [(p[0] - l) * w * r, (p[1] - t) * w * r]));
                c.style.cssText = `position:absolute;left:${l * 100}%;top:${t * 100}%;width:${W * 100}%;height:${H * 100}%`;
                this.replaceChildren(c);
            }).catch(() => {});
        }
    });
    // Номер машины для фото: строка, «номера нет» (пустая) или неизвестно — тогда остаётся тот, что на снимке
    const numOf = c => { const p = c && c.plate; return p && p.num !== undefined ? p.num : p === null || p === "" ? c.legend ? undefined : "" : p; };
    const plate = (h, side, c) => { const n = numOf(c); return n === undefined ? "" : `<plate-on k="${h}" s="${side}" n="${String(n).replace(/[^0-9A-ZА-ЯЁ -]/gi, "")}"></plate-on>`; };

    const url = name => `/static/cars/${REDO.get(name.slice(0, 6)) || SET.dir}/${name}.webp`;
    // Стиль блока с фото. size: s — для списка, l — крупно, b — вид сзади
    const css = (h, color, size = "s") => { const u = `url(${url(h + size)})`; return `background-color:${/^#[0-9a-f]{6}$/i.test(color || "") ? color : "#8a8f99"};background-image:${u},${u}`; };

    // Галерея объявления: спереди и сзади. Пока крупное фото едет, на его месте — маленькое из списка: оно уже на телефоне.
    function slides(c, color) {
        const h = key(c);
        if (!h) return null;
        const out = [{ css: css(h, color, "s"), big: url(h + "l"), plate: plate(h, "l", c) }];
        if (BACK.has(h.slice(0, 6))) out.push({ css: css(h, color, "b"), plate: plate(h, "b", c) });
        return out;
    }
    const count = c => { const h = key(c); return h ? 1 + BACK.has(h.slice(0, 6)) : 0; };
    function upgrade(root) {
        (root || document).querySelectorAll("[data-big]").forEach(el => {
            const u = el.dataset.big, im = new Image();
            el.removeAttribute("data-big");
            im.onload = () => { el.style.backgroundImage = `url(${u}),url(${u})`; };
            im.src = u;
        });
    }
    return { key, css, plate, slides, count, upgrade, get works() { return works; } };
})();
