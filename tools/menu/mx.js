// Общая «кухня» для вариантов меню: машина с настоящими отражениями комнаты, глянцевый пол, свечение, тональная кривая
window.MX = (() => {
  const T = THREE, V3 = (x, y, z) => new T.Vector3(x, y, z);
  const lin = hex => { const c = new T.Color(hex); return new T.Vector3(Math.pow(c.r, 2.2), Math.pow(c.g, 2.2), Math.pow(c.b, 2.2)); };
  const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const tex = (w, h, draw, o = {}) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
    const t = new T.CanvasTexture(c); t.encoding = o.linear ? T.LinearEncoding : T.sRGBEncoding; t.anisotropy = 8;
    if (o.repeat) { t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(...o.repeat); }
    return t;
  };
  const NOISE = `
    float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
    float fbm(vec2 p) { float a = .5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= .5; } return s; }`;
  const VS = `varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv;
    void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal); vUv = uv; gl_Position = projectionMatrix * viewMatrix * wp; }`;

  // ---------- машина ----------
  const CAR_VS = `attribute vec4 aCI; varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId; varying vec2 vUv; varying vec3 vLoc;
    void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vPos = wp.xyz; vLoc = position; vNrm = normalize(mat3(modelMatrix) * normal);
      vCol = aCI.rgb; vId = floor(aCI.a * 255.0 + .5); vUv = uv; gl_Position = projectionMatrix * viewMatrix * wp; }`;
  const CAR_FS = `
    uniform vec3 uCam, uBody, uKey, uKeyC, uAmb, boxMin, boxMax, boxC; uniform samplerCube uEnv; uniform sampler2D uTex;
    uniform float uHasTex, uPaintRef, uLights, uGlass, uSnow, uEnvK, uH, uLod, uClip, uCoat;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId; varying vec2 vUv; varying vec3 vLoc;
    ${NOISE}
    float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
    vec3 boxed(vec3 P, vec3 R) { vec3 a = (boxMax - P) / R, b = (boxMin - P) / R, m = max(a, b); return P + R * min(min(m.x, m.y), m.z) - boxC; }
    vec3 envAt(vec3 R, float lod) { vec3 d = boxed(vPos, R); return textureCubeLodEXT(uEnv, vec3(-d.x, d.yz), lod).rgb * uEnvK; }
    void main() {
      if (vPos.y < uClip) discard;
      vec3 n = normalize(vNrm); bool inside = !gl_FrontFacing; if (inside) n = -n;
      float id = floor(vId + .5); bool vinyl = id > 127.5 && !inside; if (id > 127.5) id -= 128.0;
      if (inside && uGlass < .5 && id != 40.0) id = 31.0;
      float v = floor(id / 64.0 + .001), b = id - v * 64.0;
      bool paint = v < .5 && (b < 13.5 || b == 27.0 || b == 32.0 || b == 34.0 || b == 36.0);
      bool glass = b == 20.0, chrome = b == 30.0, tire = b == 29.0, head = b == 21.0 || b == 22.0, tail = b == 25.0 || b == 35.0;
      vec3 alb = pow(vCol, vec3(2.0)); if (uHasTex > .5) alb *= pow(texture2D(uTex, vUv).rgb, vec3(2.0));
      vec3 V = normalize(uCam - vPos), R = reflect(-V, n);
      float nv = clamp(dot(n, V), 0.0, 1.0), fr = pow(1.0 - nv, 5.0);
      float ao = mix(.18, 1.0, smoothstep(.0, .62, vPos.y)) * mix(.55, 1.0, n.y * .5 + .5);
      vec3 irr = envAt(n, uLod - 1.6) * 1.15 + uAmb;
      vec3 light = irr * ao + uKeyC * max(dot(n, uKey), 0.0);
      float spk = pow(max(dot(R, uKey), 0.0), 120.0);
      vec3 col;
      if (paint || vinyl) {
        float k = uPaintRef > 0.0 ? clamp(luma(vCol) / uPaintRef, .4, 1.25) : 1.0;
        vec3 base = vinyl ? alb : uBody * k;
        float flop = pow(nv, 1.6);
        col = base * light * (.55 + .6 * flop);
        col += base * envAt(R, uLod * .52) * .85 * ao;                                    // металлик под лаком
        col += envAt(R, .6) * (uCoat + (1.0 - uCoat) * fr) * mix(.5, 1.0, ao);                       // лак
        col += spk * uKeyC * .9;
      } else if (glass) {
        col = vec3(.004, .005, .007) + envAt(R, 1.2) * (.06 + .94 * fr) + spk * uKeyC;
      } else if (chrome) {
        col = alb * light * .2 + min(envAt(R, 3.2), vec3(2.6)) * mix(vec3(.8), alb * 1.2 + .1, .35) * mix(.4, 1.0, ao);
      } else if (tire) {
        col = alb * light * .55 + envAt(R, uLod * .7) * .02;
      } else if (head || tail) {
        col = alb * light * .9 + min(envAt(R, 2.4), vec3(3.0)) * (.10 + .6 * fr);
        if (head) col += vec3(9.0, 8.4, 7.4) * uLights * smoothstep(.12, .7, luma(vCol)) * smoothstep(.0, .5, abs(n.x) + .2);
        if (tail) col += vec3(5.0, .16, .06) * uLights * smoothstep(.02, .4, vCol.r);
      } else if (b == 31.0) { col = vec3(.0025);
      } else if (b == 40.0) { col = alb * light * .35;
      } else { col = alb * light * .8 + envAt(R, uLod * .55) * (.03 + .2 * fr); }
      if (uSnow > 0.0 && !inside && b != 21.0 && b != 22.0 && uGlass < .5) {
        float ns = vn(vLoc.xz * 5.0) + .5 * vn(vLoc.xz * 17.0) - .75;
        float sn = uSnow * smoothstep(.86, .97, n.y + ns * .05) * smoothstep(.50, .72, vPos.y / uH + ns * .05);
        col = mix(col, vec3(.75, .84, 1.0) * (light * 1.15 + .02), sn * .95);
      }
      gl_FragColor = vec4(col, uGlass > .5 ? clamp(.62 + fr * .4, 0.0, .97) : 1.0);
    }`;
  const env = {uEnv: {value: null}, boxMin: {value: V3(-9, 0, -9)}, boxMax: {value: V3(9, 6, 9)}, boxC: {value: V3(0, 1, 0)}, uCam: {value: V3()}, uKey: {value: V3(0, 1, 0)}, uKeyC: {value: V3()},
               uAmb: {value: V3()}, uEnvK: {value: 1}, uLod: {value: 8}, uClip: {value: -9}, uCoat: {value: .055}};
  function buildCar(d, o) {
    const g = new T.Group(), h = (d.meta && d.meta.dims && d.meta.dims[1]) || 1.43, isGlass = id => id % 64 === 20 && id < 64;
    const mat = gl => new T.ShaderMaterial({uniforms: Object.assign({uBody: {value: lin(o.color)}, uTex: {value: null}, uHasTex: {value: 0}, uPaintRef: {value: (d.meta && d.meta.paintRef) || 0},
      uLights: {value: o.lights || 0}, uGlass: {value: gl ? 1 : 0}, uSnow: {value: o.snow || 0}, uH: {value: h}}, env), vertexShader: CAR_VS, fragmentShader: CAR_FS, side: T.DoubleSide, transparent: gl, depthWrite: !gl, extensions: {shaderTextureLOD: true, derivatives: true}});
    if (!d.uv) d._attr = null;
    const add = gl => { const geo = CarModel.geometryOf(T, d, id => isGlass(id) === gl); if (!geo.getAttribute("uv")) geo.setAttribute("uv", new T.BufferAttribute(new Float32Array(d.pos.length / 3 * 2), 2)); const m = new T.Mesh(geo, mat(gl)); if (gl) m.renderOrder = 3; g.add(m); };
    add(false); add(true);
    if (o.plate) CarModel.platesOf(d).forEach(sp => {
      const t = new T.CanvasTexture(CarModel.plateCanvas(o.plate)); t.anisotropy = 8; t.encoding = T.sRGBEncoding;
      const m = new T.Mesh(new T.PlaneGeometry(.52, .112), new T.MeshBasicMaterial({map: t, color: new T.Color(o.plateK || .55, o.plateK || .55, o.plateK || .55), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -900}));
      m.position.set(sp[0], sp[1], sp[2]); m.rotation.y = sp[3] > 0 ? Math.PI / 2 : -Math.PI / 2; g.add(m);
    });
    const dims = (d.meta && d.meta.dims) || [4.72, 1.43, 1.8];
    g.userData = {dims, heads: (d.meta && d.meta.heads) || [[dims[0] / 2 - .08, .6, -.56], [dims[0] / 2 - .08, .6, .56]], tails: (d.meta && d.meta.tails) || [[-dims[0] / 2 + .08, .78, -.6], [-dims[0] / 2 + .08, .78, .6]]};
    return g;
  }
  const glowT = tex(128, 128, (x, w) => { const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(.12, "rgba(255,255,255,.55)"); g.addColorStop(.4, "rgba(255,255,255,.12)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, w, w); }, {linear: true});
  const glow = (p, col, s, k = 1) => { const m = new T.Sprite(new T.SpriteMaterial({map: glowT, color: new T.Color(col).multiplyScalar(k), blending: T.AdditiveBlending, transparent: true, depthWrite: false})); m.position.set(...p); m.scale.set(s, s, 1); return m; };

  // ---------- сцена целиком ----------
  function stage(cv, w, h, dpr, o = {}) {
    const R = new T.WebGLRenderer({canvas: cv, antialias: false, alpha: false, preserveDrawingBuffer: true}); R.setPixelRatio(1); R.setSize(w * dpr, h * dpr, false); R.autoClear = true;
    R.outputEncoding = T.LinearEncoding; R.toneMapping = T.NoToneMapping;
    const W = w * dpr, H = h * dpr, HF = {type: T.HalfFloatType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter};
    const ms = o.ss ? new T.WebGLRenderTarget(W, H, {...HF}) : new T.WebGLMultisampleRenderTarget(W, H, {...HF}); if (!o.ss) ms.samples = 4;
    const mir = new T.WebGLRenderTarget(W / 2 | 0, H / 2 | 0, {...HF, minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true});
    const cube = new T.WebGLCubeRenderTarget(o.cube || 1024, {type: T.HalfFloatType, format: T.RGBAFormat, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter});
    const scene = new T.Scene(), cam = new T.PerspectiveCamera(30, w / h, .1, 400), ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new T.Mesh(new T.PlaneGeometry(2, 2)); quad.frustumCulled = false;
    const qs = new T.Scene(); qs.add(quad);
    const pass = (fs, u) => new T.ShaderMaterial({uniforms: u, vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`, fragmentShader: fs, depthTest: false, depthWrite: false});
    const run = (m, target) => { quad.material = m; R.setRenderTarget(target); R.render(qs, ortho); };
    // свечение: пять половинок
    const lv = []; const pre = o.pre || 0; for (let i = 1, a = W >> pre, b = H >> pre; i <= 6; i++) { a = Math.max(4, a >> 1); b = Math.max(4, b >> 1); lv.push([new T.WebGLRenderTarget(a, b, HF), new T.WebGLRenderTarget(a, b, HF)]); }
    const bright = pass(`uniform sampler2D t; uniform float th; varying vec2 vUv; void main() { vec3 c = min(texture2D(t, vUv).rgb, vec3(40.0)); if (!(c.r >= 0.0)) c = vec3(0.0); float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(th, th * 2.6, l), 1.0); }`, {t: {value: null}, th: {value: 1}});
    const blur = pass(`uniform sampler2D t; uniform vec2 d; varying vec2 vUv; void main() { vec3 s = texture2D(t, vUv).rgb * .227; s += (texture2D(t, vUv + d * 1.385).rgb + texture2D(t, vUv - d * 1.385).rgb) * .316; s += (texture2D(t, vUv + d * 3.231).rgb + texture2D(t, vUv - d * 3.231).rgb) * .0703; gl_FragColor = vec4(s, 1.0); }`, {t: {value: null}, d: {value: new T.Vector2()}});
    const copy = pass(`uniform sampler2D t; varying vec2 vUv; void main() { gl_FragColor = texture2D(t, vUv); }`, {t: {value: null}});
    const fin = pass(`uniform sampler2D t, b0, b1, b2, b3, b4, b5; uniform float bloom, expo, vig, grain, time, sat; uniform vec3 lift, tint; varying vec2 vUv; ${NOISE}
      vec3 aces(vec3 x) { return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0.0, 1.0); }
      void main() { vec3 c = texture2D(t, vUv).rgb; vec3 b = texture2D(b0, vUv).rgb * .9 + texture2D(b1, vUv).rgb * .9 + texture2D(b2, vUv).rgb + texture2D(b3, vUv).rgb * 1.1 + texture2D(b4, vUv).rgb * 1.2 + texture2D(b5, vUv).rgb * 1.2;
        c = c + b * bloom * .17; vec2 q = vUv - vec2(.5, .46); c *= 1.0 - vig * smoothstep(.12, .75, dot(q, q) * 2.0); c = aces(c * expo * tint); c = pow(c, vec3(1.0 / 2.2)); float l = dot(c, vec3(.3, .59, .11)); c = mix(vec3(l), c, sat); c = c * (1.0 - lift) + lift;
        c += (h21(vUv * 917.0 + time) - .5) * grain; gl_FragColor = vec4(c, 1.0); }`,
      {t: {value: null}, b0: {value: null}, b1: {value: null}, b2: {value: null}, b3: {value: null}, b4: {value: null}, b5: {value: null}, bloom: {value: 1}, expo: {value: 1}, vig: {value: .6}, grain: {value: .018}, time: {value: 0}, sat: {value: 1.06}, lift: {value: V3(0, 0, 0)}, tint: {value: V3(1, 1, 1)}});
    // отражение в полу y = 0
    const vcam = new T.PerspectiveCamera(), texM = new T.Matrix4();
    const S = {T, R, scene, cam, cube, fin, bright, w, h, dpr, mirror: {tex: {value: mir.texture}, m: {value: texM}, lod: {value: Math.log2(Math.max(W, H) / 2)}}, hideInMirror: [], hideInCube: []};
    S.capture = (at, box) => {
      const c = new T.CubeCamera(.05, 300, cube); c.position.copy(at); const was = S.hideInCube.map(o => o.visible); S.hideInCube.forEach(o => { o.visible = false; });
      c.update(R, scene); S.hideInCube.forEach((o, i) => { o.visible = was[i]; });
      env.uEnv.value = cube.texture; env.boxMin.value.copy(box.min); env.boxMax.value.copy(box.max); env.boxC.value.copy(at); env.uLod.value = Math.log2(o.cube || 1024);
    };
    S.render = () => {
      cam.updateMatrixWorld(); if (!S.fixed) cam.updateProjectionMatrix(); env.uCam.value.copy(cam.position);
      // зеркальная камера под полом
      const dir = cam.getWorldDirection(V3()), up = V3(0, 1, 0).applyQuaternion(cam.quaternion), p = cam.position.clone(); p.y *= -1; dir.y *= -1; up.y *= -1;
      vcam.position.copy(p); vcam.up.copy(up); vcam.lookAt(p.clone().add(dir)); vcam.projectionMatrix.copy(cam.projectionMatrix); vcam.updateMatrixWorld(); vcam.matrixWorldInverse.copy(vcam.matrixWorld).invert();
      texM.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
      const was = S.hideInMirror.map(o => o.visible); S.hideInMirror.forEach(o => { o.visible = false; });
      env.uCam.value.copy(p); env.uClip.value = .005; R.setRenderTarget(mir); R.setClearColor(0x000000, 0); R.clear(); vcam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); R.render(scene, vcam);
      S.hideInMirror.forEach((o, i) => { o.visible = was[i]; }); env.uCam.value.copy(cam.position); env.uClip.value = -9;
      R.setRenderTarget(ms); R.clear(); R.render(scene, cam);
      bright.uniforms.t.value = ms.texture; run(bright, lv[0][0]);
      lv.forEach((l, i) => { if (i) { copy.uniforms.t.value = lv[i - 1][0].texture; run(copy, l[0]); } blur.uniforms.t.value = l[0].texture; blur.uniforms.d.value.set(1 / l[0].width, 0); run(blur, l[1]); blur.uniforms.t.value = l[1].texture; blur.uniforms.d.value.set(0, 1 / l[0].height); run(blur, l[0]); });
      fin.uniforms.t.value = ms.texture; lv.forEach((l, i) => { fin.uniforms["b" + i].value = l[0].texture; }); run(fin, null);
    };
    return S;
  }
  // кадр: машина шириной k от экрана, её низ на высоте by (доля экрана сверху)
  function frame(S, car, o) {
    const {dims} = car.userData, cam = S.cam; cam.fov = o.fov || 26;
    const pts = []; for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0, dims[1] * .97]) pts.push(V3(sx * dims[0] / 2, y, sz * dims[2] / 2).applyMatrix4(car.matrixWorld));
    let dist = 14;
    for (let it = 0; it < 30; it++) {
      cam.position.set(0, o.eye, dist); cam.lookAt(0, o.look ?? .7, 0); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
      let a = 9, b = -9, lo = 9; pts.forEach(p => { const q = p.clone().project(cam); a = Math.min(a, q.x); b = Math.max(b, q.x); lo = Math.min(lo, q.y); });
      dist *= Math.pow((b - a) / 2 / o.k, .8);
    }
    for (let it = 0; it < 6; it++) { let a = 9, b = -9; pts.forEach(p => { const q = p.clone().project(cam); a = Math.min(a, q.x); b = Math.max(b, q.x); }); const dx = -((a + b) / 2 - (o.cx || 0)) * dist * Math.tan(cam.fov * Math.PI / 360) * cam.aspect; car.position.x += dx; pts.forEach(p => { p.x += dx; }); }
    car.updateMatrixWorld(true);
    // сдвиг кадра по вертикали без перекоса: низ машины там, где нужно
    let lo = 9, mid = 0, a = 9, b = -9; pts.forEach(p => { const q = p.clone().project(cam); lo = Math.min(lo, q.y); a = Math.min(a, q.x); b = Math.max(b, q.x); });
    const want = 1 - 2 * o.by; cam.setViewOffset(S.w, S.h, (o.dx || 0), -(lo - want) * S.h / 2 * -1 * -1, S.w, S.h); cam.updateProjectionMatrix();
    return dist;
  }
  return {T, V3, lin, rng, tex, NOISE, VS, env, buildCar, glow, glowT, stage, frame};
})();
