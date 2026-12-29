// Картинка двора: 538 × 945 точек экрана 430 × 932 (горизонт на 560-й точке сверху), плотность d, рисуем в ss раз крупнее
const PLW = 538, PLH = 945, HOR = 560, FOC = 999.4, EYE = 1.32, DIST = 10.4;
window.GEN = async (home, season, d = 1.2, ss = 1) => {
  await Promise.all(["900 60px Inter", "800 43px Inter"].map(f => document.fonts.load(f, "ПЕРЕКУП")));
  const cv = document.getElementById("cv"), W = Math.round(PLW * d * ss), H = Math.round(PLH * d * ss), S = MX.stage(cv, W, H, 1, {ss: 1, pre: Math.max(0, Math.round(Math.log2(ss * d / 3)) ), cube: 1024});
  S.fixed = true; S.lod0 = Math.log2(ss * d / 2);
  const Y = await YARD(S, home, season), cam = S.cam, n = .1;
  cam.position.set(0, EYE, DIST); cam.lookAt(0, EYE, 0); cam.near = n; cam.far = 600;
  const k = n / FOC; cam.projectionMatrix.makePerspective(-PLW / 2 * k, PLW / 2 * k, HOR * k, -(PLH - HOR) * k, n, 600); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  S.capture(MX.V3(0, 1.1, 0), Y.box); if (Y.opp) Y.opp.visible = false;
  S.render(); window.__S = S; window.__Y = Y;
  return {w: W, h: H, signTop: Y.signTop};
};
// Отражения для машины: шесть сторон двора по 256 точек в ряд, яркость сжата кубическим корнем (потолок 16)
window.ENVSTRIP = async (home, season, size = 256) => {
  const cv = document.getElementById("cv"), S = MX.stage(cv, 64, 64, 1, {ss: 1, cube: 1024}); S.fixed = true; S.lod0 = 0;
  const Y = await YARD(S, home, season); S.capture(MX.V3(0, 1.1, 0), Y.box);
  const N = 1024, k = N / size, buf = new Uint16Array(N * N * 4), out = document.createElement("canvas"); out.width = size * 6; out.height = size; const x = out.getContext("2d");
  const T = new Float32Array(65536); for (let i = 0; i < 65536; i++) { const s = i >> 15 ? -1 : 1, e = i >> 10 & 31, m = i & 1023; T[i] = e === 0 ? s * m * Math.pow(2, -24) : e === 31 ? 0 : s * (1 + m / 1024) * Math.pow(2, e - 15); }
  let peak = 0; for (let f = 0; f < 6; f++) { S.R.readRenderTargetPixels(S.cube, 0, 0, N, N, buf, f); const im = x.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let i = 0; i < size; i++) { let r = 0, g = 0, b = 0; for (let v = 0; v < k; v++) for (let u = 0; u < k; u++) { const o = ((y * k + v) * N + i * k + u) * 4; r += Math.min(40, T[buf[o]]); g += Math.min(40, T[buf[o + 1]]); b += Math.min(40, T[buf[o + 2]]); } const n = k * k, q = (y * size + i) * 4; peak = Math.max(peak, r / n); for (const [z, v] of [[0, r], [1, g], [2, b]]) im.data[q + z] = Math.round(255 * Math.cbrt(Math.min(1, Math.max(0, v / n / 16)))); im.data[q + 3] = 255; }
    x.putImageData(im, f * size, 0); }
  return {png: out.toDataURL("image/png"), peak, key: Y.key, keyC: Y.keyC, box: [Y.box.min.toArray(), Y.box.max.toArray()], signTop: Y.signTop};
};
// образец: та же сцена с машиной внутри (для сверки с тем, что рисует игра)
window.TRUTH = async (home, season, o) => {
  await Promise.all(["900 60px Inter", "800 43px Inter"].map(f => document.fonts.load(f, "ПЕРЕКУП")));
  const cv = document.getElementById("cv"), d = 2, W = PLW * d, H = PLH * d, S = MX.stage(cv, W, H, 1, {}); S.fixed = true; S.lod0 = 0;
  const Y = await YARD(S, home, season), cam = S.cam, n = .1; cam.position.set(0, EYE, DIST); cam.lookAt(0, EYE, 0);
  const k = n / FOC; cam.projectionMatrix.makePerspective(-PLW / 2 * k, PLW / 2 * k, HOR * k, -(PLH - HOR) * k, n, 600); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  S.capture(MX.V3(0, 1.1, 0), Y.box); if (Y.opp) Y.opp.visible = false;
  const m = await CarModel.fetchModel(o.url), car = MX.buildCar(m, {color: o.color, plate: o.plate, lights: o.lights || .3, snow: o.snow || 0, plateK: .42}); car.rotation.y = -Math.PI / 2 + .75; S.scene.add(car); car.updateMatrixWorld(true);
  MX.env.uKey.value.set(...Y.key).normalize(); MX.env.uKeyC.value.set(...Y.keyC); S.render(); return 1;
};
