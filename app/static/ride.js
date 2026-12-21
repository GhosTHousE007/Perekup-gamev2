// Заставка «приезд на осмотр»: карта города, машина едет по улицам к продавцу
// (или покупатель подъезжает к твоему гаражу), камера летит следом, а на месте —
// карточка «Перейти к осмотру».
(() => {
    const played = new Set();
    const $ = id => document.getElementById(id);
    const hash = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
    const AVA = ["#5b8def", "#3ccf7a", "#e0703d", "#a66cf0", "#e04b6b", "#2bb6b0"];
    const BUYER_COLORS = ["#2f5fb3", "#e8eef7", "#1f2329", "#8a96a8", "#2e7d4f", "#c43a31"];

    function should(item) {
        if (!item || !window.IsoCity || !window.World) return false;
        if (item.status !== "arrived" || item.inspected || played.has(item.id)) return false;
        const W = World.data && World.data();
        if (!W || !W.city || !item.car || item.car.city !== W.city) return false;
        if (W.travel && W.travel.status !== "done") return false;
        return true;
    }

    function play(item) {
        played.add(item.id);
        const W = World.data();
        const buy = item.kind !== "sell";
        const person = item.person || (buy ? "Продавец" : "Покупатель");
        const car = item.car || {};
        const gs = typeof gameState !== "undefined" ? gameState : null;
        const mine = (W.cars || []).find(c => c.city === W.city && !c.on_tow && !c.listed) || (gs?.garage || []).find(c => c.city === W.city && !c.on_tow);
        const icon = buy ? (mine ? "🚗" : "🚕") : "🚙";
        const color = buy ? (mine?.color_hex || "#ff9f32") : BUYER_COLORS[hash(person) % BUYER_COLORS.length];
        const title = buy ? "Едешь на осмотр" : "Покупатель едет к тебе";
        const sub = buy
            ? `${mine ? `На своей ${safe(mine.name)}` : "На такси"} · к продавцу ${safe(person)}`
            : `${safe(person)} хочет посмотреть ${safe(car.name || "машину")}`;

        const el = document.createElement("div");
        el.id = "ride";
        el.className = "ride";
        el.innerHTML = `
            <div id="ride-map"></div>
            <div class="ride-bars"><i></i><i></i></div>
            <div class="ride-top">
                <div class="ride-pill"><span class="ride-ico">${icon}</span><div><b>${title}</b><small>${sub}</small></div></div>
                <button class="ride-skip" type="button">Пропустить<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M4 5l9 7-9 7zM14 5l9 7-9 7z"/></svg></button>
            </div>
            <div class="ride-eta"><span>⏱ <b id="ride-min">–</b> мин</span><div class="ride-bar"><i id="ride-bar"></i></div><em id="ride-addr"></em></div>
            <div class="ride-stamp" id="ride-stamp">${buy ? "📍 Ты на месте" : "🚙 Покупатель приехал"}</div>
            <div class="ride-card" id="ride-card"></div>`;
        document.body.appendChild(el);
        document.body.classList.add("locked");
        requestAnimationFrame(() => el.classList.add("on"));

        // 3D-встреча после приезда: пока едем, подгружаем сцену
        const meet3d = !!(window.Meet3D && Meet3D.supported());
        if (meet3d) Meet3D.preload().catch(() => {});

        const box = $("ride-map");
        const iso = IsoCity.mount(box, { city: W.city, cinematic: true });
        box.style.pointerEvents = "none";
        const ctrl = iso.ride({
            from: buy ? W.place : "edge",
            spot: buy ? hash(item.car_id || car.id || person) : null,
            toPlace: buy ? null : (["garage", "home"].includes(W.place) ? W.place : "garage"),
            color, icon,
            parkedColor: car.color_hex || "#c43a31",
            label: buy ? null : (W.place === "home" ? "Дом" : "Гараж"),
            pin: { name: person, color: AVA[hash(person) % AVA.length] },
            onProgress: (u, e) => {
                $("ride-min").textContent = Math.max(0, Math.ceil(ctrl ? ctrl.minutes * (1 - e) : 0));
                $("ride-bar").style.width = `${(e * 100).toFixed(1)}%`;
            },
        });
        $("ride-min").textContent = ctrl.minutes;
        $("ride-addr").textContent = buy ? `${ctrl.street || ""}` : (W.place === "home" ? "к тебе домой" : "к твоему гаражу");
        el.querySelector(".ride-skip").addEventListener("click", () => ctrl.skip());

        return new Promise(resolve => {
            ctrl.finished.then(() => {
                haptic("success");
                el.classList.add("arrived");
                const ready = meet3d
                    ? Promise.race([Meet3D.preload().then(() => true, () => false), new Promise(r => setTimeout(() => r(false), 5000))])
                    : Promise.resolve(false);
                setTimeout(() => ready.then(ok => {
                    if (!ok) { showCard(); box.style.pointerEvents = ""; return; }
                    // дальше — сцена встречи поверх карты; карту убираем, когда сцена проявилась
                    resolve("meet");
                    setTimeout(() => {
                        iso.destroy();
                        el.remove();
                        if (typeof currentScreen !== "undefined" && currentScreen === "map") World.render();
                    }, 900);
                }), 1150);
            });

            function showCard() {
                const photo = window.marketCarPhoto ? marketCarPhoto(car) : carImageHTML(car, "small");
                const ava = AVA[hash(person) % AVA.length];
                $("ride-card").innerHTML = `
                    <div class="ride-person">
                        <span class="ride-ava" style="background:${ava}">${safe(String(person)[0] || "?")}<i></i></span>
                        <div><b>${safe(person)}</b><small>${buy ? `ждёт у машины${ctrl.street ? " · " + safe(ctrl.street) : ""}` : "приехал и ждёт у ворот"}</small></div>
                    </div>
                    <div class="ride-car">
                        <span class="ride-ph">${photo}</span>
                        <div><b>${safe(car.name || "")}</b><small>${safe(car.year || "")} · ${km(car.mileage)}</small>
                            <em>${buy ? "Цена сейчас" : "Предлагает"} <strong>${money(item.price || 0)}</strong></em></div>
                    </div>
                    <button class="primary-button full big ride-go" type="button">${buy ? "🔍 Перейти к осмотру" : "🔑 Показать машину"}</button>
                    <button class="ride-later" type="button">Позже</button>`;
                $("ride-card").classList.add("on");
                $("ride-card").querySelector(".ride-go").addEventListener("click", () => close("go"));
                $("ride-card").querySelector(".ride-later").addEventListener("click", () => close("later"));
            }

            function close(result) {
                el.classList.add(result === "go" ? "leave-go" : "leave");
                setTimeout(() => {
                    iso.destroy();
                    el.remove();
                    document.body.classList.remove("locked");
                    if (typeof currentScreen !== "undefined" && currentScreen === "map") World.render();
                    resolve(result);
                }, result === "go" ? 520 : 380);
            }
        });
    }

    // ---------- поездки по городу: дом / гараж / мастерская / вокзал ----------
    const PLACE = {
        home: { icon: "🏠", title: "Дом", to: "домой", at: "Ты дома" },
        garage: { icon: "🅿️", title: "Гараж", to: "в гараж", at: "Ты в гараже" },
        workshop: { icon: "🔧", title: "Мастерская", to: "в мастерскую", at: "Ты в мастерской" },
        station: { icon: "🚉", title: "Вокзал", to: "на вокзал", at: "Ты на вокзале" },
        auction: { icon: "🔨", title: "Аукцион", to: "на аукцион", at: "Ты у аукциона" },
    };
    const MODE = {
        car: { icon: "🚗", verb: "Едешь" },
        taxi: { icon: "🚕", verb: "Такси везёт тебя" },
        bus: { icon: "🚌", verb: "Едешь на автобусе" },
        walk: { icon: "🚶", verb: "Идёшь пешком" },
    };
    let moving = false;

    function move(o) {
        const W = World.data();
        const P = PLACE[o.to] || { icon: "📍", title: o.to, to: "", at: "Ты на месте" };
        const M = MODE[o.mode] || MODE.car;
        const tr = o.travel || {};
        const minutes = Math.max(1, Math.round((new Date(tr.arrive_at) - new Date(tr.depart_at)) / 60000) || 10);
        const price = Number(tr.price || 0);
        const car = o.car;
        const sub = o.mode === "car" && car ? `На своей ${safe(car.name)}` : o.mode === "taxi" ? `Такси · ${money(price)}` : o.mode === "bus" ? `Автобус · ${money(price)}` : "Пешком · бесплатно";
        moving = true;

        const el = document.createElement("div");
        el.id = "ride";
        el.className = "ride";
        el.innerHTML = `
            <div id="ride-map"></div>
            <div class="ride-bars"><i></i><i></i></div>
            <div class="ride-top">
                <div class="ride-pill"><span class="ride-ico">${M.icon}</span><div><b>${M.verb} ${P.to}</b><small>${sub}</small></div></div>
                <button class="ride-skip" type="button">Пропустить<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M4 5l9 7-9 7zM14 5l9 7-9 7z"/></svg></button>
            </div>
            <div class="ride-eta"><span>⏱ <b id="ride-min">${minutes}</b> мин</span><div class="ride-bar"><i id="ride-bar"></i></div><em>${P.icon} ${P.title}</em>
                <button class="ride-fee wait" id="ride-fee" type="button"><span class="rf-ico">⏩</span><span class="rf-txt">Считаем перемотку…</span></button></div>
            <div class="ride-stamp" id="ride-stamp">${P.icon} ${P.at}</div>
            <div class="ride-card" id="ride-card"></div>`;
        document.body.appendChild(el);
        document.body.classList.add("locked");
        requestAnimationFrame(() => el.classList.add("on"));

        // ⏩ Перемотка платная: заранее показываем цену, игрок может выбрать «своим ходом» (бесплатно, ждать по игровому времени)
        const arriveLabel = (() => { try { return fmtGame(new Date(tr.arrive_at), { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } })();
        let fee = { price: 0, ok: true, loaded: false }, fast = true;
        const feeBtn = $("ride-fee");
        const renderFee = () => {
            if (!fee.loaded) return;
            feeBtn.classList.remove("wait");
            feeBtn.classList.toggle("slow", !fast);
            feeBtn.classList.toggle("broke", !fee.ok);
            if (!fee.price) { feeBtn.classList.add("free"); feeBtn.innerHTML = `<span class="rf-ico">✓</span><span class="rf-txt">Без ожидания · бесплатно</span>`; return; }
            feeBtn.innerHTML = !fee.ok
                ? `<span class="rf-ico">🕐</span><span class="rf-txt">На перемотку не хватает — будешь на месте в ${arriveLabel}</span>`
                : fast
                    ? `<span class="rf-ico">⏩</span><span class="rf-txt">Без ожидания <b>−${money(fee.price)}</b></span><span class="rf-sw">своим ходом ›</span>`
                    : `<span class="rf-ico">🕐</span><span class="rf-txt">Своим ходом · на месте в ${arriveLabel}</span><span class="rf-sw">⏩ ${money(fee.price)} ›</span>`;
        };
        api("/api/skip/quote?kind=travel").then(q => {
            fee = { price: Number(q.price || 0), ok: Number(q.price || 0) <= Number(q.balance || 0), loaded: true };
            fast = fee.ok;
            renderFee();
        }).catch(() => { fee = { price: 0, ok: false, loaded: true, error: true }; fast = false; feeBtn.classList.add("hidden"); });
        feeBtn.addEventListener("click", () => {
            if (!fee.loaded || !fee.ok || !fee.price || el.classList.contains("arrived")) return;
            fast = !fast;
            haptic("light");
            feeBtn.classList.remove("flip"); void feeBtn.offsetWidth; feeBtn.classList.add("flip");
            renderFee();
        });

        const box = $("ride-map");
        let iso = IsoCity.mount(box, { city: W.city, cinematic: true });
        box.style.pointerEvents = "none";
        // перегон: сначала добираешься до машины (автобус/такси/пешком), потом за руль
        const pre = o.pre && o.pre.mode && o.pre.mode !== "here" && o.pre.from !== o.from ? o.pre : null;
        const f1 = pre ? Math.min(.8, Math.max(.2, (pre.minutes || 1) / minutes)) : 0;
        let skipAll = false;
        const leg = (opt, a, b) => iso.ride({ ...opt, onProgress: (u, e) => {
            const k = a + (b - a) * e;
            $("ride-min").textContent = Math.max(0, Math.ceil(minutes * (1 - k)));
            $("ride-bar").style.width = `${(k * 100).toFixed(1)}%`;
        } });
        const carLeg = () => leg({ from: o.from, toPlace: o.to, vehicle: o.mode, color: car?.color_hex || "#ff9f32", icon: M.icon, label: P.title }, f1, 1);
        let ctrl;
        if (pre) {
            const PM = MODE[pre.mode] || MODE.bus, PP = PLACE[o.from] || P;
            const pill = el.querySelector(".ride-pill");
            pill.innerHTML = `<span class="ride-ico">${PM.icon}</span><div><b>${PM.verb} ${PP.to}</b><small>За ${safe(car?.name || "машиной")}</small></div>`;
            const c1 = leg({ from: pre.from, toPlace: o.from, vehicle: pre.mode, icon: PM.icon, label: PP.title }, 0, f1);
            ctrl = {
                skip: () => { skipAll = true; c1.skip(); },
                finished: c1.finished.then(async () => {
                    // пересел за руль — новая сцена: твоя машина выезжает от гаража
                    const st = $("ride-stamp");
                    st.textContent = `🔑 Сел за руль ${car?.name || ""}`;
                    el.classList.add("swap");
                    haptic("light");
                    await new Promise(r => setTimeout(r, skipAll ? 350 : 1100));
                    el.classList.remove("swap");
                    st.textContent = `${P.icon} ${P.at}`;
                    pill.innerHTML = `<span class="ride-ico">${M.icon}</span><div><b>${M.verb} ${P.to}</b><small>${sub}</small></div>`;
                    iso.destroy();
                    iso = IsoCity.mount(box, { city: W.city, cinematic: true });
                    const c2 = carLeg();
                    ctrl.skip = () => c2.skip();
                    if (skipAll) c2.skip();
                    return c2.finished;
                }),
            };
        } else ctrl = carLeg();
        el.querySelector(".ride-skip").addEventListener("click", () => ctrl.skip());

        // на финише заставки: выбрал «без ожидания» — доматываем время поездки (платно, как ⏩)
        let arrived = null;
        const refresh = () => World.load().then(() => { if (window.loadState) loadState().catch(() => {}); }).catch(() => {});
        const skipNow = () => api("/api/travel/skip", { method: "POST" })
            .then(r => { if (window.syncClock) syncClock(r); return { paid: Number(r?.price || 0), there: true }; });
        const arrive = () => arrived || (arrived = (fast || !fee.price
            ? skipNow().catch(e => ({ there: false, error: e.message }))
            : Promise.resolve({ there: false }))
            .then(res => refresh().then(() => res)));
        // монетки летят из ценника — красиво показываем, что перемотка оплачена
        function payFx(paid) {
            feeBtn.classList.add("paid");
            feeBtn.innerHTML = `<span class="rf-ico">✓</span><span class="rf-txt">Перемотка оплачена <b>−${money(paid)}</b></span>`;
            const r = feeBtn.getBoundingClientRect();
            for (let i = 0; i < 9; i++) {
                const c = document.createElement("i");
                c.className = "ride-coin";
                c.textContent = "🪙";
                c.style.left = `${r.left + r.width * (0.2 + Math.random() * 0.6)}px`;
                c.style.top = `${r.top + r.height / 2}px`;
                c.style.setProperty("--dx", `${(Math.random() - .5) * 160}px`);
                c.style.setProperty("--dy", `${-60 - Math.random() * 120}px`);
                c.style.animationDelay = `${i * 45}ms`;
                document.body.appendChild(c);
                setTimeout(() => c.remove(), 1400);
            }
            haptic("success");
        }

        return new Promise(resolve => {
            let result = null;
            ctrl.finished.then(async () => {
                haptic("success");
                result = await arrive();
                if (result.paid) { payFx(result.paid); await new Promise(r => setTimeout(r, 750)); }
                el.classList.add(result.there ? "arrived" : "enroute");
                setTimeout(() => { showCard(); box.style.pointerEvents = ""; }, 950);
            });

            function action() {
                const c = (World.data().cities || []).find(x => x.name === W.city) || {};
                if (o.to === "workshop") return c.workshop
                    ? { label: "🔧 Войти в мастерскую", run: () => showScreen("workshop") }
                    : { label: "🔧 Открыть мастерскую", run: () => World.place("workshop"), map: true };
                if (o.to === "garage") return c.garage
                    ? { label: "🅿️ Открыть гараж", run: () => showScreen("garage") }
                    : { label: "🅿️ Купить гараж", run: () => World.place("garage"), map: true };
                if (o.to === "station") return { label: "🎟️ Билеты в другие города", run: () => World.tickets() };
                if (o.to === "auction") return { label: "🔨 Войти в зал", run: () => window.Auction && Auction.enter() };
                return null;
            }

            function showCard() {
                if (!result?.there) return showWaitCard();
                const a = action();
                const line = o.mode === "car" && car
                    ? `${safe(car.name)} у ${o.to === "home" ? "дома" : "ворот"} · ${minutes} мин в пути`
                    : `${minutes} мин в пути${price ? ` · ${money(price)}` : ""}`;
                const paidLine = result?.paid ? `<div class="ride-paid">⏩ Перемотка поездки <b>−${money(result.paid)}</b></div>` : "";
                $("ride-card").innerHTML = `
                    <div class="ride-place"><span class="ride-pico">${P.icon}</span><div><b>${P.title}</b><small>📍 ${line}</small></div></div>
                    ${paidLine}
                    ${a ? `<button class="primary-button full big ride-go" type="button">${a.label}</button>` : ""}
                    <button class="${a ? "ride-later" : "primary-button full big ride-go"}" type="button">${a ? "На карту" : "Готово"}</button>`;
                $("ride-card").classList.add("on");
                const btns = $("ride-card").querySelectorAll("button");
                if (a) btns[0].addEventListener("click", () => close(a));
                btns[btns.length - 1].addEventListener("click", () => close(null));
            }

            // «Своим ходом» (или не хватило денег): ты ещё в пути — можно доплатить и не ждать
            function showWaitCard() {
                const can = fee.price && fee.ok;
                $("ride-card").innerHTML = `
                    <div class="ride-place"><span class="ride-pico">🕐</span><div><b>Ещё в пути</b><small>${P.icon} ${P.title} · будешь на месте в ${arriveLabel}${result?.error ? ` · ${safe(result.error)}` : ""}</small></div></div>
                    ${can ? `<button class="primary-button full big ride-go" type="button">⏩ Не ждать · −${money(fee.price)}</button>` : ""}
                    <button class="${can ? "ride-later" : "primary-button full big ride-go"}" type="button">${can ? "Подожду" : "На карту"}</button>`;
                $("ride-card").classList.add("on");
                const btns = $("ride-card").querySelectorAll("button");
                if (can) btns[0].addEventListener("click", async () => {
                    btns[0].disabled = true;
                    try {
                        const r = await skipNow();
                        await refresh();
                        result = r;
                        if (r.paid) payFx(r.paid);
                        el.classList.remove("enroute");
                        el.classList.add("arrived");
                        $("ride-card").classList.remove("on");
                        setTimeout(showCard, r.paid ? 1150 : 600);
                    } catch (e) { btns[0].disabled = false; toast(e.message, "error"); }
                });
                btns[btns.length - 1].addEventListener("click", () => close(null));
            }

            async function close(a) {
                el.classList.add(a && !a.map ? "leave-go" : "leave");
                await Promise.all([arrive(), new Promise(r => setTimeout(r, a && !a.map ? 520 : 380))]);
                iso.destroy();
                el.remove();
                document.body.classList.remove("locked");
                moving = false;
                if (typeof currentScreen !== "undefined" && currentScreen === "map") World.render();
                if (a) a.run();
                resolve(a ? "go" : "later");
            }
        });
    }

    window.Ride = { should, play, move, moving: () => moving, forget: id => played.delete(id) };
})();
