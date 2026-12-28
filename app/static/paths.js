// Пути к легендам: у каждой машины музея есть свой способ её добыть, кроме онлайн-торгов. Лист открывается из музея
// и с экрана «Сюжет»; что уже сделано и чего не хватает, считает сервер (quests.py).
window.Paths = (() => {
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const num = n => Math.round(Number(n) || 0).toLocaleString("ru-RU");
    const rub = n => `${num(n)} ₽`;
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };
    const post = (url, body) => api(url, { method: "POST", body: JSON.stringify(body || {}) });
    let D = null, extra = "", busy = false, timer = null, skew = 0;

    async function open(footer = "") {
        extra = footer;
        let el = $("way");
        if (!el) {
            el = document.createElement("div"); el.id = "way"; el.className = "em-modal way";
            el.onclick = e => { if (e.target === el) close(); };
            el.innerHTML = `<div class="em-sheet"><div class="sheet-handle"></div><div id="way-body"><p class="muted">Загружаем…</p></div></div>`;
            document.body.appendChild(el);
            drag(el.firstElementChild);
        }
        el.classList.add("on"); hapt();
        await load();
        const box = el.querySelector(".way-list");
        if (box && window.Empire && Empire.stagger) Empire.stagger(box);
        clearInterval(timer);
        timer = setInterval(() => document.querySelectorAll("#way [data-until]").forEach(x => { x.textContent = left(x.dataset.until); }), 1000);
    }
    function close() { clearInterval(timer); $("way")?.classList.remove("on"); }
    // потянуть лист за шапку вниз — закрыть
    function drag(sh) {
        let y0 = null, dy = 0;
        sh.addEventListener("pointerdown", e => { if (sh.scrollTop > 0 || !e.target.closest(".sheet-handle, .way-h")) return; y0 = e.clientY; dy = 0; sh.style.transition = "none"; });
        sh.addEventListener("pointermove", e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; });
        const up = () => { if (y0 == null) return; y0 = null; sh.style.transition = "transform .25s ease"; sh.style.transform = ""; if (dy > 70) close(); };
        sh.addEventListener("pointerup", up); sh.addEventListener("pointercancel", up);
    }

    async function load() {
        try { D = await api("/api/paths"); skew = new Date(D.now).getTime() - Date.now(); render(); }
        catch (e) { const b = $("way-body"); if (b && !D) b.innerHTML = `<p class="muted">${esc(e.message)}</p>`; else toast(e.message, "error"); }
    }

    const left = iso => {
        const s = Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now() - skew) / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
        return d ? `${d} дн. ${h} ч` : h ? `${h} ч ${String(m).padStart(2, "0")} мин` : m ? `${m} мин` : `${s} с`;
    };
    const ORDER = { ready: 0, run: 1, open: 2, got: 3, done: 3 };

    function render() {
        const b = $("way-body");
        if (!b || !D) return;
        const y = b.parentElement.scrollTop;
        const list = D.paths.map((p, i) => ({ p, i })).sort((a, c) => ORDER[a.p.state] - ORDER[c.p.state] || a.i - c.i).map(x => x.p);
        b.innerHTML = `
            <div class="way-h"><i>🗺️</i><div><b>Пути к легендам</b><small>Пройдено ${D.closed} из ${D.total}</small></div><button class="mu-pan-x" onclick="Paths.close()" aria-label="Закрыть">✕</button></div>
            <div class="way-list">${list.map(cardHTML).join("")}</div>
            <div class="way-else"><b>Где ещё они попадаются</b>
                <p><i>🔨</i>На онлайн-торгах под покрывалом. В ${D.prime}:00 по Москве там всегда легенда, в другие часы с шансом ${D.chance}%.</p>
                <p><i>🛒</i>На авторынке иногда продают одну за миллиард.</p>
                <p><i>🥇</i>Лучший перекуп города в конце недели получает случайную.</p></div>
            ${extra}`;
        b.parentElement.scrollTop = y;
    }

    function cardHTML(p) {
        const off = p.state === "done" || p.state === "got";
        const head = `<div class="way-c-h"><i>${p.icon}</i><div><b>${esc(p.title)}</b><small>${esc(p.name)}</small></div>${off ? `<em>✓</em>` : ""}</div>`;
        if (off) return `<div class="way-c off">${head}<p class="way-note">${esc(p.note)}</p></div>`;
        const btn = p.button, bal = Number(D.balance);
        const lock = btn && (btn.need || (btn.cost && btn.cost > bal ? "Не хватает денег" : ""));
        return `<div class="way-c ${p.state}">${head}
            <p>${esc(p.text)}</p>
            ${p.starts ? `<div class="way-until"><span>До больших торгов</span><b data-until="${esc(p.starts)}">${left(p.starts)}</b></div>` : ""}
            ${p.lines.map(lineHTML).join("")}
            ${p.parts ? `<div class="way-parts">${p.parts.map(x => `<span class="${x.have ? "on" : ""}"><i>${x.icon}</i>${esc(x.title)}</span>`).join("")}</div>` : ""}
            ${p.sales ? salesHTML(p.sales) : ""}
            ${p.note ? `<p class="way-note">${esc(p.note)}</p>` : ""}
            ${btn ? `<button class="${p.state === "ready" ? "primary-button" : "secondary-button"} way-btn" ${lock ? "disabled" : ""} onclick="Paths.act('${p.key}', '${btn.act}', this)">${esc(lock || btn.label)}</button>` : ""}</div>`;
    }
    const lineHTML = l => `<div class="way-line ${l.ok ? "ok" : ""}"><div><span>${l.ok ? "✅ " : ""}${esc(l.text)}</span>${l.goal > 1 ? `<b>${num(l.value)} / ${num(l.goal)}</b>` : ""}</div>
        ${l.goal > 1 ? `<div class="tk-pb"><i style="width:${Math.min(100, l.value / l.goal * 100)}%"></i></div>` : ""}</div>`;
    // «Волга»: с каких продаж можно отдать прибыль
    const salesHTML = list => list.length
        ? `<div class="way-sales">${list.map(s => `<div><span>${esc(s.car)}<small>прибыль ${rub(s.profit)}</small></span><button ${s.profit > D.balance ? "disabled" : ""} onclick="Paths.give(${Number(s.id)}, this)">Отдать</button></div>`).join("")}</div>`
        : `<div class="way-empty">Продай машину, и её прибыль появится здесь</div>`;

    // ---------- действия ----------
    const GO = { garage: "garage", life: "life", war: "season", invite: "invite" };
    async function act(key, what, btn) {
        if (what === "mp") { close(); Torgi.open(); return; }
        if (what === "plates") { close(); Nomera.open(); return; }
        if (GO[what]) { close(); showScreen(GO[what]); return; }
        const p = D.paths.find(x => x.key === key);
        if (p.button.cost && !(await askConfirm(`${p.button.label}. Согласен?`))) return;
        run(what, { key }, btn);
    }
    function give(id, btn) { run("give", { id }, btn); }

    async function run(what, body, btn) {
        if (busy) return;
        busy = true; if (btn) btn.disabled = true;
        const r0 = btn ? btn.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
        try {
            const r = await post(`/api/paths/${what}`, body);
            haptic("success");
            if (window.Empire && Empire.burst) Empire.burst(r0.left + r0.width / 2, r0.top + r0.height / 2, what === "give" ? { emoji: ["🧸", "🎈", "💛"], n: 16 } : { n: r.legend ? 60 : 24, power: r.legend ? 1.4 : 1 });
            if (!r.legend || !window.LegendFX) toast(r.message, "success", 5000);
            if (r.legend) {                        // праздник «Новая легенда!» покажет LegendFX; в музее он не всплывает — выходим в меню
                close();
                if (currentScreen === "museum") showScreen("menu");
            }
            if (window.loadState) await loadState().catch(() => {});
            if (!r.legend) await load();
        } catch (e) { toast(e.message, "error", 4500); if (btn) btn.disabled = false; load(); }
        busy = false;
    }

    // Карточка на экране «Сюжет»
    const cardForStory = () => `<button class="way-enter" onclick="Paths.open()"><i>🗺️</i><span><b>Пути к легендам</b><small>Семь историй, и в конце каждой машина для музея</small></span><em>›</em></button>`;

    return { open, close, act, give, cardForStory };
})();
