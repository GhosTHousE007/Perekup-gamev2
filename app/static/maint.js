// Плашка «Технические работы» и автоперезагрузка после обновления.
// Сервер говорит: включены ли техработы и какая сейчас сборка. Если сборка сменилась —
// значит выкатили обнову: показываем «Обновление готово» и перезапускаем игру.
(() => {
    const BUILD = document.querySelector('meta[name="build"]')?.content || "";
    const KNOWN = BUILD && !BUILD.startsWith("__");
    const TIPS = {
        manual: ["Подтягиваем гайки…", "Меняем масло серверу…", "Продуваем карбюратор…", "Проверяем тормоза…", "Полируем кузов…", "Сверяем VIN-номера…"],
        deploy: ["Загружаем новые детали…", "Собираем двигатель…", "Красим кузов новой версии…", "Заливаем свежее масло…", "Прогреваем мотор…", "Последняя проверка…"],
    };
    let el = null, mode = null, tipTimer = null, pollTimer = null, skipped = false, reloading = false, pct = 0;

    const gear = (r, teeth, cls) => {
        let d = "";
        for (let i = 0; i < teeth; i++) d += `<rect x="-${r * 0.17}" y="-${r * 1.28}" width="${r * 0.34}" height="${r * 0.42}" rx="${r * 0.06}" transform="rotate(${(360 / teeth) * i})"/>`;
        return `<g class="${cls}"><circle r="${r}"/>${d}<circle r="${r * 0.38}" class="mt-hole"/></g>`;
    };

    function build() {
        el = document.createElement("div");
        el.id = "maint";
        el.className = "splash maint";
        el.innerHTML = `
            <div class="splash-glow splash-glow-1"></div>
            <div class="splash-glow splash-glow-2"></div>
            <div class="mt-sparks">${"<i></i>".repeat(10)}</div>
            <div class="splash-road"><span></span><span></span><span></span><span></span><span></span><span></span></div>
            <div class="splash-center">
                <div class="splash-logo mt-logo">
                    <svg viewBox="-50 -50 100 100" class="mt-gears">
                        <g transform="translate(-9,-7)">${gear(19, 10, "mt-g1")}</g>
                        <g transform="translate(20,17)">${gear(12, 8, "mt-g2")}</g>
                    </svg>
                    <span class="mt-done">🚀</span>
                </div>
                <h1 class="splash-title mt-title"></h1>
                <div class="splash-tagline mt-tag"></div>
            </div>
            <div class="splash-panel mt-panel">
                <p class="mt-text"></p>
                <div class="splash-progress-head"><span class="mt-tip"></span><span class="splash-percent mt-pct"></span></div>
                <div class="splash-track"><div class="splash-fill mt-fill"></div></div>
                <button class="mt-skip hidden" type="button">Войти как админ</button>
            </div>`;
        document.body.appendChild(el);
        if (window.NewYear && NewYear.on) NewYear.splash(el);
        el.querySelector(".mt-skip").addEventListener("click", () => { skipped = true; hide(); });
    }

    function title(text) {
        const h = el.querySelector(".mt-title");
        if (h.dataset.t === text) return;
        h.dataset.t = text;
        h.innerHTML = [...text].map((ch, i) => `<span style="animation-delay:${0.15 + i * 0.05}s">${ch === " " ? "&nbsp;" : ch}</span>`).join("");
    }

    function tips(list) {
        clearInterval(tipTimer);
        const tip = el.querySelector(".mt-tip");
        let i = 0;
        tip.textContent = list[0];
        tipTimer = setInterval(() => {
            tip.classList.add("swap");
            setTimeout(() => { i = (i + 1) % list.length; tip.textContent = list[i]; tip.classList.remove("swap"); }, 200);
        }, 2600);
    }

    function show(r) {
        const m = r.reason === "deploy" ? "deploy" : "manual";
        if (!el) build();
        el.classList.remove("leaving", "ready");
        document.body.classList.add("maint-on");
        if (mode !== m) {
            mode = m;
            el.dataset.mode = m;
            title(m === "deploy" ? "ОБНОВЛЕНИЕ" : "ТЕХРАБОТЫ");
            el.querySelector(".mt-tag").textContent = m === "deploy" ? "Заезжаем на новую версию" : "Мастера уже под капотом";
            el.querySelector(".mt-pct").textContent = "";
            el.querySelector(".mt-fill").style.width = "";
            tips(TIPS[m]);
        }
        el.querySelector(".mt-text").textContent = r.text || (m === "deploy"
            ? "Выкатываем обновление игры. Как только всё будет готово, игра сама перезапустится — ничего нажимать не нужно."
            : "Мы улучшаем игру. Скоро всё заработает — плашка исчезнет сама, игру перезапускать не нужно.");
        el.querySelector(".mt-skip").classList.toggle("hidden", !r.admin);
        requestAnimationFrame(() => el.querySelector(".mt-panel").classList.add("visible"));
        schedule(4000);
    }

    function hide() {
        if (!el || el.classList.contains("leaving")) return;
        clearInterval(tipTimer);
        el.classList.add("leaving");
        document.body.classList.remove("maint-on");
        const old = el;
        el = null; mode = null;
        setTimeout(() => old.remove(), 800);
        schedule(15000);
    }

    // Финал: зелёный экран, полоса до 100%. newBuild — перезапуск на новую версию, без него — просто открываем игру.
    function ready(newBuild) {
        if (reloading) return;
        reloading = true;
        const restart = !!newBuild;
        if (!el) build();
        el.classList.remove("leaving");
        el.classList.add("ready");
        el.dataset.mode = "ready";
        document.body.classList.add("maint-on");
        title("ГОТОВО");
        el.querySelector(".mt-done").textContent = restart ? "🚀" : "✅";
        el.querySelector(".mt-tag").textContent = restart ? "Новая версия уже здесь" : "Техработы завершены";
        el.querySelector(".mt-text").textContent = restart ? "Обновление установлено. Перезапускаем игру…" : "Всё починили и проверили. Открываем игру — приятной перекупки!";
        el.querySelector(".mt-skip").classList.add("hidden");
        clearInterval(tipTimer);
        el.querySelector(".mt-tip").textContent = restart ? "Запускаем новую версию…" : "Открываем игру…";
        requestAnimationFrame(() => el.querySelector(".mt-panel").classList.add("visible"));
        const fill = el.querySelector(".mt-fill"), num = el.querySelector(".mt-pct");
        const t0 = performance.now();
        const step = now => {
            pct = Math.min(100, ((now - t0) / 1600) * 100);
            const e = 100 * (1 - Math.pow(1 - pct / 100, 3));
            fill.style.width = e + "%";
            num.textContent = Math.round(e) + "%";
            if (pct < 100) requestAnimationFrame(step);
            else if (restart) setTimeout(() => {
                // Плашку НЕ убираем: она остаётся на экране, пока страница не заменится новой версией.
                // Иначе на секунду мелькает старая игра, и только потом перезапуск.
                el.querySelector(".mt-tip").textContent = "Перезапускаем…";
                const url = new URL(location.href);
                url.searchParams.set("b", newBuild);
                location.replace(url.toString());   // хеш с данными Telegram сохраняется
            }, 350);
            else setTimeout(() => {
                el.classList.add("leaving");
                setTimeout(() => {
                    // техработы сняли без новой версии — плашка улетает, игра снова доступна
                    const old = el;
                    el = null; mode = null; reloading = false;
                    document.body.classList.remove("maint-on");
                    // игра «выезжает» так же, как после загрузочного экрана
                    document.body.classList.remove("entering"); void document.body.offsetWidth;
                    document.body.classList.add("entering");
                    setTimeout(() => document.body.classList.remove("entering"), 1800);
                    setTimeout(() => old && old.remove(), 800);
                    schedule(15000);
                }, 450);
            }, 350);
        };
        requestAnimationFrame(step);
    }

    async function check() {
        if (reloading) return;
        if (document.hidden && !el) return schedule(15000);      // свёрнутая игра не спрашивает; вернутся — проверим сразу
        let r = null;
        try {
            const headers = {};
            const init = window.Telegram?.WebApp?.initData;
            if (init) headers["X-Telegram-Init-Data"] = init;
            const res = await fetch("/api/maintenance?_=" + Date.now(), { headers, cache: "no-store" });
            if (res.ok) r = await res.json();
        } catch (e) { /* во время выкладки сервер может не отвечать — просто ждём */ }
        if (!r) { schedule(el ? 4000 : 15000); return; }
        const fresh = KNOWN && r.build && r.build !== BUILD;
        if (fresh && !r.on) return ready(r.build);
        if (r.on && !skipped) show(r);
        else if (!r.on && el && !el.classList.contains("leaving")) { skipped = false; ready(null); }   // красивое «Готово»
        else { if (!r.on) skipped = false; hide(); schedule(15000); }
    }

    function schedule(ms) {
        clearTimeout(pollTimer);
        pollTimer = setTimeout(check, ms);
    }

    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
    // Игра и так отмечается на сервере раз в 12 секунд — заодно узнаём про техработы и новую версию.
    // Отдельно спрашиваем, только если отметок нет: игра закрыта, свёрнута или сервер молчит.
    function beat(m) {
        if (!m || reloading) return;
        if (m.on || el || (KNOWN && m.build !== BUILD)) check();
        else schedule(30000);
    }

    window.Maint = { check, beat };
    check();
})();
