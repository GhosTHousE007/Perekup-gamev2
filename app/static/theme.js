// Цвет интерфейса: все «оранжевые» цвета из стилей перекрашиваются в выбранный.
// Работает по правилам CSS, поэтому фото машин, эмодзи и 3D не трогаются (и подписи 3D-музея — тоже).
window.Theme = (() => {
const THEMES = [
    { id: "orange", name: "Оранжевый", sw: "#ff9f32" },
    { id: "violet", name: "Фиолетовый", sw: "#a46bff", h: 268, s: 1.0 },
    { id: "white", name: "Белый", sw: "#eef1f6", white: true },
    { id: "mint", name: "Мятный", sw: "#2fe0a8", h: 160, s: 0.95, l: 0.8 },
    { id: "pink", name: "Розовый", sw: "#ff5fa8", h: 330, s: 1.0 },
    { id: "blue", name: "Голубой", sw: "#41b6ff", h: 203, s: 1.0, l: 0.9 },
    { id: "red", name: "Красный", sw: "#ff4b4b", h: 0, s: 1.0 },
];
const KEY = "ui-theme";
let current = "orange";
const orig = new Map();   // style → {prop: исходное значение}

function hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
    const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
}
function rgb(h, s, l) {
    const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [f(0), f(8), f(4)].map(v => Math.round(v * 255));
}
// Оранжево-жёлтые тона (кнопки, акценты) — переводим в тему; остальное не трогаем.
function mapColor(r, g, b, t) {
    const [h, s, l] = hsl(r, g, b);
    if (s < .35 || h < 12 || h > 56) return null;
    if (t.white) {
        const nl = l < .3 ? l : Math.min(.92, .32 + l * .58);   // тёмный текст на кнопках остаётся тёмным
        return [nl, nl, Math.min(1, nl + .02)].map(v => Math.round(v * 255));
    }
    return rgb((t.h + (h - 36) * .6 + 360) % 360, Math.min(1, s * t.s), l > .5 ? .5 + (l - .5) * (t.l || 1) - (1 - (t.l || 1)) * .25 : l);
}
function recolor(value, t) {
    return value
        .replace(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi, (m, x) => {
            if (x.length === 3) x = x.split("").map(c => c + c).join("");
            const c = mapColor(parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16), t);
            return c ? "#" + c.map(v => v.toString(16).padStart(2, "0")).join("") : m;
        })
        .replace(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(,\s*[\d.]+\s*)?\)/gi, (m, r, g, b, a) => {
            const c = mapColor(+r, +g, +b, t);
            return c ? (a ? `rgba(${c.join(", ")}${a})` : `rgb(${c.join(", ")})`) : m;
        });
}
// Музей легенд (.mu-*) — свой «латунный» зал: его подписи остаются золотыми, как и 3D вокруг них.
const KEEP = /\.mu-|\.ny-|\.nmr-|\.hd-/;       // и новогодние гирлянды, и ступени номеров, и рынок легенд тоже
function eachStyle(rules, fn) {
    for (const r of rules) {
        if (r.style && !(r.selectorText && KEEP.test(r.selectorText))) fn(r.style);
        if (r.cssRules) eachStyle(r.cssRules, fn);
    }
}
function apply(id) {
    const t = THEMES.find(x => x.id === id) || THEMES[0];
    current = t.id;
    for (const sheet of document.styleSheets) {
        let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
        if (!rules) continue;
        eachStyle(rules, st => {
            let o = orig.get(st);
            if (!o) {
                o = {};
                const COL = /#[0-9a-f]{3,6}\b|rgba?\(/i;
                // сокращённые свойства с var() не раскрываются в отдельные — берём их целиком
                const txt = st.cssText || "";
                for (const p of ["background", "border", "border-top", "border-bottom", "border-left", "border-right", "outline"]) {
                    const m = txt.match(new RegExp("(?:^|;)\\s*" + p + "\\s*:\\s*([^;]+)"));
                    const v = m ? m[1].replace(/\s*!important\s*$/, "") : "";
                    if (v && /var\(/.test(v) && COL.test(v)) o[p] = [v, /!important/.test(m[1]) ? "important" : ""];
                }
                for (let i = 0; i < st.length; i++) {
                    const p = st[i], v = st.getPropertyValue(p);
                    if (v && COL.test(v) && !Object.keys(o).some(k => p.startsWith(k + "-"))) o[p] = [v, st.getPropertyPriority(p)];
                }
                orig.set(st, o);
            }
            for (const [p, [v, pr]] of Object.entries(o)) st.setProperty(p, t.id === "orange" ? v : recolor(v, t), pr);
        });
    }
    document.documentElement.dataset.theme = t.id;
    // свечения на фоне — через переменную --glow-rgb
    const g = t.id === "orange" ? null : mapColor(255, 159, 50, t);
    if (g) document.documentElement.style.setProperty("--glow-rgb", g.join(", "));
    else document.documentElement.style.removeProperty("--glow-rgb");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || meta.content;
}
function set(id) {
    apply(id);
    try { localStorage.setItem(KEY, id); } catch (e) {}
    render();
}
function render() {
    const box = document.getElementById("theme-picker");
    if (!box) return;
    box.innerHTML = THEMES.map(t => `
        <button class="th-opt ${t.id === current ? "on" : ""}" onclick="Theme.set('${t.id}')">
            <span class="th-sw" style="background:${t.sw}"></span><b>${t.name}</b>
        </button>`).join("");
}
// Подключён в <head> сразу после style.css: красим до первой отрисовки, без вспышки оранжевого.
let saved = "orange";
try { saved = localStorage.getItem(KEY) || "orange"; } catch (e) {}
if (saved !== "orange") apply(saved); else current = saved;
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render); else render();
return { set, apply, render, get current() { return current; }, THEMES };
})();
