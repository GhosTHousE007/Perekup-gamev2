// --------------------------------------------------
// ЗАГЛУШКИ МАШИН: у каждой модели свой силуэт.
// Пропорции, крыша, капот, фары, диски, спойлеры и т.п. выводятся из марки/модели
// (детерминированно — одна модель всегда выглядит одинаково), кузова, года и класса цены.
// CarArt.svg(car) → строка <svg>. Машина смотрит вправо.
// --------------------------------------------------
(function () {
    const W = 240, H = 92, G = 84;               // холст и линия земли
    const cache = new Map();

    function hashStr(s) {
        let h = 2166136261;
        for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
        return h >>> 0;
    }
    function rng(seed) {                         // mulberry32
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const f = v => Math.round(v * 10) / 10;

    function shade(hex, amt) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
        const n = m ? parseInt(m[1], 16) : 0x8a8f99;
        const ch = s => clamp(((n >> s) & 255) + amt, 0, 255);
        return `#${[16, 8, 0].map(s => ch(s).toString(16).padStart(2, "0")).join("")}`;
    }
    const lum = hex => {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "")); if (!m) return 0.5;
        const n = parseInt(m[1], 16);
        return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    };

    // Скруглённый многоугольник/ломаная: corners — радиус скругления у каждой вершины.
    function rounded(pts, radii, closed) {
        const n = pts.length;
        let d = "";
        for (let i = 0; i < n; i++) {
            const p = pts[i];
            const isEnd = !closed && (i === 0 || i === n - 1);
            const r = isEnd ? 0 : radii[i] || 0;
            if (!r) { d += (d ? " L" : "M") + `${f(p[0])} ${f(p[1])}`; continue; }
            const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
            const da = Math.hypot(a[0] - p[0], a[1] - p[1]) || 1, db = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
            const ta = Math.min(r / da, 0.45), tb = Math.min(r / db, 0.45);
            const p1 = [p[0] + (a[0] - p[0]) * ta, p[1] + (a[1] - p[1]) * ta];
            const p2 = [p[0] + (b[0] - p[0]) * tb, p[1] + (b[1] - p[1]) * tb];
            d += (d ? " L" : "M") + `${f(p1[0])} ${f(p1[1])} Q${f(p[0])} ${f(p[1])} ${f(p2[0])} ${f(p2[1])}`;
        }
        return d + (closed ? " Z" : "");
    }

    const SUPER = /ferrari|lamborghini|mclaren|bugatti|pagani|koenigsegg|rimac|valkyrie|gordon murray|hennessey|ssc|zenvo|czinger|pininfarina|\b918\b|carrera gt|959|lfa|r8|nsx|gt40|ford gt|mc12|senna|speedtail|enzo|f40|f50|aventador|huracan|countach|diablo|murci|revuelto|veneno|sian|chiron|veyron|mistral|tourbillon|divo|zonda|huayra|utopia|jesko|regera|agera|gemera|evija|nevera|valour|vulcan|victor|one-77|tuatara|venom|battista|\bt\.50|\bt\.33|21c|xj220|saleen|vector|p72|maserati mc|amg one|amg gt black|clk gtr|r390|917|550 spyder|330 p4|335 s|dbr1|d-type|xkss|33 stradale|8c 2900/;
    const MUSCLE = /mustang|camaro|challenger|charger|corvette|viper|cuda|superbird|road runner|shelby|cobra|gt350|gt500|trans am|impala|bel air|chevelle/;
    const MID = /ferrari (?!.*(roma|portofino|california|812|f12|599|550|575|612|ff|gtc4|purosangue|12cilindri|daytona|365|275|250|330|335|monza|dino))|lamborghini (?!.*(urus|lm002|espada|jalpa))|mclaren|bugatti|pagani|koenigsegg|rimac|valkyrie|gordon murray|hennessey|ssc|zenvo|czinger|pininfarina|918|carrera gt|959|r8|nsx|gt40|ford gt|mc12|xj220|saleen|vector|evija|amg one|clk gtr|r390|917|550 spyder|330 p4|alpine|lotus (elise|exige|evora|emira|esprit)|718|boxster|cayman|ktm|ariel/;
    const OFFROAD = /уаз|нива|niva|4x4|defender|g-class|g 63|wrangler|land cruiser 70|hummer|тигр|jimny|bronco|lm002|unimog|6x6|4x4²|патриот|хантер|469|буханка|bronto/;

    function guessBody(s) {
        if (/van|буханка|vito|multivan|caravelle|alphard|sprinter|соболь|газель|staria|carnival/.test(s)) return "van";
        if (/hilux|amarok|l200|navara|ram|f-150|tundra|ranger|cybertruck|профи|каблук/.test(s)) return "pickup";
        if (/cruiser|x5|x6|x7|q7|q8|cayenne|urus|range|tahoe|escalade|patrol|g-class|niva|нива|уаз|suv|cullinan|bentayga|gls|gle/.test(s)) return "suv";
        return "sedan";
    }

    function build(car) {
        const brand = String(car.brand || "").trim(), model = String(car.model || "").trim();
        const name = (brand || model ? `${brand} ${model}` : String(car.name || "")).replace(/,?\s*\d{4}.*$/, "").trim();
        const s = name.toLowerCase();
        const key = name || `car-${car.id || 0}`;
        const R = rng(hashStr(key));
        const j = (a, b) => a + (b - a) * R();           // джиттер в диапазоне
        const pick = arr => arr[Math.floor(R() * arr.length) % arr.length];

        let body = car.body && /^(sedan|hatch|wagon|suv|coupe|van|pickup)$/.test(car.body) ? car.body : guessBody(s);
        const year = Number(car.year) || Math.round(j(1995, 2018));
        const price = Number(car.market_price || car.price || 0);
        const era = year < 1960 ? "vintage" : year < 1978 ? "classic" : year < 1996 ? "retro" : year < 2012 ? "modern" : "new";
        const superCar = SUPER.test(s) || (body === "coupe" && price >= 40e6);
        const mid = body === "coupe" && (MID.test(s) || (superCar && year > 1985 && R() < 0.5));
        const muscle = MUSCLE.test(s);
        const offroad = OFFROAD.test(s);
        const lux = price >= 8e6 || /rolls|maybach|bentley|aurus|зил|чайка|pullman|century|s-class|7 серии|phantom|limousine|лимузин/.test(s);
        const limo = /pullman|limousine|лимузин|зил|чайка|зис|phantom|maybach 62|exelero|landaulet|senat|арсенал|arsenal|century|w100|41047/.test(s);
        const sport = superCar || body === "coupe" || /\bm\d\b|amg|rs ?\d|gt|type r|sti|evo|nismo|turbo|gti|\bsvr\b|srt|trackhawk|cosworth|integrale|s1|t16|rs200|mps|opc/.test(s);
        const color = car.color_hex || ["#c4c8ce", "#24272d", "#e9e9e6", "#a8232b", "#1f4f8f", "#5b616b", "#2f5b49", "#b39b76"][(Number(car.id || 0) * 7) % 8];

        // ---------- пропорции ----------
        const P = {
            sedan:  { len: 212, belt: 34, cab: 23, clr: 9, r: 13.2, hood: .31, rake: 21, roof: 46, ohR: .21, ohF: .20 },
            hatch:  { len: 188, belt: 34, cab: 25, clr: 9, r: 12.6, hood: .25, rake: 20, roof: 58, ohR: .17, ohF: .19 },
            wagon:  { len: 216, belt: 34, cab: 24, clr: 9, r: 13.2, hood: .29, rake: 21, roof: 98, ohR: .21, ohF: .20 },
            suv:    { len: 212, belt: 42, cab: 26, clr: 14, r: 16.2, hood: .28, rake: 15, roof: 90, ohR: .19, ohF: .19 },
            coupe:  { len: 206, belt: 29, cab: 18, clr: 7, r: 13.8, hood: .36, rake: 30, roof: 32, ohR: .20, ohF: .19 },
            van:    { len: 212, belt: 44, cab: 31, clr: 11, r: 14, hood: .12, rake: 12, roof: 150, ohR: .14, ohF: .14 },
            pickup: { len: 224, belt: 40, cab: 25, clr: 15, r: 16, hood: .28, rake: 16, roof: 36, ohR: .17, ohF: .17 },
        }[body];
        let len = P.len * j(0.95, 1.04), belt = P.belt * j(0.93, 1.07), cab = P.cab * j(0.9, 1.1), clr = P.clr * j(0.85, 1.15);
        let r = P.r * j(0.95, 1.06), hood = P.hood * j(0.9, 1.12), rake = P.rake * j(0.85, 1.2), roof = P.roof * j(0.88, 1.12);
        let ohR = P.ohR * j(0.9, 1.1), ohF = P.ohF * j(0.9, 1.1);
        if (superCar) { belt *= 0.88; cab *= mid ? 1.0 : 0.95; clr *= 0.7; r *= 1.06; rake *= 1.3; roof *= mid ? 0.85 : 1; }
        if (mid) { hood = j(0.20, 0.25); ohF *= 0.9; }
        if (muscle) { hood *= 1.12; cab *= 0.92; len *= 1.03; }
        if (limo) { len = Math.min(232, len * 1.09); roof *= 1.45; cab *= 1.05; }
        if (offroad) { belt *= 1.04; cab *= 1.06; clr *= 1.25; rake *= 0.6; r *= 1.05; ohF *= 0.85; ohR *= 0.85; }
        if (era === "vintage") { belt *= 1.08; cab *= 1.1; clr *= 1.1; r *= 0.96; hood *= 1.12; }
        if (era === "classic") { cab *= 1.02; }
        if (era === "retro") { rake *= 0.85; }
        if (lux && !superCar && body !== "suv") { len = Math.min(230, len * 1.03); }
        len = Math.min(len, 228);

        const x0 = W / 2 - len / 2, x1 = W / 2 + len / 2;
        const yb = G - clr;                          // низ кузова (пороги)
        const yBelt = G - belt;                      // линия капота / багажника
        const yRoof = yBelt - cab;                   // крыша
        const xr = x0 + len * ohR + r * 0.4;         // заднее колесо
        const xf = x1 - len * ohF - r * 0.4;         // переднее колесо
        const yc = G - r;
        const xw = x1 - len * hood;                  // основание лобового
        const xwt = xw - rake;                       // верх лобового
        let xrr = xwt - roof;                        // задний край крыши
        const roundK = { vintage: 1.7, classic: 1.15, retro: .55, modern: 1.05, new: 1.25 }[era] * j(0.85, 1.15);
        const noseDrop = (superCar ? 7 : body === "suv" || body === "van" ? 2 : era === "retro" ? 3 : 5) * j(0.8, 1.2);

        // ---------- контур ----------
        let pts = [], rad = [], rl = null;
        const add = (x, y, rr) => { pts.push([x, y]); rad.push(rr * roundK); };
        add(x0 + 3, yb, 3);                                           // низ заднего бампера
        if (body === "sedan" || body === "coupe" && !mid && R() < 0.4 || limo && body !== "suv") {
            const yDeck = yBelt - (superCar ? 2 : 1);
            add(x0, yBelt + 7, 4);                                    // корма
            add(x0 + 2, yDeck, 6);                                    // край багажника
            xrr = Math.max(xrr, x0 + len * 0.22);
            add(xrr - (body === "coupe" ? 30 : 22) * j(0.8, 1.2), yDeck + 0.5, 7); // основание заднего стекла
            add(xrr, yRoof, 9);
            rl = { a: pts[pts.length - 2], b: pts[pts.length - 1], k: 0.3 };
        } else if (body === "coupe") {                                // фастбэк
            add(x0, yBelt + 6, 4);
            add(x0 + 3, yBelt - (mid ? 1 : 3), 6);
            xrr = Math.max(xrr, x0 + len * (mid ? 0.34 : 0.30));
            if (mid) add(x0 + len * 0.16, yBelt - 4, 8);             // «плавник» над мотором
            add(xrr, yRoof + 1, 12);
            rl = { a: pts[pts.length - 2], b: pts[pts.length - 1], k: mid ? 0.18 : 0.34 };
        } else if (body === "hatch") {
            add(x0, yBelt + 6, 4);
            add(x0 + 2, yBelt - 2, 5);
            xrr = x0 + len * j(0.08, 0.13);
            add(xrr, yRoof + 3, 8);
            rl = { a: pts[pts.length - 2], b: pts[pts.length - 1], k: 0.22 };
        } else if (body === "pickup") {
            add(x0, yBelt - 1, 3);                                    // задний борт
            const xc = xwt - roof;                                    // задняя стенка кабины
            add(xc - 2, yBelt - 1, 2);
            add(xc, yRoof + 2, 5);
            xrr = xc;
            rl = { a: pts[pts.length - 2], b: pts[pts.length - 1], k: 0.05 };
        } else {                                                     // wagon / suv / van — почти вертикальная корма
            add(x0, yBelt + 6, 4);
            xrr = body === "van" ? x0 + 3 : x0 + len * j(0.04, 0.07);
            add(x0 + (body === "van" ? 0 : 2), yBelt - 3, 4);
            add(xrr, yRoof + 1, body === "van" ? 9 : 7);
            rl = { a: pts[pts.length - 2], b: pts[pts.length - 1], k: body === "van" ? 0.04 : 0.16 };
        }
        add(xwt, yRoof, (body === "van" ? 10 : 12) * (era === "retro" ? .6 : 1));   // передний край крыши
        add(xw, yBelt, 6);                                            // основание лобового
        if (body === "van") add(x1 - 3, yBelt + 4, 8);
        else add(x1 - 8, yBelt + noseDrop * 0.6, 10);                 // перед капота
        add(x1, yBelt + noseDrop + 7, 6);                             // нос
        add(x1 - 2, yb, 3);                                           // низ переднего бампера

        const arch = r + 3.2;
        const arcAt = (xc0) => {
            const dy = yb - yc;
            const dx = Math.sqrt(Math.max(1, arch * arch - dy * dy));
            return `L${f(xc0 + dx)} ${f(yb)} A${f(arch)} ${f(arch)} 0 ${dy > 0 ? 1 : 0} 0 ${f(xc0 - dx)} ${f(yb)}`;
        };
        const top = rounded(pts, rad, false);
        const bodyPath = `${top} ${arcAt(xf)} ${arcAt(xr)} L${f(pts[0][0])} ${f(pts[0][1])} Z`;

        // ---------- стёкла ----------
        const pil = superCar ? 2.2 : era === "vintage" || era === "classic" ? 2.4 : 3;
        const wb = yBelt - 1.6;                                       // низ окон
        // задняя стойка идёт вдоль линии кормы/заднего стекла (rl), окно — с отступом на толщину стойки
        const atY = (ln, y) => { const t = (y - ln.a[1]) / ((ln.b[1] - ln.a[1]) || 1); return ln.a[0] + (ln.b[0] - ln.a[0]) * t; };
        const span = Math.abs(rl.b[0] - rl.a[0]);
        const gl = [[atY(rl, wb) + pil * 1.8 + span * rl.k, wb], [Math.max(rl.b[0] + pil * 1.2, atY(rl, yRoof + pil) + pil), yRoof + pil]];
        gl.push([xwt - pil * 0.7, yRoof + pil], [xw - pil * 1.8, wb]);
        const glass = rounded(gl, gl.map(() => 3.5 * roundK), true);

        // стойки: B (между дверями), у фургона и универсала — дополнительные
        const gx0 = gl[0][0], gx1 = gl[gl.length - 1][0];
        const twoDoor = body === "coupe" || (body === "hatch" && R() < 0.45) || (sport && body === "sedan" && R() < 0.15);
        const pillars = [];
        const pillarX = gx0 + (gx1 - gx0) * (twoDoor ? j(0.22, 0.32) : j(0.44, 0.52));
        if (!(superCar && mid)) pillars.push(pillarX);
        if (body === "van") { pillars.push(gx0 + (gx1 - gx0) * 0.25, gx0 + (gx1 - gx0) * 0.72); }
        if ((body === "wagon" || body === "suv") && !twoDoor) pillars.push(gx0 + (gx1 - gx0) * j(0.14, 0.2));
        if (limo) pillars.push(gx0 + (gx1 - gx0) * 0.3);
        const glassDark = lum(color) < 0.25;
        const pillarFill = era === "new" || glassDark || R() < 0.35 ? "#0d1015" : shade(color, -20);
        const pillarSvg = pillars.map(px => `<path d="M${f(px - 1.6)} ${f(wb + 0.5)} L${f(px - 0.6 - (wb - yRoof) * 0.06)} ${f(yRoof + pil)} L${f(px + 2.2 - (wb - yRoof) * 0.06)} ${f(yRoof + pil)} L${f(px + 1.6)} ${f(wb + 0.5)} Z" fill="${pillarFill}"/>`).join("");

        // ---------- двери и детали борта ----------
        const dark = shade(color, -48), light = shade(color, 52), mid2 = shade(color, -22);
        const seams = [];
        const doorTop = yBelt - 0.5, doorBot = yb - 3;
        const fDoorFront = xf - arch - 3;
        const doorLine = x => `<path d="M${f(x)} ${f(doorTop)} L${f(x + 0.8)} ${f(doorBot)}" stroke="${dark}" stroke-width=".9" opacity=".75"/>`;
        if (body !== "van" || R() < 2) seams.push(doorLine(fDoorFront));
        seams.push(doorLine(pillarX + 0.5));
        if (!twoDoor && body !== "pickup" && body !== "van" && !(superCar && mid)) seams.push(doorLine(Math.max(xr + arch + 3, pillarX - (fDoorFront - pillarX) * 0.85)));
        if (body === "van") seams.push(`<path d="M${f(gx0 + 6)} ${f(wb + 6)} L${f(pillars[0] || gx0 + 40)} ${f(wb + 6)}" stroke="${dark}" stroke-width=".9" opacity=".6"/>`);
        const handle = x => `<rect x="${f(x - 5)}" y="${f(yBelt + 3.2)}" width="6.5" height="1.9" rx=".9" fill="${era === "vintage" || era === "classic" ? "#e6e9ee" : dark}" opacity=".85"/>`;
        const handles = superCar && mid ? "" : handle(pillarX - 3) + (!twoDoor && body !== "van" && body !== "pickup" ? handle(pillarX - (fDoorFront - pillarX) * 0.75) : "");

        // зеркало
        const mirror = `<path d="M${f(xw - 1)} ${f(yBelt - 1)} l-1.5 -5.2 q2.6 -1.6 6.2 0.4 l-1 4.6 z" fill="${R() < 0.4 && era !== "vintage" ? "#14171c" : mid2}"/>`;

        // фары
        const hx = x1 - 3, hy = yBelt + noseDrop + 2.5;
        let head;
        if (era === "vintage" || era === "classic") head = `<circle cx="${f(x1 - 4)}" cy="${f(hy)}" r="3.6" fill="#f4ecd0" stroke="#d9dde3" stroke-width="1.2"/>`;
        else if (era === "retro") head = sport && R() < 0.5
            ? `<path d="M${f(x1 - 14)} ${f(yBelt + noseDrop * 0.6 - 0.6)} l9 0.6" stroke="${dark}" stroke-width="1"/>`      // поднимающиеся фары
            : `<rect x="${f(hx - 9)}" y="${f(hy - 2.2)}" width="10" height="4.4" rx="1" fill="#f1ead2" stroke="${dark}" stroke-width=".5"/>`;
        else if (era === "modern") head = `<path d="M${f(hx)} ${f(hy - 2)} q-6 -1 -12 1.5 q5 2.6 12 1.6 z" fill="#eef3ff" stroke="${dark}" stroke-width=".5"/>`;
        else head = `<path d="M${f(hx)} ${f(hy - 1.6)} l-13 1.4 l0 1.7 l13 -0.4 z" fill="#f3f8ff"/><path d="M${f(hx - 13)} ${f(hy + 2.2)} l11 -0.6" stroke="#bfe0ff" stroke-width=".9" opacity=".9"/>`;

        // задние фонари
        const ty = yBelt + 3.5;
        let tail;
        if (era === "vintage" || era === "classic") tail = `<circle cx="${f(x0 + 2.6)}" cy="${f(ty)}" r="2" fill="#d8403a"/>`;
        else if (era === "retro") tail = `<rect x="${f(x0 + 0.6)}" y="${f(ty - 2.4)}" width="6" height="5" rx=".8" fill="#c8352f"/>`;
        else if (era === "modern") tail = `<path d="M${f(x0 + 0.8)} ${f(ty - 3)} q6 -0.5 9 1.5 q-4 2.4 -9 2.2 z" fill="#d8403a"/>`;
        else tail = `<path d="M${f(x0 + 1)} ${f(ty - 1.2)} l12 0.6 l0 1.6 l-12 0.2 z" fill="#ff4a3d"/>`;

        // бамперы
        let bumpers = "";
        if (era === "vintage" || era === "classic") {
            const ch = "#dfe3e8";
            bumpers = `<rect x="${f(x1 - 13)}" y="${f(yb - 5.6)}" width="16" height="3.4" rx="1.7" fill="${ch}"/><rect x="${f(x0 - 3)}" y="${f(yb - 5.6)}" width="15" height="3.4" rx="1.7" fill="${ch}"/>`;
        } else if (era === "retro" || offroad) {
            bumpers = `<rect x="${f(x1 - 16)}" y="${f(yb - 7)}" width="18" height="5" rx="1.4" fill="#25282e"/><rect x="${f(x0 - 2)}" y="${f(yb - 7)}" width="16" height="5" rx="1.4" fill="#25282e"/>`;
        } else {
            bumpers = `<path d="M${f(x1 - 1)} ${f(yb - 4)} l-10 0 l0 -3 l9.5 -0.6 z" fill="#111317" opacity=".85"/>`;
        }

        // пороги и линия плеча
        const sill = `<path d="M${f(xr + arch)} ${f(yb - 4.5)} L${f(xf - arch)} ${f(yb - 4.5)} L${f(xf - arch)} ${f(yb)} L${f(xr + arch)} ${f(yb)} Z" fill="${body === "suv" && offroad ? "#24272d" : dark}" opacity=".55"/>`;
        const crease = `<path d="M${f(x0 + 8)} ${f(yBelt + 5.5)} Q${f(W / 2)} ${f(yBelt + (era === "retro" ? 5.5 : 4))} ${f(x1 - 12)} ${f(yBelt + 6.5)}" stroke="${light}" stroke-width="1.1" fill="none" opacity=".45"/>`;

        // ---------- спортивные и прочие детали ----------
        let extra = "";
        if (superCar && mid) {                                       // воздухозаборник перед задним колесом
            const ix = xr + arch + 4, iy = yBelt + 5;
            extra += `<path d="M${f(ix)} ${f(iy)} q9 -2.4 15 0.4 l-3 ${f(Math.max(4, (yb - iy) * 0.55))} q-6 0.8 -10 -1.6 z" fill="#0f1115" opacity=".85"/>`;
        }
        const wing = year < 1972 ? false : superCar ? R() < 0.45 : sport && body !== "suv" && body !== "van" ? R() < 0.22 : false;
        if (wing) {
            const wx = x0 + 4, wy = yBelt - (superCar ? 9 : 6);
            extra += `<path d="M${f(wx + 6)} ${f(yBelt - 1)} l1 ${f(wy - yBelt + 2)} M${f(wx + 16)} ${f(yBelt - 1)} l0.5 ${f(wy - yBelt + 2)}" stroke="#15171c" stroke-width="1.6"/><path d="M${f(wx - 1)} ${f(wy)} l24 -1.2 l0.6 2.6 l-24.4 1.6 z" fill="${R() < 0.5 ? "#15171c" : dark}"/>`;
        } else if (sport && body === "sedan" && year >= 1975 && R() < 0.4) {
            extra += `<path d="M${f(x0 + 2)} ${f(yBelt - 1)} l9 -2.2 l0.4 2.2 z" fill="${dark}"/>`;
        }
        if (muscle && R() < 0.55 || (era === "classic" && sport && R() < 0.3)) {
            const sc = lum(color) > 0.55 ? "#1b1e24" : "#f2f2ef";
            extra += `<path d="M${f(x0 + 6)} ${f(yb - 7.5)} L${f(x1 - 8)} ${f(yb - 7.5)}" stroke="${sc}" stroke-width="2.2" opacity=".85"/><path d="M${f(x0 + 6)} ${f(yb - 4.6)} L${f(x1 - 8)} ${f(yb - 4.6)}" stroke="${sc}" stroke-width="1" opacity=".7"/>`;
        }
        if (muscle && R() < 0.5) extra += `<path d="M${f(xw + 10)} ${f(yBelt + 0.2)} q4 -4.2 12 -4.2 l3 4.2 z" fill="${dark}"/>`;   // воздухозаборник на капоте
        if ((body === "suv" || body === "wagon") && R() < (offroad ? 0.85 : 0.45)) {
            extra += `<path d="M${f(xrr + 4)} ${f(yRoof - 2.2)} L${f(xwt - 4)} ${f(yRoof - 2.2)}" stroke="#2a2d33" stroke-width="1.6" stroke-linecap="round"/><path d="M${f(xrr + 6)} ${f(yRoof - 2)} l0 2 M${f(xwt - 6)} ${f(yRoof - 2)} l0 2" stroke="#2a2d33" stroke-width="1.4"/>`;
        }
        if (offroad && R() < 0.5) extra += `<circle cx="${f(x0 - 2.5)}" cy="${f(yBelt + 8)}" r="${f(r * 0.72)}" fill="#14161a"/><circle cx="${f(x0 - 2.5)}" cy="${f(yBelt + 8)}" r="${f(r * 0.38)}" fill="${mid2}"/>`;
        if (offroad) extra += [xr, xf].map(x => `<path d="M${f(x - arch - 2)} ${f(yb)} A${f(arch + 2)} ${f(arch + 2)} 0 0 1 ${f(x + arch + 2)} ${f(yb)}" stroke="#1b1d22" stroke-width="3" fill="none"/>`).join("");
        if (body === "pickup") extra += `<path d="M${f(x0 + 2)} ${f(yBelt + 1.6)} L${f(xrr - 3)} ${f(yBelt + 1.6)}" stroke="${dark}" stroke-width="1.2" opacity=".7"/>`;
        if (limo || (lux && era !== "retro" && R() < 0.4)) extra += `<path d="M${f(x0 + 6)} ${f(yb - 6)} L${f(x1 - 10)} ${f(yb - 6)}" stroke="#e6e9ee" stroke-width=".8" opacity=".7"/>`;   // хромированный молдинг

        // ---------- колёса ----------
        const rimR = r * ({ vintage: .56, classic: .6, retro: .62, modern: .66, new: .72 }[era] + (sport ? 0.04 : 0));
        const style = era === "vintage" ? "wire"
            : era === "classic" ? (sport ? pick(["wire", "five", "slot"]) : pick(["cap", "cap", "slot"]))
            : era === "retro" ? (price < 400e3 ? pick(["cap", "steel"]) : pick(["turbine", "mesh", "five", "cross"]))
            : price < 500e3 ? pick(["cap", "five", "steel", "seven"])
            : pick(sport ? ["five", "twin", "ten", "mesh", "y"] : ["five", "seven", "ten", "twin", "mesh", "y"]);
        const rimColor = superCar || sport ? pick(["#cfd4db", "#cfd4db", "#2a2d33", "#5b6068", "#b89a55"]) : era === "new" && R() < 0.3 ? "#2a2d33" : "#c9ced6";
        const caliper = (sport || era === "new" && R() < 0.4) ? pick(["#d6302a", "#e2b21c", "#d6302a", "#2b6fd6"]) : null;

        function wheel(cx) {
            let w = `<circle cx="${f(cx)}" cy="${f(yc)}" r="${f(r)}" fill="#0c0d10"/><circle cx="${f(cx)}" cy="${f(yc)}" r="${f(r - 1.1)}" fill="none" stroke="#202329" stroke-width="1"/>`;
            w += `<circle cx="${f(cx)}" cy="${f(yc)}" r="${f(rimR)}" fill="${style === "cap" || style === "steel" ? "#8f949c" : "#1a1c21"}"/>`;
            if (caliper) w += `<path d="M${f(cx - rimR * 0.62)} ${f(yc - rimR * 0.5)} a${f(rimR * 0.8)} ${f(rimR * 0.8)} 0 0 1 ${f(rimR * 0.55)} -${f(rimR * 0.32)}" stroke="${caliper}" stroke-width="${f(rimR * 0.28)}" fill="none"/>`;
            const spoke = (n, wdt, skew = 0, len = 0.92) => {
                let o = "";
                for (let i = 0; i < n; i++) {
                    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
                    const a2 = a + skew;
                    o += `<path d="M${f(cx + Math.cos(a) * rimR * 0.18)} ${f(yc + Math.sin(a) * rimR * 0.18)} L${f(cx + Math.cos(a2) * rimR * len)} ${f(yc + Math.sin(a2) * rimR * len)}" stroke="${rimColor}" stroke-width="${f(wdt)}" stroke-linecap="round"/>`;
                }
                return o;
            };
            if (style === "cap") w += `<circle cx="${f(cx)}" cy="${f(yc)}" r="${f(rimR * 0.82)}" fill="#c6cbd2"/><circle cx="${f(cx)}" cy="${f(yc)}" r="${f(rimR * 0.5)}" fill="none" stroke="#9aa0a8" stroke-width="1"/>`;
            else if (style === "steel") w += `<circle cx="${f(cx)}" cy="${f(yc)}" r="${f(rimR * 0.85)}" fill="#7d828a"/>` + [0, 1, 2, 3].map(i => `<circle cx="${f(cx + Math.cos(i * 1.571 + .785) * rimR * 0.5)}" cy="${f(yc + Math.sin(i * 1.571 + .785) * rimR * 0.5)}" r="${f(rimR * 0.13)}" fill="#3a3e45"/>`).join("");
            else if (style === "wire") w += spoke(18, 0.45, 0.35, 0.95) + `<circle cx="${f(cx)}" cy="${f(yc)}" r="${f(rimR * 0.95)}" fill="none" stroke="#dfe3e8" stroke-width="1"/>`;
            else if (style === "slot") w += `<circle cx="${f(cx)}" cy="${f(yc)}" r="${f(rimR * 0.9)}" fill="#b9bec6"/>` + spoke(5, rimR * 0.22, 0, 0.7).replaceAll(rimColor, "#3a3e45");
            else if (style === "turbine") w += `<circle cx="${f(cx)}" cy="${f(yc)}" r="${f(rimR * 0.92)}" fill="#c3c8cf"/>` + spoke(12, 0.8, 0.45, 0.86).replaceAll(rimColor, "#6b7079");
            else if (style === "mesh") w += spoke(10, 0.7, 0.42) + spoke(10, 0.7, -0.42);
            else if (style === "cross") w += spoke(8, rimR * 0.16, 0.2);
            else if (style === "twin") w += spoke(5, rimR * 0.1, 0.07) + spoke(5, rimR * 0.1, -0.07);
            else if (style === "ten") w += spoke(10, rimR * 0.1);
            else if (style === "seven") w += spoke(7, rimR * 0.16);
            else if (style === "y") w += spoke(5, rimR * 0.16, 0, 0.6) + spoke(5, rimR * 0.09, 0.28) + spoke(5, rimR * 0.09, -0.28);
            else w += spoke(5, rimR * 0.2);
            w += `<circle cx="${f(cx)}" cy="${f(yc)}" r="${f(rimR)}" fill="none" stroke="${rimColor}" stroke-width="${f(style === "cap" ? 0.6 : 1.1)}"/><circle cx="${f(cx)}" cy="${f(yc)}" r="${f(Math.max(1.1, rimR * 0.16))}" fill="#2b2e35"/>`;
            return w;
        }

        const gid = "__CA__";      // уникальный id подставляется при каждой выдаче (иначе градиент из скрытого экрана не рисуется)
        const glassTop = glassDark ? "#3a4656" : "#a9bdd0", glassBot = glassDark ? "#0c1016" : "#263140";
        return `<svg class="mk-car" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><defs>
<linearGradient id="${gid}p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset=".42" stop-color="${color}"/><stop offset="1" stop-color="${dark}"/></linearGradient>
<linearGradient id="${gid}g" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="${glassTop}"/><stop offset="1" stop-color="${glassBot}"/></linearGradient></defs>
<ellipse cx="${f((x0 + x1) / 2)}" cy="${G + 2}" rx="${f(len * 0.5)}" ry="4.5" fill="rgba(0,0,0,.42)"/>
<path d="${bodyPath}" fill="url(#${gid}p)" stroke="${shade(color, -60)}" stroke-width=".9" stroke-linejoin="round"/>
${sill}${crease}
<path d="${glass}" fill="url(#${gid}g)"/>${pillarSvg}
<path d="${glass}" fill="none" stroke="${era === "vintage" || era === "classic" || lux ? "#e3e7ec" : "#0b0d11"}" stroke-width=".8" opacity=".8"/>
${seams.join("")}${handles}${mirror}${bumpers}${head}${tail}${extra}
${wheel(xr)}${wheel(xf)}
</svg>`;
    }

    let serial = 0;
    function svg(car) {
        car = car || {};
        const k = `${car.brand || ""}|${car.model || ""}|${car.name || ""}|${car.body || ""}|${car.year || ""}|${car.color_hex || car.id || ""}|${car.market_price || car.price || ""}`;
        let out = cache.get(k);
        if (out === undefined) {
            try { out = build(car); } catch (e) { console.warn("CarArt", e); out = ""; }
            if (cache.size > 600) cache.clear();
            cache.set(k, out);
        }
        return out.replaceAll("__CA__", `ca${++serial}`);
    }

    window.CarArt = { svg };
})();
