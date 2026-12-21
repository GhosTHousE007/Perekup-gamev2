// Общая 3D-модель BMW M5 E34 для меню, аукциона, мастерской и осмотра.
// Файл models/e34.bin: заголовок JSON, затем на каждую вершину позиция (int16), нормаль (int8×4),
// цвет из текстур + номер детали (uint8×4), затем индексы (uint32).
// Номер детали — те же id, что и раньше считали шейдеры: 1…13 панели, 20+ стекло/фары/колёса,
// +64 — тёмная отделка этой панели, 36 — окрашенный кузов (проёмы, подкапотное).
window.CarModel = (() => {
const URL = "/static/models/e34.bin?v=2";
let data = null, loading = null;

function decode(buf) {
  const hl = new Uint32Array(buf, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  let o = 4 + hl;
  const nv = head.nv, q = new Int16Array(buf, o, nv * 3); o += nv * 6;
  const n8 = new Int8Array(buf, o, nv * 4); o += nv * 4;
  const ci = new Uint8Array(buf, o, nv * 4); o += nv * 4;
  const idx = new Uint32Array(buf.slice(o, o + head.ni * 4));   // смещение может быть не кратно 4
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3);
  const lo = head.lo, sc = head.hi.map((h, k) => (h - lo[k]) / 65535);
  for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) {
    pos[i * 3 + k] = lo[k] + (q[i * 3 + k] + 32768) * sc[k];
    nrm[i * 3 + k] = n8[i * 4 + k] / 127;
  }
  // id каждого треугольника — для отдельных сеток деталей (лучи наклеек, тапы)
  const nt = head.ni / 3, tid = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) tid[t] = ci[idx[t * 3] * 4 + 3];
  return {head, meta: head.meta || {}, pos, nrm, ci, idx, tid};
}

function load() {
  if (data) return Promise.resolve(data);
  if (!loading) loading = fetch(URL).then(r => {
    if (!r.ok) throw new Error("модель не загрузилась");
    return r.arrayBuffer();
  }).then(buf => (data = decode(buf))).catch(e => { loading = null; throw e; });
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

return {load, geometry, center, corners, VS, get meta() { return data ? data.meta : null; }, get ready() { return !!data; }};
})();
