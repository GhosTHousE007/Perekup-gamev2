// --------------------------------------------------
// ЛЮДИ ДЛЯ 3D-СЦЕН: реалистичное тело (MakeHuman, CC0) с одеждой, волосами и скелетом из 20 костей.
// Модели собирает tools/people/build_people.py → models/people.bin.
// People.load() — загрузить; People.make(T, model, look) — человек: {root, bones, hand, eyes…}.
// Оси: вперёд +X, вверх +Y, вправо +Z; поза покоя — руки вниз, повороты костей отсчитываются от неё.
// --------------------------------------------------
window.People = (() => {
  let loadP = null, DATA = null;
  const GEO = new Map();

  function load() {
    if (!loadP) loadP = Assets.bin("/static/models/people.bin")
      .then(parse)
      .catch(e => { loadP = null; throw e; });
    return loadP;
  }
  function parse(buf) {
    const hl = new DataView(buf).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
    const base = 4 + hl;
    if (head.pk) {                        // уложено плотнее для сети (tools/models/pack.py)
      const R = Assets.reader(buf, base);
      head.models.forEach(m => {
        const q = R.u16(m.nv, 3), k = m.hi.map((h, i) => (h - m.lo[i]) / 65535);
        m.pos = new Float32Array(m.nv * 3);
        for (let i = 0; i < q.length; i++) m.pos[i] = m.lo[i % 3] + q[i] * k[i % 3];
        if (m.N) m.nrm = new Int8Array(R.u8(m.nv, 3).buffer);
        const t = R.tri(m.nt);
        m.idx = m.i32 ? t : new Uint16Array(t);
        m.si = R.u8(m.nv, 4); m.sw = R.u8(m.nv, 4); m.reg = R.raw(m.nv);
      });
      DATA = head;
      return head;
    }
    head.models.forEach(m => {
      m.pos = new Float32Array(buf, base + m.P, m.nv * 3);
      if (m.N !== undefined) m.nrm = new Int8Array(buf, base + m.N, m.nv * 3);
      m.idx = m.i32 ? new Uint32Array(buf, base + m.T, m.nt * 3) : new Uint16Array(buf, base + m.T, m.nt * 3);
      m.si = new Uint8Array(buf, base + m.SI, m.nv * 4);
      m.sw = new Uint8Array(buf, base + m.SW, m.nv * 4);
      m.reg = new Uint8Array(buf, base + m.R, m.nv);
    });
    DATA = head;
    return head;
  }
  const model = name => DATA && (DATA.models.find(m => m.name === name) || DATA.models[0]);

  // общая геометрия модели (без цвета): позиции, нормали, веса, индексы
  function baseGeometry(T, m) {
    if (GEO.has(m.name)) return GEO.get(m.name);
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(m.pos, 3));
    g.setAttribute("skinIndex", new T.BufferAttribute(m.si, 4));
    g.setAttribute("skinWeight", new T.BufferAttribute(m.sw, 4, true));
    g.setIndex(new T.BufferAttribute(m.idx, 1));
    if (m.nrm) g.setAttribute("normal", new T.BufferAttribute(m.nrm, 3, true));
    else g.computeVertexNormals();
    g.computeBoundingSphere();
    GEO.set(m.name, g);
    return g;
  }

  const lin = (T, hex) => new T.Color(hex);
  // look: {model, skin, top, bottom, shoes, hair, sole, cap, glasses, longHair}
  function make(T, look = {}) {
    const m = model(look.model || "male");
    const g0 = baseGeometry(T, m);
    const g = new T.BufferGeometry();
    ["position", "normal", "skinIndex", "skinWeight"].forEach(k => g.setAttribute(k, g0.getAttribute(k)));
    g.setIndex(g0.index);
    g.boundingSphere = g0.boundingSphere;
    // цвет по областям
    const R = DATA.regions, skin = lin(T, look.skin || "#e3b08f"), hair = lin(T, look.hair || "#2c2119");
    const pal = [];
    pal[R.skin] = skin;
    pal[R.top] = lin(T, look.top || "#3d5a8a");
    pal[R.bottom] = lin(T, look.bottom || "#283244");
    pal[R.shoes] = lin(T, look.shoes || "#e9e9e9");
    pal[R.hair] = hair;
    pal[R.brow] = skin.clone().lerp(hair, .78);
    pal[R.lips] = skin.clone().lerp(lin(T, "#b8545a"), .42);
    pal[R.sole] = lin(T, look.sole || "#f4f4f4");
    if (R.inner !== undefined) pal[R.inner] = lin(T, look.inner || "#e8e5df");
    const col = new Float32Array(m.nv * 3);
    for (let i = 0; i < m.nv; i++) {
      const c = pal[m.reg[i]] || skin;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute("color", new T.BufferAttribute(col, 3));
    // тело — одностороннее, волосы — двусторонние (оболочка открыта снизу)
    const mat = new T.MeshStandardMaterial({vertexColors: true, skinning: true, roughness: .72, metalness: 0});
    const hairMat = new T.MeshStandardMaterial({vertexColors: true, skinning: true, roughness: .85, metalness: 0, side: T.DoubleSide});
    g.clearGroups();
    const nb = (m.nbt || m.nt) * 3;
    g.addGroup(0, nb, 0);
    if (m.nt * 3 > nb) g.addGroup(nb, m.nt * 3 - nb, 1);
    const mesh = new T.SkinnedMesh(g, [mat, hairMat]);
    mesh.frustumCulled = false;

    // кости: позиция — относительно родителя, поворот покоя — нулевой
    const bones = m.bones.map(b => { const bone = new T.Bone(); bone.name = b.n; return bone; });
    m.bones.forEach((b, i) => {
      const p = b.p >= 0 ? m.bones[b.p].h : [0, 0, 0];
      bones[i].position.set(b.h[0] - p[0], b.h[1] - p[1], b.h[2] - p[2]);
      if (b.p >= 0) bones[b.p].add(bones[i]);
    });
    const root = new T.Group();
    root.add(mesh);
    mesh.position.y = 0;
    mesh.add(bones[0]);
    root.updateMatrixWorld(true);
    const skeleton = new T.Skeleton(bones);
    mesh.bind(skeleton);
    const B = {};
    bones.forEach((b, i) => { B[b.name] = b; b.userData.rest = b.position.clone(); b.userData.h = m.bones[i].h; });

    // глаза: белок, радужка, зрачок — цвет по направлению от центра
    const eyes = m.eyes.map(e => {
      const sg = new T.SphereGeometry(e[3] * 1.02, 18, 14), pos = sg.attributes.position, c = new Float32Array(pos.count * 3);
      const iris = lin(T, look.iris || "#5a3a22");
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) / (e[3] * 1.02);
        const k = x > .93 ? [0.02, 0.02, 0.02] : x > .8 ? [iris.r, iris.g, iris.b] : [.93, .92, .9];
        c.set(k, i * 3);
      }
      sg.setAttribute("color", new T.BufferAttribute(c, 3));
      const em = new T.Mesh(sg, new T.MeshStandardMaterial({vertexColors: true, roughness: .25}));
      const hh = B.head.userData.h;
      em.position.set(e[0] - hh[0], e[1] - hh[1], e[2] - hh[2]);
      B.head.add(em);
      return em;
    });

    let top = 0; for (let i = 1; i < m.pos.length; i += 3) if (m.pos[i] > top) top = m.pos[i];
    const extra = [];
    const M = (c, r = .7) => new T.MeshStandardMaterial({color: c, roughness: r, metalness: 0});
    // кепка: верх волос перекрашен в цвет кепки (сидит точно по голове) + козырёк
    if (look.cap) {
      const cc = lin(T, look.cap), ey = m.eyes[0][1], ex = m.eyes[0][0], er = m.eyes[0][3];
      for (let i = 0; i < m.nv; i++) {
        if (m.reg[i] !== R.hair) continue;
        const x = m.pos[i * 3], y = m.pos[i * 3 + 1];
        const line = ey + er * 2.6 - (ex - x) * .12;      // спереди — у лба, к затылку чуть ниже
        if (y > line) { col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b; }
      }
      g.attributes.color.needsUpdate = true;
      const hh = B.head.userData.h;
      const visor = new T.Mesh(new T.CylinderGeometry(.088, .088, .01, 26, 1, false, -Math.PI / 2, Math.PI), M(look.cap, .65));
      visor.scale.set(1.0, 1, 1.15); visor.position.set(ex + er * .6 - hh[0], ey + er * 2.9 - hh[1], 0); visor.rotation.z = -.16;
      B.head.add(visor); extra.push(visor);
    }
    // обувь: верх с закруглёнными краями и подошва — на костях стоп
    const SOLE = .024;
    (m.feet || []).forEach((f, i) => {
      const bone = B[i ? "footR" : "footL"], a = f.ank;
      const xh = f.heel - .012 - a[0], xt = f.toe + .016 - a[0], yb = -a[1] - SOLE + .012, yt = f.top + .012 - a[1];
      const w = f.zmax - f.zmin + .022, cz = (f.zmin + f.zmax) / 2 - a[2];
      const bv = .011, up = new T.Shape();
      up.moveTo(xh + bv, yb + bv);
      up.lineTo(xh + bv, yt - .02);
      up.quadraticCurveTo(xh + bv, yt - bv, xh + .03, yt - bv);
      up.lineTo(xh + .1, yt - bv - .004);
      up.quadraticCurveTo(xh + .13, yt - .035, (xh + xt) * .5 + .03, yb + .065);
      up.quadraticCurveTo(xt - .035, yb + .05, xt - bv, yb + .03);
      up.quadraticCurveTo(xt - bv * .5, yb + bv, xt - .03, yb + bv);
      up.lineTo(xh + bv, yb + bv);
      const ug = new T.ExtrudeGeometry(up, {depth: w - 2 * bv, bevelEnabled: true, bevelThickness: bv, bevelSize: bv, bevelSegments: 3, curveSegments: 8});
      ug.translate(0, 0, cz - (w - 2 * bv) / 2);
      const so = new T.Shape(), sb = .006, y0 = -a[1] - SOLE, y1 = y0 + .022;
      so.moveTo(xh + sb, y0 + sb); so.lineTo(xh + sb, y1 - sb); so.lineTo(xt - .02, y1 - sb);
      so.quadraticCurveTo(xt + .004, y1 - sb, xt + .004 - sb, y0 + .012); so.quadraticCurveTo(xt - .01, y0 + sb, xt - .03, y0 + sb); so.lineTo(xh + sb, y0 + sb);
      const sg = new T.ExtrudeGeometry(so, {depth: w + .006 - 2 * sb, bevelEnabled: true, bevelThickness: sb, bevelSize: sb, bevelSegments: 2, curveSegments: 6});
      sg.translate(0, 0, cz - (w + .006 - 2 * sb) / 2);
      const upper = new T.Mesh(ug, M(look.shoes || "#e9e9e9", .55)), sole = new T.Mesh(sg, M(look.sole || "#f7f7f7", .8));
      bone.add(upper, sole); extra.push(upper, sole);
    });

    // очки
    if (look.glasses) {
      const gm = M("#141414", .3);
      m.eyes.forEach(e => {
        const ring = new T.Mesh(new T.TorusGeometry(e[3] * 1.55, .0032, 6, 18), gm), hh = B.head.userData.h;
        ring.position.set(e[0] - hh[0] + e[3] * 1.25, e[1] - hh[1], e[2] - hh[2]); ring.rotation.y = Math.PI / 2;
        B.head.add(ring); extra.push(ring);
      });
    }
    return {root, mesh, bones: B, eyes, extra, height: top + SOLE, lift: SOLE, model: m.name};
  }

  return {load, make, get ready() { return !!DATA; }};
})();
