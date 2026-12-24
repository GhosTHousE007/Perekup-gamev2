// НОВЫЙ ГОД: снег, гирлянды, зимний рабочий стол телефона, таймер, ёлка на крыше машины, заснеженный город.
// Включается сам с 20 декабря по 14 января; игрок может выключить в настройках. Картинок не грузит — всё рисуется кодом.
// Все классы начинаются с .ny- : тема интерфейса (theme.js) такие цвета не перекрашивает.
window.NewYear = (() => {
    const FROM = [12, 20], TO = [1, 14], OFF = "ny-off", NOSNOW = "ny-nosnow";
    const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
    const put = (k, v) => { try { v ? localStorage.setItem(k, "1") : localStorage.removeItem(k); } catch (e) {} };
    const d0 = new Date(), md = (d0.getMonth() + 1) * 100 + d0.getDate();
    const season = md >= FROM[0] * 100 + FROM[1] || md <= TO[0] * 100 + TO[1];
    const on = season && !get(OFF);
    const YEAR = d0.getMonth() === 11 ? d0.getFullYear() + 1 : d0.getFullYear();   // какой год встречаем
    const L = (ru, en) => window.I18N && I18N.lang === "en" ? en : ru;
    const root = document.documentElement;
    if (on) root.classList.add("ny-on");

    // ---------- мелочи для рисования ----------
    function rng(s) { return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
    const n1 = v => Math.round(v * 10) / 10;
    const uri = svg => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    // снежная шапка: ровный верх, снизу натёки
    function cap(w, h, seed, k = 1) {
        const R = rng(seed), P = [];
        let x = w - 3;
        while (x > 3) { P.push(x); x -= (9 + R() * 15) * k; }
        P.push(3);
        let d = `M3 ${h * .5} C3 ${h * .16} ${n1(6 * k)} ${h * .06} ${n1(14 * k)} ${h * .07} C${n1(w * .3)} ${-h * .03} ${n1(w * .66)} ${n1(h * .1)} ${n1(w - 14 * k)} ${h * .06} C${n1(w - 6 * k)} ${h * .06} ${w - 3} ${h * .16} ${w - 3} ${h * .5}`;
        for (let i = 1; i < P.length; i++) {
            const a = P[i - 1], b = P[i], deep = h * (i % 2 ? .62 + R() * .36 : .44 + R() * .1);
            d += ` C${n1(a)} ${n1(deep)} ${n1(b)} ${n1(deep)} ${n1(b)} ${n1(h * (.46 + R() * .06))}`;
        }
        return uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#eef5ff"/><stop offset="1" stop-color="#b9d0f3"/></linearGradient></defs><path d="${d}Z" fill="url(#g)"/></svg>`);
    }
    function setCaps() {
        const s = root.style;
        s.setProperty("--ny-cap-xl", cap(360, 17, 11));
        s.setProperty("--ny-cap-m", cap(130, 14, 5));
        s.setProperty("--ny-cap-m2", cap(130, 14, 29));
        s.setProperty("--ny-cap-s", cap(84, 13, 8, .9));
        s.setProperty("--ny-cap-i", cap(62, 17, 21, .85));
        s.setProperty("--ny-cap-i2", cap(62, 17, 4, .85));
        // снег на буквах заголовка: повторяющаяся волна, обрезается по форме букв
        s.setProperty("--ny-letters", uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40" preserveAspectRatio="none"><path d="M0 0H120V20C114 20 113 27 107 27C101 27 101 18 94 18C86 18 87 31 79 31C71 31 72 19 64 19C57 19 58 26 51 26C44 26 45 17 37 17C29 17 30 30 22 30C14 30 15 19 9 19C4 19 4 20 0 20Z" fill="#fff"/><path d="M0 20C4 20 4 19 9 19C15 19 14 30 22 30C30 30 29 17 37 17C45 17 44 26 51 26C58 26 57 19 64 19C72 19 71 31 79 31C87 31 86 18 94 18C101 18 101 27 107 27C113 27 114 20 120 20" fill="none" stroke="#a9c6f2" stroke-width="2.4"/></svg>`));
    }

    // ---------- гирлянда ----------
    const LAMP = ["#ff5a5f", "#ffc531", "#3fd98b", "#4db5ff", "#ff7ad9"];
    let gid = 0;
    const glows = id => LAMP.map((c, i) => `<radialGradient id="${id}${i}"><stop offset="0" stop-color="${c}" stop-opacity=".78"/><stop offset=".38" stop-color="${c}" stop-opacity=".3"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`).join("");
    function garland(swags = 3, drop = 17, step = 17) {
        const W = 400, g = [[], [], [], []], id = "nyg" + (++gid) + "_"; let wire = "", k = 0;
        for (let i = 0; i < swags; i++) {
            const x0 = W / swags * i, x1 = W / swags * (i + 1), dr = drop * (1 + (i % 2 ? .18 : 0));
            wire += `M${n1(x0)} 3 Q${n1((x0 + x1) / 2)} ${n1(3 + dr * 2)} ${n1(x1)} 3 `;
            const n = Math.round((x1 - x0) / step);
            for (let j = 0; j < n; j++, k++) {
                const t = (j + .5) / n, x = x0 + (x1 - x0) * t, y = 3 + dr * 4 * t * (1 - t), a = (t - .5) * -34, c = LAMP[k % 5];
                g[k % 4].push(`<g transform="translate(${n1(x)} ${n1(y)}) rotate(${n1(a)})"><circle cy="8.4" r="16" fill="url(#${id}${k % 5})"/><path d="M0 2.6C3.3 5 3.7 8.2 0 13.4C-3.7 8.2 -3.3 5 0 2.6Z" fill="${c}"/><path d="M-.9 5.6C-1.9 7 -1.8 8.6 -.8 10" stroke="#fff" stroke-width="1" stroke-linecap="round" fill="none" opacity=".85"/></g>`,);
                wire += `M${n1(x)} ${n1(y)} l${n1(Math.sin(-a / 57.3) * -2.6)} 2.8 `;
            }
        }
        return `<svg class="ny-garland" viewBox="0 0 400 62" aria-hidden="true"><defs>${glows(id)}</defs><path d="${wire}" fill="none" stroke="#20302a" stroke-width="1.7"/><path d="${wire}" fill="none" stroke="#5d7a6c" stroke-width=".6"/>${g.map((x, i) => `<g class="ny-bl ny-bl${i}">${x.join("")}</g>`).join("")}</svg>`;
    }

    // ---------- ёлки ----------
    // простая заснеженная ёлочка для леса
    function fir(x, y, h, c1, c2, snow) {
        let s = `<g transform="translate(${n1(x)} ${n1(y)}) scale(${n1(h / 60 * 100) / 100})"><rect x="-2" y="-6" width="4" height="7" fill="#1c1a30"/>`;
        [[-5, 17, 26], [-20, 13.5, 24], [-34, 9.5, 24]].forEach(([b, w, t]) => {
            s += `<path d="M0 ${b - t} L${w} ${b} Q${w * .55} ${b - 3.2} ${w * .3} ${b - .4} Q0 ${b - 3.4} ${-w * .3} ${b - .4} Q${-w * .55} ${b - 3.2} ${-w} ${b}Z" fill="${c1}"/><path d="M0 ${b - t} L${w} ${b} Q${w * .55} ${b - 3.2} ${w * .3} ${b - .4} L0 ${b - 2.4}Z" fill="${c2}"/>`;
            if (snow) s += `<path d="M0 ${b - t} L${-w} ${b} Q${-w * .74} ${b - 1.6} ${-w * .6} ${b - 4.6} Q${-w * .46} ${b - 6.4} ${-w * .34} ${b - 9} Q${-w * .16} ${b - 10} 0 ${b - t * .46} Q${w * .14} ${b - t * .56} ${w * .2} ${b - t * .8}Z" fill="${snow}"/>`;
        });
        return s + "</g>";
    }
    // большая нарядная ёлка
    // part: "img" — сам рисунок (одна картинка, не перерисовывается), "live" — только мигающие огни, иначе всё вместе
    function bigTree(x, y, k, part) {
        const R = rng(77), T = [[0, 62, 66], [-38, 52, 60], [-72, 42, 54], [-102, 31, 46], [-128, 20, 38]];
        let s = `<g transform="translate(${x} ${y}) scale(${k})"><ellipse cx="0" cy="4" rx="78" ry="12" fill="#ffcf7a" opacity=".22"/><ellipse cx="0" cy="3" rx="46" ry="7" fill="#24306b" opacity=".45"/><rect x="-7" y="-12" width="14" height="15" rx="2" fill="#4b2f22"/><rect x="1" y="-12" width="6" height="15" rx="2" fill="#38221a"/>`;
        let lights = ["", "", "", ""], balls = "", n = 0;
        T.forEach(([b, w, t], i) => {
            const top = b - t, sc = 5 + (4 - i) * .8;
            let edge = "", bumps = Math.max(4, 8 - i);
            for (let j = 0; j < bumps; j++) { const a = w - 2 * w * j / bumps, c = w - 2 * w * (j + 1) / bumps; edge += ` Q${n1((a + c) / 2)} ${n1(b + sc * (1.1 - Math.abs(j + .5 - bumps / 2) / bumps))} ${n1(c)} ${n1(b - (j === bumps - 1 ? 0 : 3))}`; }
            const body = `M0 ${top} C${n1(w * .22)} ${n1(b - t * .5)} ${n1(w * .55)} ${n1(b - t * .2)} ${w} ${b}${edge} C${n1(-w * .55)} ${n1(b - t * .2)} ${n1(-w * .22)} ${n1(b - t * .5)} 0 ${top}Z`;
            s += `<path d="${body}" fill="url(#nyTree)"/><path d="M0 ${top} C${n1(w * .22)} ${n1(b - t * .5)} ${n1(w * .55)} ${n1(b - t * .2)} ${w} ${b} L${n1(w * .3)} ${n1(b + 1)} Q${n1(w * .1)} ${n1(b - t * .4)} 0 ${top}Z" fill="#06251f" opacity=".34"/>`;
            // снег на лапах
            s += `<path d="M${-w} ${b} C${n1(-w * .55)} ${n1(b - t * .2)} ${n1(-w * .22)} ${n1(b - t * .5)} 0 ${top} C${n1(-w * .1)} ${n1(b - t * .42)} ${n1(-w * .3)} ${n1(b - t * .2)} ${n1(-w * .48)} ${n1(b - 4.5)} Q${n1(-w * .72)} ${n1(b - 7)} ${-w} ${b}Z" fill="#f2f7ff" opacity=".95"/>`;
            s += `<path d="M${w} ${b} C${n1(w * .75)} ${n1(b - t * .11)} ${n1(w * .55)} ${n1(b - t * .2)} ${n1(w * .44)} ${n1(b - t * .3)} Q${n1(w * .56)} ${n1(b - 4.5)} ${w} ${b}Z" fill="#cfe0ff" opacity=".9"/>`;
            // гирлянда по ярусу
            const m = 7 - i; let pth = "";
            for (let j = 0; j <= m; j++, n++) {
                const u = j / m * 2 - 1, X = u * w * .72, Y = b - 9 - (1 - u * u) * -2 - (u + 1) * 3 + (1 - u * u) * 5; pth += `${j ? "L" : "M"}${n1(X)} ${n1(Y)} `;
                const c = LAMP[n % 5]; lights[n % 4] += `<circle cx="${n1(X)}" cy="${n1(Y)}" r="7.5" fill="${c}" opacity=".30"/><circle cx="${n1(X)}" cy="${n1(Y)}" r="2.7" fill="${c}"/><circle cx="${n1(X - .8)}" cy="${n1(Y - .9)}" r=".9" fill="#fff"/>`;
            }
            s += `<path d="${pth}" fill="none" stroke="#0a2d25" stroke-width="1.1" opacity=".8"/>`;
            if (i < 4) [[-.34, .5], [.3, .42]].forEach(([u, v], q) => {
                const X = u * w + R() * 5, Y = b - t * (v - .2) - 6, c = [["#ff6b6b", "#b3172b"], ["#ffd96b", "#c98a12"], ["#7cc4ff", "#2459b8"]][(i + q) % 3], r = 5.4 - i * .5;
                balls += `<g transform="translate(${n1(X)} ${n1(Y)})"><path d="M0 ${-r - 2.4}V${-r}" stroke="#e8c26a" stroke-width="1.3"/><circle r="${n1(r)}" fill="${c[1]}"/><circle cx="${n1(-r * .16)}" cy="${n1(-r * .16)}" r="${n1(r * .8)}" fill="${c[0]}"/><circle cx="${n1(-r * .36)}" cy="${n1(-r * .4)}" r="${n1(r * .24)}" fill="#fff" opacity=".9"/></g>`;
            });
        });
        const head = `<g transform="translate(${x} ${y}) scale(${k})">`, live = lights.map((l, i) => `<g class="ny-bl ny-bl${i}">${l}</g>`).join("");
        if (part === "live") return head + live + "</g>";
        s += balls + (part ? "" : live);
        const star = (r1, r2) => [...Array(10)].map((_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? r2 : r1; return n1(Math.cos(a) * r) + "," + n1(Math.sin(a) * r); }).join(" ");
        s += `<g transform="translate(0 -170)"><circle r="30" fill="url(#nyGlow)"/><polygon points="${star(12.5, 5.4)}" fill="#ffd34d"/><polygon points="${star(8, 3.4)}" fill="#fff3b8"/></g>`;
        // подарки
        [[-46, 6, 26, 20, "#e5394a", "#ffd76a"], [-22, 9, 17, 14, "#3b7ff0", "#fff"], [24, 8, 24, 17, "#2fb574", "#ffe08a"], [47, 6, 16, 22, "#a35bf0", "#ffd3f0"]].forEach(([gx, gy, w, h, c, r]) => {
            s += `<g transform="translate(${gx} ${gy})"><rect x="${-w / 2}" y="${-h}" width="${w}" height="${h}" rx="2" fill="${c}"/><rect x="${n1(w * .12)}" y="${-h}" width="${n1(w * .38)}" height="${h}" rx="2" fill="#000" opacity=".14"/><rect x="-2" y="${-h}" width="4" height="${h}" fill="${r}"/><path d="M0 ${-h} C-9 ${-h - 9} -10 ${-h + 1} 0 ${-h} C9 ${-h - 9} 10 ${-h + 1} 0 ${-h}" fill="none" stroke="${r}" stroke-width="2.2"/><path d="M${-w / 2 - 1} ${-h + 1.4} Q0 ${-h - 2.4} ${w / 2 + 1} ${-h + 1.4} Q${w / 4} ${-h + 4} 0 ${-h + 2.4} Q${-w / 4} ${-h + 4.4} ${-w / 2 - 1} ${-h + 1.4}Z" fill="#fff" opacity=".9"/></g>`;
        });
        return s + "</g>";
    }

    // ---------- машина перекупа с ёлкой на крыше (вид сбоку, едет вправо) ----------
    function sideCar() {
        const wheel = x => `<g transform="translate(${x} 0)"><circle r="8.6" fill="#0a0c14"/><g class="ny-wh"><circle r="5.2" fill="#aeb9cf"/><circle r="4" fill="#39425a"/><path d="M0 -4.6V4.6M-4.6 0H4.6M-3.2 -3.2L3.2 3.2M3.2 -3.2L-3.2 3.2" stroke="#c9d3e6" stroke-width="1.2"/></g><circle r="1.3" fill="#e9eefa"/></g>`;
        let tree = "";
        for (let i = 0; i < 5; i++) { const x = 22 - i * 13, r = 11 - i * 1.7; tree += `<path d="M${x} ${n1(-r * .72)} L${x} ${n1(r * .72)} L${x - 19} 0Z" fill="${i % 2 ? "#1f7a4c" : "#17653d"}"/><path d="M${x} ${n1(-r * .72)} L${x - 19} 0 L${x - 8} ${n1(-r * .16)} L${x - 3} ${n1(-r * .2)}Z" fill="#eef5ff"/>`; }
        return `<svg class="ny-car" viewBox="-58 -58 256 74" aria-hidden="true"><defs><linearGradient id="nyBeam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff0b8" stop-opacity=".62"/><stop offset="1" stop-color="#fff0b8" stop-opacity="0"/></linearGradient><radialGradient id="nyGlow2"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".9"/><stop offset="1" stop-color="#ffd36a" stop-opacity="0"/></radialGradient></defs><ellipse cx="2" cy="9" rx="56" ry="4" fill="#1a2454" opacity=".5"/>
            <path d="M52 -12 L190 -34 L196 12 L52 -3Z" fill="url(#nyBeam)"/>
            <path d="M-52 2 L-53 -10 C-53 -14 -50 -16 -46 -16.4 L-29 -18 C-23 -26 -17 -31 -9 -31.6 L10 -31.6 C17 -31.2 24 -24 30 -18.4 L47 -15.4 C52 -14.4 54 -11 54 -6 L54 2 C54 4 53 5 51 5 L-49 5 C-51 5 -52 4 -52 2Z" fill="#171b29"/>
            <path d="M-53 -8.5 H54 V-6.6 H-53Z" fill="#3a4362"/><path d="M-46 -16.4 L-29 -18 C-23 -26 -17 -31 -9 -31.6 L10 -31.6 C17 -31.2 24 -24 30 -18.4 L47 -15.4" fill="none" stroke="#8fa3d8" stroke-width="1.1"/>
            <path d="M-24 -18.6 C-19 -25 -15 -28.4 -8.6 -28.8 L-2 -28.8 V-18.6Z" fill="#ffd796"/><path d="M1 -18.6 V-28.8 L9.4 -28.8 C15 -28.4 20 -23 24.4 -18.6Z" fill="#ffd796"/><circle cx="12" cy="-22.4" r="2.6" fill="#7d4f33"/><path d="M8.6 -18.6 C9 -20.6 15 -20.6 15.6 -18.6Z" fill="#c23a3a"/>
            <rect x="50" y="-13.4" width="4.4" height="4.6" rx="1.4" fill="#fff4c9"/><circle cx="54" cy="-11" r="9" fill="url(#nyGlow2)"/><rect x="-53.4" y="-14" width="3.4" height="5" rx="1" fill="#ff4a4a"/><circle cx="-54" cy="-11.4" r="6" fill="#ff4a4a" opacity=".28"/>
            <path d="M-49 -16.6 Q-38 -20 -29 -18.4 L-46 -15.4Z M30 -18.8 Q40 -19 48 -15.4 L32 -16.8Z" fill="#f4f8ff"/>
            <g transform="translate(4 -38.6)"><rect x="22" y="-2" width="7" height="4" rx="1" fill="#6b452c"/>${tree}<path d="M9 -9 V9 M-11 -7 V7" stroke="#ff5a5f" stroke-width="1.6"/></g>
            ${wheel(-31)}${wheel(33)}</svg>`;
    }

    // ---------- пейзаж для рабочего стола телефона ----------
    function landscape() {
        const R = rng(2027);
        let sky = "", city = "", far = "", mid = "";
        for (let i = 0; i < 46; i++) sky += `<circle cx="${n1(R() * 400)}" cy="${n1(R() * 200)}" r="${n1(.5 + R() * .9)}" fill="#fff" opacity="${n1(.3 + R() * .6)}"${i % 4 ? "" : ` class="ny-bl ny-bl${i % 3}"`}/>`;
        let x = -8;
        while (x < 408) {
            const w = 16 + R() * 26, h = 34 + R() * 74 * (1 - Math.abs(x - 170) / 420), y = 232 - h;
            city += `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h + 30)}" fill="${R() < .5 ? "#1c2456" : "#222b63"}"/><rect x="${n1(x - 1)}" y="${n1(y - 2)}" width="${n1(w + 2)}" height="3.4" rx="1.7" fill="#a9bdf0"/>`;
            for (let yy = y + 7; yy < 226; yy += 8) for (let xx = x + 4; xx < x + w - 5; xx += 7) if (R() < .36) city += `<rect x="${n1(xx)}" y="${n1(yy)}" width="3" height="4" rx=".6" fill="${R() < .8 ? "#ffcf7a" : "#9fd0ff"}" opacity="${n1(.55 + R() * .45)}"/>`;
            x += w + 2 + R() * 7;
        }
        for (let i = 0; i < 19; i++) far += fir(4 + i * 22 + R() * 10, 252 + Math.sin(i * .9) * 7 + R() * 5, 32 + R() * 22, "#2a3f7d", "#22336b", "#8fa8e6");
        [[8, 300, 78], [36, 309, 56], [196, 288, 54], [216, 296, 70], [238, 290, 48], [392, 300, 84]].forEach(a => mid += fir(a[0], a[1], a[2], "#1c5c4e", "#134538", "#e3edff"));
        // гараж: снег на крыше, гирлянда по карнизу, тёплый свет из ворот
        let eave = ["", "", "", ""];
        for (let i = 0; i < 13; i++) { const X = 4 + i * 8.6, Y = 1.5 + Math.abs(Math.sin(i * 1.05)) * 3.6, c = LAMP[i % 5]; eave[i % 4] += `<circle cx="${n1(X)}" cy="${n1(Y)}" r="4.6" fill="${c}" opacity=".35"/><circle cx="${n1(X)}" cy="${n1(Y)}" r="1.7" fill="${c}"/>`; }
        const garage = `<g transform="translate(62 246)"><path d="M14 52 L-10 84 L118 84 L74 52Z" fill="url(#nyWarm)" opacity=".85"/>
            <rect x="0" y="0" width="112" height="54" fill="#2c2546"/><rect x="0" y="0" width="112" height="54" fill="url(#nyWall)"/>
            <rect x="9" y="15" width="70" height="39" rx="1.5" fill="#ffb14a"/><rect x="9" y="15" width="70" height="39" rx="1.5" fill="url(#nyIn)"/><rect x="9" y="12" width="70" height="8" rx="1.5" fill="#4a5378"/><path d="M9 15h70M9 17.6h70" stroke="#2b3150" stroke-width=".9"/>
            <path d="M22 52 v-8 q1 -3 5 -3.4 l5 -7 q1.6 -2 4.6 -2 h13 q3 0 4.6 2 l5 7 q4 .4 5 3.4 v8Z" fill="#141826"/><path d="M34 40.6 l3.6 -5.4 q.8 -1 2.4 -1 h7.4 q1.6 0 2.4 1 l3.6 5.4Z" fill="#8a5a24"/><circle cx="27.6" cy="46" r="2.6" fill="#fff6d2"/><circle cx="59.6" cy="46" r="2.6" fill="#fff6d2"/><circle cx="27.6" cy="46" r="7" fill="#fff0b8" opacity=".35"/><circle cx="59.6" cy="46" r="7" fill="#fff0b8" opacity=".35"/>
            <rect x="87" y="19" width="17" height="14" rx="1.5" fill="#ffd994"/><path d="M95.5 19v14M87 26h17" stroke="#6d4a35" stroke-width="1.4"/><path d="M85.6 34.6 q10 -3.4 20 0 v1.6 h-20Z" fill="#fff"/>
            <g transform="translate(95.5 45)"><circle r="5.4" fill="none" stroke="#2f9a5e" stroke-width="3"/><circle cx="-3.8" cy="-3.6" r="1.1" fill="#ff5a5f"/><circle cx="4.6" cy="1.8" r="1.1" fill="#ff5a5f"/><circle cx="-1.6" cy="5" r="1.1" fill="#ffc531"/></g>
            <path d="M-9 3 C-10 -8 -4 -15 6 -16 C26 -21 40 -15 58 -18 C80 -21 98 -18 108 -15 C119 -13 122 -6 121 3 C117 8 111 6 108 3 C104 0 99 8 93 5 C88 2 82 2 78 5 C73 9 67 3 61 3 C54 3 51 8 45 6 C39 3 34 1 28 4 C22 8 16 3 11 3 C5 3 -5 9 -9 3Z" fill="url(#nySnow)"/>
            <g transform="translate(56 -21)"><rect x="-37" y="-15" width="74" height="17" rx="4" fill="#1b1730" stroke="#ff9f32" stroke-width="1.3"/><text y="-2.4" text-anchor="middle" font-size="11.5" font-weight="900" letter-spacing="1.2" fill="#ffb454" font-family="-apple-system,Roboto,Inter,sans-serif">ПЕРЕКУП</text><path d="M-38 -14 q9 -6 20 -3.4 q14 -4 26 -1 q16 -3.4 30 3.4 q-5 3 -10 .6 q-8 3 -15 0 q-9 3 -17 .4 q-9 3.4 -16 .2 q-9 3 -18 -.2Z" fill="#fff"/></g>
            </g>`;
        const live = `<g transform="translate(62 247)">${eave.map((e, i) => `<g class="ny-bl ny-bl${i}">${e}</g>`).join("")}</g>${bigTree(318, 372, 1.06, "live")}`;
        const img = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 430" width="800" height="860"><defs>
            <linearGradient id="nyTree" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f9e68"/><stop offset="1" stop-color="#0d5443"/></linearGradient>
            <linearGradient id="nySnow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#c3d5fb"/></linearGradient>
            <linearGradient id="nyH1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7f95dc"/><stop offset="1" stop-color="#4c5fae"/></linearGradient>
            <linearGradient id="nyH2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9d8ff"/><stop offset=".6" stop-color="#8fa6e6"/><stop offset="1" stop-color="#7a92d8"/></linearGradient>
            <linearGradient id="nyH3" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7faff"/><stop offset=".5" stop-color="#d3e0ff"/><stop offset="1" stop-color="#a7bcf0"/></linearGradient>
            <linearGradient id="nyRoad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6c7fc4"/><stop offset="1" stop-color="#8b9ddb"/></linearGradient>
            <radialGradient id="nyGlow"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".9"/><stop offset=".4" stop-color="#ffd36a" stop-opacity=".35"/><stop offset="1" stop-color="#ffd36a" stop-opacity="0"/></radialGradient>
            <linearGradient id="nyWarm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc76a" stop-opacity=".95"/><stop offset="1" stop-color="#ffc76a" stop-opacity="0"/></linearGradient>
            <linearGradient id="nyWall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b4a86"/><stop offset="1" stop-color="#3a3164"/></linearGradient>
            <radialGradient id="nyIn" cx=".5" cy=".2" r=".9"><stop offset="0" stop-color="#fff0c2"/><stop offset="1" stop-color="#f0912a" stop-opacity=".2"/></radialGradient></defs>
            ${sky}
            <path d="M0 214 C50 176 92 204 140 186 C196 162 238 204 286 184 C334 166 366 186 400 178 V300 H0Z" fill="#2a3474"/>
            ${city}<path d="M0 246 C60 226 118 246 180 238 C250 228 320 250 400 232 V340 H0Z" fill="url(#nyH1)"/>${far}
            <path d="M0 292 C70 268 150 296 228 282 C300 270 350 286 400 276 V400 H0Z" fill="url(#nyH2)"/>${mid}${garage}
            <path d="M0 338 C90 326 210 346 400 328 V372 C240 386 110 366 0 380Z" fill="url(#nyRoad)"/><path d="M0 348 C90 337 210 356 400 339 M0 366 C100 354 230 374 400 357" fill="none" stroke="#a9b9ee" stroke-width="2.4" opacity=".75"/><path d="M0 338 C90 326 210 346 400 328" fill="none" stroke="#eaf1ff" stroke-width="3"/>
            </svg>`;
        const front = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 430" width="800" height="860"><defs>${img.split("<defs>")[1].split("</defs>")[0]}</defs>${bigTree(318, 372, 1.06, "img")}
            <path d="M0 384 C60 368 128 392 200 382 C270 372 330 390 400 376 V430 H0Z" fill="url(#nyH3)"/><path d="M0 408 C90 396 160 416 250 406 C320 398 360 408 400 402 V430 H0Z" fill="#fff" opacity=".75"/></svg>`;
        // картинка рисуется один раз; двигаются только машина, дым и огоньки — телефон не греется
        return `<div class="ny-stage"><div class="ny-land" style='background-image:${uri(img)}'></div>${[0, 1, 2].map(i => `<i class="ny-smoke" style="animation-delay:${-i * 1.6}s"></i>`).join("")}<div class="ny-drive">${sideCar()}</div><div class="ny-land" style='background-image:${uri(front)}'></div><svg class="ny-live" viewBox="0 0 400 430" aria-hidden="true">${live}</svg><i class="ny-star"></i></div>`;
    }
    function fitStage() {
        const w = document.querySelector(".ny-wall"), s = w && w.querySelector(".ny-stage"); if (!w) return;
        const k = Math.max(1, Math.min(650, innerWidth)) / 400; s.style.transform = `translateX(-50%) scale(${k})`;
    }

    // ---------- лес за машиной в главном меню ----------
    function menuBack() {
        const R = rng(31); let a = "", b = "", st = "";
        for (let i = 0; i < 26; i++) st += `<circle cx="${n1(R() * 400)}" cy="${n1(R() * 120)}" r="${n1(.5 + R() * .8)}" fill="#fff" opacity="${n1(.25 + R() * .55)}"/>`;
        for (let i = 0; i < 22; i++) a += fir(i * 19 + R() * 8, 138 + R() * 6, 38 + R() * 30, "#1b2850", "#152043", "#5c74b4");
        for (let i = 0; i < 13; i++) { const x = i * 33 + R() * 14, side = Math.abs(x - 200) / 200; if (side < .34) continue; b += fir(x, 156 + R() * 8, 58 + side * 46 + R() * 12, "#1d4f4a", "#143b39", "#c9d9fb"); }
        const img = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 260" width="800" height="520"><defs>
            <linearGradient id="nyM1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a2450" stop-opacity="0"/><stop offset=".55" stop-color="#26356e" stop-opacity=".85"/><stop offset="1" stop-color="#3d4f96" stop-opacity=".9"/></linearGradient>
            <linearGradient id="nyM2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6eeff"/><stop offset=".5" stop-color="#9fb3e6"/><stop offset="1" stop-color="#5a6eb4" stop-opacity="0"/></linearGradient>
            <radialGradient id="nyM3"><stop offset="0" stop-color="#ffd9a0" stop-opacity=".55"/><stop offset="1" stop-color="#ffd9a0" stop-opacity="0"/></radialGradient></defs>
            <rect width="400" height="190" fill="url(#nyM1)"/>${st}<g transform="translate(338 42)"><circle r="40" fill="#cfdcff" opacity=".10"/><circle r="26" fill="#cfdcff" opacity=".14"/><circle r="13" fill="#eef3ff"/><circle cx="-4" cy="-3" r="2.6" fill="#cdd9fb"/><circle cx="4" cy="4" r="1.9" fill="#cdd9fb"/></g>
            ${a}<path d="M0 143 C70 131 140 141 200 137 C270 131 340 143 400 133 V260 H0Z" fill="url(#nyM2)"/>${b}
            <ellipse cx="200" cy="184" rx="180" ry="34" fill="url(#nyM3)"/></svg>`;
        return `<div class="ny-mback" style='background-image:${uri(img)}'></div>`;
    }

    // ---------- еловая ветка в углу обычных экранов ----------
    function branch() {
        const R = rng(9); let s = "";
        const twig = (x, y, ang, len) => {
            const dx = Math.cos(ang), dy = Math.sin(ang); let o = `<path d="M${x} ${y} l${n1(dx * len)} ${n1(dy * len)}" stroke="#4a3426" stroke-width="2.4" stroke-linecap="round"/>`;
            for (let i = 0; i < len / 2.1; i++) { const t = i * 2.1, l = 13 * (1 - t / len * .55) + R() * 2.5;
                [-1, 1].forEach(q => { const a = ang + q * (.72 + R() * .18), c = ["#1f7a4c", "#2a925d", "#17613c", "#3aa86e"][Math.floor(R() * 4)]; o += `<path d="M${n1(x + dx * t)} ${n1(y + dy * t)} l${n1(Math.cos(a) * l)} ${n1(Math.sin(a) * l)}" stroke="${c}" stroke-width="1.7" stroke-linecap="round"/>`; }); }
            return o;
        };
        s += twig(150, -4, 2.62, 96) + twig(152, 0, 2.18, 74) + twig(140, 4, 3.0, 82) + twig(150, 6, 1.75, 52);
        for (let i = 0; i < 26; i++) s += `<circle cx="${n1(66 + R() * 84)}" cy="${n1(2 + R() * 44 * (i % 2 ? 1 : .5))}" r="${n1(1 + R() * 1.8)}" fill="#fff" opacity=".9"/>`;
        const ball = (x, y, r, c, d, len) => `<g class="ny-swing" style="transform-origin:${x}px ${y - len}px"><path d="M${x} ${y - len}V${y - r}" stroke="#d9c08a" stroke-width="1"/><rect x="${x - 2.4}" y="${y - r - 3}" width="4.8" height="4" rx="1" fill="#e8c26a"/><circle cx="${x}" cy="${y}" r="${r}" fill="${d}"/><circle cx="${x - r * .14}" cy="${y - r * .14}" r="${r * .83}" fill="${c}"/><path d="M${x - r * .8} ${y + r * .1} Q${x} ${y + r * .5} ${x + r * .82} ${y + r * .02}" stroke="#fff" stroke-width="1.3" opacity=".45" fill="none"/><ellipse cx="${x - r * .36}" cy="${y - r * .42}" rx="${r * .26}" ry="${r * .17}" fill="#fff" opacity=".9" transform="rotate(-35 ${x - r * .36} ${y - r * .42})"/></g>`;
        s += ball(92, 58, 10.5, "#f0465a", "#a3142a", 26) + ball(122, 74, 8.5, "#ffc94d", "#bd7d0c", 32);
        return `<svg class="ny-branch" viewBox="0 0 150 96" aria-hidden="true">${s}</svg>`;
    }

    // шапка Деда Мороза
    const HAT = `<svg class="ny-hat" viewBox="0 0 90 70" aria-hidden="true"><defs><linearGradient id="nyHat" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5b62"/><stop offset="1" stop-color="#b8152c"/></linearGradient></defs><path d="M12 48 C14 22 32 6 52 8 C68 10 76 22 78 40 C70 32 64 32 60 34 C66 40 68 46 68 52 Z" fill="url(#nyHat)"/><path d="M40 12 C52 14 60 22 60 34 C56 28 50 24 44 24Z" fill="#8f0f22" opacity=".45"/><path d="M6 50 C4 42 12 40 18 43 C24 38 32 40 36 43 C42 39 50 40 54 44 C60 41 70 43 72 50 C76 58 68 64 60 61 C54 66 46 64 42 61 C36 66 28 65 24 61 C16 65 6 60 6 50Z" fill="#fff"/><path d="M9 54 C14 60 22 58 25 57 C31 62 38 60 42 57 C48 61 55 60 59 57 C65 60 71 57 72 51" fill="none" stroke="#cfdcf5" stroke-width="2"/><circle cx="78" cy="42" r="8.6" fill="#fff"/><circle cx="80" cy="44.6" r="6" fill="#dbe6fa"/><circle cx="76.6" cy="40.4" r="6" fill="#fff"/></svg>`;

    // ---------- снегопад ----------
    const Snow = (() => {
        let cv, cx, W = 0, H = 0, fl = [], raf = 0, last = 0, chk = 0, idle = false, spr = [];
        const calm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
        function sprite(r, soft) {
            const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d");
            const g = x.createRadialGradient(16, 16, 0, 16, 16, 15); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(soft ? .25 : .62, `rgba(255,255,255,${soft ? .6 : .95})`); g.addColorStop(1, "rgba(255,255,255,0)");
            x.fillStyle = g; x.fillRect(0, 0, 32, 32); return c;
        }
        function star() {
            const c = document.createElement("canvas"); c.width = c.height = 48; const x = c.getContext("2d"); x.translate(24, 24); x.strokeStyle = "#fff"; x.lineWidth = 2.2; x.lineCap = "round"; x.beginPath();
            for (let i = 0; i < 6; i++) { x.rotate(Math.PI / 3); x.moveTo(0, 0); x.lineTo(0, -20); x.moveTo(0, -11); x.lineTo(5.4, -16); x.moveTo(0, -11); x.lineTo(-5.4, -16); x.moveTo(0, -5); x.lineTo(3.4, -8.4); x.moveTo(0, -5); x.lineTo(-3.4, -8.4); }
            x.stroke(); return c;
        }
        function size() { const k = Math.min(1.5, window.devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * k; cv.height = H * k; cx.setTransform(k, 0, 0, k, 0, 0); }
        const fresh = (any) => { const z = Math.random(), big = z > .9; return { x: Math.random() * (W + 60) - 30, y: any ? Math.random() * H : -20, z, r: big ? 6 + Math.random() * 4 : .9 + z * 2.7, v: 16 + z * 44, w: Math.random() * 6.3, s: .5 + Math.random() * 1.1, a: big ? .8 : .35 + z * .6, k: big ? 2 : z > .55 ? 0 : 1, q: Math.random() * 6.3 }; };
        function step(now) {
            raf = requestAnimationFrame(step);
            if (now - last < 30) return;                       // ~30 кадров — телефон не греется
            const dt = Math.min(.06, (now - last) / 1000); last = now;
            if (now - chk > 900) {                              // поверх мини-игр и 3D снег не идёт
                chk = now;
                const e = document.elementFromPoint(W / 2, H * .5), was = idle;
                idle = !!(e && !e.closest(".app, .splash, body > .ny-top") && e !== document.body && e !== root);
                if (idle && !was) cx.clearRect(0, 0, W, H);
            }
            if (idle) return;
            cx.clearRect(0, 0, W, H);
            const g = document.body && (document.body.classList.contains("on-home") || document.body.classList.contains("on-menu") || document.body.classList.contains("locked")) ? 1 : .5;
            const n = g === 1 ? fl.length : fl.length * .55 | 0, wind = Math.sin(now / 5200) * 9;
            for (let i = 0; i < n; i++) {
                const f = fl[i]; f.y += f.v * dt; f.x += (Math.sin(now / 1000 * f.s + f.w) * 10 + wind) * dt * (.6 + f.z);
                if (f.y > H + 14) Object.assign(f, fresh(false));
                cx.globalAlpha = f.a * g;
                if (f.k === 2) { cx.save(); cx.translate(f.x, f.y); cx.rotate(f.q + now / 1600 * f.s); cx.drawImage(spr[2], -f.r, -f.r, f.r * 2, f.r * 2); cx.restore(); }
                else cx.drawImage(spr[f.k], f.x - f.r * 1.5, f.y - f.r * 1.5, f.r * 3, f.r * 3);
            }
            cx.globalAlpha = 1;
        }
        function start() {
            if (cv || calm || get(NOSNOW)) return;
            cv = document.createElement("canvas"); cv.className = "ny-snow"; cv.setAttribute("aria-hidden", "true"); document.body.appendChild(cv); cx = cv.getContext("2d");
            spr = [sprite(16, 0), sprite(16, 1), star()]; size(); addEventListener("resize", size);
            fl = Array.from({ length: Math.min(64, 30 + W * H / 11000 | 0) }, () => fresh(true));
            document.addEventListener("visibilitychange", () => { cancelAnimationFrame(raf); if (!document.hidden && cv) { last = performance.now(); raf = requestAnimationFrame(step); } });
            last = performance.now(); raf = requestAnimationFrame(step);
        }
        function stop() { cancelAnimationFrame(raf); cv && cv.remove(); cv = null; }
        return { start, stop };
    })();

    // ---------- таймер ----------
    const target = new Date(YEAR, 0, 1).getTime();
    function plural(n, a, b, c) { const x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c; }
    function tick() {
        const el = document.getElementById("ny-count"); if (!el) return;
        const left = Math.floor((target - Date.now()) / 1000);
        if (left <= 0) {
            if (el.dataset.m !== "done") { el.dataset.m = "done"; el.innerHTML = `<b class="ny-happy">🎉 ${L(`С Новым ${YEAR} годом!`, `Happy New Year ${YEAR}!`)}</b>`; }
            return;
        }
        const d = left / 86400 | 0, h = left / 3600 % 24 | 0, m = left / 60 % 60 | 0, s = left % 60, z = v => String(v).padStart(2, "0");
        if (el.dataset.m !== "run") {
            el.dataset.m = "run";
            el.innerHTML = `<small>${L("До Нового года", "Until New Year")}</small><div class="ny-units">${["d", "h", "m", "s"].map(k => `<span><b data-u="${k}"></b><i data-l="${k}"></i></span>`).join("")}</div>`;
        }
        const set = (k, v, l) => { const b = el.querySelector(`[data-u=${k}]`), i = el.querySelector(`[data-l=${k}]`); if (b.textContent !== v) b.textContent = v; if (i.textContent !== l) i.textContent = l; };
        set("d", String(d), L(plural(d, "день", "дня", "дней"), d === 1 ? "day" : "days")); set("h", z(h), L("час", "hrs")); set("m", z(m), L("мин", "min")); set("s", z(s), L("сек", "sec"));
    }

    // ---------- салют по нажатию на ёлку ----------
    let boom = 0;
    function fireworks() {
        if (boom) return; boom = 1;
        const c = document.createElement("canvas"); c.className = "ny-fire"; document.body.appendChild(c);
        const k = Math.min(1.5, devicePixelRatio || 1), W = innerWidth, H = innerHeight; c.width = W * k; c.height = H * k; const x = c.getContext("2d"); x.scale(k, k);
        const P = [], t0 = performance.now(); let shot = 0, last = t0;
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.("success");
        (function run(now) {
            const t = (now - t0) / 1000, dt = Math.min(.04, (now - last) / 1000); last = now;
            if (shot < 7 && t > shot * .42) {
                shot++; const px = W * (.18 + Math.random() * .64), py = H * (.14 + Math.random() * .3), col = LAMP[shot % 5];
                for (let i = 0; i < 54; i++) { const a = i / 54 * 6.283 + Math.random() * .1, v = (i % 3 ? 150 : 88) * (.8 + Math.random() * .4); P.push({ x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v, l: 1.35, c: i % 3 ? col : "#fff" }); }
            }
            x.clearRect(0, 0, W, H); x.globalCompositeOperation = "lighter"; x.lineCap = "round";
            for (const p of P) {
                if (p.l <= 0) continue;
                p.l -= dt; p.vx *= .965; p.vy = p.vy * .965 + 62 * dt; const ox = p.x, oy = p.y; p.x += p.vx * dt; p.y += p.vy * dt;
                x.globalAlpha = Math.max(0, Math.min(1, p.l)); x.strokeStyle = p.c; x.lineWidth = 2.1; x.beginPath(); x.moveTo(ox - p.vx * .035, oy - p.vy * .035); x.lineTo(p.x, p.y); x.stroke();
            }
            if (t < 4.6) requestAnimationFrame(run); else { c.remove(); boom = 0; }
        })(t0);
    }

    // ---------- 3D: ёлка на крыше машины в главном меню ----------
    // o = {T, car, shared, data} — вызывает menucar.js; дерево рисуется тем же «чертёжным» стилем с контурами
    function dressCar(o) {
        const { T, car, shared } = o; shared.uSnow.value = 1;
        const U = { uMode: shared.uMode, uLight: shared.uLight, uCam: shared.uCam, uTime: { value: 0 } };
        const mat = new T.ShaderMaterial({ uniforms: U, side: T.DoubleSide,
            vertexShader: `attribute vec3 aCol; attribute float aId, aBl; varying vec3 vN, vC, vP; varying float vI, vB;
                void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vC = aCol; vI = aId; vB = aBl; gl_Position = projectionMatrix * viewMatrix * w; }`,
            fragmentShader: `uniform float uMode, uTime; uniform vec3 uLight, uCam; varying vec3 vN, vC, vP; varying float vI, vB;
                void main(){ vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
                  if (uMode > .5) { gl_FragColor = vec4(n * .5 + .5, floor(vI + .5) / 255.0); return; }
                  if (vB > .5) { float k = .45 + .55 * step(.0, sin(uTime * 2.6 + floor(vB + .5) * 1.57)); gl_FragColor = vec4(vC * (.55 + .75 * k) + .28 * k, 1.0); return; }
                  float d = .34 + .78 * max(dot(n, uLight), 0.0); vec3 c = vC * d; float sn = smoothstep(.55, .85, n.y) * step(vC.r, .5); c = mix(c, vec3(.80, .88, 1.0) * (.55 + .5 * d), sn * .85); gl_FragColor = vec4(c, 1.0); }` });
        let mesh = null;
        function fit(D) {
            if (mesh) { car.remove(mesh); mesh.geometry.dispose(); mesh = null; }
            const p = D.pos, lo = D.head.lo, hi = D.head.hi, cxm = (lo[0] + hi[0]) / 2, czm = (lo[2] + hi[2]) / 2;
            // крыша: самая высокая полоса по центру кузова
            let top = 0; const NB = 40, hs = new Float32Array(NB), Lx = hi[0] - lo[0];
            for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 2] - czm) < .34) { const b = Math.min(NB - 1, Math.max(0, (p[i] - lo[0]) / Lx * NB | 0)); hs[b] = Math.max(hs[b], p[i + 1]); }
            const sorted = Array.from(hs).sort((a, b) => b - a); top = sorted[3];
            let a = NB, b = 0; hs.forEach((h, i) => { if (h > top - .07) { a = Math.min(a, i); b = Math.max(b, i); } });
            const rx = lo[0] + (a + b + 1) / 2 / NB * Lx, len = Math.max(1.75, Math.min(2.7, (b - a + 1) / NB * Lx * 1.5));
            const pos = [], nor = [], col = [], ids = [], bl = [];
            const tri = (A, B, C, c, id, k = 0) => {
                const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1;
                [A, B, C].forEach(q => { pos.push(...q); nor.push(n[0] / l, n[1] / l, n[2] / l); col.push(...c); ids.push(id); bl.push(k); });
            };
            const R = rng(5), y0 = top + .235, S = 14, rad = .37;
            const ring = (x, r, jag, ph) => Array.from({ length: S }, (_, i) => { const an = i / S * 6.28318 + ph, q = r * (i % 2 ? jag : 1); return [x, y0 + Math.max(-.225, Math.sin(an) * q * .86), czm + Math.cos(an) * q]; });
            const tiers = 5, x0 = rx + len / 2, seg = len / (tiers + .9);
            for (let t = 0; t < tiers; t++) {
                const r = rad * (1 - t / (tiers + .7)), xa = x0 - t * seg, A = ring(xa, r, .78, t * .37), B = ring(xa - seg * 1.85, r * .1, 1, t * .37), c = t % 2 ? [.17, .60, .37] : [.12, .48, .30], M = [xa - seg * .25, y0, czm];
                for (let i = 0; i < S; i++) { const j = (i + 1) % S; tri(A[i], A[j], B[j], c, 108 + t); tri(A[i], B[j], B[i], c, 108 + t); tri(A[j], A[i], M, [.05, .2, .13], 108 + t); }
                for (let i = 0; i < 6; i++) {               // лампочки
                    const an = .1 + i / 5 * 2.95 + t * .2, q = r * .8, X = xa - seg * .34, C = [X, y0 + Math.sin(an) * q * .86, czm + Math.cos(an) * q], s = .034, cc = [[1, .3, .32], [1, .78, .2], [.3, .9, .55], [.35, .72, 1]][(i + t) % 4];
                    const O = [[s, 0, 0], [-s, 0, 0], [0, s, 0], [0, -s, 0], [0, 0, s], [0, 0, -s]].map(w => [C[0] + w[0], C[1] + w[1], C[2] + w[2]]);
                    [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]].forEach(f => tri(O[f[0]], O[f[1]], O[f[2]], cc, 118, 1 + (i + t) % 4));
                }
            }
            const cylx = (xa, xb, r, c, id) => { const A = ring(xa, r, 1, 0), B = ring(xb, r, 1, 0); for (let i = 0; i < S; i++) { const j = (i + 1) % S; tri(A[i], A[j], B[j], c, id); tri(A[i], B[j], B[i], c, id); tri(A[j], A[i], [xa, y0, czm], c, id); } };
            cylx(x0 + .2, x0 - .1, .055, [.42, .27, .17], 115);
            // красные стропы, которыми ёлка притянута к крыше
            [[.24, .335], [.6, .215]].forEach(([k, r]) => { const X = x0 - len * k, w = .035, A = [], B = []; for (let i = 0; i <= 14; i++) { const an = i / 14 * Math.PI, z = Math.cos(an) * (r + .06 + (i < 1 || i > 13 ? .12 : 0)), y = i < 1 || i > 13 ? top + .0 : y0 + Math.sin(an) * (r * .86 + .03); A.push([X - w, y, czm + z]); B.push([X + w, y, czm + z]); } for (let i = 0; i < 14; i++) { tri(A[i], B[i], B[i + 1], [.86, .14, .2], 116); tri(A[i], B[i + 1], A[i + 1], [.86, .14, .2], 116); } });
            const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(nor, 3)); g.setAttribute("aCol", new T.Float32BufferAttribute(col, 3)); g.setAttribute("aId", new T.Float32BufferAttribute(ids, 1)); g.setAttribute("aBl", new T.Float32BufferAttribute(bl, 1));
            mesh = new T.Mesh(g, mat); mesh.frustumCulled = false; car.add(mesh);
        }
        fit(o.data);
        return { fit, tick: now => { U.uTime.value = now / 1000; } };
    }

    // ---------- расставляем всё по экранам ----------
    const put1 = (sel, html, where = "afterbegin") => { const e = document.querySelector(sel); if (e) e.insertAdjacentHTML(where, html); };
    function decorate() {
        const home = document.getElementById("screen-home");
        if (home) {
            home.insertAdjacentHTML("afterbegin", `<div class="ny-wall">${landscape()}<button class="ny-tree-btn" aria-label="${L("Ёлка", "Christmas tree")}" onclick="NewYear.fireworks()"></button></div><svg class="ny-moon" viewBox="-60 -60 120 120" aria-hidden="true"><defs><radialGradient id="nyMoon"><stop offset="0" stop-color="#cfdcff" stop-opacity=".6"/><stop offset="1" stop-color="#cfdcff" stop-opacity="0"/></radialGradient></defs><circle r="58" fill="url(#nyMoon)"/><circle r="20" fill="#f1f5ff"/><circle cx="-6" cy="-5" r="4.2" fill="#d3defb"/><circle cx="6" cy="6" r="3" fill="#d3defb"/><circle cx="7.5" cy="-7" r="2" fill="#d3defb"/></svg><div class="ny-gar">${garland(3, 15, 17)}</div>`);
            put1("#screen-home .home-clock-widget", `<div id="ny-count" class="ny-count"></div>`, "afterend");
        }
        fitStage(); addEventListener("resize", fitStage);
        put1("#menu-car", menuBack());
        put1("#screen-menu .menu-title", `<div class="ny-gar ny-gar-menu">${garland(4, 12, 16)}</div>`, "beforebegin");
        put1("#screen-menu .menu-profile", HAT, "beforeend");
        splash(document.getElementById("subscription-gate"));
        document.body.insertAdjacentHTML("beforeend", `<div class="ny-corner">${branch()}</div>`);
        // ветка прикреплена к углу экрана: как только листаем — прячется, чтобы не закрывать цены и подписи
        const under = () => document.body.classList.toggle("ny-scrolled", window.scrollY > 16);
        addEventListener("scroll", under, { passive: true }); under();
        settings(); tick(); setInterval(tick, 1000); Snow.start();
    }
    // заставка загрузки (и экран обновления — он из тех же классов)
    function splash(el) {
        if (!el || el.querySelector(".ny-splash")) return;
        const R = rng(12); let f = "";
        for (let i = 0; i < 16; i++) { const x = i * 27 + R() * 12, e = Math.abs(x - 200) / 200; if (e < .22) continue; f += fir(x, 116 + R() * 10 - e * 6, 46 + e * 62 + R() * 16, "#1a3f56", "#123044", "#b9cdf5"); }
        el.insertAdjacentHTML("afterbegin", `<div class="ny-splash"><div class="ny-gar">${garland(3, 17, 17)}</div><div class="ny-drift" style='background-image:${uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" width="800" height="400"><defs><linearGradient id="nyS1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#dfe9ff"/><stop offset="1" stop-color="#6f86c8"/></linearGradient><linearGradient id="nyS2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6f9ff"/><stop offset="1" stop-color="#a9bdee"/></linearGradient></defs><path d="M0 104 C80 82 150 112 220 100 C290 88 340 104 400 90 V200 H0Z" fill="#33447f"/>${f}<path d="M0 124 C70 106 150 132 210 122 C280 110 340 130 400 114 V200 H0Z" fill="url(#nyS1)"/><path d="M0 158 C90 140 170 166 250 154 C320 144 360 156 400 148 V200 H0Z" fill="url(#nyS2)"/></svg>`)}'></div></div>`);
        const logo = el.querySelector(".splash-logo"); if (logo) logo.insertAdjacentHTML("beforeend", HAT);
        const tag = el.id === "subscription-gate" && el.querySelector(".splash-tagline"); if (tag) tag.innerHTML = Date.now() < target ? L(`С наступающим<br>Новым ${YEAR} годом!`, `Happy New Year<br>${YEAR} is coming!`) : L(`С Новым<br>${YEAR} годом!`, `Happy<br>New Year ${YEAR}!`);
    }
    function settings() {
        const s = document.getElementById("screen-settings"); if (!s || !season || document.getElementById("ny-set")) return;
        const box = document.createElement("div"); box.className = "panel"; box.id = "ny-set";
        const draw = () => { box.innerHTML = `<h3>🎄 ${L("Новогоднее оформление", "New Year decorations")}</h3><div class="th-grid"><button class="th-opt ${get(OFF) ? "" : "on"}" onclick="NewYear.toggle()"><b>${get(OFF) ? L("Выключено", "Off") : L("Включено", "On")}</b></button><button class="th-opt ${get(NOSNOW) || get(OFF) ? "" : "on"}" onclick="NewYear.toggleSnow()"><b>❄️ ${get(NOSNOW) || get(OFF) ? L("Снег выключен", "Snow off") : L("Снег идёт", "Snow on")}</b></button></div>`; };
        draw(); settings.draw = draw;
        const first = s.querySelector(".panel"); s.insertBefore(box, first);
    }
    function toggle() { put(OFF, !get(OFF)); location.reload(); }
    function toggleSnow() { if (get(OFF)) return; const off = !get(NOSNOW); put(NOSNOW, off); off ? Snow.stop() : Snow.start(); settings.draw && settings.draw(); }

    if (on) setCaps();
    const boot = () => on ? decorate() : settings();
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
    const ren = s => s.replace(/#ny(Tree|Glow)/g, "#nyc$1");
    const cityTree = (x, y, k) => ren(bigTree(x, y, k));
    const cityDefs = `<linearGradient id="nycTree" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f9e68"/><stop offset="1" stop-color="#0d5443"/></linearGradient><radialGradient id="nycGlow"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".9"/><stop offset=".4" stop-color="#ffd36a" stop-opacity=".35"/><stop offset="1" stop-color="#ffd36a" stop-opacity="0"/></radialGradient>`;

    // ---------- война районов: зима на карте, гирлянда, колпак на гербе ----------
    // Ёлки и снеговик стоят по углам карты — подписи районов они не закрывают.
    function mapDecor() {
        const c = ["#1f6a55", "#154a3e", "#e6efff"];
        const man = `<g transform="translate(27 292)"><ellipse cy="1" rx="13" ry="3.2" fill="#0b1230" opacity=".4"/><circle cy="-7" r="8.4" fill="#e4edff"/><circle cy="-19" r="6.3" fill="#eef4ff"/><circle cy="-28.6" r="4.8" fill="#fff"/>
            <path d="M-5.6 -24.6 Q0 -21.6 5.6 -24.6 L5.2 -22 Q0 -19.4 -5.2 -22Z M2.4 -22.6 l3.6 7.4 l-3 .8 l-2.6 -7Z" fill="#e5394a"/><path d="M.6 -28.4 L7.4 -26.8 L.6 -26.6Z" fill="#ff9f32"/>
            <g fill="#1c2340"><circle cx="-1.7" cy="-30" r=".8"/><circle cx="1.9" cy="-30" r=".8"/><circle cy="-18.6" r=".9"/><circle cy="-15" r=".9"/></g>
            <path d="M-6 -20 L-13 -26 M-11 -24.4 L-14 -23.4 M6 -20 L13 -25 M11 -23.8 L14 -22.4" stroke="#7a5236" stroke-width="1.3" stroke-linecap="round" fill="none"/>
            <path d="M-4.6 -32 Q-3 -40 6 -40.6 Q3 -37 4.6 -32Z" fill="#e5394a"/><rect x="-5.4" y="-33.6" width="10.8" height="3" rx="1.5" fill="#fff"/><circle cx="6.4" cy="-40.4" r="1.9" fill="#fff"/></g>`;
        const id = ++gid;                                  // свои имена градиентов: одинаковые на спрятанном экране гасят заливку
        return `<defs>${cityDefs}</defs><g class="ny-map">${fir(13, 46, 30, ...c)}${fir(31, 30, 21, ...c)}${fir(287, 48, 30, ...c)}${fir(269, 31, 21, ...c)}${fir(8, 268, 27, ...c)}${fir(293, 268, 26, ...c)}${man}${cityTree(270, 297, .25)}</g>`.replace(/nyc(Tree|Glow)/g, `nyc$1m${id}`);
    }
    const gar = (swags, drop, step, cls = "") => `<div class="ny-gar ${cls}">${garland(swags, drop, step)}</div>`;
    return { on, year: YEAR, cityTree, cityDefs, fireworks, toggle, toggleSnow, splash, dressCar, mapDecor, gar, hat: () => HAT.replace(/nyHat/g, "nyHat" + (++gid)) };
})();
