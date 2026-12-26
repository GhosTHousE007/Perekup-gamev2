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
    const url = name => `/static/cars/${REDO.get(name.slice(0, 6)) || SET.dir}/${name}.webp`;
    // Стиль блока с фото. size: s — для списка, l — крупно, b — вид сзади
    const css = (h, color, size = "s") => { const u = `url(${url(h + size)})`; return `background-color:${/^#[0-9a-f]{6}$/i.test(color || "") ? color : "#8a8f99"};background-image:${u},${u}`; };

    // Галерея объявления: спереди и сзади. Пока крупное фото едет, на его месте — маленькое из списка: оно уже на телефоне.
    function slides(c, color) {
        const h = key(c);
        if (!h) return null;
        const out = [{ css: css(h, color, "s"), big: url(h + "l") }];
        if (BACK.has(h.slice(0, 6))) out.push({ css: css(h, color, "b") });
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
    return { key, css, slides, count, upgrade, get works() { return works; } };
})();
