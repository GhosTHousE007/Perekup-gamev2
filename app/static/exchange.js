// Обмен авто: прикрепить свою машину к переписке, предложить доплату, обоюдный осмотр и сделка.
(() => {
    let carId = null, view = null, opts = null, chosen = new Set(), dir = 1, amount = 0;
    const $ = id => document.getElementById(id);
    const rub = v => money(Math.abs(Number(v) || 0));
    const photo = (c, cls = "") => `<span class="ex-ph ${cls}">${window.marketCarPhoto ? marketCarPhoto(c) : carImageHTML(c, "small")}</span>`;
    const FLAG = {
        yes: ["g", "🔁 Обмен уместен", "Продавец сам пишет, что рассмотрит обмен — скорее всего согласится посмотреть твою машину."],
        no: ["r", "Без обмена", "В объявлении написано «без обменов» — обмен, скорее всего, не рассмотрит."],
        none: ["", "Обмен не указан", "Продавец ничего не писал про обмен — может согласиться, а может и нет."],
    };
    const flagOf = f => FLAG[f || "none"];

    function phrase(d, me = true) {
        d = Number(d) || 0;
        if (Math.abs(d) < 1000) return "без доплаты";
        return d > 0 ? (me ? `твоя доплата ${rub(d)}` : `доплата ${rub(d)}`) : `доплата тебе ${rub(d)}`;
    }

    // ---------- панель в переписке ----------
    function render(v, id) {
        view = v; carId = id ?? carId;
        const box = $("chat-exchange");
        const btn = $("chat-swap");
        if (btn) btn.classList.toggle("hidden", !v);
        if (!box) return;
        if (!v || !v.state || v.state === "done") { box.innerHTML = ""; box.classList.add("hidden"); return; }
        box.classList.remove("hidden");
        const cars = v.cars || [];
        const thumbs = cars.map(c => `<div class="ex-mini">${photo(c, "sm")}<div><b>${safe(c.name)}</b><small>${c.year} · ${km(c.mileage)}${c.here === false && v.state !== "refused" ? ` · <em class="ex-far">📍 ${safe(c.city)}</em>` : ""}</small></div></div>`).join("");
        let status = "", body = "", actions = "";
        if (v.state === "refused") {
            status = `<span class="ex-chip r">Отказался</span>`;
            body = `<p class="ex-note">Продавец не рассматривает обмен. Можно купить только за деньги.</p>`;
        } else if (v.state === "offered") {
            status = `<span class="ex-chip o">Готов посмотреть</span>`;
            const far = cars.filter(c => c.here === false);
            body = `<div class="ex-sum"><span>Предварительно</span><b>${phrase(v.estimate)}</b></div>
                <p class="ex-note">Договорись об осмотре и приезжай на своей машине: ты смотришь его, он — твою. Точная доплата — после осмотра.</p>
                ${far.length ? `<p class="ex-warn">📍 ${far.map(c => safe(c.name)).join(", ")} сейчас в городе ${safe(far[0].city)} — пригони в ${safe(v.city)} к осмотру.</p>` : ""}`;
            actions = `<button class="ex-link" onclick="Exchange.open()">Изменить</button><button class="ex-link r" onclick="Exchange.cancel()">Без обмена</button>`;
        } else if (v.state === "appraised") {
            status = `<span class="ex-chip g">Оценил</span>`;
            body = `<div class="ex-calc">
                    <div><span>Его машина</span><b>${rub(v.price)}</b></div>
                    <div><span>Твоя в зачёт</span><b>− ${rub(v.appraisal)}</b></div>
                    <div class="ex-total ${v.surcharge > 0 ? "" : "plus"}"><span>${v.surcharge > 0 ? "Ты доплачиваешь" : v.surcharge < 0 ? "Доплата тебе" : "Итого"}</span><b>${Math.abs(v.surcharge) < 1000 ? "Ровный обмен" : rub(v.surcharge)}</b></div>
                </div>`;
            actions = `<button class="primary-button small-button" onclick="Exchange.deal()">🔁 Обменяться</button><button class="ex-link r" onclick="Exchange.cancel()">Без обмена</button>`;
        }
        box.innerHTML = `<div class="ex-panel ex-${v.state}">
            <div class="ex-head"><span class="ex-ico">⇄</span><b>Обмен</b>${status}</div>
            <div class="ex-cars">${thumbs}</div>${body}
            ${actions ? `<div class="ex-act">${actions}</div>` : ""}
        </div>`;
    }

    // ---------- выбор машин и доплаты ----------
    async function open() {
        if (!currentCarId) return;
        carId = currentCarId;
        const sheet = $("sheet"), body = $("sheet-body");
        $("sheet-title").textContent = "Предложить обмен";
        body.innerHTML = `<p class="muted">Открываем гараж…</p>`;
        sheet.classList.remove("hidden");
        try {
            opts = await api(`/api/exchange/options?car_id=${carId}`);
        } catch (e) { body.innerHTML = `<p class="muted">${safe(e.message)}</p>`; return; }
        chosen = new Set(opts.cars.filter(c => c.chosen).map(c => c.id));
        const wish = Number(opts.wish || 0);
        dir = opts.wish == null ? 1 : wish > 0 ? 1 : wish < 0 ? -1 : 0;
        amount = Math.abs(wish);
        if (!opts.cars.length) {
            body.innerHTML = `<div class="ex-empty"><div>🚗</div><b>В гараже пусто</b><p>Чтобы предложить обмен, нужна своя машина.</p></div>`;
            return;
        }
        drawSheet();
    }

    function drawSheet() {
        const body = $("sheet-body");
        const f = flagOf(opts.flag);
        const lim = opts.limit;
        body.innerHTML = `
            <div class="ex-flag ${f[0]}"><b>${f[1]}</b><span>${f[2]}</span></div>
            <div class="ex-sub">Твои машины <em>${lim > 1 ? `можно до ${lim} — машина дорогая` : "1 машина"}</em></div>
            <div class="ex-list">${opts.cars.map(c => `
                <button class="ex-car ${chosen.has(c.id) ? "on" : ""} ${c.ok ? "" : "off"}" ${c.ok ? `onclick="Exchange.toggle(${c.id})"` : "disabled"}>
                    ${photo(c)}
                    <span class="ex-ct"><b>${safe(c.name)}</b><small>${c.year} · ${km(c.mileage)} · ${safe(c.condition || "")}</small>
                        <span class="ex-tags">${c.reason ? `<i class="r">${safe(c.reason)}</i>` : ""}${c.far ? `<i>📍 ${safe(c.city)}</i>` : ""}${c.listed ? `<i>В продаже</i>` : ""}</span></span>
                    <span class="ex-val"><small>≈ рынок</small>${money(c.value)}</span>
                    <span class="ex-check">${chosen.has(c.id) ? "✓" : ""}</span>
                </button>`).join("")}</div>
            <div class="ex-sub">Доплата</div>
            <div class="ex-seg">
                <button class="${dir === 1 ? "on" : ""}" onclick="Exchange.dir(1)">Я доплачу</button>
                <button class="${dir === 0 ? "on" : ""}" onclick="Exchange.dir(0)">Без доплаты</button>
                <button class="${dir === -1 ? "on" : ""}" onclick="Exchange.dir(-1)">Доплата мне</button>
            </div>
            <div class="ex-amount ${dir === 0 ? "hidden" : ""}">
                <input id="ex-amount" inputmode="numeric" placeholder="Сумма, ₽" value="${amount ? amount.toLocaleString("ru-RU") : ""}" oninput="Exchange.amount(this.value)">
                <div class="ex-quick">${[50e3, 100e3, 200e3, 500e3].map(v => `<button onclick="Exchange.quick(${v})">${v >= 1e6 ? v / 1e6 + " млн" : v / 1e3 + "к"}</button>`).join("")}</div>
            </div>
            <div class="ex-hint" id="ex-hint"></div>
            <button class="primary-button full big" id="ex-send" onclick="Exchange.send()">🔁 Предложить обмен</button>`;
        hint();
    }

    function hint() {
        const el = $("ex-hint"), send = $("ex-send");
        if (!el) return;
        const mine = opts.cars.filter(c => chosen.has(c.id));
        if (!mine.length) { el.innerHTML = "Выбери машину, которую отдашь в зачёт"; send.disabled = true; return; }
        send.disabled = false;
        const total = mine.reduce((s, c) => s + Number(c.value || 0), 0);
        const diff = Number(opts.price) - total;
        el.innerHTML = `Его цена ${money(opts.price)} · твои ≈ ${money(total)}<br><b>Разница по рынку ≈ ${diff >= 0 ? "" : "−"}${rub(diff)}</b>
            <small>В зачёт продавцы берут дешевле рынка. Твоя машина должна быть на осмотре вживую.</small>`;
    }

    function toggle(id) {
        if (chosen.has(id)) chosen.delete(id);
        else {
            if (chosen.size >= opts.limit) {
                if (opts.limit === 1) chosen.clear();
                else { toast(`Можно предложить не больше ${opts.limit} машин`, "info"); return; }
            }
            chosen.add(id);
        }
        drawSheet();
    }

    async function send() {
        const surcharge = dir * (amount || 0);
        if (dir !== 0 && !amount) { toast("Укажи сумму доплаты", "info"); return; }
        const btn = $("ex-send");
        btn.disabled = true;
        try {
            const r = await api(`/api/exchange/${carId}/offer`, { method: "POST", body: JSON.stringify({ car_ids: [...chosen], surcharge }) });
            closeSheet();
            const box = $("chat-messages");
            box.insertAdjacentHTML("beforeend", messageHTML({ sender: "player", message: r.player_text }, currentSellerName));
            showTyping("chat-messages", currentSellerName);
            scrollChat("chat-messages");
            setTimeout(() => {
                hideTyping("chat-messages");
                box.insertAdjacentHTML("beforeend", messageHTML({ sender: "seller", message: r.reply }, currentSellerName));
                render(r.exchange);
                scrollChat("chat-messages");
                haptic(r.state === "offered" ? "success" : "warning");
            }, 1100 + Math.random() * 900);
        } catch (e) { toast(e.message, "error"); btn.disabled = false; }
    }

    async function cancel() {
        if (!(await askConfirm("Отказаться от обмена и покупать только за деньги?"))) return;
        try {
            await api(`/api/exchange/${carId}/cancel`, { method: "POST" });
            openSellerChat(carId, chatReturnScreen);
        } catch (e) { toast(e.message, "error"); }
    }

    async function deal(fromInspection) {
        const v = fromInspection || view;
        if (!v) return;
        const names = (v.cars || []).map(c => c.name).join(" + ");
        const q = `Обменять ${names} на эту машину — ${phrase(v.surcharge)}?`;
        if (!(await askConfirm(q))) return null;
        try {
            const r = await api(`/api/exchange/${carId || currentCarId}/deal`, { method: "POST" });
            haptic("success");
            toast(r.message, "success", 5000);
            if (window.War) War.onDeal(r.war);
            await loadState().catch(() => {});
            if (!fromInspection) { currentCarId = null; showScreen("garage"); }
            if (r.review_seller && window.Rating) Rating.askReview(r.review_seller);
            return r;
        } catch (e) { toast(e.message, "error"); return null; }
    }

    // ---------- обоюдный осмотр ----------
    async function inspectMine(result) {
        const ex = result.exchange;
        if (!ex) return null;
        if (ex.missing) { inspectionSay(ex.message); return null; }
        const box = $("insp-stages");
        box.insertAdjacentHTML("beforeend", `<div class="ex-insp-h">⇄ Теперь продавец смотрит ${ex.cars.length > 1 ? "твои машины" : "твою " + safe(ex.cars[0].name)}</div>`);
        for (const c of ex.cars) {
            box.insertAdjacentHTML("beforeend", `<div class="ex-insp-car">${photo(c, "sm")}<b>${safe(c.name)}</b><small>${c.year} · ${km(c.mileage)}</small></div>`);
            for (const st of c.stages) {
                const key = `x${c.id}-${st.key}`;
                const row = { ...st, key };
                box.insertAdjacentHTML("beforeend", stageRowHTML(row, ex.fresh ? "pending" : "done"));
                $(`insp-stages`).scrollTop = 1e6;
                if (ex.fresh) {
                    await new Promise(r => setTimeout(r, 450 + Math.random() * 350));
                    $(`stage-${key}`).outerHTML = stageRowHTML(row, "done");
                    if (!st.ok) haptic("warning");
                }
            }
        }
        inspectionSay(ex.message);
        return ex;
    }

    function dealBlock(ex) {
        inspection.exchange = ex;
        $("insp-price-label").textContent = "Доплата по обмену";
        $("insp-offer-input").placeholder = "Своя доплата: «150к» или «мне 50к»";
        $("insp-decline").textContent = "Уехать без сделки";
        let extra = $("insp-ex-calc");
        if (!extra) {
            $("insp-deal-block").insertAdjacentHTML("afterbegin", `<div id="insp-ex-calc" class="ex-calc insp"></div>`);
            $("insp-deal-block").insertAdjacentHTML("beforeend", `<button id="insp-cash" class="ex-link full" onclick="Exchange.buyCash()"></button>`);
            extra = $("insp-ex-calc");
        }
        update(ex);
    }

    function update(ex) {
        const d = Number(ex.surcharge);
        $("insp-ex-calc").innerHTML = `
            <div><span>Его машина</span><b>${rub(ex.price)}</b></div>
            <div><span>${ex.cars.length > 1 ? "Твои" : "Твоя"} в зачёт</span><b>− ${rub(ex.appraisal)}</b></div>`;
        $("insp-price").textContent = Math.abs(d) < 1000 ? "Ровный обмен" : (d > 0 ? "" : "тебе ") + rub(d);
        $("insp-price").classList.toggle("ex-plus", d < 0);
        $("insp-accept").textContent = Math.abs(d) < 1000 ? "🔁 Обменяться без доплаты" : d > 0 ? `🔁 Обменяться, доплатить ${rub(d)}` : `🔁 Обменяться, получить ${rub(d)}`;
        $("insp-cash").textContent = `или купить без обмена за ${rub(ex.price)}`;
    }

    function parse(raw) {
        const t = raw.trim().toLowerCase();
        const m = t.match(/^(мне|доплата мне|-|−)?\s*([\d\s.,]+)\s*(к|тыс\.?|млн|₽|р\.?|руб\.?)?$/i);
        if (!m) return null;
        let v = Number(m[2].replace(/[^\d]/g, ""));
        if (!v && v !== 0) return null;
        if (/к|тыс/.test(m[3] || "")) v *= 1000;
        if (/млн/.test(m[3] || "")) v *= 1e6;
        return m[1] ? -v : v;
    }

    async function bargain(raw) {
        const s = parse(raw);
        if (s === null) return false;
        const ex = inspection.exchange;
        inspectionSay(Math.abs(s) < 1000 ? "Давайте без доплаты?" : s > 0 ? `Доплачу ${rub(s)}?` : `Доплатите мне ${rub(s)}?`, "me");
        $("insp-offer-input").value = "";
        try {
            const r = await api(`/api/appointments/${inspection.item.id}/exchange-bargain`, { method: "POST", body: JSON.stringify({ surcharge: s }) });
            inspectionSay(r.reply);
            Object.assign(ex, { price: r.price, appraisal: r.appraisal, surcharge: r.surcharge });
            update(ex);
            if (r.accepted) haptic("success");
        } catch (e) { toast(e.message, "error"); }
        return true;
    }

    async function accept() {
        const r = await deal({ ...inspection.exchange });
        if (!r) return;
        $("insp-deal-block").classList.add("hidden");
        $("insp-closed-text").textContent = r.message;
        $("insp-closed-block").classList.remove("hidden");
        inspection.exchange = null;
    }

    async function buyCash() {
        const ex = inspection.exchange;
        if (!(await askConfirm(`Купить без обмена за ${rub(ex.price)}?`))) return;
        try {
            await api(`/api/exchange/${inspection.item.car_id}/cancel`, { method: "POST" });
            inspection.exchange = null;
            const r = await api(`/api/appointments/${inspection.item.id}/accept`, { method: "POST" });
            haptic("success");
            $("insp-deal-block").classList.add("hidden");
            $("insp-closed-text").textContent = r.message || "Сделка завершена!";
            $("insp-closed-block").classList.remove("hidden");
            await loadState().catch(() => {});
            if (r.museum != null && window.Empire) setTimeout(() => Empire.preloadMuseum().then(() => Empire.legend(r.museum)), 1400);
        } catch (e) { toast(e.message, "error"); }
    }

    function resetInspection() {
        inspection.exchange = null;
        $("insp-ex-calc")?.remove();
        $("insp-cash")?.remove();
        $("insp-price")?.classList.remove("ex-plus");
        const inp = $("insp-offer-input");
        if (inp) inp.placeholder = "Напиши или назови цену…";
    }

    // Свежие цифры после реплики в разговоре (продавец мог уступить по цене или по оценке).
    function sync(d) {
        const ex = inspection.exchange;
        if (!ex) return;
        Object.assign(ex, d);
        update(ex);
    }
    function syncChat(d) {
        if (view && view.state === "appraised") render({ ...view, ...d });
    }

    window.Exchange = { sync, syncChat,
        render, open, toggle, send, cancel, deal, inspectMine, dealBlock, bargain, accept, buyCash, resetInspection, parse,
        dir: d => { dir = d; drawSheet(); },
        amount: v => { amount = Number(String(v).replace(/[^\d]/g, "")) || 0; },
        quick: v => { amount = v; if (dir === 0) dir = 1; drawSheet(); },
        flagChip: f => { const x = FLAG[f]; return f && f !== "none" && x ? `<span class="${x[0]}">${x[1]}</span>` : ""; },
        flagText: f => f === "yes" ? "Рассмотрю" : f === "no" ? "Не интересует" : "Не указано",
    };
})();
