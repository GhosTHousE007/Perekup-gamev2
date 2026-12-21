// Карта России: настоящие очертания (Natural Earth), реки, озёра, моря; зум щипком, перелёты, маршрут поездки.
(() => {
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const ICON = { train: "🚆", elektrichka: "🚈", plane: "✈️", car: "🚗" };
    let cur = null;

    // пояса рельефа по широте: льды → тундра → тайга → лесостепь → степь (как на физической карте)
    const BANDS = [[84, "#a9b8c6"], [78, "#9aabb9"], [74, "#7f9089"], [70, "#5f7a69"], [66, "#46684f"], [62, "#3b6047"],
                   [58, "#3d6346"], [54, "#456b45"], [50, "#5f7445"], [46, "#7a7849"], [42, "#857750"], [36, "#8a7a55"],
                   [30, "#8b7a55"], [24, "#7d7a50"], [18, "#62794a"], [10, "#4e7346"], [4, "#47703f"]];
    function relief(G) {
        const R = G.relief;
        if (!R) return `<linearGradient id="rmRelief"><stop offset="0" stop-color="#3b6047"/></linearGradient>`;
        const bands = BANDS.filter(([lat]) => R.r[String(lat)]);
        const max = R.r[String(bands[bands.length - 1][0])];
        return `<radialGradient id="rmRelief" gradientUnits="userSpaceOnUse" cx="${R.cx}" cy="${R.cy}" r="${max}">
            ${bands.map(([lat, c]) => `<stop offset="${(R.r[String(lat)] / max).toFixed(3)}" stop-color="${c}"/>`).join("")}</radialGradient>`;
    }
    function svgBase(G) {
        return `
        <svg class="rm-svg" xmlns="http://www.w3.org/2000/svg">
            <defs>
                <radialGradient id="rmSea" cx="45%" cy="35%" r="80%"><stop offset="0" stop-color="#11233a"/><stop offset=".6" stop-color="#0b1626"/><stop offset="1" stop-color="#070d17"/></radialGradient>
                ${relief(G)}
                <radialGradient id="rmVig" cx="50%" cy="45%" r="75%"><stop offset=".55" stop-color="#050a12" stop-opacity="0"/><stop offset="1" stop-color="#050a12" stop-opacity=".55"/></radialGradient>
                <linearGradient id="rmRoute" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffb454"/><stop offset="1" stop-color="#ff7a1a"/></linearGradient>
            </defs>
            <rect width="100%" height="100%" fill="url(#rmSea)"/>
            <g class="rm-vp">
                <path class="rm-grat" d="${G.grat}"/>
                <path class="rm-shelf" d="${G.coast || G.land}"/>
                <path class="rm-shadow" d="${G.land}" transform="translate(1.2,1.8)"/>
                <path class="rm-land" d="${G.land}"/>
                <path class="rm-lakes" d="${G.lakes}"/>
                <path class="rm-rivers" d="${G.rivers}"/>
                <path class="rm-borders" d="${G.borders}"/>
                <path class="rm-coast" d="${G.coast || G.land}"/>
                ${G.ruBorder ? `<path class="rm-ru-glow" d="${G.ruBorder}"/><path class="rm-ru-coast" d="${G.ruCoast || ""}"/><path class="rm-ru-under" d="${G.ruBorder}"/><path class="rm-ru-line" d="${G.ruBorder}"/>` : ""}
                <g class="rm-tows"></g>
                <path class="rm-route-bg hidden" d=""/>
                <path class="rm-route hidden" d=""/>
            </g>
            <rect class="rm-vig" width="100%" height="100%" fill="url(#rmVig)"/>
        </svg>`;
    }

    // контуры страны грузим только когда карту открыли
    function loadGeo() {
        if (window.GEO_RU) return Promise.resolve();
        if (!loadGeo.p) loadGeo.p = new Promise((res, rej) => {
            const sc = document.createElement("script");
            sc.src = "/static/geo_ru.js?v=5";
            sc.onload = res;
            sc.onerror = () => { loadGeo.p = null; rej(new Error("geo")); };
            document.head.appendChild(sc);
        });
        return loadGeo.p;
    }
    function mount(box, o) {
        const G = window.GEO_RU;
        if (!G) {
            box.classList.add("rm");
            box.innerHTML = `<div class="rm-loading"><i></i><span>Загружаем карту…</span></div>`;
            let dead = false;
            const api = { box, pending: true, focus() {}, setRoute() {}, select(n) { o.selected = n; }, update(p) { Object.assign(o, p); },
                destroy() { dead = true; }, pz: { state: { minK: 1, k: 1, x: 0, y: 0 } }, view: () => null };
            loadGeo().then(() => {
                if (dead || !box.isConnected) return;
                Object.assign(api, mount(box, o), { pending: false });
            }).catch(() => { if (box.isConnected) box.innerHTML = `<div class="rm-loading"><span>Не удалось загрузить карту. Проверь интернет.</span></div>`; });
            return api;
        }
        if (cur && cur.box === box) cur.destroy();
        box.classList.add("rm");
        box.innerHTML = svgBase(G) + `<div class="rm-over"></div>
            <div class="rm-ctrl"><button data-z="in">+</button><button data-z="out">−</button><button data-z="me">⌖</button><button data-z="all">🌍</button></div>`;
        const vp = box.querySelector(".rm-vp"), over = box.querySelector(".rm-over");
        const routeBg = box.querySelector(".rm-route-bg"), route = box.querySelector(".rm-route");

        // подписи морей и регионов
        const labels = G.labels.map(l => {
            const el = document.createElement("div");
            el.className = `rm-lab rm-${l.k}`;
            el.textContent = l.t;
            over.appendChild(el);
            return { ...l, el };
        });
        // крупные города-ориентиры (в игре туда пока не съездить)
        const deco = (G.deco || []).map(d => {
            const el = document.createElement("div");
            el.className = "rm-d";
            el.innerHTML = `<i></i><span class="rm-dl">${esc(d.n)}</span>`;
            over.appendChild(el);
            return { ...d, el, lab: el.querySelector(".rm-dl") };
        });
        // города
        const cities = o.cities.map((c, i) => {
            const xy = G.cities[c.name];
            const el = document.createElement("div");
            el.className = "rm-c";
            el.innerHTML = `<i class="rm-dot"></i><b class="rm-ring"></b>${c.home ? `<em class="rm-home">🏠</em>` : ""}${c.auction ? `<em class="rm-auc" title="Аукцион">🔨</em>` : ""}<span class="rm-l">${esc(c.name)}${c.sub ? `<small>${esc(c.sub)}</small>` : ""}</span>`;
            el.style.setProperty("--pd", `${0.05 + i * 0.035}s`);
            over.appendChild(el);
            return { ...c, x: xy[0], y: xy[1], el, lab: el.querySelector(".rm-l") };
        });
        const veh = document.createElement("div");
        veh.className = "rm-veh hidden";
        over.appendChild(veh);

        function classes() {
            cities.forEach(c => {
                c.el.classList.toggle("here", c.name === o.here);
                c.el.classList.toggle("home", c.name === o.home);
                c.el.classList.toggle("sel", c.name === o.selected);
                c.el.classList.toggle("own", !!c.own);
            });
        }
        classes();

        const KPRIO = { country: 3000, ocean: 2600, region: 2400, sea: 1600, mount: 1300, nb: 1100, lake: 1000 };
        labels.forEach((l, i) => { l.prio = (KPRIO[l.k] || 900) - i; });
        let sizes = null, lsizes = null;
        function layout(pz) {
            const vw = box.clientWidth, vh = box.clientHeight;
            if (!vw) return;
            const rel = pz.k / pz.minK;
            if (!sizes || !sizes[0][0]) sizes = [...cities, ...deco].map(c => [c.lab.offsetWidth, c.lab.offsetHeight]);
            if (!lsizes || !lsizes[0][0]) lsizes = labels.map(l => [l.el.offsetWidth, l.el.offsetHeight]);
            const scr = (x, y) => [x * pz.k + pz.x, y * pz.k + pz.y];
            // точки — их подписи не закрывают
            const dotsGame = [], dotsDeco = [];
            const cityItems = cities.map((c, i) => {
                const [sx, sy] = scr(c.x, c.y);
                c.el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`;
                dotsGame.push({ x: sx - 7, y: sy - 7, w: 14, h: 14, id: "c" + i });
                const prio = 5000 + (c.name === o.here ? 1000 : 0) + (c.name === o.selected ? 900 : 0) + (c.name === o.home ? 800 : 0) + (c.pop || 0) * 10;
                const on = sx > -6 && sy > -6 && sx < vw + 6 && sy < vh + 6;
                return { el: c.lab, x: sx, y: sy, w: sizes[i][0], h: sizes[i][1], prio, own: "c" + i, force: on && (c.name === o.here || c.name === o.selected),
                         show: on && (rel > 1.15 || c.name === o.here || c.name === "Москва" || c.name === o.selected) };
            });
            const decoItems = deco.map((d, j) => {
                const [sx, sy] = scr(d.x, d.y);
                const on = sx > -20 && sy > -20 && sx < vw + 20 && sy < vh + 20;
                const near = cities.some(c => Math.hypot((c.x - d.x) * pz.k, (c.y - d.y) * pz.k) < 22);
                d.el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`;
                d.el.classList.toggle("off", !on || near);
                if (on && !near) dotsDeco.push({ x: sx - 4, y: sy - 4, w: 8, h: 8, id: "d" + j });
                const sz = sizes[cities.length + j];
                return { el: d.lab, x: sx, y: sy, w: sz[0], h: sz[1], prio: d.p * 10, own: "d" + j, show: on && !near && (rel > 1.6 || d.p >= 1) };
            });
            const areaItems = labels.map((l, i) => {
                const [sx, sy] = scr(l.x, l.y);
                const vis = l.k === "country" ? rel < 1.6 : l.k === "region" ? rel > 1.4 && rel < 4 : l.k === "ocean" ? rel < 3 :
                    l.k === "sea" ? rel < 7 : l.k === "nb" ? rel < 6 : rel > 1.3 && rel < 9;
                return { el: l.el, x: sx, y: sy, w: lsizes[i][0], h: lsizes[i][1], prio: l.prio, center: true, abs: true, show: vis };
            });
            // игровые города важнее: их подписи ставим первыми, а точки-ориентиры под ними прячем
            const p1 = MapKit.placeLabels(cityItems, vw, vh, dotsGame);
            const under = r => p1.some(t => r.x < t.x + t.w && r.x + r.w > t.x && r.y < t.y + t.h && r.y + r.h > t.y);
            const dotsFree = dotsDeco.filter(dd => {
                const hide = under(dd);
                if (hide) { const j = +dd.id.slice(1); deco[j].el.classList.add("off"); decoItems[j].show = false; }
                return !hide;
            });
            const p2 = MapKit.placeLabels(areaItems, vw, vh, [...dotsGame, ...p1]);
            MapKit.placeLabels(decoItems, vw, vh, [...dotsGame, ...dotsFree, ...p1, ...p2]);
            moveVehicle(pz);
        }

        // маршрут поездки
        let curve = null;
        function setRoute(tr) {
            o.travel = tr;
            curve = null;
            if (!tr || tr.kind !== "city") { routeBg.classList.add("hidden"); route.classList.add("hidden"); veh.classList.add("hidden"); return; }
            const a = G.cities[tr.from], b = G.cities[tr.to];
            if (!a || !b) return;
            const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
            const len = Math.hypot(dx, dy), bend = Math.min(60, len * 0.28);
            const c = [mx + dy / len * bend * (dx > 0 ? -1 : 1), my - Math.abs(dx / len) * bend];
            curve = [a, c, b];
            const d = `M${a[0]},${a[1]} Q${c[0].toFixed(1)},${c[1].toFixed(1)} ${b[0]},${b[1]}`;
            routeBg.setAttribute("d", d); route.setAttribute("d", d);
            routeBg.classList.remove("hidden"); route.classList.remove("hidden");
            veh.classList.remove("hidden");
            veh.innerHTML = `<span>${ICON[tr.mode] || "🧭"}</span>`;
        }
        function progress() {
            const tr = o.travel;
            if (!tr) return 0;
            const now = window.gameNowDate ? gameNowDate().getTime() : Date.now();
            const dep = new Date(tr.depart_at).getTime(), arr = new Date(tr.arrive_at).getTime();
            return Math.max(0, Math.min(1, (now - dep) / Math.max(1, arr - dep)));
        }
        // Свои машины на эвакуаторе: пунктир по карте и грузовик, который едет по времени.
        let tows = [];
        const towLayer = box.querySelector(".rm-tows");
        function bez(a, b, side) {
            const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
            const len = Math.hypot(dx, dy) || 1, bend = Math.min(60, len * 0.28) * side;
            return [a, [mx + dy / len * bend * (dx > 0 ? -1 : 1), my - Math.abs(dx / len) * bend], b];
        }
        function setTows(list) {
            towLayer.innerHTML = "";
            tows.forEach(t => t.el.remove());
            tows = [];
            (list || []).forEach(t => {
                const a = G.cities[t.from], b = G.cities[t.to];
                if (!a || !b) return;
                const cv = bez(a, b, -0.7);
                towLayer.insertAdjacentHTML("beforeend",
                    `<path class="rm-tow" d="M${a[0]},${a[1]} Q${cv[1][0].toFixed(1)},${cv[1][1].toFixed(1)} ${b[0]},${b[1]}"/>`);
                const el = document.createElement("div");
                el.className = "rm-tveh";
                el.innerHTML = `<span>${t.icon || "🚛"}</span><b>${esc(t.name || "")}</b>`;
                over.appendChild(el);
                tows.push({ cv, el, dep: new Date(t.depart_at).getTime(), arr: new Date(t.arrive_at).getTime() });
            });
        }
        function moveTows(pz) {
            const now = window.gameNowDate ? gameNowDate().getTime() : Date.now();
            tows.forEach(t => {
                const p = Math.max(0, Math.min(1, (now - t.dep) / Math.max(1, t.arr - t.dep))), u = 1 - p, [a, c, b] = t.cv;
                const x = u * u * a[0] + 2 * u * p * c[0] + p * p * b[0], y = u * u * a[1] + 2 * u * p * c[1] + p * p * b[1];
                t.el.style.transform = `translate(${(x * pz.k + pz.x).toFixed(1)}px,${(y * pz.k + pz.y).toFixed(1)}px)`;
                t.el.classList.toggle("wait", p <= 0);
            });
        }
        function moveVehicle(pz) {
            moveTows(pz);
            if (!curve) return;
            const t = progress(), [a, c, b] = curve, u = 1 - t;
            const x = u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], y = u * u * a[1] + 2 * u * t * c[1] + t * t * b[1];
            const tx = 2 * u * (c[0] - a[0]) + 2 * t * (b[0] - c[0]), ty = 2 * u * (c[1] - a[1]) + 2 * t * (b[1] - c[1]);
            const ang = Math.atan2(ty, tx) * 180 / Math.PI;
            veh.style.transform = `translate(${(x * pz.k + pz.x).toFixed(1)}px,${(y * pz.k + pz.y).toFixed(1)}px)`;
            veh.classList.toggle("wait", t <= 0);
            veh.style.setProperty("--ang", (o.travel?.mode === "plane" ? ang + 45 : 0) + "deg");
        }

        const pzObj = MapKit.PanZoom(box, vp, {
            w: G.w, h: G.h, maxZoom: 14, slack: 0.15,
            onChange: layout,
        });
        // тап по городу — ищем ближайший к пальцу
        box.addEventListener("click", e => {   // по click, а не pointerup: иначе «призрачный» клик с пальца сразу закрывает открытую шторку
            if (e.target.closest(".rm-ctrl")) return;
            if (pzObj.moved() > 8) return;
            const r = box.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
            const pz = pzObj.state;
            let best = null, bd = 30;
            cities.forEach(c => {
                const d = Math.hypot(c.x * pz.k + pz.x - px, c.y * pz.k + pz.y - py);
                if (d < bd) { bd = d; best = c; }
                const lr = c.lab.getBoundingClientRect();
                if (c.lab.style.opacity !== "0" && e.clientX >= lr.left - 4 && e.clientX <= lr.right + 4 && e.clientY >= lr.top - 4 && e.clientY <= lr.bottom + 4) { best = c; bd = 0; }
            });
            if (best) { o.onCity && o.onCity(best.name); }
        });
        box.querySelector(".rm-ctrl").addEventListener("pointerdown", e => e.stopPropagation());
        box.querySelector(".rm-ctrl").addEventListener("click", e => {
            const z = e.target.dataset.z;
            if (z === "in") pzObj.zoomBy(1.8);
            if (z === "out") pzObj.zoomBy(1 / 1.8);
            if (z === "me") focus(o.here || o.selected || "Москва");
            if (z === "all") pzObj.fitBox(0, 0, G.w, G.h, 900, 6);
        });
        function region() {
            const xs = cities.map(c => c.x), ys = cities.map(c => c.y);
            return [Math.min(...xs) - 12, Math.min(...ys) - 16, Math.max(...xs) + 12, Math.max(...ys) + 10];
        }
        function focus(name, k) {
            const c = cities.find(x => x.name === name);
            if (!c) return;
            pzObj.flyTo(c.x, c.y, k || pzObj.state.minK * 7, 900);
        }

        setRoute(o.travel);
        setTows(o.tows);
        let raf = 0;
        const loop = () => {
            if (!box.isConnected) { cancelAnimationFrame(raf); return; }
            if (curve || tows.length) moveVehicle(pzObj.state);
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);

        // вступление: вся страна → плавный перелёт к городам
        pzObj.reset();
        const intro = o.intro !== false;
        const [x0, y0, x1, y1] = region();
        if (o.view && o.view.k) {
            Object.assign(pzObj.state, { k: Math.max(pzObj.state.minK, Math.min(pzObj.state.maxK, o.view.k)), x: o.view.x, y: o.view.y });
            pzObj.apply();
        } else if (intro) {
            // влёт начинается сразу, без паузы: со всей страны — к своим городам
            if (o.travel?.kind === "city" && G.cities[o.travel.from] && G.cities[o.travel.to]) {
                const a = G.cities[o.travel.from], b = G.cities[o.travel.to];
                pzObj.fitBox(Math.min(a[0], b[0]) - 30, Math.min(a[1], b[1]) - 40, Math.max(a[0], b[0]) + 30, Math.max(a[1], b[1]) + 30, 1100, 30);
            } else pzObj.fitBox(x0, y0, x1, y1, 1100, 18);
        }
        else pzObj.fitBox(x0, y0, x1, y1, 1, 18);

        const api = {
            box, focus, setRoute,
            select: name => { o.selected = name; classes(); layout(pzObj.state); },
            update: patch => { Object.assign(o, patch); classes(); if (patch.travel !== undefined) setRoute(patch.travel); layout(pzObj.state); },
            destroy: () => { cancelAnimationFrame(raf); pzObj.destroy(); },
            pz: pzObj, view: () => ({ k: pzObj.state.k, x: pzObj.state.x, y: pzObj.state.y }),
        };
        cur = api;
        return api;
    }

    window.RuMap = { mount, loadGeo };
})();
