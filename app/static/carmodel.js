// Общая 3D-модель BMW M5 E34 для меню, аукциона, мастерской и осмотра.
// Файл models/e34.bin: заголовок JSON, затем на каждую вершину позиция (int16), нормаль (int8×4),
// цвет из текстур + номер детали (uint8×4), затем индексы (uint32).
// Номер детали — те же id, что и раньше считали шейдеры: 1…13 панели, 20+ стекло/фары/колёса,
// +64 — тёмная отделка этой панели, 36 — окрашенный кузов (проёмы, подкапотное).
window.CarModel = (() => {
const URL = "/static/models/e34.bin?v=2";
let data = null, loading = null, activeUrl = URL, ver = 0;

// Своя модель у машин, для которых она есть: «копейка», «Волга» ГАЗ-21, Mark II X100, Supra A80, W140, E38, E60
// (и легенды на их основе). Остальные — E34. В игре — средние версии (запечённый цвет, двери и капот на петлях).
const GAME = {kopeika: "legends/kopeika_md.bin?v=1", supra: "legends/supra_md.bin?v=1", detochkin: "legends/detochkin_md.bin?v=1",
              vladivostok: "legends/vladivostok_md.bin?v=1", w140: "legends/w140_md.bin?v=1", smotra: "legends/smotra_md.bin?v=1",
              e38: "legends/e38_md.bin?v=1"};
const MAP = [[/^ваз$/i, /^2101\b/, "kopeika"], [/^газ$/i, /^21\b/, "detochkin"], [/^toyota$/i, /mark\s*ii.*(x100|jzx100)/i, "vladivostok"],
             [/^toyota$/i, /supra.*a80/i, "supra"], [/^mercedes/i, /w140/i, "w140"], [/^bmw$/i, /\be38\b/i, "e38"], [/^bmw$/i, /\be60\b/i, "smotra"]];
function keyFor(car) {
  if (!car) return null;
  if (car.legend && GAME[car.legend]) return car.legend;
  const b = String(car.brand || ""), m = String(car.model || "");
  for (const [rb, rm, k] of MAP) if (rb.test(b) && rm.test(m)) return k;
  // нет марки и модели — по названию объявления («ВАЗ 2101 «Копейка»»)
  const n = String(car.name || "");
  for (const [rb, rm, k] of MAP) { const mm = n.match(/^(\S+)\s+(.*)$/); if (mm && rb.test(mm[1]) && rm.test(mm[2])) return k; }
  return null;
}
const urlFor = car => { const k = keyFor(car); return k ? "/static/models/" + GAME[k] : URL; };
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
  const nv = head.nv, q = new Int16Array(buf.slice(o, o + nv * 6)); o += nv * 6;
  const n8 = new Int8Array(buf, o, nv * 4); o += nv * 4;
  const ci = new Uint8Array(buf, o, nv * 4); o += nv * 4;
  let uv = null;
  if (head.uv) { const u = new Uint16Array(buf.slice(o, o + nv * 4)); o += nv * 4; uv = new Float32Array(nv * 2); for (let i = 0; i < nv * 2; i++) uv[i] = u[i] / 65535; }
  let grp = null;
  if (head.grp) { grp = new Uint8Array(buf.slice(o, o + nv)); o += nv; }
  const idx = head.i16 ? new Uint32Array(new Uint16Array(buf.slice(o, o + head.ni * 2))) : new Uint32Array(buf.slice(o, o + head.ni * 4));   // смещение может быть не кратно 4
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3);
  const lo = head.lo, sc = head.hi.map((h, k) => (h - lo[k]) / 65535);
  for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) {
    pos[i * 3 + k] = lo[k] + (q[i * 3 + k] + 32768) * sc[k];
    nrm[i * 3 + k] = n8[i * 4 + k] / 127;
  }
  // id каждого треугольника — для отдельных сеток деталей (лучи наклеек, тапы)
  const nt = head.ni / 3, tid = new Uint8Array(nt), tg = grp ? new Uint8Array(nt) : null;
  for (let t = 0; t < nt; t++) { const a = idx[t * 3]; tid[t] = ci[a * 4 + 3]; if (tg) tg[t] = grp[a]; }
  return {head, meta: head.meta || {}, pos, nrm, ci, uv, idx, tid, tg};
}

// Любая модель по адресу (музей и игра): кэш по адресу, повторно не качаем.
const files = {};
function fetchModel(url) {
  if (!files[url]) files[url] = fetch(url).then(r => {
    if (!r.ok) throw new Error("модель не загрузилась");
    return r.arrayBuffer();
  }).then(decode).catch(e => { delete files[url]; throw e; });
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

return {load, use, urlFor, keyFor, geometry, center, corners, VS, fetchModel, geometryOf, forget, URL,
        get meta() { return data ? data.meta : null; }, get ready() { return !!data; }, get data() { return data; },
        get version() { return ver; }, get active() { return activeUrl; }, get own() { return activeUrl !== URL; }};
})();
