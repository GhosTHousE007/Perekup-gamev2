// Язык интерфейса. Русский — исходный. Английский: словарь фраз (i18n_en.js) применяется ко всему,
// что появляется на экране (текст, подсказки, холст), остатки кириллицы транслитерируются.
window.I18N = (() => {
const KEY = "ui-lang";
let lang = "ru";
try { lang = localStorage.getItem(KEY) || "ru"; } catch (e) {}
if (lang === "en") document.write('<script src="' + Assets.url("i18n_en.js") + '"><\/script>');

const CY = /[А-Яа-яЁё]/;
const TR = {а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"yo",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"kh",ц:"ts",ч:"ch",ш:"sh",щ:"shch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya"};
const cache = new Map();
let exact = null, re = null, pats = null;
const SENT = /(?<=(?:[А-Яа-яЁёA-Za-z0-9»")]{4,}[.]|[!?…]))\s+(?=[«"А-ЯЁA-Z0-9🚗💥🔧⏰])/;
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function prepare() {
    if (exact || !window.I18N_EN) return !!exact;
    exact = new Map();
    const parts = [];
    for (const [ru, en] of Object.entries(window.I18N_EN)) {
        exact.set(norm(ru), en);
        if (!/[<>"'(){}]/.test(ru)) parts.push(ru);
    }
    parts.sort((a, b) => b.length - a.length);
    re = new RegExp("(?<![А-Яа-яЁё])(?:" + parts.map(escRe).join("|") + ")(?![А-Яа-яЁё])", "g");
    // Шаблоны с подстановками: «Ты купил {} за {} ₽» → «You bought {1} for {2} ₽»
    // {} — любой текст, {#} — число (1 234,5), {t} — время 09:30
    const GROUP = { "{}": "(.+?)", "{#}": "([+\\-−]?\\d(?:[\\d \\u00a0\\u202f.,]*\\d)?)", "{t}": "(\\d{1,2}:\\d{2})" };
    pats = Object.entries(window.I18N_EN_P || {}).map(([ru, en]) => {
        const r = norm(ru);
        const parts = r.split(/\{[#t]?\}/), holes = r.match(/\{[#t]?\}/g) || [];
        let src = "^";
        parts.forEach((p, i) => { src += escRe(p); if (i < holes.length) src += GROUP[holes[i]]; });
        return { rx: new RegExp(src + "$", "s"), en, w: r.replace(/\{[#t]?\}/g, "").length + holes.filter(h => h !== "{}").length * 3, dot: r.includes("·"), multi: SENT.test(r) };
    }).sort((a, b) => b.w - a.w);
    return true;
}
// Числа по-английски: «1,5» → «1.5», «450 000» → «450,000»
function numFix(s) {
    return s.replace(/(?<=\d),(?=\d{1,2}(?!\d))/g, ".").replace(/(?<=\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, ",");
}
let depth = 0;
// Несколько предложений: переводим каждое отдельно (у каждого больше шансов на точное совпадение или шаблон)
function bySentences(n) {
    const parts = n.split(SENT);
    if (parts.length < 2) return undefined;
    depth++;
    try { return parts.map(p => CY.test(p) ? t(p) : p).join(" "); } finally { depth--; }
}
function byPattern(n) {
    for (const p of pats) {
        const m = p.rx.exec(n);
        if (!m) continue;
        // «·» делит строку на части — их переводит шаблон «{} · {}», а не шаблон единиц вроде «{} машин»
        if (!p.dot && m.slice(1).some(v => v && v.includes(" · "))) continue;
        // в подстановку попало несколько предложений — пусть их разберёт перевод по предложениям
        if (!p.multi && m.slice(1).some(v => v && SENT.test(v))) continue;
        depth++;
        try {
            return p.en.replace(/\{(\d)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, i, one, many) => {
                const v = m[+i] ?? "";
                if (one !== undefined) {                 // {1|car|cars} — форма слова по числу
                    const num = parseFloat(v.replace(/[ \u00a0\u202f]/g, "").replace(",", "."));
                    return num === 1 ? one : many;
                }
                return depth < 4 && CY.test(v) ? t(v) : v;
            });
        } finally { depth--; }
    }
    return null;
}
function norm(s) { return s.replace(/\s+/g, " ").trim(); }
function translit(s) {
    return s.replace(/[А-Яа-яЁё]+/g, w => {
        const out = [...w].map(ch => { const lo = ch.toLowerCase(), t = TR[lo] ?? ch; return ch === lo ? t : t.charAt(0).toUpperCase() + t.slice(1); }).join("");
        return out;
    });
}
// Буквы на номерах машин похожи на латинские: «О777РЕ 86» пишем как O777PE 86, а не транслитом
const LOOK = { А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", У: "Y", Х: "X" };
const look = s => s.replace(/[АВЕКМНОРСТУХ]/g, c => LOOK[c]);
const PLATE = /(?<![А-Яа-яЁё])[АВЕКМНОРСТУХ]\d{3}[АВЕКМНОРСТУХ]{2}(?= ?\d{2,3}(?!\d))|(?<=(?:Серия|Буквы|буквы|Три|букву) «)[АВЕКМНОРСТУХ]{1,3}(?=»)/g;
function t(s) {
    if (lang !== "en" || !s || !CY.test(s) || !prepare()) return s;
    const hit = cache.get(s);
    if (hit !== undefined) return hit;
    const n = norm(s).replace(PLATE, look);
    let out = exact.get(n);
    if (out === undefined) out = byPattern(n) ?? undefined;
    if (out === undefined && depth < 4) out = bySentences(n);
    if (out !== undefined) {
        // сохраняем пробелы по краям исходного текста
        const lead = s.match(/^\s*/)[0], tail = s.match(/\s*$/)[0];
        out = lead + out + tail;
    } else {
        (window.__i18nFrag = window.__i18nFrag || new Set()).add(n);
        out = s.replace(PLATE, look).replace(re, m => exact.get(m) ?? m);
        if (CY.test(out)) { (window.__i18nMiss = window.__i18nMiss || new Set()).add(n); out = translit(out); }
    }
    out = numFix(out);
    if (cache.size > 20000) cache.clear();
    cache.set(s, out);
    return out;
}

const ATTRS = ["placeholder", "title", "aria-label"];
// Короткие подписи полей «от/до» — только в атрибутах (одна буква «С» в тексте — это инициал на аватарке)
const ATTR_ONLY = { "От": "From", "До": "To", "С": "From", "По": "To", "от": "from", "до": "to", "с": "from", "по": "to" };
function walk(node) {
    if (node.nodeType === 3) {
        const v = node.nodeValue;
        if (v && CY.test(v)) { const n = t(v); if (n !== v) node.nodeValue = n; }
        else if (v && lang === "en" && /\d[ \u00a0\u202f]\d{3}|\d,\d/.test(v)) { const n = numFix(v); if (n !== v) node.nodeValue = n; }
        return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "TEXTAREA") return;
    for (const a of ATTRS) {
        const v = node.getAttribute && node.getAttribute(a);
        if (v && CY.test(v)) node.setAttribute(a, ATTR_ONLY[v] || t(v));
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
return { t, look, set, render, get lang() { return lang; } };
})();
