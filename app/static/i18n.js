// Язык интерфейса. Русский — исходный. Английский: словарь фраз (i18n_en.js) применяется ко всему,
// что появляется на экране (текст, подсказки, холст), остатки кириллицы транслитерируются.
window.I18N = (() => {
const KEY = "ui-lang";
let lang = "ru";
try { lang = localStorage.getItem(KEY) || "ru"; } catch (e) {}
if (lang === "en") document.write('<script src="/static/i18n_en.js?v=8"><\/script>');

const CY = /[А-Яа-яЁё]/;
const TR = {а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"yo",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"kh",ц:"ts",ч:"ch",ш:"sh",щ:"shch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya"};
const cache = new Map();
let exact = null, re = null;

function prepare() {
    if (exact || !window.I18N_EN) return !!exact;
    exact = new Map();
    const parts = [];
    for (const [ru, en] of Object.entries(window.I18N_EN)) {
        exact.set(norm(ru), en);
        if (!/[<>"'(){}]/.test(ru)) parts.push(ru);
    }
    parts.sort((a, b) => b.length - a.length);
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    re = new RegExp("(?<![А-Яа-яЁё])(?:" + parts.map(esc).join("|") + ")(?![А-Яа-яЁё])", "g");
    return true;
}
function norm(s) { return s.replace(/\s+/g, " ").trim(); }
function translit(s) {
    return s.replace(/[А-Яа-яЁё]+/g, w => {
        const out = [...w].map(ch => { const lo = ch.toLowerCase(), t = TR[lo] ?? ch; return ch === lo ? t : t.charAt(0).toUpperCase() + t.slice(1); }).join("");
        return out;
    });
}
function t(s) {
    if (lang !== "en" || !s || !CY.test(s) || !prepare()) return s;
    const hit = cache.get(s);
    if (hit !== undefined) return hit;
    const n = norm(s);
    let out = exact.get(n);
    if (out !== undefined) {
        // сохраняем пробелы по краям исходного текста
        const lead = s.match(/^\s*/)[0], tail = s.match(/\s*$/)[0];
        out = lead + out + tail;
    } else {
        out = s.replace(re, m => exact.get(m) ?? m);
        if (CY.test(out)) { (window.__i18nMiss = window.__i18nMiss || new Set()).add(n); out = translit(out); }
    }
    if (cache.size > 20000) cache.clear();
    cache.set(s, out);
    return out;
}

const ATTRS = ["placeholder", "title", "aria-label"];
function walk(node) {
    if (node.nodeType === 3) {
        const v = node.nodeValue;
        if (v && CY.test(v)) { const n = t(v); if (n !== v) node.nodeValue = n; }
        return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "TEXTAREA") return;
    for (const a of ATTRS) {
        const v = node.getAttribute && node.getAttribute(a);
        if (v && CY.test(v)) node.setAttribute(a, t(v));
    }
    if (tag === "INPUT" && (node.type === "button" || node.type === "submit") && CY.test(node.value)) node.value = t(node.value);
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
}

function start() {
    if (lang !== "en") return;
    const go = () => {
        if (!prepare()) return setTimeout(go, 50);
        document.documentElement.lang = "en";
        document.title = t(document.title);
        walk(document.body);
        new MutationObserver(list => {
            for (const m of list) {
                if (m.type === "characterData") walk(m.target);
                else if (m.type === "attributes") walk(m.target);
                else m.addedNodes.forEach(walk);
            }
        }).observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS});
    };
    if (document.body) go(); else document.addEventListener("DOMContentLoaded", go);
    // Текст на холсте (карта, мастерская) и системные окна Telegram
    const C = CanvasRenderingContext2D.prototype;
    for (const f of ["fillText", "strokeText", "measureText"]) {
        const orig = C[f];
        C[f] = function (txt, ...rest) { return orig.call(this, typeof txt === "string" ? t(txt) : txt, ...rest); };
    }
    const wa = window.Telegram && Telegram.WebApp;
    if (wa) {
        for (const f of ["showAlert", "showConfirm"]) if (wa[f]) { const o = wa[f].bind(wa); wa[f] = (msg, ...r) => o(t(msg), ...r); }
        if (wa.showPopup) { const o = wa.showPopup.bind(wa); wa.showPopup = (p, ...r) => o({...p, title: t(p.title || ""), message: t(p.message || ""), buttons: (p.buttons || []).map(b => ({...b, text: t(b.text || "")}))}, ...r); }
    }
    for (const f of ["alert", "confirm"]) { const o = window[f]; window[f] = msg => o(t(String(msg))); }
}

function set(l) {
    try { localStorage.setItem(KEY, l); } catch (e) {}
    location.reload();
}
function render() {
    const box = document.getElementById("lang-picker");
    if (!box) return;
    box.innerHTML = [["ru", "🇷🇺", "Русский"], ["en", "🇬🇧", "English"]].map(([id, f, n]) =>
        `<button class="th-opt ${id === lang ? "on" : ""}" onclick="I18N.set('${id}')"><span class="lp-flag">${f}</span><b>${n}</b></button>`).join("");
}
start();
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render); else render();
return { t, set, render, get lang() { return lang; } };
})();
