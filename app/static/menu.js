// Главное меню: верхняя плашка игрока и лента событий над «Телефоном» — сюжет, торги, война районов, уведомления.
// Карточки наполняют свои файлы (empire.js, torgi.js, war.js), здесь только показ: сначала самое горячее, потом по кругу.
window.Menu = (() => {
    const $ = id => document.getElementById(id);
    const mi = n => `<svg class="mi" aria-hidden="true"><use href="#mi-${n}"/></svg>`;
    const EVERY = 7000, AFTER_TOUCH = 15000;
    let last = 0, held = 0, seen = "", at = -1;

    // карточка ленты: значок, название, подпись, справа — цифра
    const card = (icon, title, sub, right = "") => `<i class="mm-ic">${mi(icon)}</i><span><b>${title}</b><small>${sub}</small></span>${right}`;
    const cards = () => [...($("mm-ev-in")?.children || [])].filter(e => !e.classList.contains("hidden") && !e.classList.contains("ul-hide"));
    const heat = e => e.matches(".st-live") ? 6 : e.matches(".menu-war.live") ? 5 : e.matches(".menu-story.ready, .cash") ? 4 : e.matches(".bad, .st-soon") ? 3 : e.id === "menu-bell" ? 2 : e.id === "menu-mp" ? 1 : 0;
    const index = list => { const b = $("mm-ev-in"), w = b.clientWidth + 8; return Math.max(0, Math.min(list.length - 1, Math.round(b.scrollLeft / w))); };

    function dots() {
        const list = cards(), box = $("mm-dots"), i = list.length ? index(list) : 0, key = `${list.map(e => e.id)}|${i}`;
        if (!box || key === seen) return;
        seen = key; at = i;
        $("mm-ev").classList.toggle("many", list.length > 1);
        box.innerHTML = list.length > 1 ? list.map((_, n) => `<i class="${n === i ? "on" : ""}"></i>`).join("") : "";
    }
    function go(e, smooth) {
        const b = $("mm-ev-in"), list = cards(), i = list.indexOf(e);
        if (!b || i < 0) return;
        const left = i * (b.clientWidth + 8);
        if (smooth && b.scrollTo) b.scrollTo({ left, behavior: "smooth" }); else b.scrollLeft = left;
        last = Date.now();
        setTimeout(dots, smooth ? 420 : 0);
    }
    // открыли меню — на виду самое горячее
    function hottest() {
        const list = cards();
        if (!list.length) return dots();
        go(list.reduce((a, b) => heat(b) > heat(a) ? b : a), false);
        dots();
    }
    let opened = false;
    function tick() {
        const on = typeof currentScreen !== "undefined" && currentScreen === "menu" && !document.hidden;
        if (!on) { opened = false; return; }
        if (!opened) { opened = true; return hottest(); }
        dots();
        const list = cards(), now = Date.now();
        if (list.length < 2 || now - last < EVERY || now - held < AFTER_TOUCH || document.querySelector(".tip-ov")) return;
        go(list[(index(list) + 1) % list.length], true);
    }

    // ---------- плашка игрока ----------
    function player(st) {
        const xp = Number(st.xp || 0), next = Number(st.next_level_xp || 500), pct = Math.min(100, next ? xp / next * 100 : 0);
        const ring = $("xp-ring");
        if (ring) { ring.style.strokeDasharray = `${pct.toFixed(1)} 100`; ring.style.opacity = pct >= 1 ? 1 : 0; }
        $("level").textContent = st.level;
        balance(st.balance);
        const e = st.empire || {}, title = e.title || (e.prestige_title !== "Никто" && e.prestige_title);
        $("menu-rank").textContent = title || `Уровень ${st.level}`;
    }
    const balance = v => { const e = $("menu-balance"); if (e) e.textContent = money(v); };

    function boot() {
        const b = $("mm-ev-in");
        if (!b) return;
        b.addEventListener("scroll", () => { clearTimeout(boot.t); boot.t = setTimeout(dots, 60); }, { passive: true });
        for (const ev of ["pointerdown", "touchstart", "wheel"]) b.addEventListener(ev, () => { held = Date.now(); }, { passive: true });
        setInterval(tick, 1000);
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
    return { mi, card, player, balance, refresh: () => { opened = false; tick(); } };
})();
