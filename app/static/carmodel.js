// Общая 3D-модель BMW M5 E34 для меню, аукциона, мастерской и осмотра.
// Файл models/e34.bin: заголовок JSON, затем на каждую вершину позиция (int16), нормаль (int8×4),
// цвет из текстур + номер детали (uint8×4), затем индексы (uint32).
// Номер детали — те же id, что и раньше считали шейдеры: 1…13 панели, 20+ стекло/фары/колёса,
// +64 — тёмная отделка этой панели, 36 — окрашенный кузов (проёмы, подкапотное).
window.CarModel = (() => {
const URL = "/static/models/e34.bin?v=2";
let data = null, loading = null, activeUrl = URL, ver = 0;

// Какая модель у какой машины. Своя — там, где она есть: «копейка», «Волга» ГАЗ-21, Mark II, Supra, W140, E38, E60, E34 (и легенды
// на их основе), Camry, Приора, «Самара», «Нива», Гелендваген, Land Cruiser, 911, Huracan, Alphard… Остальным — самая похожая по
// форме и возрасту, по правилам MAP: марка, модель → ключ; первое совпавшее. Не нашлось — общая модель своего кузова.
// ВАЖНО: эти же правила читает сервер (app/empire.py, _model_rules) — пишем строчными буквами, по одному [/…/i, /…/i, "ключ"].
const GAME = {kopeika: "legends/kopeika_md.bin?v=2", supra: "legends/supra_md.bin?v=3", detochkin: "legends/detochkin_md.bin?v=2",
              vladivostok: "legends/vladivostok_md.bin?v=2", w140: "legends/w140_md.bin?v=2", smotra: "legends/smotra_md.bin?v=2",
              e38: "legends/e38_md.bin?v=2", oom500: "legends/oom500_md.bin?v=2", e34: "e34.bin?v=2"};
["coupe", "wagon", "suv", "hatch", "pickup", "van", "minivan", "camry", "priora", "samara", "niva", "gwagen", "lc200", "p911", "p911rs",
 "huracan", "alphard"].forEach(k => { GAME[k] = `bodies/${k}.bin?v=2`; });          // tools/models/build_bodies.py, build_more.py
const MAP = [
  // отечественные
  [/^ваз$/i, /^210[1-7]/i, "kopeika"], [/^ваз$/i, /^21(08|09|13|14|15)/i, "samara"], [/^ваз$/i, /^211[0-2]/i, "priora"],
  [/^(lada|chevrolet)$/i, /нива|^4x4/i, "niva"], [/^lada$/i, /приора|гранта|веста|искра/i, "priora"],
  [/^москвич$/i, /^(2140|412|408)/i, "kopeika"], [/^москвич$/i, /^2141/i, "samara"], [/^москвич$/i, /^(400|g5)/i, "detochkin"],
  [/^иж$/i, /^2126/i, "samara"], [/^заз$/i, /запорожец/i, "kopeika"], [/^заз$/i, /таврия/i, "samara"], [/^заз$/i, /chance/i, "priora"],
  [/^газ$/i, /^(21|13|12|м-20|м-1) /i, "detochkin"], [/^газ$/i, /^14 /i, "w140"], [/^газ$/i, /^(24|3102|3110|31105) /i, "e34"], [/^газ$/i, /тигр/i, "gwagen"],
  [/^уаз$/i, /^(469|хантер)/i, "gwagen"], [/^уаз$/i, /патриот/i, "lc200"], [/^зис$/i, /./i, "detochkin"], [/^зил$/i, /^111/i, "detochkin"], [/^зил$/i, /./i, "w140"],
  [/^aurus$/i, /senat/i, "w140"], [/^aurus$/i, /komendant/i, "lc200"],
  // седаны
  [/^(bmw|jaguar)$/i, /e38|e39|e31|x308|s-type/i, "e38"], [/^bmw$/i, /e34|e30|e36|e21|^e9 /i, "oom500"],
  [/^bmw$/i, /^[1-7] серии (e46|e90|f30|g20|e60|f10|g30|g60|e65|f01|g11|g70)|^(4|6) серии|^m[2-6] |^m4|^1m |^i7|gran coupe/i, "smotra"],
  [/^mercedes/i, /w140|w220|pullman|maybach 62/i, "w140"], [/^mercedes/i, /w12[34]|190|w210/i, "e34"], [/^maybach$/i, /^57/i, "w140"],
  [/^rolls-royce$/i, /silver (cloud|shadow)|phantom v$|corniche/i, "detochkin"], [/^rolls-royce$/i, /phantom|ghost|seraph/i, "w140"],
  [/^bentley$/i, /mulsanne$|arnage|flying spur/i, "w140"], [/^(lincoln|toyota|hongqi)$/i, /town car|century|^l5/i, "w140"],
  [/^toyota$/i, /mark ii|jzx100|chaser|carina|corona/i, "vladivostok"], [/^(nissan|honda|mazda|mitsubishi|subaru)$/i, /primera p11|sunny|civic 6|626|galant|carisma|lancer 7|legacy/i, "vladivostok"],
  [/^audi$/i, /^(80|100) |a4 b5|s8 d2/i, "e34"], [/^volkswagen$/i, /passat b[345]|vento|bora/i, "e34"], [/^(volvo|opel|saab)$/i, /^240|vectra a|omega|^9-/i, "e34"], [/^daewoo$/i, /espero|leganza/i, "e34"],
  [/^(renault|nissan|hyundai|kia|skoda)$/i, /logan|symbol|almera|solaris|accent|^rio|cerato|spectra|rapid|tour$/i, "priora"], [/^volkswagen$/i, /polo седан/i, "priora"],
  [/^(chevrolet|daewoo)$/i, /lacetti|cobalt|lanos|nexia|gentra/i, "priora"], [/^(fiat|lifan|byd|geely|chery|citroen)$/i, /albea|solano|^f3|^mk|amulet|elysee/i, "priora"], [/^(mitsubishi|toyota)$/i, /lancer 9|corolla e120/i, "priora"],
  [/^(chevrolet|volkswagen)$/i, /impala|bel air|beetle/i, "detochkin"], [/^(duesenberg|bugatti|cadillac|alfa romeo|bentley|mercedes-benz)$/i, /^sj|^type|eldorado|8c 2900|speed six|blower|^ssk|540k/i, "detochkin"],
  // внедорожники
  [/^(mercedes.*|brabus)$/i, /g-class|^g [69]/i, "gwagen"], [/^(suzuki|jeep|ford|tank|lamborghini)$/i, /jimny|wrangler|bronco|^300|lm002/i, "gwagen"], [/^land rover$/i, /defender/i, "gwagen"], [/^hummer$/i, /./i, "gwagen"],
  [/^toyota$/i, /land cruiser 70/i, "gwagen"], [/^(toyota|lexus)$/i, /land cruiser|4runner|sequoia|^lx|^gx/i, "lc200"], [/^(nissan|infiniti|mitsubishi|kia|ssangyong)$/i, /patrol|pathfinder|qx56|qx80|pajero|mohave|rexton|kyron/i, "lc200"],
  [/^(chevrolet|gmc|cadillac|lincoln|dodge|jeep|great wall|tank)$/i, /tahoe|yukon|escalade|navigator|durango|wagoneer|hover|^500/i, "lc200"], [/^(land rover|rolls-royce|bentley)$/i, /range rover (l|sv)|discovery [45]|cullinan|bentayga/i, "lc200"],
  // купе: заднемоторные — 911, среднемоторные — Huracan, японские — Supra
  [/^porsche$/i, /^carrera gt|^91[78]/i, "huracan"], [/^porsche$/i, /gt[234]|718 spyder|959/i, "p911rs"], [/^porsche$/i, /^911|boxster|^356|^944|^928|^550/i, "p911"],
  [/^lamborghini$/i, /^(?!urus|espada)/i, "huracan"], [/^ferrari$/i, /^(?!california|roma|portofino|812|purosangue|599|ff |12cilindri|612|575|550|365|f12|275|monza|250)/i, "huracan"],
  [/^(mclaren|koenigsegg|pagani|rimac|gordon murray|hennessey|ssc|zenvo|czinger|pininfarina|vector|noble|saleen|spyker|marussia|de tomaso|ktm|alpine)$/i, /./i, "huracan"],
  [/^(bugatti|lotus)$/i, /^(?!eletre)/i, "huracan"], [/^(audi|bmw|honda|acura|jaguar|yangwang)$/i, /^r8|^i8|^m1 |nsx|xj220|^u9/i, "huracan"], [/^(maserati|aston martin|ford|chevrolet|tesla)$/i, /mc20|mc12|bora|valkyrie|vulcan|^gt|c8|^roadster/i, "huracan"],
  [/^(mercedes.*|nissan|alfa romeo|lancia)$/i, /clk gtr|^one$|r390|^4c|33 stradale|stratos|^037/i, "huracan"],
  [/^toyota$/i, /supra|gt86|celica|2000gt|ae86/i, "supra"], [/^(nissan|mazda|mitsubishi|subaru|honda)$/i, /gt-r|^3[57]0z|silvia|skyline|^rx-|mx-5|cosmo|3000gt|brz|s2000|integra/i, "supra"],
  // минивэны
  [/^(toyota|lexus|honda|mitsubishi|mazda|hyundai|kia|chrysler|opel|renault|ford|volkswagen|chevrolet)$/i, /alphard|^lm$|stepwgn|odyssey|delica|premacy|staria|carnival|pacifica|zafira|meriva|scenic|c-max|touran|orlando|matrix/i, "alphard"],
];
const DEF = {sedan: "camry"};             // седан, про который правила молчат
// Эмблема на модели (и антикрыло «Супры») — только у своей машины: на чужой их не показываем.
const OWN = {supra: /^toyota supra/i, coupe: /^ferrari/i, wagon: /^audi/i, suv: /^bmw/i, hatch: /^volkswagen/i, pickup: /^(ram|dodge)/i, van: /^mercedes/i, minivan: /^mercedes/i, camry: /^toyota/i,
             lc200: /^toyota/i, alphard: /^toyota/i, gwagen: /^(mercedes|brabus)/i, priora: /^(lada|ваз)/i};
// Наклейки легенды — только на самой легенде: у обычной машины на этой модели борта чистые.
const LIVERY = {supra: /10 секунд/i};
const CARGO = /sprinter|спринтер|газель|соболь|буханка|каблук|2715/i;
function bodyOf(car) {
  let b = String(car.body_type || (typeof car.body === "string" ? car.body : "")).toLowerCase();     // в мастерской body — состояние деталей
  if (!b) {                                 // объявление без кузова — по названию
    const n = `${car.brand || ""} ${car.model || ""} ${car.name || ""}`.toLowerCase();
    b = CARGO.test(n) || /vito|v-class|multivan|caravelle|alphard|staria|carnival|odyssey|touran|zafira|caddy/.test(n) ? "van"
      : /hilux|amarok|l200|navara|\bram\b|f-150|tundra|ranger|cybertruck|профи/.test(n) ? "pickup"
      : /cruiser|\bx[3-7]\b|\bq[3-8]\b|cayenne|macan|urus|range rover|tahoe|escalade|patrol|g-class|гелик|нива|niva|уаз|cullinan|bentayga|\bgl[ces]?\b|rav4|duster|tiguan|touareg/.test(n) ? "suv"
      : /ferrari|lamborghini|mclaren|bugatti|\b911\b|supra|mustang|corvette|gt-r|купе/.test(n) ? "coupe"
      : /golf|2108|2109|2113|2114|калина|focus|matiz|yaris/.test(n) ? "hatch" : "sedan";
  }
  if (b === "van" && !CARGO.test(`${car.brand || ""} ${car.model || ""} ${car.name || ""}`)) b = "minivan";
  return b;
}
function keyFor(car) {
  if (!car) return null;
  if (car.legend && GAME[car.legend]) return car.legend;
  const find = (b, m) => { for (const [rb, rm, k] of MAP) if (rb.test(b) && rm.test(m)) return k; return null; };
  const n = String(car.name || "").match(/^(\S+)\s+(.*)$/);      // нет марки и модели — по названию объявления («ВАЗ 2101 «Копейка»»)
  const k = find(String(car.brand || ""), String(car.model || "")) || (n && !car.brand ? find(n[1], n[2]) : null);
  if (k) return k;
  const own = bodyOf(car);
  return DEF[own] || (GAME[own] ? own : null);
}
function urlFor(car) {
  const k = keyFor(car);
  if (!k) return URL;
  const who = car.brand ? `${car.brand} ${car.model || ""}` : String(car.name || "");
  const tag = OWN[k] && !OWN[k].test(who) ? "#nb" : LIVERY[k] && car.legend !== k && !LIVERY[k].test(`${who} ${car.name || ""}`) ? "#st" : "";
  return "/static/models/" + GAME[k] + tag;
}
// Какую модель показывают сцены (меню, покупка, осмотр, ремонт, тест-драйв): машина или адрес; без аргумента — E34.
function use(car) {
  const url = typeof car === "string" ? car : car ? urlFor(car) : URL;
  if (url !== activeUrl) { activeUrl = url; data = null; loading = null; ver++; }
  return load();
}

// v2 (модели легенд для музея, tools/models/build_model.py): после цветов могут идти UV (uint16×2),
// индексы — uint16, если вершин меньше 65 536.
// v3: после UV — номер открывающейся детали на вершину (uint8: 0 — кузов, k — meta.parts[k-1]: капот, двери, багажник).
function decode(buf) {
  const hl = new Uint32Array(buf, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  let o = 4 + hl;
  const nv = head.nv;
  let q, n8, ci, u = null, uv = null, grp = null, idx;
  if (head.pk) {                          // по сети модель едет уложенной плотнее (tools/models/pack.py)
    const R = Assets.reader(buf, o);
    q = new Int16Array(R.u16(nv, 3).buffer); n8 = new Int8Array(R.u8(nv, 4).buffer); ci = R.u8(nv, 4);
    if (head.uv) u = R.u16(nv, 2);
    if (head.grp) grp = R.raw(nv);
    idx = R.tri(head.ni / 3);
  } else {
    q = new Int16Array(buf.slice(o, o + nv * 6)); o += nv * 6;
    n8 = new Int8Array(buf, o, nv * 4); o += nv * 4;
    ci = new Uint8Array(buf, o, nv * 4); o += nv * 4;
    if (head.uv) { u = new Uint16Array(buf.slice(o, o + nv * 4)); o += nv * 4; }
    if (head.grp) { grp = new Uint8Array(buf.slice(o, o + nv)); o += nv; }
    idx = head.i16 ? new Uint32Array(new Uint16Array(buf.slice(o, o + head.ni * 2))) : new Uint32Array(buf.slice(o, o + head.ni * 4));   // смещение может быть не кратно 4
  }
  if (u) { uv = new Float32Array(nv * 2); for (let i = 0; i < nv * 2; i++) uv[i] = u[i] / 65535; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3);
  const lo = head.lo, sc = head.hi.map((h, k) => (h - lo[k]) / 65535);
  for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) {
    pos[i * 3 + k] = lo[k] + (q[i * 3 + k] + 32768) * sc[k];
    nrm[i * 3 + k] = n8[i * 4 + k] / 127;
  }
  // id каждого треугольника — для отдельных сеток деталей (лучи наклеек, тапы)
  const nt = head.ni / 3, tid = new Uint8Array(nt), tg = grp ? new Uint8Array(nt) : null;
  for (let t = 0; t < nt; t++) { const a = idx[t * 3]; tid[t] = ci[a * 4 + 3]; if (tg) tg[t] = grp[a]; }
  // 45 — эмблема марки, 46 — навесное своей машины (антикрыло): рисуем как хром, но помним, где они, — на чужой машине их убирает plain()
  // 128 + n — наклейка на панели n (или на стекле, n = 20): свой цвет под лаком; у обычной машины plain() превращает её в саму панель
  let bt = null;
  for (let t = 0; t < nt; t++) if (tid[t] === 45 || tid[t] === 46) { (bt = bt || new Uint8Array(nt))[t] = 1; tid[t] = 30; }
  if (bt) for (let i = 3; i < nv * 4; i += 4) if (ci[i] === 45 || ci[i] === 46) ci[i] = 30;
  return {head, meta: head.meta || {}, pos, nrm, ci, uv, idx, tid, tg, bt};
}
// Та же модель без наклеек (адрес с «#st») и без эмблемы марки (адрес с «#nb»): вершины общие, меньше только треугольников.
function stock(d) {
  if (!d.tid.some(v => v > 127)) return d;
  const ci = d.ci.slice(), tid = d.tid.map(v => v > 127 ? v - 128 : v);
  for (let i = 0; i < ci.length; i += 4) if (ci[i + 3] > 127) { ci[i + 3] -= 128; ci[i] = 219; ci[i + 1] = 87; ci[i + 2] = 15; }     // цвет краски модели: его перекрасят вместе с кузовом
  return {...d, ci, tid, _attr: null};
}
function plain(d) {
  d = stock(d);
  if (!d.bt) return d;
  const n = d.tid.length - d.bt.reduce((s, v) => s + v, 0), idx = new Uint32Array(n * 3), tid = new Uint8Array(n), tg = d.tg ? new Uint8Array(n) : null;
  for (let t = 0, o = 0; t < d.tid.length; t++) {
    if (d.bt[t]) continue;
    idx[o * 3] = d.idx[t * 3]; idx[o * 3 + 1] = d.idx[t * 3 + 1]; idx[o * 3 + 2] = d.idx[t * 3 + 2];
    tid[o] = d.tid[t]; if (tg) tg[o] = d.tg[t];
    o++;
  }
  return {...d, idx, tid, tg, bt: null, _attr: null};
}

// Любая модель по адресу (музей и игра): кэш по адресу, повторно не качаем.
const files = {};
function fetchModel(url) {
  const tag = url.slice(-3);
  if (!files[url]) files[url] = (tag === "#nb" ? fetchModel(url.slice(0, -3)).then(plain) : tag === "#st" ? fetchModel(url.slice(0, -3)).then(stock) : Assets.bin(url).then(decode))
    .catch(e => { delete files[url]; throw e; });
  return files[url];
}
// Модель больше не нужна (дальний экспонат): забыть из кэша, чтобы не держать память.
function forget(url) { if (url !== URL && url !== activeUrl) delete files[url]; }
// Геометрия по разобранной модели d (как geometry(), но для любой). keep(id, t) — какие треугольники оставить.
// Вершины у всех кусков одной модели общие (кузов, стёкла, двери): в видеокарту они уходят один раз.
function geometryOf(T, d, keep) {
  const g = new T.BufferGeometry();
  if (!d._attr || d._attr.T !== T) {
    d._attr = {T, position: new T.BufferAttribute(d.pos, 3), normal: new T.BufferAttribute(d.nrm, 3), aCI: new T.BufferAttribute(d.ci, 4, true),
               uv: d.uv ? new T.BufferAttribute(d.uv, 2) : null};
  }
  ["position", "normal", "aCI", "uv"].forEach(k => { if (d._attr[k]) g.setAttribute(k, d._attr[k]); });
  let idx = d.idx;
  if (keep) {
    const out = [];
    for (let t = 0; t < d.tid.length; t++) if (keep(d.tid[t], t)) out.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
    idx = new Uint32Array(out);
  }
  g.setIndex(new T.BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

function load() {
  if (data) return Promise.resolve(data);
  if (!loading) {
    const url = activeUrl;
    loading = fetchModel(url).then(d => { if (url === activeUrl) data = d; return d; }).catch(e => {
      loading = null;
      if (url !== URL && url === activeUrl) { activeUrl = URL; ver++; return load(); }   // своя модель не пришла — показываем E34
      throw e;
    });
  }
  return loading;
}

// Геометрия всей машины. keep(id, t) — оставить только нужные треугольники (необязательно);
// t — номер треугольника, его центр даёт center(t).
function geometry(T, keep) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(data.pos, 3));
  g.setAttribute("normal", new T.BufferAttribute(data.nrm, 3));
  g.setAttribute("aCI", new T.BufferAttribute(data.ci, 4, true));
  let idx = data.idx;
  if (keep) {
    const out = [];
    for (let t = 0; t < data.tid.length; t++) if (keep(data.tid[t], t)) out.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
    idx = new Uint32Array(out);
  }
  g.setIndex(new T.BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

// Центр треугольника t: [x, y, z].
function center(t) {
  const p = data.pos, i = data.idx, a = i[t * 3] * 3, b = i[t * 3 + 1] * 3, c = i[t * 3 + 2] * 3;
  return [(p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3];
}

// Точки силуэта для кадрирования камерой.
function corners(T) { return (data.meta.pts || []).map(p => new T.Vector3(p[0], p[1], p[2])); }

// Общие куски шейдера: вершинные атрибуты и разбор id.
const VS = `
  attribute vec4 aCI;
  varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal);
    vCol = aCI.rgb; vId = floor(aCI.a * 255.0 + 0.5);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

// ---------- номерной знак: белый российский номер (520×112 мм) ----------
// «А001АА 77», «П000ЕР», «ООМ 500» (буквы подряд — как говорят вслух: О 500 ОМ). Без региона справа только RUS и флаг.
const PLATE = [.52, .112];
const E34_PLATES = [[2.352, .335, 0, 1], [-2.262, .722, 0, -1, "trunk"]];   // у e34.bin мест в файле нет
function plateParts(text) {
  const s = String(text || "").toUpperCase().replace(/[^0-9A-ZА-ЯЁ]/g, "");
  let m = /^([A-ZА-ЯЁ])(\d{3})([A-ZА-ЯЁ]{2})(\d{2,3})?$/.exec(s);
  if (m) return {a: m[1], d: m[2], b: m[3], reg: m[4] || ""};
  m = /^([A-ZА-ЯЁ])([A-ZА-ЯЁ]{2})(\d{3})(\d{2,3})?$/.exec(s);
  if (m) return {a: m[1], d: m[3], b: m[2], reg: m[4] || ""};
  return s ? {raw: s.slice(0, 9), reg: ""} : null;
}
const plateCache = {};
function plateCanvas(text) {
  const P = plateParts(text);
  if (!P) return null;
  const key = JSON.stringify(P);
  if (plateCache[key]) return plateCache[key];
  const W = 1040, H = 224, c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  const rr = (l, t, w, h, r) => { x.beginPath(); x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + h, r); x.arcTo(l + w, t + h, l, t + h, r); x.arcTo(l, t + h, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath(); };
  x.fillStyle = "#1a1a1a"; rr(0, 0, W, H, 22); x.fill();
  x.fillStyle = "#f4f4f0"; rr(5, 5, W - 10, H - 10, 18); x.fill();
  x.strokeStyle = "#141414"; x.lineWidth = 7; rr(14, 14, W - 28, H - 28, 14); x.stroke();
  const FONT = (h) => `bold ${h}px "Roboto Condensed", "Arial Narrow", Arial, sans-serif`;
  // знак в своей клетке: узкий шрифт сжимаем по ширине, как на настоящем номере
  const glyph = (ch, cx, base, h, box) => {
    x.font = FONT(h);
    const w = x.measureText(ch).width || 1, k = Math.min(1.05, box / w);
    x.save(); x.translate(cx, base); x.scale(k, 1); x.textAlign = "center"; x.textBaseline = "alphabetic"; x.fillText(ch, 0, 0); x.restore();
  };
  x.fillStyle = "#111";
  const split = 808;                                      // граница поля региона
  if (P.raw) {
    const n = P.raw.length, box = Math.min(98, (split - 60) / n);
    [...P.raw].forEach((ch, i) => glyph(ch, 40 + box * (i + .5), 178, 150, box * .92));
  } else {
    const base = 186;
    glyph(P.a, 92, base, 128, 84);
    [...P.d].forEach((ch, i) => glyph(ch, 206 + i * 104, base, 168, 92));
    [...P.b].forEach((ch, i) => glyph(ch, 556 + i * 100, base, 128, 84));
  }
  x.fillRect(split, 14, 6, H - 28);
  const rx = (split + W - 14) / 2;
  const flag = (cx, top, w, h) => {
    x.fillStyle = "#f4f4f0"; x.fillRect(cx - w / 2, top, w, h / 3); x.fillStyle = "#1c47b8"; x.fillRect(cx - w / 2, top + h / 3, w, h / 3);
    x.fillStyle = "#d52b1e"; x.fillRect(cx - w / 2, top + h * 2 / 3, w, h / 3);
    x.strokeStyle = "#141414"; x.lineWidth = 2; x.strokeRect(cx - w / 2, top, w, h);
  };
  x.fillStyle = "#111";
  if (P.reg) {
    [...P.reg].forEach((ch, i, a) => glyph(ch, rx + (i - (a.length - 1) / 2) * (a.length > 2 ? 62 : 74), 140, 124, a.length > 2 ? 58 : 70));
    x.font = FONT(38); x.textAlign = "left"; x.textBaseline = "alphabetic"; x.fillText("RUS", rx - 78, 194);
    flag(rx + 52, 166, 48, 30);
  } else {
    x.font = FONT(60); x.textAlign = "center"; x.textBaseline = "alphabetic"; x.fillText("RUS", rx, 118);
    flag(rx, 138, 86, 52);
  }
  return (plateCache[key] = c);
}
// Где на модели номера: [x, y, z, 1 — спереди / -1 — сзади, деталь, на которой висит]
const platesOf = d => (d && d.meta && d.meta.plates) || (d && d.head && d.head.v === 1 ? E34_PLATES : []);
// Простой номер для сцен с обычными материалами (меню, аукцион): плоскость с текстурой, повёрнутая наружу
function plateMesh(T, text, spec, tint = 0xd8d8d8) {
  const cv = plateCanvas(text);
  if (!cv) return null;
  const tex = new T.CanvasTexture(cv);
  tex.anisotropy = 4;
  const m = new T.Mesh(new T.PlaneGeometry(PLATE[0], PLATE[1]), new T.MeshBasicMaterial({map: tex, color: tint}));
  m.position.set(spec[0], spec[1], spec[2]); m.rotation.y = spec[3] > 0 ? Math.PI / 2 : -Math.PI / 2;
  m.userData.plate = true;
  return m;
}

return {load, use, urlFor, keyFor, bodyOf, geometry, center, corners, VS, fetchModel, geometryOf, forget, URL, PLATE, plateCanvas, plateParts, platesOf, plateMesh,
        get meta() { return data ? data.meta : null; }, get ready() { return !!data; }, get data() { return data; },
        get version() { return ver; }, get active() { return activeUrl; }, get own() { return activeUrl !== URL; }};
})();
