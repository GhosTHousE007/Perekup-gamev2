// Перекуп — мини-игра замены деталей в мастерской: трещотка, головки, домкрат, болты.
// Снаружи: Repair.run(job, car) → Promise<{ok, title, sub}>. Деталь списывает сервер после успеха.
window.Repair = (() => {
const $ = (s, r = document) => r.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const raf = () => new Promise(r => requestAnimationFrame(r));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const f1 = n => Math.round(n * 10) / 10;
const E = {
  out: t => 1 - (1 - t) ** 3,
  in: t => t * t * t,
  io: t => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2,
  back: t => { const c = 1.70158; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; },
  lin: t => t
};
function tween(ms, fn, e = E.out) {
  return new Promise(res => {
    const t0 = performance.now();
    const step = now => { const k = Math.min(1, (now - t0) / ms); fn(e(k), k); k < 1 ? requestAnimationFrame(step) : res(); };
    requestAnimationFrame(step);
  });
}
function S(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
// Положение SVG-группы: сдвиг, поворот и масштаб вокруг своей точки (cx, cy).
function T(el, o = {}) {
  const t = el._t || (el._t = {x: 0, y: 0, s: 1, sy: 1, r: 0, cx: 0, cy: 0});
  Object.assign(t, o);
  el.setAttribute("transform", `translate(${f1(t.x)} ${f1(t.y)}) translate(${t.cx} ${t.cy}) rotate(${f1(t.r)}) scale(${t.s.toFixed(4)} ${(t.s * t.sy).toFixed(4)}) translate(${-t.cx} ${-t.cy})`);
  return t;
}
const P = (cx, cy, r, deg) => { const a = deg * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
const pts = arr => arr.map(p => `${f1(p[0])},${f1(p[1])}`).join(" ");
const hexPts = r => pts(Array.from({length: 6}, (_, i) => P(0, 0, r, i * 60 + 30)));
const arc = (cx, cy, r, a1, a2) => { const [x1, y1] = P(cx, cy, r, a1), [x2, y2] = P(cx, cy, r, a2); return `M${f1(x1)},${f1(y1)} A${r},${r} 0 ${Math.abs(a2 - a1) > 180 ? 1 : 0} 1 ${f1(x2)},${f1(y2)}`; };
function note(text) { if (typeof window.toast === "function") window.toast(text); }

// ================= звук: записанные эффекты, если не загрузились — синтез =================
const SFX = (() => {
  let ctx = null, on = true, loading = null;
  const bufs = {};
  try { on = localStorage.getItem("rp-sound") !== "0"; } catch (e) {}
  const NAMES = ["rat1", "rat2", "rat3", "rat4", "bolt_loose", "bolt_drop", "torque", "socket", "slip", "door_open", "door_close",
    "door_lift", "connector", "hood_open", "hood_close", "jack_roll", "jack_pump", "jack_release", "wheel_off", "wheel_on",
    "tire_roll", "metal_lift", "rubber_pop", "gasket_peel", "wipe", "part_place", "glass_cut", "success", "coins", "impact_hit", "impact_run", "impact_end"];
  const ac = () => {
    try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== "running") ctx.resume()?.catch(() => {}); } catch (e) { return null; }
    return ctx;
  };
  function load() {
    const c = ac();
    if (!c || loading) return loading;
    loading = Promise.all(NAMES.map(n => fetch(Assets.url(`sfx/${n}.mp3`)).then(r => r.arrayBuffer())
      .then(b => new Promise((res, rej) => c.decodeAudioData(b, res, rej))).then(buf => { bufs[n] = buf; }).catch(() => {})));
    return loading;
  }
  function play(n, vol = 1, rate = 1) {
    if (!on) return true;
    const c = ac();
    if (!c || !bufs[n]) return false;
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = bufs[n]; s.playbackRate.value = rate; g.gain.value = vol;
    s.connect(g); g.connect(c.destination); s.start();
    return true;
  }
  // Длинный звук, который обрывают, когда отпустили курок. Возвращает «выключить».
  function hum(n, vol, synth) {
    const c = on && ac();
    if (!c) return () => {};
    if (!bufs[n]) { synth(); const t = setInterval(synth, 48); return () => clearInterval(t); }
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = bufs[n]; s.loop = true; s.playbackRate.value = .97 + Math.random() * .06; g.gain.value = vol;
    s.connect(g); g.connect(c.destination); s.start();
    return () => { const t = c.currentTime; g.gain.setValueAtTime(vol, t); g.gain.linearRampToValueAtTime(0, t + .035); s.stop(t + .05); };
  }
  function noise(dur, freq, q, vol, type = "bandpass") {
    const c = ac(); if (!c || !on) return;
    const n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = buf; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(c.destination); src.start();
  }
  function tone(freq, dur, vol, type = "sine", to) {
    const c = ac(); if (!c || !on) return;
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
    o.type = type; o.frequency.setValueAtTime(freq, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + .02);
  }
  const vary = () => .94 + Math.random() * .12;
  const fx = (n, vol, synth) => () => { if (!play(n, vol, vary())) synth && synth(); };
  return {
    unlock() { ac(); load(); },
    toggle() { on = !on; try { localStorage.setItem("rp-sound", on ? "1" : "0"); } catch (e) {} return on; },
    get on() { return on; },
    rat() { if (!play("rat" + (1 + Math.floor(Math.random() * 4)), .6, vary())) noise(.028, 3400, 5, .5); },
    gunHit: () => hum("impact_hit", .62, () => { noise(.03, 2800, 3, .5); tone(150, .03, .2); }),
    gunRun: () => hum("impact_run", .4, () => noise(.05, 3200, 1, .18)),
    gunEnd: fx("impact_end", .5, () => noise(.25, 3600, .7, .15)),
    loose: fx("bolt_loose", .8, () => noise(.08, 1800, 3, .3)),
    drop: fx("bolt_drop", .75, () => { tone(2300, .28, .07); tone(3480, .2, .03); }),
    torque: fx("torque", .9, () => { noise(.02, 5200, 6, .6); tone(1900, .05, .06, "square"); }),
    socket: fx("socket", .8, () => noise(.03, 3000, 4, .4)),
    slip: fx("slip", .8, () => { noise(.06, 700, 2, .5); tone(160, .08, .15, "square", 90); }),
    doorOpen: fx("door_open", .9, () => noise(.05, 2400, 3, .4)),
    doorClose: fx("door_close", 1, () => { tone(110, .25, .45, "sine", 45); noise(.09, 380, 1, .4, "lowpass"); }),
    doorLift: fx("door_lift", .8, () => noise(.08, 600, 2, .4)),
    connector: fx("connector", .9, () => noise(.02, 5200, 6, .5)),
    hoodOpen: fx("hood_open", .9, () => noise(.3, 1400, .6, .2)),
    hoodClose: fx("hood_close", 1, () => { tone(110, .25, .45, "sine", 45); noise(.09, 380, 1, .4, "lowpass"); }),
    jackRoll: fx("jack_roll", .7, () => noise(.2, 500, 1, .3)),
    pump: fx("jack_pump", .8, () => { noise(.12, 900, 1.2, .35); tone(240, .09, .08, "triangle", 160); }),
    release: fx("jack_release", .8, () => noise(.45, 1400, .6, .25)),
    wheelOff: fx("wheel_off", .9, () => tone(110, .2, .4, "sine", 50)),
    wheelOn: fx("wheel_on", .9, () => tone(140, .15, .35, "sine", 70)),
    roll: fx("tire_roll", .7, () => noise(.3, 300, 1, .2, "lowpass")),
    lift: fx("metal_lift", .8, () => noise(.1, 1500, 2, .3)),
    rubber: fx("rubber_pop", .9, () => tone(300, .08, .2, "sine", 120)),
    peel: fx("gasket_peel", .85, () => noise(.2, 900, 1, .3)),
    rub: fx("wipe", .45, () => noise(.16, 2400, .5, .08)),
    place: fx("part_place", .9, () => { tone(120, .15, .35, "sine", 60); noise(.05, 500, 1, .3); }),
    glass: fx("glass_cut", .7, () => noise(.3, 2600, 1, .15)),
    ok: fx("success", .8, () => { tone(660, .14, .09, "triangle"); setTimeout(() => tone(880, .14, .09, "triangle"), 110); }),
    coins: fx("coins", .7, () => { tone(1320, .09, .07, "triangle"); setTimeout(() => tone(1760, .14, .07, "triangle"), 80); })
  };
})();

// Вибрация в Телеграме: light/medium/heavy/rigid или ok/error.
function hap(t) {
  try {
    const h = window.Telegram?.WebApp?.HapticFeedback;
    if (!h) return;
    if (t === "ok") h.notificationOccurred("success");
    else if (t === "error") h.notificationOccurred("error");
    else h.impactOccurred(t);
  } catch (e) {}
}

// ================= экран ремонта =================
const ICON_SOUND = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>`;
const ICON_MUTE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 9 5 6M22 9l-5 6"/></svg>`;
const SOCKETS = [8, 10, 13, 16, 17, 19];

function ui() {
  let root = $("#rp");
  if (root) return root;
  root = document.createElement("section");
  root.id = "rp"; root.className = "rp rp-hidden";
  root.innerHTML = `
    <header class="rp-top">
      <button class="rp-btn" id="rp-x" aria-label="Прервать ремонт">✕</button>
      <div class="rp-t"><small>ЗАМЕНА ДЕТАЛИ</small><b id="rp-title"></b></div>
      <button class="rp-btn" id="rp-snd" aria-label="Звук"></button>
    </header>
    <div class="rp-prog" id="rp-prog"></div>
    <div class="rp-hint" id="rp-hint"><div class="rp-n">1</div><div><b></b><span></span></div></div>
    <div class="rp-wrap" id="rp-wrap"><div class="rp-stage" id="rp-stage"></div></div>
    <div class="rp-tray rp-idle" id="rp-tray"></div>
    <div class="rp-done rp-hidden" id="rp-done"></div>
    <div class="rp-dlg rp-hidden" id="rp-dlg"><div class="rp-card"><b>Бросить ремонт?</b><p>Машина вернётся в прежнее состояние, деталь останется на складе.</p>
      <div class="rp-row"><button class="rp-ghost" id="rp-no">Продолжить</button><button class="rp-go" id="rp-yes">Бросить</button></div></div></div>`;
  document.body.appendChild(root);
  $("#rp-x").onclick = () => $("#rp-dlg").classList.remove("rp-hidden");
  $("#rp-no").onclick = () => $("#rp-dlg").classList.add("rp-hidden");
  $("#rp-yes").onclick = () => close({ok: false});
  $("#rp-snd").onclick = () => { const on = SFX.toggle(); $("#rp-snd").innerHTML = on ? ICON_SOUND : ICON_MUTE; };
  window.addEventListener("resize", () => { if (cur.rig) fit(); });
  return root;
}
const cur = {rig: null, resolve: null};
function fit() {
  const w = $("#rp-wrap"), W = w.clientWidth, H = w.clientHeight - 10;
  const sw = Math.max(200, Math.min(W, H * .75)), st = $("#rp-stage");
  st.style.width = sw + "px"; st.style.height = sw / .75 + "px";
  cur.rig && cur.rig.onResize && cur.rig.onResize();
}
function close(r) {
  if (cur.rig) { cur.rig.dead = true; cur.rig.gun && cur.rig.gun.hide(); }
  $("#rp").classList.add("rp-hidden");
  $("#rp-stage").innerHTML = "";
  document.body.classList.remove("rp-open");
  const res = cur.resolve; cur.resolve = null; cur.rig = null;
  res && res(r);
}
function run(job, car) {
  const [scene, opts] = sceneFor(job);
  return new Promise(resolve => {
    ui();
    cur.resolve = resolve;
    $("#rp").classList.remove("rp-hidden");
    document.body.classList.add("rp-open");
    $("#rp-done").classList.add("rp-hidden"); $("#rp-dlg").classList.add("rp-hidden");
    $("#rp-title").textContent = opts.title || job.title;
    $("#rp-snd").innerHTML = SFX.on ? ICON_SOUND : ICON_MUTE;
    SFX.unlock();
    fit();
    const rig = cur.rig = new Rig(job, car, {stage: $("#rp-stage"), hint: $("#rp-hint"), prog: $("#rp-prog"), tray: $("#rp-tray")});
    rig.renderTray();
    SCENES[scene](rig, opts).then(res => rig.finish(res)).then(r => { if (r) close(r); })
      .catch(e => { console.error(e); note("Не получилось открыть ремонт"); close({ok: false}); });
  });
}

// Цвет кузова машины: светлый, основной и тёмный оттенки для градиентов.
function bodyColors(rgb) {
  const c = (rgb || [.5, .5, .55]).map(v => clamp(v, 0, 1));
  const hex = a => "#" + a.map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0")).join("");
  const lum = .3 * c[0] + .6 * c[1] + .1 * c[2];
  return {
    l: hex(c.map(v => lerp(v, 1, lum > .7 ? .25 : .38))),
    m: hex(c),
    d: hex(c.map(v => v * (lum > .7 ? .62 : .42)))
  };
}

const OVDEFS = `
<linearGradient id="o-hex" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#b9c0c7"/><stop offset="1" stop-color="#6a727b"/></linearGradient>
<radialGradient id="o-washer" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#eef0f2"/><stop offset="1" stop-color="#858c94"/></radialGradient>
<linearGradient id="o-chrome" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#b8bec5"/><stop offset=".52" stop-color="#8f969e"/><stop offset="1" stop-color="#dfe3e7"/></linearGradient>
<radialGradient id="o-head" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#b6bcc3"/><stop offset="1" stop-color="#737b84"/></radialGradient>
<radialGradient id="o-bowl" cx=".5" cy=".38" r=".62"><stop offset="0" stop-color="#525965"/><stop offset="1" stop-color="#1a1d22"/></radialGradient>`;
const RAG = `<g transform="translate(-2 -4)"><path d="M-24,-8 Q-15,-28 6,-23 Q26,-21 23,-2 Q28,17 6,21 Q-13,27 -23,12 Q-31,2 -24,-8 Z" fill="#d6dee8" stroke="#9aa7b6" stroke-width="1.5"/>
<path d="M-15,-11 Q0,-4 13,-13 M-17,4 Q-2,11 15,2 M-8,14 Q2,18 10,13" stroke="#9aa7b6" stroke-width="1.4" fill="none"/>
<path class="dirt" d="M-12,-2 Q0,9 12,-3 Q6,14 -9,11 Z" fill="#3a2a10" fill-opacity="0"/></g>`;
const sockTop = size => { const r = 13 + size * .45; return `<svg viewBox="-24 -24 48 48"><circle r="${f1(r)}" fill="url(#rp-stop)" stroke="#5c636b"/><circle r="${f1(r * .72)}" fill="#202327"/><polygon points="${hexPts(r * .5)}" fill="#0b0c0e"/></svg>`; };

// Пневмогайковёрт (impact3d.js) качаем, только если он у игрока есть
let gunP = null;
function gunFile() {
  return gunP || (gunP = new Promise((res, rej) => {
    if (window.ImpactGun) return res();
    const s = document.createElement("script");
    s.src = Assets.url("impact3d.js"); s.onload = res; s.onerror = () => { gunP = null; rej(new Error("гайковёрт не загрузился")); };
    document.head.appendChild(s);
  }).then(() => ImpactGun.three()).catch(e => { gunP = null; throw e; }));
}

class Rig {
  constructor(job, car, ui) {
    Object.assign(this, {job, car, ui, dead: false, sel: null, n: 0, total: 0, wrong: 0, boltsN: 0, order: [], dy: 0, t0: performance.now(), bonus: null, _sub: ""});
    this.colors = bodyColors(car && car.color);
    this.gunOwned = !!car?.tools?.impact?.owned; this.useGun = this.gunOwned; this.gun = null;
    try { if (localStorage.getItem("rp-gun") === "0") this.useGun = false; } catch (e) {}
    if (this.gunOwned) gunFile().catch(() => {});
  }
  // Гайковёрт на сцене. Не загрузился или телефон без 3D — вернёт null, и крутим трещоткой.
  async readyGun() {
    if (this.gun && !this.gun.dead && this.gun.cv.isConnected) return this.gun;
    try {
      const g = await Promise.race([gunFile().then(() => ImpactGun.open(this.ui.stage)), sleep(6000).then(() => null)]);
      if (this.dead) { g && g.hide(); return null; }
      return this.gun = g;
    } catch (e) { console.warn(e); return this.gun = null; }
  }
  // Кнопка в лотке: трещотка ↔ гайковёрт
  async swapTool() {
    if (!this.gunOwned) { note("Пневмогайковёрта нет — купи в магазине, раздел «Инструменты»"); hap("error"); return; }
    this.useGun = !this.useGun;
    try { localStorage.setItem("rp-gun", this.useGun ? "1" : "0"); } catch (e) {}
    this.drawTool(); hap("light");
    if (!this.useGun) { this.gun && this.gun.hide(); SFX.rat(); return; }
    const g = await this.readyGun();
    if (!g || !this.useGun || this.dead || this.holding) return;
    g.size(this.sel || 17); g.show();
    await sleep(330);
    for (const ms of [110, 190]) {                 // вжик-вжик
      if (this.holding || this.dead || !this.useGun) return;
      g.work("run", -1); const off = SFX.gunRun(); hap("medium"); await sleep(ms); off(); if (this.holding) return; g.work("idle"); await sleep(90);
    }
    SFX.gunEnd(); g.off(420);
  }
  drawTool() {
    const b = this.ui.tray.querySelector(".rp-tool");
    b.classList.toggle("rp-on", this.useGun);
    b.querySelector("span").textContent = this.useGun || !this.gunOwned ? "гайковёрт" : "трещотка";
    b.querySelector(".rp-rat").style.display = this.useGun || !this.gunOwned ? "none" : "";
    b.querySelector("img").style.display = this.useGun || !this.gunOwned ? "" : "none";
    this.ui.tray.querySelector(".rp-cap").textContent = this.useGun ? "Гайковёрт + головка — выбери размер" : "Трещотка + головка — выбери размер";
  }
  renderTray() {
    const tray = this.ui.tray, tools = (this.car && this.car.tools) || {};
    tray.innerHTML = `<svg width="0" height="0" style="position:absolute"><defs><radialGradient id="rp-stop" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#f7f8fa"/><stop offset=".7" stop-color="#aab1b9"/><stop offset="1" stop-color="#737b84"/></radialGradient></defs></svg>
      <div class="rp-cap">Трещотка + головка — выбери размер</div>
      <button class="rp-tool ${this.gunOwned ? "" : "rp-miss"}" aria-label="Сменить инструмент"><img src="${Assets.url("tools/impact.webp")}" alt=""><svg class="rp-rat" viewBox="0 0 60 60"><g transform="rotate(-42 30 30)"><rect x="18" y="26.5" width="36" height="7" rx="3.5" fill="#cfd4da"/><rect x="33" y="25" width="23" height="10" rx="5" fill="#3a3f48"/><rect x="36" y="25" width="3" height="10" fill="#ff9f32"/><circle cx="14" cy="30" r="10" fill="url(#rp-stop)" stroke="#5c636b"/><circle cx="14" cy="30" r="5.4" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="1.6"/></g></svg><span></span></button>` + SOCKETS.map(s =>
      `<button class="rp-sk ${tools["s" + s] && tools["s" + s].owned ? "" : "rp-miss"}" data-s="${s}">${sockTop(s)}<span>${s}</span></button>`).join("");
    this.drawTool();
    tray.onclick = e => {
      if (e.target.closest(".rp-tool")) { SFX.unlock(); this.swapTool(); return; }
      const b = e.target.closest(".rp-sk"); if (!b) return;
      SFX.unlock();
      const size = +b.dataset.s;
      if (b.classList.contains("rp-miss")) { note(`Головки ${size} мм нет — купи в магазине`); hap("error"); return; }
      this.sel = size; SFX.socket(); hap("light");
      tray.querySelectorAll(".rp-sk").forEach(x => x.classList.toggle("rp-on", x === b));
    };
  }
  mount(base, {layers = "", defs = "", mirror = false} = {}) {
    const st = this.ui.stage;
    st.innerHTML = `<svg class="rp-base" viewBox="0 0 420 560" ${mirror ? `style="transform:scaleX(-1)"` : ""}><defs>${rDefs(this.colors)}${defs}</defs>${base}</svg>
      <div class="rp-layers" ${mirror ? `style="transform:scaleX(-1)"` : ""}>${layers}</div>
      <svg class="rp-ov" viewBox="0 0 420 560"><defs>${OVDEFS}</defs><g class="ovCar"></g><g class="ovFx"></g><g class="ovUi"></g><g class="ovGuide"></g></svg>`;
    this.base = st.querySelector(".rp-base"); this.ov = st.querySelector(".rp-ov");
    for (const k of ["ovCar", "ovFx", "ovUi", "ovGuide"]) this[k] = this.ov.querySelector("." + k);
    // Надписи («НОВАЯ», подписи деталей) в зеркальных сценах разворачиваем обратно, чтобы читались.
    const fixText = root => root.querySelectorAll && root.querySelectorAll("text").forEach(t => {
      if (t.dataset.fx) return;
      const m = t.getCTM && t.getCTM();
      if (!m) return;
      if ((m.a < 0) !== !!mirror) { t.dataset.fx = 1; const x = +t.getAttribute("x") || 0; t.setAttribute("transform", `translate(${2 * x} 0) scale(-1 1)`); }
    });
    if (this.mo) this.mo.disconnect();
    this.mo = new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => n.nodeType === 1 && (n.tagName === "text" ? fixText(n.parentNode) : fixText(n)))));
    this.mo.observe(this.base, {childList: true, subtree: true});
    requestAnimationFrame(() => fixText(this.base));
    this.rat = S("g", {class: "ratchet", opacity: 0}, this.ovFx);
    this.rat.innerHTML = `<g transform="translate(5 8)" fill="rgba(0,0,0,.22)"><circle r="17"/><rect x="12" y="-7" width="112" height="14" rx="7"/></g>
      <rect x="10" y="-5.5" width="60" height="11" rx="5" fill="url(#o-chrome)" stroke="#7d848c" stroke-width=".6"/>
      <rect x="60" y="-8" width="66" height="16" rx="8" fill="#1e2024"/><rect x="67" y="-8" width="6" height="16" fill="#ff9f32"/>
      <rect x="60" y="-8" width="66" height="5" rx="2.5" fill="rgba(255,255,255,.12)"/>
      <circle r="17" fill="url(#o-head)" stroke="#6b737c" stroke-width=".8"/><circle r="11" fill="none" stroke="rgba(0,0,0,.2)" stroke-width="1.2"/>
      <path d="M-5,-13 L5,-13 L3,-18 L-3,-18 Z" fill="#7b838b"/>`;
    T(this.rat);
    this.rbadge = S("g", {class: "rbadge", opacity: 0}, this.ovFx);
    this.rbadge.innerHTML = `<rect x="-19" y="-10" width="38" height="20" rx="10" fill="#15181d"/><text y="4.5" text-anchor="middle" font-size="12" font-weight="800" fill="#ffb454"></text>`;
    this.rbTxt = this.rbadge.querySelector("text");
    T(this.rbadge);
    this.drawBowl();
  }
  q(s) { return this.ui.stage.querySelector(s); }
  plan(n) { this.total = n; this.ui.prog.innerHTML = "<i></i>".repeat(n); }
  // Подпись-указатель «что это за деталь» поверх сцены (не зеркалится).
  pin(text, x, y, steps = 1) {
    const g = S("g", {class: "rp-pin"}, this.ovUi);
    const w = text.length * 6.6 + 18;
    g.innerHTML = `<g transform="translate(${f1(x)} ${f1(y + (this.dy || 0))})"><rect x="${f1(-w / 2)}" y="-12" width="${f1(w)}" height="24" rx="12" fill="rgba(255,159,50,.95)"/>
      <path d="M-6,12 L0,20 L6,12 Z" fill="rgba(255,159,50,.95)"/><text y="4.5" text-anchor="middle" font-size="11" font-weight="900" fill="#2a1700">${text}</text></g>`;
    (this.pins = this.pins || []).push({g, steps});
    return g;
  }
  async step(title, sub) {
    if (this.dead) await new Promise(() => {});
    (this.pins || []).forEach(p => { if (--p.steps < 0) p.g.remove(); });
    this.pins = (this.pins || []).filter(p => p.steps >= 0);
    this.n++;
    [...this.ui.prog.children].forEach((x, i) => x.className = i < this.n - 1 ? "rp-ok" : i === this.n - 1 ? "rp-on" : "");
    const h = this.ui.hint;
    h.querySelector(".rp-n").textContent = this.n;
    h.querySelector("b").textContent = title;
    this.say(sub);
    h.classList.remove("rp-pop"); void h.offsetWidth; h.classList.add("rp-pop");
  }
  say(text, cls = "") {
    const s = this.ui.hint.querySelector("span");
    s.textContent = text; s.className = cls ? "rp-" + cls : "";
    clearTimeout(this._sayT);
    if (cls === "err") this._sayT = setTimeout(() => { if (s.textContent === text) { s.textContent = this._sub; s.className = ""; } }, 2300);
    else if (!cls) this._sub = text;
  }
  tools(on) { if (on && this.useGun) this.readyGun(); this.ui.tray.classList.toggle("rp-idle", !on); }
  shakeTray() { const t = this.ui.tray; t.classList.remove("rp-shake"); void t.offsetWidth; t.classList.add("rp-shake"); }
  shake(px = 4) {
    const st = this.ui.stage;
    st.animate && st.animate([{transform: "none"}, {transform: `translate(${-px}px,${px / 2}px)`}, {transform: `translate(${px * .7}px,${-px / 2}px)`}, {transform: "none"}], {duration: 260});
  }
  local(e, el) {
    const m = el.getScreenCTM(), p = this.ov.createSVGPoint();
    p.x = e.clientX; p.y = e.clientY;
    return m ? p.matrixTransform(m.inverse()) : {x: 0, y: 0};
  }
  setLift(dy) { this.dy = dy; this.ovCar.setAttribute("transform", `translate(0 ${f1(dy)})`); }

  // ---------- подсказки на сцене ----------
  ring(x, y, r = 16) {
    const g = S("g", {transform: `translate(${x} ${y})`}, this.ovUi);
    const wave = b => `<circle r="${r}" fill="none" stroke="#ff9f32" stroke-width="3"><animate attributeName="r" values="${r};${r * 2.4}" dur="1.4s" begin="${b}s" repeatCount="indefinite"/><animate attributeName="stroke-opacity" values=".95;0" dur="1.4s" begin="${b}s" repeatCount="indefinite"/></circle>`;
    g.innerHTML = wave(0) + wave(.7) + `<circle r="${r * .5}" fill="#ff9f32" stroke="#fff" stroke-width="2.5"/>`;
    return g;
  }
  tapAt(x, y, r = 34) {
    return new Promise(res => {
      const rg = this.ring(x, y);
      const hit = S("circle", {cx: x, cy: y, r, fill: "transparent", class: "hit"}, this.ovUi);
      hit.addEventListener("pointerdown", e => { e.preventDefault(); SFX.unlock(); rg.remove(); hit.remove(); res(); }, {once: true});
    });
  }
  marker(x, y, floorY) {
    const g = S("g", {}, this.ovUi);
    g.innerHTML = `<circle cx="${x}" cy="${y}" r="12" fill="rgba(255,159,50,.2)" stroke="#ff9f32" stroke-width="2.5" stroke-dasharray="4 3"><animate attributeName="stroke-dashoffset" values="0;-14" dur="1s" repeatCount="indefinite"/></circle>
      <path d="M${x},${y + 16} V${floorY - 8}" stroke="#ff9f32" stroke-width="2" stroke-dasharray="3 5"/>
      <ellipse cx="${x}" cy="${floorY}" rx="22" ry="5" fill="none" stroke="#ff9f32" stroke-width="2"/>`;
    return g;
  }
  guide(x0, y0, x1, y1) {
    const g = S("g", {}, this.ovGuide);
    const a = Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI;
    g.innerHTML = `<path d="M${f1(x0)},${f1(y0)} L${f1(x1)},${f1(y1)}" stroke="rgba(255,159,50,.7)" stroke-width="3" stroke-dasharray="2 8" stroke-linecap="round"/>
      <path d="M-9,-7 L3,0 L-9,7" transform="translate(${f1(x1)} ${f1(y1)}) rotate(${f1(a)})" stroke="#ff9f32" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      <g class="gf"><circle r="15" fill="rgba(255,255,255,.95)" stroke="rgba(0,0,0,.15)"/><circle r="6.5" fill="#ff9f32"/></g>`;
    const f = g.querySelector(".gf"); let stop = false; const t0 = performance.now();
    const loop = now => {
      if (stop) return;
      const k = ((now - t0) % 1700) / 1700, e = E.io(Math.min(1, k / .7));
      T(f, {x: lerp(x0, x1, e), y: lerp(y0, y1, e), s: k > .82 ? 1 - (k - .82) / .18 * .5 : 1});
      f.setAttribute("opacity", k > .82 ? f1(1 - (k - .82) / .18) : 1);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return {stop() { stop = true; g.remove(); }};
  }
  pulse(x, y, color = "#18a673") {
    const c = S("circle", {cx: x, cy: y, r: 12, fill: "none", stroke: color, "stroke-width": 3}, this.ovFx);
    tween(450, k => { c.setAttribute("r", f1(12 + 18 * k)); c.setAttribute("stroke-opacity", f1(1 - k)); }).then(() => c.remove());
  }

  // ---------- магнитная тарелка для болтов ----------
  drawBowl() {
    const g = S("g", {transform: "translate(380 46)"}, this.ovUi);
    g.innerHTML = `<ellipse cy="5" rx="33" ry="31" fill="rgba(0,0,0,.16)"/><circle r="31" fill="url(#o-bowl)" stroke="#8b929b" stroke-width="2.5"/>
      <circle r="22" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="6"/><g class="bb"></g>
      <g transform="translate(24 -24)"><circle r="11" fill="#ff9f32" stroke="#fff" stroke-width="2"/><text class="bn" y="4" text-anchor="middle" font-size="11" font-weight="800" fill="#1a1200">0</text></g>`;
    this.bowlG = g.querySelector(".bb"); this.bowlTxt = g.querySelector(".bn"); this.bowl = [];
  }
  bowlSlot(i) { const a = i * 2.4, r = i ? 6 + 4.2 * Math.sqrt(i) : 0; return [380 + r * Math.cos(a), 46 + r * Math.sin(a)]; }
  mini(parent, x, y, s) {
    const g = S("g", {}, parent);
    g.innerHTML = `<circle r="10.4" fill="url(#o-washer)" stroke="#6d757d" stroke-width=".6"/><polygon points="${hexPts(8.5)}" fill="url(#o-hex)" stroke="#4f565e" stroke-width=".8"/><circle r="2.6" fill="#9aa1a9"/>`;
    T(g, {x, y, s, r: Math.random() * 60});
    return g;
  }
  async toBowl(b, ms = 430) {
    const x0 = b.x, y0 = b.y + this.dy, [x1, y1] = this.bowlSlot(this.bowl.length);
    const fly = this.mini(this.ovFx, x0, y0, 1.2), cx = (x0 + x1) / 2, cy = Math.min(y0, y1) - 80;
    SFX.loose();
    await tween(ms, k => {
      const x = (1 - k) ** 2 * x0 + 2 * (1 - k) * k * cx + k * k * x1, y = (1 - k) ** 2 * y0 + 2 * (1 - k) * k * cy + k * k * y1;
      T(fly, {x, y, s: 1.2 - .65 * k, r: k * 320});
    }, E.io);
    fly.remove();
    this.bowl.push(this.mini(this.bowlG, x1 - 380, y1 - 46, .55));
    this.bowlTxt.textContent = this.bowl.length;
    SFX.drop(); hap("medium");
  }
  async fromBowl(b, from, ms = 330) {
    let x0, y0;
    if (from) [x0, y0] = from;
    else {
      const m = this.bowl.pop(); if (m) m.remove();
      this.bowlTxt.textContent = this.bowl.length;
      [x0, y0] = this.bowlSlot(this.bowl.length);
    }
    const x1 = b.x, y1 = b.y + this.dy;
    const fly = this.mini(this.ovFx, x0, y0, .55), cx = (x0 + x1) / 2, cy = Math.min(y0, y1) - 60;
    await tween(ms, k => {
      const x = (1 - k) ** 2 * x0 + 2 * (1 - k) * k * cx + k * k * x1, y = (1 - k) ** 2 * y0 + 2 * (1 - k) * k * cy + k * k * y1;
      T(fly, {x, y, s: .55 + .67 * k, r: 320 * (1 - k)});
    }, E.io);
    fly.remove(); SFX.socket();
  }

  // ---------- болты ----------
  addBolts(list) {
    for (const b of list) {
      if (b.el) { b.el.style.display = ""; continue; }
      const r = b.r || 8.5, rr = r + 7, C = 2 * Math.PI * rr;
      const g = S("g", {class: "bolt", "data-size": b.size}, this.ovCar);
      T(g, {x: b.x, y: b.y});
      g.innerHTML = `<circle class="b-hole" r="${f1(r * .55)}" fill="#0b0c0e" stroke="rgba(255,255,255,.25)" stroke-width="1"/>
        <circle class="b-dash" r="${f1(r + 4)}" fill="rgba(255,159,50,.12)" stroke="#ff9f32" stroke-width="2" stroke-dasharray="3 3"/>
        <g class="b-head"><ellipse cx="1.8" cy="2.6" rx="${f1(r * 1.25)}" ry="${f1(r * 1.25)}" fill="rgba(0,0,0,.35)"/>
          <circle r="${f1(r * 1.22)}" fill="url(#o-washer)" stroke="#6d757d" stroke-width=".6"/>
          <polygon points="${hexPts(r)}" fill="url(#o-hex)" stroke="#4f565e" stroke-width=".8"/>
          <polygon points="${hexPts(r * .62)}" fill="none" stroke="rgba(255,255,255,.55)" stroke-width=".8"/>
          ${b.plug ? `<circle r="${f1(r * .5)}" fill="#f1f1ee" stroke="#c9c9c3"/>` : `<circle r="${f1(r * .28)}" fill="#9aa1a9"/>`}</g>
        <circle class="b-track" r="${f1(rr)}" fill="none" stroke="#ff9f32" stroke-opacity=".55" stroke-width="3"/>
        <circle class="b-prog" r="${f1(rr)}" fill="none" stroke="#ff9f32" stroke-width="3.2" stroke-linecap="round" transform="rotate(-90)" stroke-dasharray="${f1(C)} ${f1(C)}" stroke-dashoffset="${f1(C)}"/>
        <circle class="b-hit" r="${b.hit || 19}" fill="transparent"/>`;
      Object.assign(b, {el: g, head: g.querySelector(".b-head"), prog: g.querySelector(".b-prog"), C, p: 0, seated: true});
      T(b.head);
    }
  }
  hideBolts(list) { list.forEach(b => b.el && (b.el.style.display = "none")); }
  bolts(list, mode, {center, from} = {}) {
    this.order = [];
    return new Promise(res => {
      let left = list.length;
      // с гайковёртом палец можно не отрывать: веди по болтам, крутит каждый
      this.next = (x, y) => {
        const g = document.elementFromPoint(x, y)?.closest?.(".bolt.todo"), b = g && list.find(q => q.el === g);
        if (b && !b.busy && this.sel === b.size) b.start();
      };
      list.forEach((b, i) => {
        b.p = 0; b.busy = false;
        if (mode === "in" && from) { b.seated = false; b.el.classList.add("empty"); }
        b.el.classList.add("todo");
        b.el.classList.toggle("want", mode === "in");
        b.prog.style.strokeDashoffset = b.C;
        if (b.ang == null) b.ang = center ? Math.atan2(b.y - center[1], b.x - center[0]) * 180 / Math.PI : 180;
        const hit = b.el.querySelector(".b-hit");
        b.start = () => this.hold(b, mode, from, () => {
          b.el.classList.remove("todo", "want");
          hit.removeEventListener("pointerdown", fn);
          this.order.push(i);
          if (--left === 0) { this.next = null; res(); }
        });
        const fn = e => { e.preventDefault(); e.stopPropagation(); SFX.unlock(); this.touch(e); b.start(); };
        hit.addEventListener("pointerdown", fn);
      });
    });
  }
  showRat(b) {
    T(this.rat, {x: b.x, y: b.y + this.dy, r: b.ang});
    T(this.rbadge, {x: b.x, y: b.y + this.dy - 32});
    this.rbTxt.textContent = this.sel + " мм";
    this.rat.setAttribute("opacity", 1); this.rbadge.setAttribute("opacity", 1);
  }
  hideRat() { this.rat.setAttribute("opacity", 0); this.rbadge.setAttribute("opacity", 0); }
  // Где сейчас палец: пока он на экране, гайковёрт идёт за ним от болта к болту
  touch(e) {
    this.finger = {x: e.clientX, y: e.clientY, id: e.pointerId};
    if (this._touch) return;
    this._touch = true;
    const move = v => { if (this.finger && v.pointerId === this.finger.id) { this.finger.x = v.clientX; this.finger.y = v.clientY; if (this.useGun && !this.holding && this.next) this.next(v.clientX, v.clientY); } };
    const up = v => { if (this.finger && v.pointerId !== this.finger.id) return; this.finger = null; this._touch = false; window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  }
  async holdGun(b, mode, from, done, g) {
    const out = mode === "out", DUR = out ? 430 : 400;
    let off = null, now = "";
    const sound = k => { if (k === now) return; now = k; off && off(); off = k === "hit" ? SFX.gunHit() : k === "run" ? SFX.gunRun() : null; };
    if (!out && !b.seated) {
      await this.fromBowl(b, from, 190);
      b.seated = true; b.el.classList.remove("empty", "want");
      T(b.head, {s: 1.22, r: 0});
    }
    g.size(b.size);
    await g.to(b.x, b.y + this.dy);
    let last = performance.now(), buzz = 0;
    while (this.finger && b.p < 1 && !this.dead) {
      // сначала срывает ударами, потом выкручивает; обратно — наживил и затянул ударами
      const hit = out ? b.p < .45 : b.p > .5;
      g.work(hit ? "hit" : "run", out ? -1 : 1); sound(hit ? "hit" : "run");
      const t = await raf(), dt = Math.min(48, t - last); last = t;
      b.p = Math.min(1, b.p + dt / DUR);
      if ((buzz -= dt) < 0) { buzz = 70; hap(hit ? "medium" : "light"); }
      const jerk = Math.floor(b.p * DUR / 46) * 9, spin = out ? (b.p < .45 ? jerk : jerk + (b.p - .45) * 1500) : (b.p < .5 ? b.p * 1500 : 750 + Math.floor((b.p - .5) * DUR / 46) * 9);
      T(b.head, {r: out ? -spin : spin, s: out ? 1 + .22 * clamp((b.p - .45) / .55, 0, 1) : 1.22 - .22 * clamp(b.p / .5, 0, 1)});
      b.prog.style.strokeDashoffset = b.C * (1 - b.p);
    }
    sound(""); g.work("idle"); g.off(); this.holding = false;
    if (this.dead) return;
    if (b.p < 1) { b.busy = false; if (b.p > 0) SFX.gunEnd(); this.say(out ? "Держи, пока болт не выкрутится" : "Держи, пока болт не затянется", "err"); return; }
    this.boltsN++;
    if (this.finger && this.next) setTimeout(() => this.finger && !this.holding && this.next && this.next(this.finger.x, this.finger.y), 0);
    if (out) { SFX.gunEnd(); await this.toBowl(b, 300); b.el.classList.add("empty"); b.seated = false; }
    else { SFX.torque(); hap("rigid"); this.pulse(b.x, b.y + this.dy); }
    b.busy = false;
    done();
  }
  async hold(b, mode, from, done) {
    if (b.busy || this.dead || this.holding) return;
    if (this.sel == null) { this.say("Сначала выбери головку в лотке внизу", "err"); this.shakeTray(); hap("error"); return; }
    if (this.sel !== b.size) return this.wrongSocket(b);
    b.busy = true;
    if (this.useGun) {
      this.holding = true;
      const g = await this.readyGun();
      if (g) return this.holdGun(b, mode, from, done, g).catch(e => { console.error(e); this.holding = false; b.busy = false; });
      this.holding = false;
      if (!this.finger) { b.busy = false; return; }
    }
    let pressed = true;
    const up = () => { pressed = false; };
    window.addEventListener("pointerup", up, {once: true});
    window.addEventListener("pointercancel", up, {once: true});
    if (mode === "in" && !b.seated) {
      await this.fromBowl(b, from);
      b.seated = true; b.el.classList.remove("empty", "want");
      T(b.head, {s: 1.22, r: 0});
    }
    this.showRat(b);
    const DUR = mode === "out" ? 1150 : 950;
    let last = performance.now(), ph = 0, prev = 0;
    while (pressed && b.p < 1 && !this.dead) {
      const now = await raf(), dt = Math.min(48, now - last); last = now;
      b.p = Math.min(1, b.p + dt / DUR);
      ph += dt * .0165;
      const sw = Math.sin(ph);
      if (sw > .6 && prev <= .6) { SFX.rat(); hap("light"); }
      prev = sw;
      T(this.rat, {r: b.ang + sw * 16});
      T(b.head, {r: (mode === "out" ? -1 : 1) * b.p * 540, s: mode === "out" ? 1 + .22 * b.p : 1.22 - .22 * b.p});
      b.prog.style.strokeDashoffset = b.C * (1 - b.p);
    }
    this.hideRat();
    if (b.p >= 1) {
      if (mode === "out") { await this.toBowl(b); b.el.classList.add("empty"); b.seated = false; }
      else { SFX.torque(); hap("rigid"); this.pulse(b.x, b.y + this.dy); }
      this.boltsN++;
      b.busy = false;
      done();
    } else {
      b.busy = false;
      if (b.p > 0) this.say(mode === "out" ? "Держи, пока болт не выкрутится" : "Держи, пока болт не затянется", "err");
    }
  }
  async wrongSocket(b) {
    if (b.busy) return;
    b.busy = true; this.wrong++;
    const g = this.useGun ? await this.readyGun() : null;
    if (g) { g.size(this.sel); await g.to(b.x, b.y + this.dy); g.work("run", -1); setTimeout(() => { if (!this.holding) { g.work("idle"); g.off(); } }, 260); }
    else this.showRat(b);
    SFX.slip(); hap("error");
    await tween(420, (k, raw) => {
      T(this.rat, {r: b.ang + Math.sin(raw * Math.PI * 6) * 10 * (1 - raw)});
      T(b.el, {x: b.x + Math.sin(raw * Math.PI * 8) * 2.5 * (1 - raw)});
    }, E.lin);
    T(b.el, {x: b.x}); this.hideRat();
    const s = this.sel;
    this.say(this.wrong >= 3 ? `Подсказка: здесь болты на ${b.size} мм` : s < b.size ? `Головка ${s} мм мала — не налезает на болт` : `Головка ${s} мм велика — проворачивается`, "err");
    b.busy = false;
  }

  // ---------- перетаскивание ----------
  drag(el, o) {
    return new Promise(res => {
      const t0 = {...T(el)};
      let st = null, g = o.guide ? this.guide(...o.guide) : null;
      el.classList.add("draggable");
      const off = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
      const down = e => {
        if (this.dead) return;
        e.preventDefault(); SFX.unlock();
        if (g) { g.stop(); g = null; }
        st = {p: this.local(e, el.parentNode), x: el._t.x, y: el._t.y, id: e.pointerId};
        o.onGrab && o.onGrab();
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
      };
      const move = e => {
        if (!st || e.pointerId !== st.id) return;
        const p = this.local(e, el.parentNode);
        let dx = p.x - st.p.x, dy = p.y - st.p.y;
        if (o.axis === "y") dx *= .2;
        if (o.axis === "x") dy *= .2;
        T(el, {x: st.x + dx, y: st.y + dy});
        o.onMove && o.onMove(el._t);
      };
      const up = async e => {
        if (!st || e.pointerId !== st.id) return;
        st = null; off();
        const t = el._t;
        if (o.mode === "away") {
          if (Math.hypot(t.x - t0.x, t.y - t0.y) >= o.min) { el.removeEventListener("pointerdown", down); el.classList.remove("draggable"); res(); return; }
          this.say(o.more || "Тяни дальше — увереннее", "err");
        } else {
          const cx = o.center.x + t.x, cy = o.center.y + t.y;
          if (Math.hypot(cx - o.target.x, cy - o.target.y) <= o.snap) {
            el.removeEventListener("pointerdown", down); el.classList.remove("draggable");
            const fx = t.x, fy = t.y, tx = o.target.x - o.center.x, ty = o.target.y - o.center.y;
            await tween(200, k => { T(el, {x: lerp(fx, tx, k), y: lerp(fy, ty, k)}); o.onMove && o.onMove(el._t); });
            res(); return;
          }
          this.say(o.more || "Не попал — подтащи точнее", "err");
        }
        const fx = t.x, fy = t.y;
        await tween(380, k => { T(el, {x: lerp(fx, t0.x, k), y: lerp(fy, t0.y, k)}); o.onMove && o.onMove(el._t); }, E.back);
      };
      el.addEventListener("pointerdown", down);
    });
  }
  // То же для HTML-слоя (дверь в 3D): D — сдвиг в единицах сцены.
  dragHTML(el, D, apply, o) {
    return new Promise(res => {
      const t0 = {x: D.x, y: D.y};
      let st = null, g = o.guide ? this.guide(...o.guide) : null;
      const k = () => this.ui.stage.clientWidth / 420;
      const off = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
      const down = e => {
        if (this.dead) return;
        e.preventDefault(); SFX.unlock();
        if (g) { g.stop(); g = null; }
        st = {cx: e.clientX, cy: e.clientY, x: D.x, y: D.y, id: e.pointerId};
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
      };
      const move = e => {
        if (!st || e.pointerId !== st.id) return;
        if (o.axis !== "y") D.x = st.x + (e.clientX - st.cx) / k();
        D.y = st.y + (e.clientY - st.cy) / k();
        apply();
      };
      const up = async e => {
        if (!st || e.pointerId !== st.id) return;
        st = null; off();
        if (o.mode === "away" && Math.hypot(D.x - t0.x, D.y - t0.y) >= o.min) { el.removeEventListener("pointerdown", down); res(); return; }
        if (o.mode === "place" && Math.hypot(D.x - o.target.x, D.y - o.target.y) <= o.snap) {
          el.removeEventListener("pointerdown", down);
          const fx = D.x, fy = D.y;
          await tween(200, k2 => { D.x = lerp(fx, o.target.x, k2); D.y = lerp(fy, o.target.y, k2); apply(); });
          res(); return;
        }
        this.say(o.mode === "away" ? "Тяни дальше" : "Подведи точно к петлям", "err");
        const fx = D.x, fy = D.y;
        await tween(380, k2 => { D.x = lerp(fx, t0.x, k2); D.y = lerp(fy, t0.y, k2); apply(); }, E.back);
      };
      el.addEventListener("pointerdown", down);
    });
  }
  // Убрать деталь со сцены (улетает и пропадает).
  async toss(el, x, y, r = 0, ms = 520) {
    const t0 = {...el._t};
    await tween(ms, k => T(el, {x: lerp(t0.x, x, k), y: lerp(t0.y, y, k), r: lerp(t0.r, r, k)}), E.in);
    el.style.display = "none";
  }
  // Новая деталь прилетает в точку ожидания.
  async arrive(el, from, to, ms = 600) {
    el.style.display = "";
    T(el, {...from});
    await tween(ms, k => T(el, {x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k), r: lerp(from.r || 0, to.r || 0, k), s: lerp(from.s ?? 1, to.s ?? 1, k)}), E.out);
  }

  // ---------- протереть / прорезать ----------
  wipe(o) {
    return new Promise(res => {
      const done = o.pts.map(() => false);
      let cnt = 0, active = false, last = null, fin = false, lastRub = 0;
      const rag = S("g", {opacity: 0}, this.ovFx);
      rag.innerHTML = o.tool || RAG; T(rag);
      const dirt = rag.querySelector(".dirt");
      const stage = this.ui.stage;
      const paint = p => {
        S("circle", {cx: f1(p.x), cy: f1(p.y), r: o.brush, fill: "#000"}, o.holes);
        o.pts.forEach((q, i) => { if (!done[i] && (q[0] - p.x) ** 2 + (q[1] - p.y) ** 2 < (o.brush * 1.1) ** 2) { done[i] = true; cnt++; } });
        const k = cnt / o.pts.length;
        dirt && dirt.setAttribute("fill-opacity", f1(Math.min(.8, k)));
        this.say(`${o.word || "Чисто"} на ${Math.min(100, Math.round(k / o.need * 100))}%`, "ok");
        if (k >= o.need) finish();
      };
      const moveRag = e => { const p = this.local(e, this.ovFx); T(rag, {x: p.x, y: p.y, r: Math.sin(performance.now() / 110) * 12}); };
      const down = e => {
        if (this.dead || fin) return;
        e.preventDefault(); SFX.unlock(); active = true;
        last = this.local(e, o.space); paint(last); moveRag(e); rag.setAttribute("opacity", 1);
      };
      const move = e => {
        if (!active || fin) return;
        const p = this.local(e, o.space), d = Math.hypot(p.x - last.x, p.y - last.y), n = Math.max(1, Math.ceil(d / (o.brush * .6)));
        for (let i = 1; i <= n && !fin; i++) paint({x: lerp(last.x, p.x, i / n), y: lerp(last.y, p.y, i / n)});
        last = p; moveRag(e);
        const now = performance.now(); if (now - lastRub > 380) { (o.sound || SFX.rub)(); hap("light"); lastRub = now; }
      };
      const up = () => { active = false; rag.setAttribute("opacity", 0); };
      const finish = async () => {
        if (fin) return; fin = true;
        stage.removeEventListener("pointerdown", down); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
        rag.setAttribute("opacity", 0);
        await tween(420, k => o.oil.setAttribute("opacity", f1(1 - k)));
        rag.remove(); res();
      };
      stage.addEventListener("pointerdown", down); window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    });
  }

  // ---------- финал ----------
  async finish(res) {
    if (this.dead) return null;
    [...this.ui.prog.children].forEach(x => x.className = "rp-ok");
    this.say("Готово!", "ok");
    await sleep(500);
    if (this.dead) return null;
    SFX.ok(); hap("ok");
    const sec = Math.round((performance.now() - this.t0) / 1000);
    const box = $("#rp-done");
    box.innerHTML = `<div class="rp-card"><svg class="rp-chk" viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg>
      <b>${res.title}</b><p>${res.sub}</p>
      <div class="rp-stats"><div><i>${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}</i><small>время</small></div><div><i>${this.boltsN}</i><small>болтов</small></div><div><i>${this.total}</i><small>шагов</small></div></div>
      ${this.bonus ? `<div class="rp-bonus">★ ${this.bonus}</div>` : ""}
      <button class="rp-go rp-wide" id="rp-done-ok">В мастерскую</button></div>`;
    box.classList.remove("rp-hidden");
    await new Promise(r => $("#rp-done-ok").onclick = r);
    return {ok: true, ...res};
  }
}

// ================= общие градиенты сцен =================
function rDefs(c) {
  return `
  <linearGradient id="r-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.l}"/><stop offset=".38" stop-color="${c.m}"/><stop offset="1" stop-color="${c.d}"/></linearGradient>
  <linearGradient id="r-bodyH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c.d}"/><stop offset=".55" stop-color="${c.m}"/><stop offset="1" stop-color="${c.d}"/></linearGradient>
  <linearGradient id="r-hood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.l}"/><stop offset=".55" stop-color="${c.m}"/><stop offset="1" stop-color="${c.d}"/></linearGradient>
  <linearGradient id="r-refl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <linearGradient id="r-wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7f8fa"/><stop offset="1" stop-color="#e2e5e9"/></linearGradient>
  <linearGradient id="r-floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfd4da"/><stop offset="1" stop-color="#eceef1"/></linearGradient>
  <linearGradient id="r-under" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#14161a" stop-opacity=".96"/><stop offset=".5" stop-color="#14161a" stop-opacity=".45"/><stop offset="1" stop-color="#14161a" stop-opacity="0"/></linearGradient>
  <radialGradient id="r-shadow"><stop offset="0" stop-color="#000" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
  <radialGradient id="r-liner" cx=".5" cy="1" r=".9"><stop offset="0" stop-color="#2a2d32"/><stop offset="1" stop-color="#0b0c0e"/></radialGradient>
  <linearGradient id="r-chrome" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#c7ccd2"/><stop offset=".55" stop-color="#8d949c"/><stop offset="1" stop-color="#e9ecef"/></linearGradient>
  <linearGradient id="r-steelH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#596068"/><stop offset=".45" stop-color="#d6dbe0"/><stop offset="1" stop-color="#666d75"/></linearGradient>
  <radialGradient id="r-tire" cx=".5" cy=".5" r=".5"><stop offset=".66" stop-color="#2b2d32"/><stop offset=".86" stop-color="#191a1e"/><stop offset="1" stop-color="#0d0e10"/></radialGradient>
  <radialGradient id="r-tireOld" cx=".5" cy=".5" r=".5"><stop offset=".66" stop-color="#36383d"/><stop offset=".86" stop-color="#2a2c30"/><stop offset="1" stop-color="#202226"/></radialGradient>
  <linearGradient id="r-lip" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbfcfd"/><stop offset=".5" stop-color="#a3aab2"/><stop offset="1" stop-color="#eef0f2"/></linearGradient>
  <linearGradient id="r-spoke" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f1f3f6"/><stop offset="1" stop-color="#959da6"/></linearGradient>
  <radialGradient id="r-hubface" cx=".42" cy=".38" r=".7"><stop offset="0" stop-color="#f4f6f8"/><stop offset=".8" stop-color="#a9b0b8"/><stop offset="1" stop-color="#7d848c"/></radialGradient>
  <radialGradient id="r-disc" cx=".45" cy=".4" r=".62"><stop offset="0" stop-color="#e2e5e9"/><stop offset=".7" stop-color="#a6adb4"/><stop offset="1" stop-color="#7a8189"/></radialGradient>
  <radialGradient id="r-discOld" cx=".45" cy=".4" r=".62"><stop offset="0" stop-color="#c9b7a4"/><stop offset=".7" stop-color="#8f7a66"/><stop offset="1" stop-color="#5e4a38"/></radialGradient>
  <radialGradient id="r-hat" cx=".45" cy=".4" r=".6"><stop offset="0" stop-color="#c9ced3"/><stop offset="1" stop-color="#6f767e"/></radialGradient>
  <linearGradient id="r-red" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f05a4f"/><stop offset="1" stop-color="#9c1b1b"/></linearGradient>
  <linearGradient id="r-jack" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0453f"/><stop offset="1" stop-color="#a2171d"/></linearGradient>
  <linearGradient id="r-glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a5d7c"/><stop offset=".55" stop-color="#18202d"/><stop offset="1" stop-color="#0b0f16"/></linearGradient>
  <linearGradient id="r-rubber" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#30333a"/><stop offset="1" stop-color="#121316"/></linearGradient>
  <linearGradient id="r-lens" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f7fb"/><stop offset="1" stop-color="#aeb8c4"/></linearGradient>
  <radialGradient id="r-refl2" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#c3cad2"/><stop offset="1" stop-color="#6f7882"/></radialGradient>
  <linearGradient id="r-amber" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc35c"/><stop offset="1" stop-color="#e07a0c"/></linearGradient>
  <linearGradient id="r-tail" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5a5a"/><stop offset="1" stop-color="#8e0f15"/></linearGradient>
  <linearGradient id="r-alu" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8a9199"/><stop offset=".35" stop-color="#dcdfe3"/><stop offset=".65" stop-color="#c2c7cc"/><stop offset="1" stop-color="#7c838b"/></linearGradient>
  <linearGradient id="r-dark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#25282d"/><stop offset="1" stop-color="#131417"/></linearGradient>`;
}
const BG = fy => `<rect x="-20" y="-20" width="460" height="${fy + 20}" fill="url(#r-wall)"/>
  <path d="M-20,${fy - 150} H440" stroke="rgba(0,0,0,.04)" stroke-width="2"/>
  <path d="M140,-20 V${fy} M280,-20 V${fy}" stroke="rgba(0,0,0,.025)" stroke-width="2"/>
  <rect x="-20" y="${fy}" width="460" height="${620 - fy}" fill="url(#r-floor)"/><path d="M-20,${fy} H440" stroke="rgba(0,0,0,.1)"/>`;
const SCENES = {};
const bad = d => `<path class="r-bad" d="${d}" fill="none" stroke="#ef3340" stroke-width="3.5" stroke-linejoin="round"/>`;
const tag = (x, y, r = 0, text = "НОВАЯ") => `<g class="tag" transform="translate(${x} ${y}) rotate(${r})"><rect x="-27" y="-10" width="54" height="20" rx="3" fill="#ffd43b"/><text y="4.5" text-anchor="middle" font-size="10" font-weight="900" fill="#1b1b1b">${text}</text></g>`;
const isStar = o => o.length === 5 && o.slice(1).every((v, i) => [2, 3].includes((v - o[i] + 5) % 5));

// =====================================================================
// КОЛЕСО И ВСЁ ЗА НИМ: шина, тормозной диск, колодки, рычаг, амортизатор
// =====================================================================
const WCX = 170, WCY = 352;
function wheelArt(id, kind, mir) {
  // kind: "old" — лысая резина, "new" — новая со стикером, "ok" — обычное колесо
  const cx = WCX, cy = WCY, isNew = kind === "new", worn = kind === "old";
  const spokes = [0, 1, 2, 3, 4].map(k => {
    const a = -90 + 36 + 72 * k;
    return `<polygon points="${pts([P(cx, cy, 41, a - 11), P(cx, cy, 77, a - 6.5), P(cx, cy, 77, a - 1.6), P(cx, cy, 41, a - 2.6)])}" fill="url(#r-spoke)" stroke="rgba(0,0,0,.28)" stroke-width=".7"/>
      <polygon points="${pts([P(cx, cy, 41, a + 2.6), P(cx, cy, 77, a + 1.6), P(cx, cy, 77, a + 6.5), P(cx, cy, 41, a + 11)])}" fill="url(#r-spoke)" stroke="rgba(0,0,0,.28)" stroke-width=".7"/>`;
  }).join("");
  const seats = [0, 1, 2, 3, 4].map(k => { const [x, y] = P(cx, cy, 30, -90 + 72 * k); return `<circle cx="${f1(x)}" cy="${f1(y)}" r="11" fill="rgba(0,0,0,.25)"/><circle cx="${f1(x)}" cy="${f1(y)}" r="6.5" fill="#15171a"/>`; }).join("");
  const cracks = worn ? [[-150, 102], [-128, 110], [-40, 106], [20, 112], [118, 104], [160, 108]].map(([a, r]) => `<path d="${arc(cx, cy, r, a, a + 9)}" stroke="rgba(0,0,0,.55)" stroke-width="1.3" fill="none"/>`).join("") : "";
  const lt = worn ? .12 : .22;
  const label = `<g ${mir ? `transform="translate(${2 * cx} 0) scale(-1 1)"` : ""}>
    <path id="${id}-tp" d="M${cx - 107},${cy} a107,107 0 1,1 214,0 a107,107 0 1,1 -214,0" fill="none"/>
    <text font-size="9.5" font-weight="800" letter-spacing="1.8" fill="rgba(255,255,255,${lt})"><textPath href="#${id}-tp" startOffset="2%">PEREKUP TOURING · 205/60 R15 91H</textPath></text>
    <text font-size="9.5" font-weight="800" letter-spacing="1.8" fill="rgba(255,255,255,${lt})"><textPath href="#${id}-tp" startOffset="54%">TUBELESS · M+S</textPath></text>
    ${isNew ? `<g transform="rotate(-32 ${cx} ${cy})"><rect x="${cx - 25}" y="${cy - 121}" width="50" height="17" rx="3" fill="#ffd43b"/><text x="${cx}" y="${cy - 109}" text-anchor="middle" font-size="9" font-weight="900" fill="#1b1b1b">НОВАЯ</text></g>` : ""}
  </g>`;
  return `<circle cx="${cx}" cy="${cy}" r="128" fill="url(#${worn ? "r-tireOld" : "r-tire"})"/>
    ${worn ? `<circle cx="${cx}" cy="${cy}" r="124.5" fill="none" stroke="#45484e" stroke-width="7"/><circle cx="${cx}" cy="${cy}" r="127.3" fill="none" stroke="rgba(255,255,255,.16)" stroke-width="1.4"/>`
      : `<circle cx="${cx}" cy="${cy}" r="124" fill="none" stroke="#0a0b0d" stroke-width="8" stroke-dasharray="7 4.5"/>`}
    <path d="${arc(cx, cy, 110, -160, -70)}" stroke="rgba(255,255,255,${worn ? .05 : .08})" stroke-width="18" fill="none" stroke-linecap="round"/>
    <circle cx="${cx}" cy="${cy}" r="88" fill="none" stroke="#0d0e10" stroke-width="3"/>
    ${cracks}${label}
    <path d="M${cx - 86},${cy} a86,86 0 1,0 172,0 a86,86 0 1,0 -172,0 M${cx - 77},${cy} a77,77 0 1,1 154,0 a77,77 0 1,1 -154,0" fill="url(#r-lip)" fill-rule="evenodd"/>
    <circle cx="${cx}" cy="${cy}" r="75.5" fill="none" stroke="rgba(0,0,0,.5)" stroke-width="3"/>
    <circle cx="${cx}" cy="${cy}" r="84" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1"/>
    ${spokes}
    <circle cx="${cx}" cy="${cy}" r="42" fill="url(#r-hubface)" stroke="rgba(0,0,0,.28)"/>
    <circle cx="${cx}" cy="${cy}" r="37" fill="none" stroke="rgba(255,255,255,.4)"/>
    ${seats}
    <circle cx="${cx}" cy="${cy}" r="15" fill="#1d2025" stroke="#c9ced3" stroke-width="2.5"/>
    <text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="14" font-weight="900" fill="#ff9f32" ${mir ? `transform="translate(${2 * cx} 0) scale(-1 1)"` : ""}>П</text>
    ${worn ? `<circle class="r-bad" cx="${cx}" cy="${cy}" r="130" fill="none" stroke="#ef3340" stroke-width="3.5"/>` : ""}`;
}
const CAL = (() => { const cx = WCX, cy = WCY, [a, b] = P(cx, cy, 84, -40), [c, d] = P(cx, cy, 84, 40), [e, f] = P(cx, cy, 48, 40), [g, h] = P(cx, cy, 48, -40); return `M${f1(a)},${f1(b)} A84,84 0 0 1 ${f1(c)},${f1(d)} L${f1(e)},${f1(f)} A48,48 0 0 0 ${f1(g)},${f1(h)} Z`; })();
const PAD = (thick) => { const cx = WCX, cy = WCY, r1 = 56, r2 = thick ? 80 : 74, [a, b] = P(cx, cy, r2, -30), [c, d] = P(cx, cy, r2, 30), [e, f] = P(cx, cy, r1, 30), [g, h] = P(cx, cy, r1, -30); return `M${f1(a)},${f1(b)} A${r2},${r2} 0 0 1 ${f1(c)},${f1(d)} L${f1(e)},${f1(f)} A${r1},${r1} 0 0 0 ${f1(g)},${f1(h)} Z`; };
const ARM = `M${WCX + 30},${WCY + 28} L318,${WCY + 14} L320,${WCY + 32} L${WCX + 34},${WCY + 52} Z`;
function discArt(old) {
  const cx = WCX, cy = WCY;
  const holes = [0, 1, 2, 3, 4].map(k => { const [x, y] = P(cx, cy, 30, -90 + 72 * k); return `<circle cx="${f1(x)}" cy="${f1(y)}" r="5" fill="#0d0e10" stroke="rgba(255,255,255,.3)"/>`; }).join("");
  const drill = Array.from({length: 18}, (_, k) => { const [x, y] = P(cx, cy, k % 2 ? 55 : 62, k * 20 + 10); return `<circle cx="${f1(x)}" cy="${f1(y)}" r="2.3" fill="#3b4047"/>`; }).join("");
  return `<circle cx="${cx}" cy="${cy}" r="70" fill="url(#${old ? "r-discOld" : "r-disc"})"/>
    <circle cx="${cx}" cy="${cy}" r="63" fill="none" stroke="rgba(0,0,0,.1)" stroke-width="1.5"/><circle cx="${cx}" cy="${cy}" r="52" fill="none" stroke="rgba(0,0,0,.1)" stroke-width="1.5"/>
    ${old ? `<circle cx="${cx}" cy="${cy}" r="67" fill="none" stroke="#5a3a20" stroke-width="5" opacity=".7"/>` : ""}${drill}
    <circle cx="${cx}" cy="${cy}" r="39" fill="url(#r-hat)"/>${holes}
    <circle cx="${cx}" cy="${cy}" r="12" fill="#15171a"/><circle cx="${cx}" cy="${cy}" r="8.5" fill="url(#r-steelH)"/>`;
}
function strutArt() {
  const cx = WCX;
  let spring = "";
  for (let i = 0; i < 6; i++) {
    const y = 214 + i * 13;
    spring += `<ellipse cx="${cx}" cy="${y}" rx="27" ry="6" fill="none" stroke="#7b5208" stroke-width="6"/><path d="M${cx - 27},${y} A27,6 0 0 0 ${cx + 27},${y}" fill="none" stroke="#f0b429" stroke-width="6"/>`;
  }
  return `<rect x="${cx - 10}" y="196" width="20" height="130" rx="5" fill="url(#r-steelH)"/>${spring}<path d="M${cx - 19},288 h38 l-6,30 h-26 z" fill="#2a2d32"/>`;
}
function hubArt(v) {
  const L = Array.isArray(v) ? v : [v];
  const is = k => L.includes(k);
  const cx = WCX, cy = WCY;
  const cb = [-28, 28].map(a => { const [x, y] = P(cx, cy, 68, a); return `<polygon points="${pts(Array.from({length: 6}, (_, i) => P(x, y, 4.2, i * 60 + 30)))}" fill="#c4c9ce"/>`; }).join("");
  const flange = [0, 1, 2, 3, 4].map(k => { const [x, y] = P(cx, cy, 30, -90 + 72 * k); return `<circle cx="${f1(x)}" cy="${f1(y)}" r="4.5" fill="#0d0e10"/>`; }).join("");
  return `<g class="h-strut">${strutArt()}${is("strut") ? `<rect class="r-bad" x="${cx - 30}" y="196" width="60" height="124" rx="10" fill="none" stroke="#ef3340" stroke-width="3.5"/>` : ""}</g>
    <g class="h-arm"><path d="${ARM}" fill="#1c1e22"/>${is("arm") ? bad(ARM) : ""}</g>
    <circle cx="${cx}" cy="${cy}" r="86" fill="#25282c"/>
    <circle cx="${cx}" cy="${cy}" r="40" fill="url(#r-steelH)"/>${flange}<circle cx="${cx}" cy="${cy}" r="11" fill="#15171a"/>
    <g class="h-disc">${discArt(is("disc"))}${is("disc") ? `<circle class="r-bad" cx="${cx}" cy="${cy}" r="72" fill="none" stroke="#ef3340" stroke-width="3.5"/>` : ""}</g>
    <g class="h-pads"><path d="${PAD(!is("pads"))}" fill="#4a3f35" stroke="#8a9199" stroke-width="3"/>${is("pads") ? bad(PAD(false)) : ""}</g>
    <g class="h-cal"><path d="${CAL}" fill="url(#r-red)" stroke="#7d1515" stroke-width="5" stroke-linejoin="round"/>
      <path d="${arc(cx, cy, 79, -33, 33)}" stroke="rgba(255,255,255,.35)" stroke-width="2" fill="none"/>${cb}
      <path d="M${cx + 70},${cy - 46} C${cx + 104},${cy - 76} ${cx + 96},${cy - 126} ${cx + 132},${cy - 150}" stroke="#16171a" stroke-width="5" fill="none"/></g>`;
}
function sideBody(front) {
  const lamp = front
    ? `<rect x="-14" y="108" width="38" height="62" rx="8" fill="url(#r-lens)" stroke="#c9ced3" stroke-width="2"/><circle cx="3" cy="139" r="19" fill="url(#r-refl2)"/>
       <path d="M-6,124 Q4,119 13,128" stroke="#fff" stroke-width="2.5" fill="none" opacity=".85"/><rect x="-14" y="176" width="34" height="14" rx="4" fill="url(#r-amber)"/>`
    : `<rect x="-14" y="108" width="40" height="62" rx="8" fill="url(#r-tail)" stroke="#3a0a0c" stroke-width="2"/><path d="M-14,128 H26 M-14,148 H26" stroke="rgba(0,0,0,.25)" stroke-width="2"/>
       <rect x="-14" y="176" width="34" height="14" rx="4" fill="url(#r-amber)"/>`;
  return `<path d="M-10,76 C70,64 220,52 322,47 L430,47 L430,340 L315.1,340 A146,146 0 0 0 24.9,340 L-10,340 Z" fill="url(#r-body)"/>
    <path d="M330,47 L430,47 L430,-10 L358,-10 Z" fill="url(#r-glass)"/><path d="M322,47 L352,-10" stroke="#121417" stroke-width="11"/>
    <rect x="326" y="43" width="104" height="5" fill="url(#r-chrome)"/>
    <path d="M-10,84 C70,72 220,60 322,55 L430,55" stroke="rgba(255,255,255,.3)" stroke-width="3" fill="none"/>
    <path d="M-10,112 C120,102 260,97 430,95 L430,126 C260,128 120,132 -10,142 Z" fill="url(#r-refl)"/>
    <path d="M-10,188 C120,184 300,182 430,180" stroke="rgba(255,255,255,.22)" stroke-width="1.6" fill="none"/>
    <path d="M-10,190.5 C120,186.5 300,184.5 430,182.5" stroke="rgba(0,0,0,.28)" stroke-width="1.4" fill="none"/>
    <path d="M24.9,340 A146,146 0 0 1 315.1,340" stroke="rgba(0,0,0,.55)" stroke-width="7" fill="none"/>
    <path d="M19.9,340 A151,151 0 0 1 320.1,340" stroke="rgba(255,255,255,.18)" stroke-width="1.5" fill="none"/>
    <path d="M-10,262 L58,262 L48,276 L-10,276 Z" fill="#141518"/><path d="M282,262 L430,262 L430,276 L292,276 Z" fill="#141518"/>
    <path d="M-10,262 H58 M282,262 H430" stroke="#d2d6db" stroke-width="1.6"/>
    <path d="M322,47 L322,326 Q322,340 310,340" stroke="rgba(0,0,0,.6)" stroke-width="2.4" fill="none"/><path d="M324.6,50 V330" stroke="rgba(255,255,255,.12)"/>
    <rect x="384" y="150" width="38" height="10" rx="5" fill="url(#r-chrome)"/><rect x="384" y="158" width="38" height="4" rx="2" fill="rgba(0,0,0,.28)"/>
    <path d="M316,322 L430,322 L430,340 L316,340 Z" fill="rgba(0,0,0,.3)"/>
    <rect x="338" y="335" width="14" height="5" rx="1" fill="#0b0d12"/>
    <path d="M-10,198 L16,198 Q34,200 36,224 L38,330 Q38,346 24,346 L-10,346 Z" fill="url(#r-body)"/>
    <path d="M-10,198 L16,198 Q34,200 36,224 L38,330 Q38,346 24,346 L-10,346 Z" fill="rgba(0,0,0,.14)"/>
    <path d="M16,198 Q34,200 36,224 L38,330" stroke="rgba(0,0,0,.6)" stroke-width="2" fill="none"/>
    <path d="M-10,260 L37,260 L37.6,280 L-10,280 Z" fill="#141518"/><path d="M-10,328 L38,328 L38,334 Q38,346 24,346 L-10,346 Z" fill="#141518"/>
    ${lamp}<rect x="50" y="225" width="18" height="8" rx="4" fill="url(#r-${front ? "amber" : "tail"})"/>`;
}
function jackArm(sy) {
  const px = 394, py = 452, sx = 345, s2 = sy + 10;
  const dx = sx - px, dy = s2 - py, L = Math.hypot(dx, dy), nx = -dy / L * 7, ny = dx / L * 7;
  return `<path d="M${f1(px + nx)},${f1(py + ny)} L${f1(sx + nx)},${f1(s2 + ny)} L${f1(sx - nx)},${f1(s2 - ny)} L${f1(px - nx)},${f1(py - ny)} Z" fill="url(#r-jack)" stroke="#7e1218"/>
    <rect x="${sx - 4}" y="${f1(sy)}" width="8" height="12" fill="#2b2e33"/>
    <rect x="${sx - 16}" y="${f1(sy - 4)}" width="32" height="8" rx="2" fill="#2f3237"/>
    <path d="M${sx - 13},${f1(sy - 4)} v-3 M${sx - 6.5},${f1(sy - 4)} v-3 M${sx},${f1(sy - 4)} v-3 M${sx + 6.5},${f1(sy - 4)} v-3 M${sx + 13},${f1(sy - 4)} v-3" stroke="#2f3237" stroke-width="2.4"/>`;
}
const JACK = `<ellipse cx="384" cy="482" rx="70" ry="5" fill="url(#r-shadow)"/>
  <path d="M424,446 L452,392" stroke="#c9ced3" stroke-width="7" stroke-linecap="round"/><path d="M446,404 L456,384" stroke="#1e2024" stroke-width="11" stroke-linecap="round"/>
  <g class="jarm"></g>
  <path d="M324,464 Q324,446 342,446 L426,446 Q438,446 440,458 L442,474 L324,474 Z" fill="url(#r-jack)"/>
  <path d="M330,452 H432" stroke="rgba(255,255,255,.25)" stroke-width="2"/>
  <rect x="324" y="466" width="118" height="8" fill="rgba(0,0,0,.22)"/>
  <rect x="380" y="436" width="28" height="18" rx="6" fill="#a81b22"/><circle cx="394" cy="445" r="4" fill="#5d1014"/>
  <circle cx="337" cy="477" r="7" fill="#17181b"/><circle cx="337" cy="477" r="2.5" fill="#a3aab2"/>
  <circle cx="426" cy="474" r="10" fill="#17181b"/><circle cx="426" cy="474" r="3.6" fill="#a3aab2"/>
  <rect x="350" y="456" width="22" height="10" rx="2" fill="rgba(255,255,255,.75)"/>`;

SCENES.wheel = async (rig, o) => {
  // list — все работы на этом колесе за один заход (например, амортизатор + диск)
  const list = o.list || [o.variant], has = k => list.includes(k);
  const v = list.length === 1 ? list[0] : "multi", pos = o.pos;
  const mir = pos === "fr" || pos === "rl", front = pos[0] === "f";
  const mx = x => mir ? 420 - x : x;
  rig.mount(`${BG(480)}<g class="scene" ${mir ? `transform="translate(420 0) scale(-1 1)"` : ""}>
    <ellipse class="cshadow" cx="${WCX}" cy="481" rx="112" ry="7" fill="url(#r-shadow)"/>
    <g class="car">
      <rect x="-20" y="330" width="460" height="230" fill="url(#r-under)"/>
      <path d="M24.9,340 A146,146 0 0 1 315.1,340 Z" fill="url(#r-liner)"/>
      <g class="hub">${hubArt(list)}</g>
      <g>${sideBody(front)}</g>
      <g class="wheel">${wheelArt("wo" + pos, has("tire") ? "old" : "ok", mir)}</g>
      <g class="wheelN" style="display:none">${has("tire") ? wheelArt("wn" + pos, "new", mir) : ""}</g>
    </g>
    <g class="jack">${JACK}</g></g>`);
  rig.plan(7 + (has("disc") || has("pads") ? 4 : 0) + 2 * has("disc") + 2 * has("pads") + 4 * has("arm") + 4 * has("strut"));
  const q = s => rig.q(s);
  const car = q(".car"), wheel = q(".wheel"), wheelN = q(".wheelN"), jack = q(".jack"), jarm = q(".jarm"), shadow = q(".cshadow");
  const cal = q(".h-cal"), disc = q(".h-disc"), pads = q(".h-pads"), arm = q(".h-arm"), strut = q(".h-strut");
  T(car); T(wheel, {cx: WCX, cy: WCY}); T(wheelN, {cx: WCX, cy: WCY});
  for (const g of [cal, disc, pads, arm, strut]) T(g, {cx: WCX, cy: WCY});
  let sy = 432;
  const setArm = () => { jarm.innerHTML = jackArm(sy); };
  setArm(); T(jack, {x: 46});
  const lift = dy => {
    rig.setLift(dy); T(car, {y: dy});
    const k = -dy / 36;
    shadow.setAttribute("opacity", f1(1 - .6 * k)); shadow.setAttribute("rx", f1(112 + 16 * k));
  };
  const ring5 = [0, 1, 2, 3, 4].map(k => { const [x, y] = P(WCX, WCY, 30, -90 + 72 * k); return {x: mx(x), y, size: 17}; });
  rig.addBolts(ring5);
  const center = [mx(WCX), WCY];

  await rig.step("Подкати домкрат", "Тащи домкрат под порог — к оранжевой метке");
  const mk = rig.marker(mx(345), 340, 478);
  SFX.jackRoll();
  await rig.drag(jack, {mode: "place", axis: "x", center: {x: 345, y: 432}, target: {x: 345, y: 432}, snap: 40, guide: [mx(392), 460, mx(350), 460]});
  mk.remove(); SFX.place(); hap("medium");

  await rig.step("Подними машину", "Качай: нажимай на домкрат");
  const seq = [398, 366, 344, 332, 320, 308];
  for (let i = 0; i < seq.length; i++) {
    await rig.tapAt(mx(380), 456, 46);
    SFX.pump(); hap(i < 3 ? "light" : "medium");
    const s0 = sy, s1 = seq[i], l0 = rig.dy, l1 = Math.min(0, s1 - 344);
    await tween(260, k => { sy = lerp(s0, s1, k); setArm(); lift(lerp(l0, l1, k)); });
    rig.say(i < 2 ? "Ещё! Упираем в порог" : i < seq.length - 1 ? "Машина поднимается…" : "Колесо в воздухе", i === seq.length - 1 ? "ok" : "");
  }

  await rig.step("Открути 5 болтов колеса", "Выбери головку 17 мм и зажми болт");
  rig.tools(true);
  await rig.bolts(ring5, "out", {center});
  rig.tools(false);

  await rig.step("Сними колесо", "Потяни колесо на себя");
  await rig.drag(wheel, {mode: "away", min: 60, onMove: t => T(wheel, {s: 1 + Math.min(.12, Math.hypot(t.x, t.y) / 500)}),
    guide: [mx(WCX), WCY + rig.dy, mx(WCX - 70), WCY + rig.dy + 100]});
  SFX.wheelOff(); hap("heavy");
  const W0 = {x: -92, y: 100, s: .5, r: 0};   // где колесо ждёт на полу
  if (has("tire")) {
    // старое колесо — в утиль
    const fx = wheel._t.x, fy = wheel._t.y; SFX.roll(); await tween(560, k => T(wheel, {x: lerp(fx, -340, k), y: lerp(fy, 150, k), r: -90 * k, s: 1.12}), E.in); wheel.style.display = "none";
  } else {
    // колесо целое — откатываем в сторону, потом вернём
    const fx = wheel._t.x, fy = wheel._t.y; SFX.roll(); await tween(520, k => T(wheel, {x: lerp(fx, -330, k), y: lerp(fy, 120, k), r: -80 * k, s: lerp(1.1, .5, k)}), E.in); wheel.style.display = "none";
  }
  const P0 = {x: -110, y: 120, s: .55, r: 0};   // где ждёт новая деталь
  if (has("disc")) rig.pin("ТОРМОЗНОЙ ДИСК", mx(WCX - 78), WCY - 58, 2);
  if (has("pads")) rig.pin("КОЛОДКИ", mx(WCX + 66), WCY + 30, 2);
  if (has("arm")) rig.pin("РЫЧАГ", mx(290), WCY + 70, 2);
  if (has("strut")) rig.pin("АМОРТИЗАТОР", mx(WCX), 186, 2);

  if (has("disc") || has("pads")) {
    const cb = [-40, 40].map(a => { const [x, y] = P(WCX, WCY, 72, a); return {x: mx(x), y, size: 17, r: 7.5, hit: 17}; });
    rig.addBolts(cb);
    await rig.step("Открути 2 болта суппорта", "Головка 17 мм");
    rig.tools(true); await rig.bolts(cb, "out", {center}); rig.tools(false);
    await rig.step("Сними суппорт", "Потяни суппорт вверх и в сторону");
    await rig.drag(cal, {mode: "away", min: 50, guide: [mx(WCX + 66), WCY + rig.dy, mx(WCX + 96), WCY + rig.dy - 90]});
    SFX.lift(); hap("medium");
    { const t0 = {...cal._t}; await tween(420, k => T(cal, {x: lerp(t0.x, 40, k), y: lerp(t0.y, -190, k), r: lerp(0, -25, k)}), E.in); }
    const [px, py] = P(WCX, WCY, 66, 0);
    if (has("pads")) {
      await rig.step("Вынь старые колодки", "Нажми на стёртую колодку");
      await rig.tapAt(mx(px), py + rig.dy, 30);
      SFX.lift(); hap("light");
      await rig.toss(pads, -320, 120, -40, 480);
      pads.innerHTML = `<path d="${PAD(true)}" fill="#3a3026" stroke="#8a9199" stroke-width="3"/>` + tag(px + 4, py - 30, 0);
      pads.style.display = "none";
    }
    if (has("disc")) {
      await rig.step("Сними старый диск", "Он ржавый и стёртый — потяни на себя");
      await rig.drag(disc, {mode: "away", min: 50, guide: [mx(WCX), WCY + rig.dy, mx(WCX - 80), WCY + rig.dy + 90]});
      SFX.lift(); hap("medium");
      await rig.toss(disc, -340, 160, -60);
      disc.innerHTML = discArt(false) + tag(WCX - 40, WCY - 74, -12);
      await rig.step("Поставь новый диск", "Перетащи его на ступицу");
      await rig.arrive(disc, {x: -420, y: 120, s: .55, r: -200}, P0, 650);
      await rig.drag(disc, {mode: "place", center: {x: WCX, y: WCY}, target: {x: WCX, y: WCY}, snap: 50,
        onMove: t => T(disc, {s: .55 + .45 * clamp(1 - (Math.hypot(t.x, t.y) - 15) / 160, 0, 1)}), guide: [mx(WCX - 110), WCY + 120 + rig.dy, mx(WCX), WCY + rig.dy]});
      T(disc, {s: 1}); disc.querySelector(".tag").remove(); SFX.place(); hap("medium");
    }
    if (has("pads")) {
      pads.style.display = "";
      await rig.step("Вставь новые колодки", "Перетащи колодки к диску");
      await rig.arrive(pads, {x: -400, y: 140, s: .9}, {x: -150, y: 110, s: 1}, 600);
      await rig.drag(pads, {mode: "place", center: {x: WCX, y: WCY}, target: {x: WCX, y: WCY}, snap: 40, guide: [mx(px - 150), py + 110 + rig.dy, mx(px), py + rig.dy]});
      pads.querySelector(".tag").remove(); SFX.place(); hap("medium");
    }
    await rig.step("Поставь суппорт на место", "Опусти суппорт на диск");
    await rig.arrive(cal, {...cal._t}, {x: 0, y: -60, r: 0}, 420);
    await rig.drag(cal, {mode: "place", center: {x: WCX, y: WCY}, target: {x: WCX, y: WCY}, snap: 30, guide: [mx(WCX + 66), WCY - 60 + rig.dy, mx(WCX + 66), WCY + rig.dy]});
    SFX.place(); hap("medium");
    await rig.step("Закрути болты суппорта", "Головка 17 мм");
    rig.tools(true); await rig.bolts(cb, "in", {center}); rig.tools(false);
    rig.hideBolts(cb);
  }

  for (const kind of ["arm", "strut"].filter(has)) {
    const isArm = kind === "arm", part = isArm ? arm : strut;
    const bl = isArm ? [{x: mx(312), y: WCY + 23, size: 19}, {x: mx(WCX + 52), y: WCY + 58, size: 19}]
                     : [{x: mx(WCX + 13), y: 296, size: 19}, {x: mx(WCX + 13), y: 316, size: 19}];
    bl.forEach(b => { b.r = 8.5; b.hit = 17; b.ang = mir ? 180 - (isArm ? 20 : 0) : (isArm ? 20 : 0); });
    rig.addBolts(bl);
    const nm = isArm ? "рычага" : "амортизатора";
    await rig.step(`Открути 2 болта ${nm}`, "Тут болты крупнее — головка 19 мм");
    rig.tools(true); await rig.bolts(bl, "out"); rig.tools(false);
    await rig.step(isArm ? "Сними рычаг" : "Сними амортизатор", "Потяни деталь вниз");
    await rig.drag(part, {mode: "away", min: 50, guide: isArm ? [mx(270), WCY + 36 + rig.dy, mx(250), WCY + 130 + rig.dy] : [mx(WCX), 250 + rig.dy, mx(WCX - 40), 340 + rig.dy]});
    SFX.lift(); hap("medium");
    await rig.toss(part, -260, 260, -30);
    part.innerHTML = isArm ? `<path d="${ARM}" fill="#24272c"/><path d="${ARM}" fill="none" stroke="rgba(255,255,255,.15)"/>` + tag(260, WCY + 60, -6) : strutArt() + tag(WCX + 42, 230, 8);
    await rig.step(isArm ? "Поставь новый рычаг" : "Поставь новый амортизатор", "Перетащи деталь на место");
    await rig.arrive(part, {x: -300, y: 180}, {x: -120, y: 130}, 600);
    await rig.drag(part, {mode: "place", center: {x: WCX, y: WCY}, target: {x: WCX, y: WCY}, snap: 40,
      guide: isArm ? [mx(150), WCY + 170 + rig.dy, mx(270), WCY + 40 + rig.dy] : [mx(WCX - 120), 390 + rig.dy, mx(WCX), 260 + rig.dy]});
    part.querySelector(".tag").remove(); SFX.place(); hap("medium");
    await rig.step(`Закрути болты ${nm}`, "Головка 19 мм");
    rig.tools(true); await rig.bolts(bl, "in"); rig.tools(false);
    rig.hideBolts(bl);
  }

  if (has("tire")) {
    await rig.step("Поставь новое колесо", "Перетащи его на ступицу");
    SFX.roll();
    await rig.arrive(wheelN, {x: -420, y: 100, s: .5, r: -320}, W0, 750);
    await rig.drag(wheelN, {mode: "place", center: {x: WCX, y: WCY}, target: {x: WCX, y: WCY}, snap: 60,
      onMove: t => T(wheelN, {s: .5 + .5 * clamp(1 - (Math.hypot(t.x, t.y) - 15) / 160, 0, 1)}),
      guide: [mx(WCX - 92), WCY + 100 + rig.dy, mx(WCX), WCY + rig.dy]});
    T(wheelN, {s: 1}); SFX.wheelOn(); hap("heavy"); rig.shake(2);
  } else {
    await rig.step("Поставь колесо обратно", "Перетащи колесо на ступицу");
    wheel.querySelectorAll(".r-bad").forEach(x => x.remove());
    wheel.style.display = "";
    SFX.roll();
    await rig.arrive(wheel, {x: -420, y: 100, s: .5, r: -320}, W0, 700);
    await rig.drag(wheel, {mode: "place", center: {x: WCX, y: WCY}, target: {x: WCX, y: WCY}, snap: 60,
      onMove: t => T(wheel, {s: .5 + .5 * clamp(1 - (Math.hypot(t.x, t.y) - 15) / 160, 0, 1)}),
      guide: [mx(WCX - 92), WCY + 100 + rig.dy, mx(WCX), WCY + rig.dy]});
    T(wheel, {s: 1}); SFX.wheelOn(); hap("heavy"); rig.shake(2);
  }

  await rig.step("Закрути 5 болтов колеса", "Совет: затягивай крест-накрест, как в сервисе");
  rig.tools(true);
  await rig.bolts(ring5, "in", {center});
  rig.tools(false);
  if (isStar(rig.order)) rig.bonus = "Затянул крест-накрест — по-взрослому";

  await rig.step("Опусти машину", "Нажми на домкрат — стравить давление");
  await rig.tapAt(mx(380), 456, 46);
  SFX.release();
  { const s0 = sy, l0 = rig.dy; await tween(950, k => { sy = lerp(s0, 344, k); setArm(); lift(lerp(l0, 0, k)); }, E.io); }
  hap("heavy");
  const W = has("tire") ? wheelN : wheel;
  await tween(280, (k, raw) => T(W, {sy: 1 - .025 * Math.sin(raw * Math.PI)}), E.lin);
  { const s0 = sy; await tween(380, k => { sy = lerp(s0, 432, k); setArm(); }); }
  SFX.jackRoll();
  await tween(450, k => T(jack, {x: 150 * k}), E.in);
  const where = o.where || "";
  if (list.length > 1) {
    const names = {tire: "шина", disc: "тормозной диск", pads: "колодки", arm: "рычаг", strut: "амортизатор"};
    return {title: `Готово: ${list.length} ${list.length < 5 ? "работы" : "работ"} за один заход`, sub: "Заменили: " + list.map(k => names[k]).join(", ")};
  }
  return {
    tire: {title: "Колесо заменено", sub: `Новая шина стоит${where ? ": " + where : ""}`},
    disc: {title: "Диск заменён", sub: "Новый тормозной диск — машина тормозит без биения"},
    pads: {title: "Колодки заменены", sub: "Новые колодки — тормоза снова хватают"},
    arm: {title: "Рычаг заменён", sub: "Новый рычаг — подвеска больше не стучит"},
    strut: {title: "Амортизатор заменён", sub: "Новый амортизатор — машина идёт мягко"}
  }[v];
};

// =====================================================================
// КРЫЛО: те же бок и колесо, крыло на 5 болтах
// =====================================================================
const FENDER = "M26,75 C100,63 220,51 322,47 L322,340 L315.1,340 A146,146 0 0 0 24.9,340 L37,340 L36,224 Q34,200 16,198 L26,198 Z";
SCENES.fender = async (rig, o) => {
  const pos = o.pos, mir = pos === "fr" || pos === "rl", front = pos[0] === "f";
  const mx = x => mir ? 420 - x : x;
  const under = `<path d="${FENDER}" fill="#1b1d21"/><path d="M60,90 C120,80 220,70 300,66 L300,120 C220,124 120,128 60,134 Z" fill="#2a2d32"/>
    <path d="M40,150 Q170,120 300,150" stroke="#ff9f32" stroke-width="2" fill="none"/><path d="M44,158 Q170,128 296,158" stroke="#0e0f11" stroke-width="5" fill="none"/>
    <rect x="30" y="100" width="34" height="70" rx="6" fill="#3a3e45"/>
    ${[90, 170, 250].map(x => `<circle cx="${x}" cy="${x === 90 ? 80 : x === 170 ? 68 : 58}" r="4" fill="#0b0c0e"/>`).join("")}`;
  rig.mount(`${BG(480)}<defs><clipPath id="r-fclip"><path d="${FENDER}"/></clipPath><clipPath id="r-nofender"><path d="M-40,-40 H460 V600 H-40 Z ${FENDER}" clip-rule="evenodd"/></clipPath></defs>
    <g ${mir ? `transform="translate(420 0) scale(-1 1)"` : ""}>
    <ellipse cx="${WCX}" cy="481" rx="112" ry="7" fill="url(#r-shadow)"/>
    <rect x="-20" y="330" width="460" height="230" fill="url(#r-under)"/>
    <path d="M24.9,340 A146,146 0 0 1 315.1,340 Z" fill="url(#r-liner)"/>
    <g>${hubArt("")}</g>
    <g clip-path="url(#r-nofender)">${sideBody(front)}</g>
    <g>${under}</g>
    <g class="fender"><g clip-path="url(#r-fclip)">${sideBody(front)}</g>${bad(FENDER)}</g>
    <g>${wheelArt("wf" + pos, "ok", mir)}</g></g>`);
  rig.plan(o.removed ? 2 : 4);
  const fender = rig.q(".fender");
  T(fender, {cx: 170, cy: 200});
  const bl = [[72, 82], [168, 70], [262, 60], [48, 300], [304, 300]].map(([x, y]) => ({x: mx(x), y, size: 10, r: 7.5, hit: 17}));
  if (o.removed) {
    T(fender, {x: -380, y: 120, r: -12}); fender.style.opacity = 0;
    fender.querySelector(".r-bad").remove();
    fender.insertAdjacentHTML("beforeend", tag(170, 160, -4));
  } else {
  rig.addBolts(bl);
  await rig.step("Открути 5 болтов крыла", "Головка 10 мм · зажми болт и держи");
  rig.tools(true); await rig.bolts(bl, "out", {center: [mx(170), 190]}); rig.tools(false);
  await rig.step("Сними крыло", "Потяни крыло на себя");
  await rig.drag(fender, {mode: "away", min: 60, onMove: t => T(fender, {s: 1 + Math.min(.08, Math.hypot(t.x, t.y) / 700)}), guide: [mx(170), 160, mx(100), 260]});
  SFX.lift(); hap("medium");
  await rig.toss(fender, -380, 120, -12);
  fender.querySelector(".r-bad").remove();
  fender.insertAdjacentHTML("beforeend", tag(170, 160, -4));
  }
  fender.style.opacity = "";
  await rig.step("Поставь новое крыло", o.removed ? "Крыла нет — подтащи новое на место" : "Подтащи его на место");
  const fParent = fender.parentNode, fNext = fender.nextSibling;
  fParent.appendChild(fender);
  await rig.arrive(fender, {x: -380, y: 140, s: .9, r: -10}, {x: -60, y: 70, s: .95, r: -3}, 650);
  await rig.drag(fender, {mode: "place", center: {x: 170, y: 200}, target: {x: 170, y: 200}, snap: 40, guide: [mx(60), 150, mx(120), 80]});
  T(fender, {s: 1, r: 0}); fender.querySelector(".tag").remove(); SFX.place(); hap("medium");
  fParent.insertBefore(fender, fNext);
  if (o.removed) rig.addBolts(bl);
  await rig.step("Закрути 5 болтов", "Головка 10 мм");
  rig.tools(true); await rig.bolts(bl, "in", {center: [mx(170), 190]}); rig.tools(false);
  return {title: o.removed ? "Крыло установлено" : "Крыло заменено", sub: "Новое крыло в цвет кузова — без шпаклёвки и перекраса"};
};

// =====================================================================
// ДВЕРЬ: открыть → разъём → 4 болта петель → снять → новая → болты → разъём → закрыть
// =====================================================================
const DOOR_SKIN = "M66,150 L338,150 L338,458 Q338,468 328,468 L74,468 Q66,468 66,460 Z";
function doorOuter(fresh) {
  return `<path d="${DOOR_SKIN}" fill="url(#r-body)"/>
    <path d="M66,150 L66,40 Q66,30 76,30 L288,30 L336,148 Z" fill="#131518"/>
    <path d="M76,40 L282,40 L320,140 L76,140 Z" fill="url(#r-glass)"/>
    <path d="M118,40 L168,40 L128,140 L78,140 Z" fill="rgba(255,255,255,.07)"/>
    <rect x="66" y="144" width="272" height="7" fill="url(#r-chrome)"/>
    <path d="M66,160 H338 V198 H66 Z" fill="url(#r-refl)"/>
    <path d="M66,214 H338" stroke="rgba(255,255,255,.22)" stroke-width="1.5"/><path d="M66,216.5 H338" stroke="rgba(0,0,0,.22)" stroke-width="1.3"/>
    <rect x="66" y="300" width="272" height="14" fill="#141518"/><rect x="66" y="300" width="272" height="1.6" fill="#d2d6db"/>
    <rect x="94" y="178" width="46" height="11" rx="5.5" fill="url(#r-chrome)"/><rect x="96" y="187" width="42" height="4" rx="2" fill="rgba(0,0,0,.3)"/>
    <circle cx="149" cy="183.5" r="4.2" fill="url(#r-chrome)" stroke="rgba(0,0,0,.25)"/>
    <path d="M300,124 L326,146 L300,150 Z" fill="#131518"/>
    <path d="M302,118 Q334,106 358,116 L358,146 Q332,154 306,148 Z" fill="url(#r-body)"/><path d="M308,122 Q334,112 354,120" stroke="rgba(255,255,255,.3)" stroke-width="2" fill="none"/>
    <path d="M66,448 H338 V458 Q338,468 328,468 H74 Q66,468 66,460 Z" fill="rgba(0,0,0,.18)"/>
    ${fresh ? `<g class="shine" opacity="0"><path d="M0,150 L44,150 L4,468 L-40,468 Z" fill="rgba(255,255,255,.55)"/></g>`
      : `<path d="M150,386 q20,-7 40,0 t40,0 t40,0" stroke="rgba(255,255,255,.2)" stroke-width="3" fill="none"/><path d="M160,402 q18,6 36,0 t36,0 t36,0" stroke="rgba(0,0,0,.2)" stroke-width="3" fill="none"/>
         <path class="r-bad" d="${DOOR_SKIN}" fill="none" stroke="#ef3340" stroke-width="3.5"/>`}`;
}
function doorInner() {
  return `<path d="M82,150 L354,150 L354,460 Q354,468 346,468 L92,468 Q82,468 82,458 Z" fill="#26292e"/>
    <path d="M354,150 L354,40 Q354,30 344,30 L132,30 L84,148 Z" fill="#131518"/>
    <path d="M344,40 L138,40 L100,140 L344,140 Z" fill="url(#r-glass)" opacity=".85"/>
    <rect x="82" y="144" width="272" height="9" fill="#1b1d21"/>
    <rect x="150" y="248" width="190" height="22" rx="10" fill="#363940"/><rect x="150" y="248" width="190" height="5" rx="2.5" fill="rgba(255,255,255,.08)"/>
    <rect x="290" y="208" width="46" height="22" rx="6" fill="#1b1d21"/><rect x="296" y="214" width="34" height="10" rx="5" fill="url(#r-chrome)"/>
    <rect x="198" y="252" width="28" height="12" rx="3" fill="#0f1012"/>
    <rect x="160" y="384" width="180" height="40" rx="8" fill="#1c1e22"/>
    <circle cx="124" cy="404" r="27" fill="#18191d" stroke="#30333a" stroke-width="2"/><circle cx="124" cy="404" r="20" fill="none" stroke="#2a2d33" stroke-width="7" stroke-dasharray="1.5 3"/>
    <rect x="346" y="150" width="8" height="318" fill="url(#r-body)"/><rect x="82" y="460" width="272" height="8" fill="url(#r-body)"/>
    <path d="M90,156 H346 V460 H90 Z" fill="none" stroke="#0e0f11" stroke-width="3"/>`;
}
const doorLayer = (cls, fresh) => `<div class="door3d ${cls}"><div class="face"><svg viewBox="60 24 300 452">${doorOuter(fresh)}</svg></div><div class="face inner"><svg viewBox="60 24 300 452">${doorInner()}</svg></div></div>`;
function doorBase(mir) {
  const hinge = y => `<rect x="308" y="${y - 30}" width="28" height="60" rx="5" fill="#3b3f45" stroke="#15171b"/><rect x="312" y="${y - 26}" width="4" height="52" rx="2" fill="rgba(255,255,255,.14)"/><rect x="334" y="${y - 14}" width="8" height="28" rx="3" fill="url(#r-steelH)"/>`;
  return `${BG(500)}<rect x="-20" y="490" width="460" height="90" fill="url(#r-under)"/>
  <rect x="-10" y="-10" width="440" height="34" fill="url(#r-body)"/><rect x="-10" y="20" width="440" height="5" fill="#111316"/>
  <path d="M-10,24 L58,24 L58,470 L-10,470 Z" fill="url(#r-body)"/>
  <path d="M-10,32 L46,32 L46,142 L-10,142 Z" fill="url(#r-glass)"/><rect x="-10" y="142" width="58" height="6" fill="url(#r-chrome)"/>
  <path d="M-10,160 H58 V198 H-10 Z" fill="url(#r-refl)"/>
  <rect x="-10" y="300" width="68" height="14" fill="#141518"/><rect x="-10" y="300" width="68" height="1.6" fill="#d2d6db"/>
  <rect x="50" y="24" width="18" height="126" fill="#121417"/><rect x="56" y="150" width="12" height="320" fill="rgba(0,0,0,.45)"/>
  <circle cx="452" cy="540" r="118" fill="#0e0f12"/><circle cx="452" cy="540" r="104" fill="url(#r-tire)"/><circle cx="452" cy="540" r="66" fill="url(#r-lip)"/>
  <path d="M336,146 L430,138 L430,424 A118,118 0 0 0 357,470 L338,470 L338,150 Z" fill="url(#r-body)"/>
  <path d="M430,424 A118,118 0 0 0 357,470" stroke="rgba(0,0,0,.55)" stroke-width="6" fill="none"/>
  <path d="M338,160 H430 V198 H338 Z" fill="url(#r-refl)"/>
  <rect x="338" y="300" width="92" height="14" fill="#141518"/><rect x="338" y="300" width="92" height="1.6" fill="#d2d6db"/>
  <rect x="396" y="246" width="16" height="7" rx="3.5" fill="url(#r-amber)"/>
  <path d="M300,-10 L430,-10 L430,138 L336,146 Z" fill="url(#r-glass)"/><path d="M298,20 L338,150" stroke="#121417" stroke-width="12"/>
  <rect x="-10" y="470" width="440" height="26" fill="url(#r-rubber)"/><rect x="-10" y="470" width="440" height="2" fill="rgba(255,255,255,.15)"/>
  <path d="M70,150 L70,34 L288,34 L330,146 L336,150 L336,466 L70,466 Z" fill="#17191d"/>
  <path d="M92,44 L282,44 L316,138 L92,138 Z" fill="#9aa4b0" opacity=".75"/><path d="M92,44 L282,44 L316,138 L92,138 Z" fill="none" stroke="#24272c" stroke-width="6"/>
  <path d="M236,150 L330,146 L334,150 L334,262 Q302,268 270,252 L236,214 Z" fill="#24272c"/><path d="M236,150 L330,146" stroke="rgba(255,255,255,.1)" stroke-width="3"/>
  <circle cx="298" cy="190" r="14" fill="#101114" stroke="#c9ced3" stroke-width="2.5"/><path d="M286,185 H310 M285,190 H311 M286,195 H310" stroke="#3a3e44" stroke-width="2"/>
  <path d="M84,336 L84,156 Q84,124 112,120 L150,120 Q178,124 176,156 L170,336 Z" fill="#30333a"/>
  <path d="M106,136 L104,330 M128,132 L128,332 M150,136 L150,330" stroke="rgba(255,255,255,.06)" stroke-width="2"/>
  <rect x="98" y="72" width="66" height="44" rx="15" fill="#30333a"/><rect x="114" y="112" width="4" height="12" fill="#8b9199"/><rect x="144" y="112" width="4" height="12" fill="#8b9199"/>
  <path d="M146,354 Q148,318 186,314 L292,318 Q318,322 316,348 L312,374 Q306,386 280,386 L168,386 Q148,382 146,364 Z" fill="#33363d"/>
  <path d="M196,320 L192,382 M236,320 L234,384 M276,322 L276,384" stroke="rgba(255,255,255,.06)" stroke-width="2"/>
  <rect x="164" y="386" width="138" height="20" rx="4" fill="#16181b"/><rect x="164" y="404" width="138" height="3" fill="#8b9199"/><rect x="178" y="372" width="30" height="7" rx="3.5" fill="#0d0e10"/>
  <rect x="70" y="406" width="266" height="42" fill="#1b1d21"/>
  <rect x="70" y="448" width="266" height="18" fill="url(#r-chrome)"/><text x="203" y="461" text-anchor="middle" font-size="9.5" font-weight="800" letter-spacing="5" fill="rgba(0,0,0,.35)" ${mir ? `transform="translate(406 0) scale(-1 1)"` : ""}>ПЕРЕКУП</text>
  <rect x="66" y="34" width="14" height="432" fill="url(#r-bodyH)"/>
  <rect x="70" y="296" width="12" height="24" rx="2" fill="#5b6168"/><path d="M84,300 h-7 a5,5 0 0 0 0,12 h7" stroke="#dfe3e7" stroke-width="3.5" fill="none"/>
  <path d="M302,150 L336,150 L336,466 L302,466 Z" fill="url(#r-bodyH)"/>
  ${hinge(216)}${hinge(388)}
  <rect x="312" y="292" width="14" height="22" rx="3" fill="#6b7078"/>
  <path d="M70,150 L70,34 L288,34 L330,146 L336,150 L336,466 L70,466 Z" fill="none" stroke="#0d0e10" stroke-width="5"/>
  <g class="plug"><rect x="322" y="290" width="18" height="26" rx="4" fill="#3a3e45"/><rect x="326" y="285" width="10" height="6" rx="2" fill="#7a8088"/>
    <path d="M340,294 h12 v20 h-12 z" fill="#141518"/><path d="M343,294 v20 M347,294 v20" stroke="#2b2e33" stroke-width="1.5"/>
    <path d="M352,300 C362,300 366,310 376,314 M352,306 C360,308 362,318 372,322" stroke="#ff9f32" stroke-width="2" fill="none"/></g>`;
}
const DOOR_CSS = `<style>.door3d{position:absolute;left:14.2857%;top:4.2857%;width:71.4286%;height:80.7143%;transform-origin:92.667% 50%;transform-style:preserve-3d;-webkit-transform-style:preserve-3d;will-change:transform}
.door3d .face{position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden}.door3d .face svg{width:100%;height:100%;display:block;overflow:visible}
.door3d .inner{transform:rotateY(180deg)}</style>`;

SCENES.door = async (rig, o) => {
  // правые двери — машина смотрит вправо, левые — зеркально
  const mir = o.pos[1] === "l";
  const mx = x => mir ? 420 - x : x;
  rig.mount(doorBase(mir), {layers: DOOR_CSS + doorLayer("d1", false) + doorLayer("d2", true), mirror: mir});
  rig.plan(o.removed ? 4 : 8);
  const d1 = rig.q(".d1"), d2 = rig.q(".d2"), plug = rig.q(".plug");
  const D1 = {x: 0, y: 0, a: 0, o: 1}, D2 = {x: 0, y: 120, a: 100, o: 0};
  const ap = (el, D) => { const k = rig.ui.stage.clientWidth / 420; el.style.transform = `translate(${f1(D.x * k)}px,${f1(D.y * k)}px) rotateY(${f1(D.a)}deg)`; el.style.opacity = D.o; };
  ap(d1, D1); ap(d2, D2); d2.style.pointerEvents = "none";
  rig.onResize = () => { ap(d1, D1); ap(d2, D2); };
  T(plug, {cx: 331, cy: 303}); plug.setAttribute("opacity", 0);
  const hinge = [[323, 201], [323, 231], [323, 373], [323, 403]].map(([x, y]) => ({x: mx(x), y, size: 13, ang: mir ? 0 : 180, r: 8, hit: 15}));

  if (o.removed) {
    // двери нет — только пустой проём и висящий разъём
    d1.style.display = "none";
    T(plug, {x: 10, y: 16, r: 32}); plug.setAttribute("opacity", 1);
  } else {
  await rig.step("Открой дверь", "Нажми на ручку двери");
  await rig.tapAt(mx(117), 184, 34);
  SFX.doorOpen(); hap("light");
  await tween(850, k => { D1.a = 100 * k; ap(d1, D1); plug.setAttribute("opacity", f1(clamp(k * 2 - .6, 0, 1))); }, E.out);
  rig.addBolts(hinge);

  await rig.step("Отключи разъём проводки", "Нажми на разъём на стойке");
  await rig.tapAt(mx(331), 303, 28);
  SFX.connector(); hap("light");
  await tween(340, k => T(plug, {x: 10 * k, y: 16 * k, r: 32 * k}), E.back);

  await rig.step("Открути 4 болта петель", "Головка 13 мм — выбери её в лотке");
  rig.tools(true);
  await rig.bolts(hinge, "out");
  rig.tools(false);

  await rig.step("Сними дверь", "Дверь висит на руках — потяни её вниз с петель");
  SFX.doorLift(); hap("medium");
  await tween(220, k => { D1.y = 7 * k; ap(d1, D1); });
  await rig.dragHTML(d1, D1, () => ap(d1, D1), {mode: "away", axis: "y", min: 55, guide: [mx(368), 250, mx(368), 330]});
  { const y0 = D1.y; await tween(520, k => { D1.y = lerp(y0, y0 + 260, k); D1.o = 1 - k; ap(d1, D1); plug.setAttribute("opacity", f1(1 - k)); }, E.in); d1.style.display = "none"; }
  SFX.place(); hap("heavy");
  }

  await rig.step(o.removed ? "Повесь новую дверь" : "Поставь новую дверь", o.removed ? "Двери нет — подведи новую к петлям" : "Подведи её к петлям");
  d2.style.pointerEvents = "";
  await tween(700, k => { D2.y = lerp(320, 70, k); D2.o = Math.min(1, k * 2); ap(d2, D2); });
  await rig.dragHTML(d2, D2, () => ap(d2, D2), {mode: "place", axis: "y", target: {x: 0, y: 0}, snap: 26, guide: [mx(370), 330, mx(370), 262]});
  SFX.doorLift(); hap("heavy"); rig.shake(2);
  plug.setAttribute("opacity", 1);
  if (o.removed) rig.addBolts(hinge);

  await rig.step("Закрути 4 болта", "Головка 13 мм");
  rig.tools(true);
  await rig.bolts(hinge, "in");
  rig.tools(false);

  await rig.step("Подключи разъём", "Нажми на разъём — до щелчка");
  await rig.tapAt(mx(338), 318, 28);
  await tween(260, k => T(plug, {x: 10 * (1 - k), y: 16 * (1 - k), r: 32 * (1 - k)}));
  SFX.connector(); hap("light");

  await rig.step("Закрой дверь", "Нажми на дверь");
  await rig.tapAt(mx(374), 262, 36);
  rig.hideBolts(hinge);
  await tween(380, k => { D2.a = 100 * (1 - k); ap(d2, D2); plug.setAttribute("opacity", f1(1 - k)); }, E.in);
  SFX.doorClose(); hap("heavy"); rig.shake(4);
  const sh = d2.querySelector(".shine");
  await tween(700, k => { sh.setAttribute("opacity", f1(Math.sin(k * Math.PI))); sh.setAttribute("transform", `translate(${f1(60 + 300 * k)} 0)`); }, E.io);
  return {title: o.removed ? "Дверь установлена" : "Дверь заменена", sub: "Новая дверь в цвет кузова — толщиномер покажет заводскую краску"};
};

// =====================================================================
// ПОРОГ: под закрытой дверью, 5 болтов на 8
// =====================================================================
SCENES.sill = async (rig, o) => {
  const mir = o.side === "l";
  const mx = x => mir ? 420 - x : x;
  const rust = [[40, 484, 16, 7], [120, 490, 22, 6], [210, 480, 14, 6], [300, 488, 20, 7], [372, 482, 12, 5]]
    .map(([x, y, rx, ry]) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="#8a4a1c" opacity=".85"/><ellipse cx="${x + 3}" cy="${y + 1}" rx="${rx * .5}" ry="${ry * .5}" fill="#5c2c0e"/>`).join("");
  const sill = fresh => `<rect x="-10" y="470" width="440" height="26" fill="url(#r-body)"/><rect x="-10" y="470" width="440" height="2" fill="rgba(255,255,255,.25)"/>
    <rect x="-10" y="488" width="440" height="8" fill="rgba(0,0,0,.35)"/>${fresh ? tag(210, 483, 0) : rust + bad("M-6,470 H426 V496 H-6 Z")}`;
  rig.mount(doorBase(mir).replace(`<rect x="-10" y="470" width="440" height="26" fill="url(#r-rubber)"/><rect x="-10" y="470" width="440" height="2" fill="rgba(255,255,255,.15)"/>`, "") +
    `<rect x="-10" y="470" width="440" height="30" fill="#141518"/><path d="M-10,474 H430" stroke="#2a2d33" stroke-width="3"/>
     <g class="sill">${sill(false)}</g>`, {layers: DOOR_CSS + doorLayer("d1", true), mirror: mir});
  rig.plan(4);
  rig.q(".plug").setAttribute("opacity", 0);
  const el = rig.q(".sill");
  T(el);
  const bl = [30, 112, 210, 308, 390].map(x => ({x: mx(x), y: 483, size: 8, r: 7, hit: 17, ang: -90}));
  rig.addBolts(bl);
  rig.pin("ПОРОГ", mx(210), 452, 1);
  await rig.step("Открути 5 болтов порога", "Маленькие болты — головка 8 мм");
  rig.tools(true); await rig.bolts(bl, "out"); rig.tools(false);
  await rig.step("Сними ржавый порог", "Потяни порог вниз");
  await rig.drag(el, {mode: "away", axis: "y", min: 30, guide: [mx(210), 482, mx(210), 540]});
  SFX.lift(); hap("medium");
  await rig.toss(el, 0, 140, 0, 420);
  el.innerHTML = sill(true);
  await rig.step("Поставь новый порог", "Подними его на место");
  await rig.arrive(el, {x: 0, y: 140}, {x: 0, y: 46}, 520);
  await rig.drag(el, {mode: "place", axis: "y", center: {x: 0, y: 0}, target: {x: 0, y: 0}, snap: 18, guide: [mx(210), 540, mx(210), 486]});
  el.querySelector(".tag").remove(); SFX.place(); hap("medium");
  await rig.step("Закрути 5 болтов", "Головка 8 мм");
  rig.tools(true); await rig.bolts(bl, "in"); rig.tools(false);
  return {title: "Порог заменён", sub: "Новый порог без ржавчины, закрыт антикором"};
};

// =====================================================================
// ПЕРЕД МАШИНЫ: капот, мотор, фары, бампер
// =====================================================================
function rrTrap(a, b, y0, c, d, y1, r) {
  const Q = [[a, y0], [b, y0], [d, y1], [c, y1]];
  const toward = (p, q, dist) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]); return [p[0] + (q[0] - p[0]) * dist / L, p[1] + (q[1] - p[1]) * dist / L]; };
  let s = "";
  for (let i = 0; i < 4; i++) {
    const p = Q[i], a1 = toward(p, Q[(i + 3) % 4], r), a2 = toward(p, Q[(i + 1) % 4], r);
    s += `${i ? "L" : "M"}${f1(a1[0])},${f1(a1[1])} Q${f1(p[0])},${f1(p[1])} ${f1(a2[0])},${f1(a2[1])} `;
  }
  return s + "Z";
}
const CYL = [166, 200, 234, 268, 302, 336];
const COVER = rrTrap(164, 256, 140, 156, 264, 352, 14);
const HEAD = rrTrap(157, 263, 133, 149, 271, 359, 12);
const GASKET = rrTrap(161, 259, 137, 153, 267, 355, 13);
const xl = y => 161 - 8 * (y - 137) / 218, xr = y => 259 + 8 * (y - 137) / 218;
const OIL_PTS = [
  ...Array.from({length: 22}, (_, i) => { const y = 145 + i * 9.5; return [xl(y), y]; }),
  ...Array.from({length: 22}, (_, i) => { const y = 145 + i * 9.5; return [xr(y), y]; }),
  ...Array.from({length: 9}, (_, i) => [172 + i * 9.5, 137]),
  ...Array.from({length: 10}, (_, i) => [166 + i * 9.5, 355]),
  [146, 300], [140, 318], [132, 306], [276, 250], [280, 272]
];
const ENGINE_DEFS = `
  <linearGradient id="r-bay" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#121316"/><stop offset="1" stop-color="#2b2e34"/></linearGradient>
  <linearGradient id="r-cover" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8f969e"/><stop offset=".3" stop-color="#e3e6e9"/><stop offset=".55" stop-color="#c6cbd0"/><stop offset="1" stop-color="#7d848c"/></linearGradient>
  <linearGradient id="r-head" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8a9198"/><stop offset=".4" stop-color="#c3c8cd"/><stop offset="1" stop-color="#7c838a"/></linearGradient>
  <linearGradient id="r-coil" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3e45"/><stop offset="1" stop-color="#131417"/></linearGradient>
  <linearGradient id="r-pad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f4349"/><stop offset="1" stop-color="#2a2d32"/></linearGradient>
  <radialGradient id="r-boost" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#3a3d44"/><stop offset="1" stop-color="#0f1012"/></radialGradient>
  <radialGradient id="r-oil" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#3b2a12"/><stop offset="1" stop-color="#120c04"/></radialGradient>
  <mask id="r-oilmask" maskUnits="userSpaceOnUse" x="-20" y="-20" width="460" height="600"><rect x="-20" y="-20" width="460" height="600" fill="#fff"/><g class="oilholes"></g></mask>`;
function coilsArt() {
  return `<rect x="199" y="152" width="22" height="196" rx="8" fill="rgba(0,0,0,.35)" transform="translate(3 6)"/>
    <rect x="199" y="152" width="22" height="196" rx="8" fill="#1d1f23"/>
    ${CYL.map(y => `<rect x="190" y="${y - 9}" width="40" height="18" rx="5" fill="url(#r-coil)" stroke="#0b0c0e"/><rect x="226" y="${y - 4}" width="8" height="8" rx="2" fill="#7a8088"/><path d="M196,${y - 4} h26 M196,${y} h26 M196,${y + 4} h26" stroke="rgba(255,255,255,.07)"/>`).join("")}
    <path d="M236,152 L236,348" stroke="#0e0f11" stroke-width="5" stroke-linecap="round"/>`;
}
const HL = side => side === "l" ? [252, 386] : [34, 168];   // левая фара машины — справа на экране
function headlightArt(a, b, rear, broken) {
  if (rear) return `<rect x="${a}" y="424" width="${b - a}" height="36" rx="6" fill="url(#r-tail)"/><path d="M${a},442 H${b}" stroke="rgba(0,0,0,.25)" stroke-width="2"/>`;
  return `<rect x="${a}" y="424" width="${b - a}" height="36" rx="6" fill="url(#r-lens)" opacity=".92"/>
    <circle cx="${a + 32}" cy="442" r="15" fill="url(#r-refl2)"/><circle cx="${b - 32}" cy="442" r="15" fill="url(#r-refl2)"/>
    <path d="M${a + 24},434 q6,-5 13,0 M${b - 40},434 q6,-5 13,0" stroke="#fff" stroke-width="2" fill="none"/>
    ${broken ? `<path d="M${a + 40},426 L${a + 56},442 L${a + 48},458 M${a + 56},442 L${a + 78},436 L${a + 96},452 M${a + 78},436 L${a + 84},424" stroke="#fff" stroke-width="1.6" fill="none" opacity=".9"/>${bad(`M${a - 3},421 H${b + 3} V463 H${a - 3} Z`)}` : ""}`;
}
function bumperArt(rear, fresh, broken) {
  return `<path d="M18,464 H402 L404,480 H16 Z" fill="url(#r-body)"/>
    <rect x="14" y="478" width="392" height="38" rx="6" fill="#141518"/>
    <rect x="166" y="486" width="88" height="22" rx="3" fill="#fff" stroke="#111" stroke-width="1.5"/><text x="210" y="502" text-anchor="middle" font-size="12" font-weight="800" fill="#111">П 777 ЕР</text>
    <circle cx="58" cy="497" r="8" fill="url(#${rear ? "r-tail" : "r-lens"})"/><circle cx="362" cy="497" r="8" fill="url(#${rear ? "r-tail" : "r-lens"})"/>
    <path d="M18,516 H402 L398,530 H22 Z" fill="#0e0f11"/>
    ${broken ? `<path d="M80,470 L110,478 L96,492 M300,474 L326,470" stroke="rgba(255,255,255,.5)" stroke-width="1.5" fill="none"/>${bad("M14,462 H406 V532 H14 Z")}` : ""}${fresh ? tag(120, 471, -3) : ""}`;
}
function engineBase(o) {
  const rear = !!o.rear;
  const has = k => (o.variant === "multi" ? o.list : [o.variant]).includes(k);
  const runners = CYL.map(y => `<path d="M118,${y + 3} C134,${y - 6} 146,${y - 4} 162,${y}" stroke="#2b2e33" stroke-width="16" stroke-linecap="round" fill="none"/><path d="M120,${y - 1} C134,${y - 10} 146,${y - 8} 160,${y - 5}" stroke="rgba(255,255,255,.1)" stroke-width="2.5" fill="none"/>`).join("");
  const lobes = [192, 228].map(x => CYL.map(y => `<ellipse cx="${x}" cy="${y - 8}" rx="9" ry="4.5" fill="url(#r-steelH)"/><ellipse cx="${x}" cy="${y + 8}" rx="9" ry="4.5" fill="url(#r-steelH)"/>`).join("")).join("");
  const caps = [192, 228].map(x => [150, 183, 217, 251, 285, 319].map(y => `<rect x="${x - 12}" y="${y - 5}" width="24" height="10" rx="2" fill="url(#r-alu)"/><circle cx="${x - 8}" cy="${y}" r="1.8" fill="#5d646c"/><circle cx="${x + 8}" cy="${y}" r="1.8" fill="#5d646c"/>`).join("")).join("");
  const blob = (x, y, rx, ry, r = 0) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${r} ${x} ${y})" fill="url(#r-oil)" fill-opacity=".93"/><ellipse cx="${x - rx * .3}" cy="${y - ry * .35}" rx="${f1(rx * .35)}" ry="${f1(ry * .25)}" transform="rotate(${r} ${x} ${y})" fill="rgba(255,255,255,.22)"/>`;
  const oil = !has("valve") ? "" : [
    ...[150, 182, 214, 246, 280, 312, 344].map((y, i) => blob(f1(xl(y)), y, 8 + (i % 3) * 3, 5 + (i % 2) * 2, 85)),
    ...[160, 196, 232, 262, 296, 330].map((y, i) => blob(f1(xr(y)), y, 7 + (i % 3) * 3, 4 + (i % 2) * 2, 95)),
    ...[178, 206, 236].map(x => blob(x, 137, 9, 4)), ...[176, 210, 244].map(x => blob(x, 355, 10, 4.5)),
    blob(140, 310, 16, 8, 10), blob(278, 262, 9, 14), `<path d="M152,290 C148,302 150,312 144,322" stroke="#1c1307" stroke-width="5" stroke-linecap="round" fill="none"/>`
  ].join("");
  const v = o.variant;
  return `${BG(534)}<rect x="-20" y="520" width="460" height="70" fill="url(#r-under)"/>
  <path d="M30,-10 L390,-10 L366,74 L54,74 Z" fill="url(#r-glass)"/><path d="M80,-10 L130,-10 L96,74 L60,74 Z" fill="rgba(255,255,255,.06)"/>
  <path d="M30,-10 L54,74 M390,-10 L366,74" stroke="#121417" stroke-width="12"/>
  ${rear ? "" : `<path d="M120,68 L226,38 M252,68 L358,42" stroke="#0d0e10" stroke-width="4" stroke-linecap="round"/>`}
  <path d="M50,72 H370 L372,98 H48 Z" fill="#15171a"/>
  ${Array.from({length: 26}, (_, i) => `<path d="M${66 + i * 11.5},78 v14" stroke="#25282c" stroke-width="4"/>`).join("")}
  <path d="M-10,96 L48,96 L28,416 L-10,416 Z" fill="url(#r-bodyH)"/><path d="M430,96 L372,96 L392,416 L430,416 Z" fill="url(#r-bodyH)"/>
  <path d="M48,96 L28,416" stroke="rgba(255,255,255,.25)" stroke-width="2"/><path d="M372,96 L392,416" stroke="rgba(255,255,255,.25)" stroke-width="2"/>
  <path d="M50,98 H370 L392,416 H28 Z" fill="url(#r-bay)"/>
  <path d="M50,98 L28,416 L50,416 L68,104 Z" fill="rgba(0,0,0,.28)"/><path d="M370,98 L392,416 L370,416 L352,104 Z" fill="rgba(0,0,0,.28)"/>
  <path d="M52,98 H368 L370,128 H50 Z" fill="#1d1f23"/><path d="M60,114 C120,108 300,122 360,112" stroke="#0b0c0e" stroke-width="7" fill="none" stroke-linecap="round"/>
  <circle cx="100" cy="146" r="30" fill="url(#r-boost)" stroke="#2c2f35" stroke-width="2"/><circle cx="100" cy="146" r="20" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="4"/>
  <rect x="118" y="148" width="36" height="14" rx="3" fill="url(#r-alu)"/><rect x="122" y="124" width="28" height="22" rx="4" fill="rgba(232,210,140,.85)" stroke="rgba(0,0,0,.3)"/><circle cx="136" cy="124" r="6" fill="#141518"/>
  <ellipse cx="74" cy="190" rx="26" ry="18" fill="url(#r-bodyH)"/><circle cx="74" cy="190" r="9" fill="#18191c"/>
  <ellipse cx="346" cy="190" rx="26" ry="18" fill="url(#r-bodyH)"/><circle cx="346" cy="190" r="9" fill="#18191c"/>
  ${[[74, 190], [346, 190]].map(([x, y]) => [0, 120, 240].map(a => { const [px, py] = P(x, y, 15, a - 90); return `<polygon points="${pts(Array.from({length: 6}, (_, i) => P(px, py, 3.6, i * 60)))}" fill="#c4c9ce"/>`; }).join("")).join("")}
  <rect x="46" y="236" width="52" height="100" rx="10" fill="#1b1c20"/><path d="M46,266 H98" stroke="#2b2e34" stroke-width="2"/>
  ${[248, 290, 322].map(y => `<rect x="43" y="${y}" width="7" height="12" rx="2" fill="#c4c9ce"/>`).join("")}
  <rect x="58" y="244" width="28" height="13" rx="2" fill="#e8ebee" opacity=".85"/>
  <path d="M86,336 C92,358 104,364 112,368" stroke="#111214" stroke-width="16" fill="none" stroke-linecap="round"/>
  <rect x="102" y="150" width="22" height="196" rx="10" fill="#26292e"/>${runners}
  <circle cx="113" cy="362" r="13" fill="url(#r-alu)"/><circle cx="113" cy="362" r="7" fill="#15171a"/>
  <path d="M266,150 L300,156 L306,342 L270,348 Z" fill="url(#r-alu)"/>${[180, 210, 240, 270, 300, 330].map(y => `<path d="M270,${y} L304,${y + 2}" stroke="rgba(0,0,0,.13)" stroke-width="2"/>`).join("")}
  <rect x="300" y="214" width="56" height="80" rx="10" fill="rgba(234,239,243,.92)" stroke="rgba(0,0,0,.25)"/><rect x="302" y="252" width="52" height="40" rx="8" fill="rgba(70,200,150,.55)"/>
  <circle cx="328" cy="216" r="8" fill="#16171a"/><circle cx="328" cy="216" r="4" fill="#f5c518"/>
  <rect x="316" y="302" width="48" height="52" rx="8" fill="rgba(230,236,240,.9)" stroke="rgba(0,0,0,.22)"/><rect x="318" y="326" width="44" height="26" rx="6" fill="rgba(60,140,240,.5)"/><circle cx="340" cy="303" r="7" fill="#2b6bff"/>
  <g class="head"><path d="${HEAD}" fill="url(#r-head)" stroke="#5f666e"/>
    <path d="${rrTrap(166, 254, 144, 159, 261, 350, 10)}" fill="rgba(150,98,20,.18)"/>
    <rect x="187" y="146" width="10" height="202" rx="4" fill="url(#r-steelH)"/><rect x="223" y="146" width="10" height="202" rx="4" fill="url(#r-steelH)"/>
    ${lobes}${caps}
    <circle cx="192" cy="352" r="13" fill="#2a2c30" stroke="#16171a" stroke-width="3" stroke-dasharray="2 2"/><circle cx="228" cy="352" r="13" fill="#2a2c30" stroke="#16171a" stroke-width="3" stroke-dasharray="2 2"/>
    <path d="M179,352 A13,13 0 0 0 205,352 M215,352 A13,13 0 0 0 241,352 M192,365 H228" stroke="#0e0f11" stroke-width="4" fill="none" stroke-dasharray="3 2"/></g>
  <g class="gasketOld"><path d="${GASKET}" fill="none" stroke="${has("valve") ? "#3d1c12" : "#26292e"}" stroke-width="7" stroke-linejoin="round"/>
    ${has("valve") ? `<path d="${GASKET}" fill="none" stroke="#b8bdc2" stroke-width="8" stroke-dasharray="1.5 37 2.5 53 1.5 71"/>` : ""}</g>
  <g class="oil" mask="url(#r-oilmask)">${oil}</g>
  <g class="cover"><path d="${COVER}" fill="rgba(0,0,0,.35)" transform="translate(3 6)"/>
    <path d="${COVER}" fill="url(#r-cover)" stroke="#6b727a" stroke-width="1.2"/>
    <path d="${rrTrap(171, 249, 148, 164, 256, 344, 10)}" fill="none" stroke="rgba(255,255,255,.4)" stroke-width="1.2"/>
    <path d="M178,154 L174,340 M242,154 L246,340" stroke="rgba(0,0,0,.12)" stroke-width="3"/><path d="M180,154 L176,340 M244,154 L248,340" stroke="rgba(255,255,255,.35)" stroke-width="1"/>
    ${CYL.map(y => `<circle cx="210" cy="${y}" r="10" fill="#17181b" stroke="#c9ced3" stroke-width="2"/>`).join("")}
    <circle cx="246" cy="330" r="11" fill="#17181b"/><circle cx="246" cy="330" r="7" fill="none" stroke="#f5c518" stroke-width="2.5"/>
    <text x="210" y="151" text-anchor="middle" font-size="7" font-weight="900" letter-spacing="2" fill="rgba(0,0,0,.3)">PEREKUP 24V</text>
    ${has("valve") ? bad(COVER) : ""}${has("plugs") ? `<rect class="r-bad wells" x="196" y="152" width="28" height="196" rx="12" fill="none" stroke="#ef3340" stroke-width="3"/>` : ""}</g>
  <g class="coils">${coilsArt()}${has("coil") ? `<rect class="r-bad" x="186" y="148" width="52" height="204" rx="10" fill="none" stroke="#ef3340" stroke-width="3.5"/>` : ""}</g>
  <g class="conn"><rect x="228" y="346" width="16" height="14" rx="3" fill="#5f656d"/><path d="M244,353 C270,356 290,372 318,382" stroke="#0e0f11" stroke-width="5" fill="none"/></g>
  <rect x="70" y="392" width="280" height="22" fill="#16171a"/>${Array.from({length: 40}, (_, i) => `<path d="M${74 + i * 7},395 v17" stroke="#2c2f35" stroke-width="2"/>`).join("")}
  <circle cx="210" cy="384" r="34" fill="#111214"/>
  ${Array.from({length: 7}, (_, i) => `<path d="M210,384 L${f1(P(210, 384, 30, i * 51.4 - 8)[0])},${f1(P(210, 384, 30, i * 51.4 - 8)[1])} A30,30 0 0 1 ${f1(P(210, 384, 30, i * 51.4 + 22)[0])},${f1(P(210, 384, 30, i * 51.4 + 22)[1])} Z" fill="#8e949b" stroke="#5d636a"/>`).join("")}
  <circle cx="210" cy="384" r="10" fill="url(#r-alu)"/>
  <path d="M244,352 C258,372 290,368 312,396" stroke="#141518" stroke-width="12" fill="none" stroke-linecap="round"/>
  <path d="M28,410 H392 L392,420 H28 Z" fill="url(#r-bodyH)"/><rect x="202" y="410" width="16" height="8" rx="2" fill="#c9ced3"/>
  <rect x="24" y="420" width="372" height="44" fill="#0f1012"/>
  ${["r", "l"].map(sd => { const [a, b] = HL(sd); return `<g class="hl-${sd}">${headlightArt(a, b, rear, v === "headlight" && o.side === sd)}</g>`; }).join("")}
  ${rear ? `<rect x="182" y="424" width="56" height="36" rx="4" fill="#1b1d21"/>` : [180, 214].map(x => `<rect x="${x}" y="418" width="26" height="46" rx="11" fill="#0b0c0e" stroke="#dfe3e7" stroke-width="2.5"/><path d="M${x + 7},424 v34 M${x + 13},424 v34 M${x + 19},424 v34" stroke="#2c2f35" stroke-width="2"/>`).join("")}
  <g class="bumper">${bumperArt(rear, false, v === "bumper")}</g>
  <g class="gasketNew" style="display:none"><rect class="bag" x="128" y="112" width="164" height="270" rx="26" fill="rgba(255,255,255,.6)" stroke="#fff" stroke-width="4"/>
    <path d="${GASKET}" fill="transparent" stroke="#23262c" stroke-width="7" stroke-linejoin="round"/><path d="${GASKET}" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="1.4"/>${tag(150, 230, -8)}</g>
  <g class="hood"><path class="h-face"/><g class="h-pad"></g><g class="h-lines"></g><path class="h-bad r-bad" fill="none" stroke="#ef3340" stroke-width="3.5" stroke-linejoin="round"/></g>`;
}
function drawHood(g, phi, o = {}) {
  const r = phi * Math.PI / 180;
  const yF = 98 + 318 * Math.cos(r) - 175 * Math.sin(r), wF = 182 * (1 + .12 * Math.sin(r)), wR = 160, sag = 12 * Math.cos(r);
  const RL = [210 - wR, 98], RR = [210 + wR, 98], FR = [210 + wF, yF], FL = [210 - wF, yF];
  const under = yF < 98;
  const B = (u, v) => [lerp(lerp(RL[0], RR[0], u), lerp(FL[0], FR[0], u), v), lerp(98, yF, v)];
  const face = g.querySelector(".h-face"), pad = g.querySelector(".h-pad"), lines = g.querySelector(".h-lines"), hb = g.querySelector(".h-bad");
  const d = `M${f1(RL[0])},98 L${f1(RR[0])},98 L${f1(FR[0])},${f1(yF)} Q210,${f1(yF + sag * 2)} ${f1(FL[0])},${f1(yF)} Z`;
  face.setAttribute("d", d);
  face.setAttribute("fill", under ? o.dark || "#1b2233" : "url(#r-hood)");
  hb.setAttribute("d", d); hb.style.display = o.bad && !under ? "" : "none";
  if (under) {
    const c = [B(.07, .06), B(.93, .06), B(.93, .93), B(.07, .93)];
    let q = "";
    for (const v of [.3, .52, .74]) { const a = B(.07, v), b = B(.93, v); q += `M${f1(a[0])},${f1(a[1])} L${f1(b[0])},${f1(b[1])} `; }
    for (const u of [.3, .5, .7]) { const a = B(u, .06), b = B(u, .93); q += `M${f1(a[0])},${f1(a[1])} L${f1(b[0])},${f1(b[1])} `; }
    pad.innerHTML = `<path d="M${pts(c)}Z" fill="url(#r-pad)"/><path d="${q}" stroke="rgba(0,0,0,.28)" stroke-width="2"/>`;
    lines.innerHTML = "";
  } else {
    pad.innerHTML = "";
    const op = f1(Math.max(0, 1 - phi / 40) * .25);
    const a = B(.4, .02), b = B(.45, .97), c = B(.6, .02), dd = B(.55, .97), h1 = B(.05, .12), h2 = B(.95, .12), h3 = B(.95, .3), h4 = B(.05, .3);
    lines.innerHTML = `<path d="M${f1(a[0])},${f1(a[1])} L${f1(b[0])},${f1(b[1])} M${f1(c[0])},${f1(c[1])} L${f1(dd[0])},${f1(dd[1])}" stroke="rgba(255,255,255,${op})" stroke-width="2"/>
      <path d="M${pts([h1, h2, h3, h4])}Z" fill="rgba(255,255,255,${f1(op * .6)})"/>${o.fresh ? "" : ""}`;
  }
}

SCENES.engine = async (rig, o) => {
  // variant: valve | plugs | coil — одна работа; multi — несколько работ под капотом за один заход (o.list).
  const list = o.variant === "multi" ? o.list : [o.variant];
  const has = k => list.includes(k);
  rig.mount(engineBase(o), {defs: ENGINE_DEFS});
  rig.plan(2 + (has("coil") ? 6 : 2) + (has("plugs") ? 2 : 0) + (has("valve") ? 7 : 0));
  const q = s => rig.q(s);
  const hood = q(".hood"), cover = q(".cover"), coils = q(".coils"), conn = q(".conn"), gOld = q(".gasketOld"), gNew = q(".gasketNew"), oil = q(".oil"), holes = q(".oilholes");
  let phi = 0;
  const hopt = {dark: rig.colors.d};
  drawHood(hood, phi, hopt);
  T(cover, {cx: 210, cy: 246}); T(coils, {cx: 210, cy: 250}); T(conn, {cx: 236, cy: 353}); T(gOld, {cx: 210, cy: 246}); T(gNew, {cx: 210, cy: 246});
  const cb = [[173, 168], [170, 246], [167, 324], [247, 168], [250, 246], [253, 324]].map(([x, y]) => ({x, y, size: 10, r: 7.5, hit: 16}));
  const openHood = async () => {
    await rig.step("Открой капот", "Нажми на капот");
    await rig.tapAt(210, 250, 80);
    SFX.hoodOpen(); hap("medium");
    await tween(950, k => { phi = 100 * k; drawHood(hood, phi, hopt); }, E.out);
  };
  const closeHood = async (extra = []) => {
    await rig.step("Закрой капот", "Нажми на капот");
    await rig.tapAt(210, 40, 60);
    rig.hideBolts(extra);
    await tween(420, k => { phi = 100 * (1 - k); drawHood(hood, phi, hopt); }, E.in);
    SFX.hoodClose(); hap("heavy"); rig.shake(5);
  };
  const takeCoils = async (title = "Сними катушки зажигания") => {
    await rig.step(title, "Потяни рампу катушек вверх");
    await rig.drag(coils, {mode: "away", min: 50, guide: [210, 270, 240, 170]});
    SFX.rubber(); hap("medium");
    const t0 = {...coils._t};
    await tween(520, k => T(coils, {x: lerp(t0.x, 300, k), y: lerp(t0.y, -280, k), r: 20 * k}), E.in);
    coils.style.display = "none";
  };
  const putCoils = async (title = "Поставь катушки", fresh = false) => {
    await rig.step(title, "Вставь рампу на место");
    coils.style.display = "";
    if (fresh) { coils.innerHTML = coilsArt() + tag(250, 200, 8); }
    await tween(620, k => T(coils, {x: lerp(300, 0, k), y: lerp(-280, -64, k), r: 20 * (1 - k)}), E.out);
    await rig.drag(coils, {mode: "place", center: {x: 210, y: 250}, target: {x: 210, y: 250}, snap: 28, guide: [210, 186, 210, 244]});
    const tg = coils.querySelector(".tag"); tg && tg.remove();
    SFX.rubber(); hap("medium");
  };

  const rb = [{x: 210, y: 146, size: 10, r: 7.5, hit: 15, ang: -90}, {x: 196, y: 354, size: 10, r: 7.5, hit: 15, ang: 180}];
  let pl = [];

  await openHood();
  if (has("valve")) rig.addBolts(cb);
  if (list.length > 1) {
    rig.say("Всё под капотом — делаем за один заход", "ok");
    await sleep(1200);
  } else if (has("valve")) {
    rig.say("Красным — то, что течёт: прокладка под клапанной крышкой", "ok");
    await sleep(1400);
  }

  // катушки снимаем всегда: без этого не добраться ни до свечей, ни до крышки
  if (has("coil")) {
    rig.addBolts(rb);
    await rig.step("Отключи разъём", "Нажми на разъём катушек");
    await rig.tapAt(236, 353, 28);
    SFX.connector(); hap("light");
    await tween(300, k => T(conn, {x: 22 * k, y: 10 * k, r: 25 * k}), E.back);
    await rig.step("Открути 2 болта рампы", "Головка 10 мм");
    rig.tools(true); await rig.bolts(rb, "out"); rig.tools(false);
    await takeCoils("Сними старые катушки");
  } else {
    await takeCoils();
  }

  if (has("plugs")) {
    pl = CYL.map(y => ({x: 210, y, size: 16, r: 7, hit: 16, plug: true, ang: y < 250 ? -20 : 20}));
    rig.addBolts(pl);
    await rig.step("Выкрути 6 свечей", "Нужна свечная головка 16 мм");
    rig.tools(true); await rig.bolts(pl, "out"); rig.tools(false);
    cover.querySelector(".wells") && cover.querySelector(".wells").remove();
    const box = S("g", {}, rig.ovUi);
    box.innerHTML = `<rect x="40" y="478" width="96" height="44" rx="6" fill="#ffd43b" stroke="#c99a00" stroke-width="2"/><text x="88" y="505" text-anchor="middle" font-size="13" font-weight="900" fill="#1b1b1b">СВЕЧИ</text>`;
    await rig.step("Вкрути новые свечи", "Зажми колодец — новая свеча прилетит из коробки");
    rig.tools(true); await rig.bolts(pl, "in", {from: [88, 498]}); rig.tools(false);
    box.remove();
  }

  if (has("valve")) {
    await rig.step("Открути 6 болтов крышки", "Головка 10 мм · зажми болт и держи");
    rig.tools(true); await rig.bolts(cb, "out", {center: [210, 246]}); rig.tools(false);
    await rig.step("Сними клапанную крышку", "Потяни крышку вверх");
    await rig.drag(cover, {mode: "away", min: 60, guide: [210, 290, 250, 180]});
    SFX.lift(); hap("medium");
    { const t0 = {...cover._t}; await tween(560, k => T(cover, {x: lerp(t0.x, 330, k), y: lerp(t0.y, -320, k), r: 25 * k}), E.in); cover.style.display = "none"; }
    await rig.step("Сними старую прокладку", "Нажми на треснувшую прокладку");
    await rig.tapAt(156, 246, 34);
    cover.querySelectorAll(".r-bad").forEach(x => x.remove());
    SFX.peel(); hap("light");
    await tween(240, k => T(gOld, {s: 1 + .03 * k, y: -6 * k}));
    await tween(520, k => T(gOld, {x: -340 * k, y: -6 + 90 * k, r: -30 * k, s: 1.03}), E.in);
    gOld.style.display = "none";
    await rig.step("Протри масло", "Води пальцем по грязным местам вокруг головки");
    await rig.wipe({holes, oil, space: oil, pts: OIL_PTS, brush: 18, need: .8});
    SFX.ok(); hap("ok");
    await rig.step("Положи новую прокладку", "Перетащи её на головку");
    gNew.style.display = "";
    T(gNew, {x: -114, y: 262, s: 0});
    await tween(380, k => T(gNew, {s: .42 * k}), E.back);
    await rig.drag(gNew, {mode: "place", center: {x: 210, y: 246}, target: {x: 210, y: 246}, snap: 40,
      onGrab: () => { const b = gNew.querySelector(".bag"); b && b.remove(); },
      onMove: t => T(gNew, {s: .42 + .58 * clamp(1 - (Math.hypot(t.x, t.y) - 10) / 240, 0, 1)}), guide: [96, 508, 206, 260]});
    T(gNew, {s: 1}); SFX.place(); hap("light");
    gNew.querySelector('path[fill="transparent"]').setAttribute("fill", "none");
    gNew.querySelector(".tag").remove();
    cover.parentNode.insertBefore(gNew, oil);
    await rig.step("Поставь крышку", "Опусти крышку на место");
    cover.style.display = "";
    await tween(620, k => T(cover, {x: lerp(330, 0, k), y: lerp(-320, -74, k), r: 25 * (1 - k)}), E.out);
    await rig.drag(cover, {mode: "place", center: {x: 210, y: 246}, target: {x: 210, y: 246}, snap: 30, guide: [210, 172, 210, 238]});
    SFX.place(); hap("medium");
    await rig.step("Закрути 6 болтов", "Головка 10 мм");
    rig.tools(true); await rig.bolts(cb, "in", {center: [210, 246]}); rig.tools(false);
  }

  if (has("coil")) {
    await putCoils("Поставь новые катушки", true);
    coils.querySelectorAll(".r-bad").forEach(x => x.remove());
    await rig.step("Закрути 2 болта", "Головка 10 мм");
    rig.tools(true); await rig.bolts(rb, "in"); rig.tools(false);
    await rig.step("Подключи разъём", "Нажми на разъём — до щелчка");
    await rig.tapAt(258, 363, 28);
    await tween(260, k => T(conn, {x: 22 * (1 - k), y: 10 * (1 - k), r: 25 * (1 - k)}));
    SFX.connector(); hap("light");
  } else {
    await putCoils();
  }
  await closeHood([...cb, ...pl, ...(has("coil") ? rb : [])]);

  if (list.length > 1) {
    const names = {valve: "прокладка клапанной крышки", plugs: "свечи зажигания", coil: "катушки зажигания"};
    const done = list.map(k => names[k]).join(", ");
    return {title: "Всё за один заход", sub: `Под капотом заменены: ${done}`};
  }
  if (has("valve")) return {title: "Течь устранена", sub: "Новая прокладка клапанной крышки — мотор сухой"};
  if (has("plugs")) return {title: "Свечи заменены", sub: "Шесть новых свечей — мотор больше не троит"};
  return {title: "Катушки заменены", sub: "Новая рампа зажигания — Check Engine погаснет"};
};

SCENES.front = async (rig, o) => {
  const v = o.variant;
  // Фара и бампер внизу кадра — сдвигаем «камеру» вниз, чтобы деталь была по центру.
  const SH = v === "hood" ? 0 : -190;
  rig.mount(SH ? `<rect x="-20" y="-20" width="460" height="620" fill="url(#r-floor)"/><g transform="translate(0 ${SH})">${engineBase(o)}</g>` : engineBase(o), {defs: ENGINE_DEFS});
  const q = s => rig.q(s);
  const hood = q(".hood");
  let phi = 0;
  const hopt = {dark: rig.colors.d, bad: v === "hood"};
  drawHood(hood, phi, hopt);
  T(hood);
  if (v === "headlight") {
    rig.plan(o.removed ? 2 : 4);
    const el = q(".hl-" + o.side), [a, b] = HL(o.side), cx = (a + b) / 2;
    T(el, {cx, cy: 442});
    const bl = [{x: a - 2, y: 432 + SH}, {x: b + 2, y: 432 + SH}, {x: cx, y: 418 + SH}].map(p => ({...p, size: 10, r: 7, hit: 16}));
    rig.pin("ФАРА", cx, 378 + SH, 1);
    if (o.removed) { T(el, {x: 0, y: 200}); el.style.opacity = 0; } else {
    rig.addBolts(bl);
    await rig.step("Открути 3 болта фары", "Головка 10 мм");
    rig.tools(true); await rig.bolts(bl, "out", {center: [cx, 470 + SH]}); rig.tools(false);
    await rig.step("Вытащи битую фару", "Потяни фару на себя");
    await rig.drag(el, {mode: "away", min: 40, onMove: t => T(el, {s: 1 + Math.min(.15, Math.hypot(t.x, t.y) / 300)}), guide: [cx, 442 + SH, cx, 520 + SH]});
    SFX.lift(); hap("medium");
    await rig.toss(el, 0, 200, 15, 420);
    }
    el.innerHTML = headlightArt(a, b, o.rear, false) + tag(cx, 414, 0);
    el.parentNode.appendChild(el); el.style.opacity = "";
    await rig.step("Поставь новую фару", "Вставь фару на место");
    await rig.arrive(el, {x: 0, y: 160, s: 1.1}, {x: 0, y: 70, s: 1.1}, 500);
    await rig.drag(el, {mode: "place", center: {x: cx, y: 442}, target: {x: cx, y: 442}, snap: 26, onMove: t => T(el, {s: 1 + Math.min(.1, Math.hypot(t.x, t.y) / 600)}), guide: [cx, 512 + SH, cx, 446 + SH]});
    T(el, {s: 1}); el.querySelector(".tag").remove(); SFX.place(); hap("medium");
    if (o.removed) rig.addBolts(bl);
    await rig.step("Закрути 3 болта", "Головка 10 мм");
    rig.tools(true); await rig.bolts(bl, "in", {center: [cx, 470 + SH]}); rig.tools(false);
    return {title: o.removed ? "Фара установлена" : "Фара заменена", sub: "Новая фара — светит ровно, без трещин"};
  }
  if (v === "bumper") {
    rig.plan(o.removed ? 2 : 4);
    const el = q(".bumper");
    T(el);
    const bl = [[34, 470], [386, 470], [96, 524], [324, 524]].map(([x, y]) => ({x, y: y + SH, size: 10, r: 7.5, hit: 17, ang: y < 500 ? -90 : 90}));
    rig.pin(o.rear ? "ЗАДНИЙ БАМПЕР" : "ПЕРЕДНИЙ БАМПЕР", 210, 452 + SH, 1);
    if (o.removed) { T(el, {x: 0, y: 160}); el.style.opacity = 0; } else {
    rig.addBolts(bl);
    await rig.step("Открути 4 болта бампера", "Головка 10 мм");
    rig.tools(true); await rig.bolts(bl, "out"); rig.tools(false);
    await rig.step("Сними бампер", "Потяни бампер вниз");
    await rig.drag(el, {mode: "away", axis: "y", min: 35, guide: [210, 498 + SH, 210, 556 + SH]});
    SFX.lift(); hap("medium");
    await rig.toss(el, 0, 160, 0, 420);
    }
    el.innerHTML = bumperArt(o.rear, true, false); el.style.opacity = "";
    await rig.step("Поставь новый бампер", "Подними его на место");
    await rig.arrive(el, {x: 0, y: 160}, {x: 0, y: 60}, 520);
    await rig.drag(el, {mode: "place", axis: "y", center: {x: 0, y: 0}, target: {x: 0, y: 0}, snap: 20, guide: [210, 556 + SH, 210, 500 + SH]});
    el.querySelector(".tag").remove(); SFX.place(); hap("medium");
    if (o.removed) rig.addBolts(bl);
    await rig.step("Закрути 4 болта", "Головка 10 мм");
    rig.tools(true); await rig.bolts(bl, "in"); rig.tools(false);
    return {title: o.removed ? "Бампер установлен" : "Бампер заменён", sub: "Новый бампер в цвет кузова"};
  }
  // капот целиком: откручиваем петли у лобового стекла, снимаем, ставим новый
  rig.plan(o.removed ? 2 : 4);
  const bl = [[60, 110], [92, 106], [328, 106], [360, 110]].map(([x, y]) => ({x, y, size: 10, r: 7.5, hit: 15, ang: 90}));
  if (o.removed) { T(hood, {x: 0, y: -560}); } else {
  rig.addBolts(bl);
  await rig.step("Открути 4 болта петель капота", "Головка 10 мм — петли у лобового стекла");
  rig.tools(true); await rig.bolts(bl, "out"); rig.tools(false);
  await rig.step("Сними капот", "Потяни капот вверх");
  await rig.drag(hood, {mode: "away", axis: "y", min: 40, guide: [210, 260, 210, 120]});
  SFX.lift(); hap("heavy");
  await rig.toss(hood, 0, -560, 0, 480);
  }
  hopt.bad = false;
  drawHood(hood, phi, hopt);
  await rig.step("Поставь новый капот", "Опусти капот на место");
  await rig.arrive(hood, {x: 0, y: -560}, {x: 0, y: -150}, 600);
  await rig.drag(hood, {mode: "place", axis: "y", center: {x: 0, y: 0}, target: {x: 0, y: 0}, snap: 30, guide: [210, 150, 210, 280]});
  SFX.place(); hap("heavy"); rig.shake(3);
  if (o.removed) rig.addBolts(bl);
  await rig.step("Закрути 4 болта", "Головка 10 мм");
  rig.tools(true); await rig.bolts(bl, "in"); rig.tools(false);
  return {title: o.removed ? "Капот установлен" : "Капот заменён", sub: "Новый капот в цвет кузова — без шпаклёвки"};
};

// =====================================================================
// УНИВЕРСАЛЬНАЯ СЦЕНА: деталь крупным планом на болтах
// =====================================================================
const UNI = {
  roof: {bg: "body", art: "panel", size: 10, n: 6, title: "Крыша", done: "Крыша заменена", sub: "Новая крыша без вмятин и перекраса"},
  trunk: {bg: "body", art: "panel", size: 10, n: 4, title: "Крышка багажника", done: "Крышка багажника заменена", sub: "Новая крышка в цвет кузова"},
  windshield: {bg: "glass", art: "glass", size: 13, n: 2, done: "Лобовое заменено", sub: "Новое стекло без трещин"},
  oil_pan_gasket: {bg: "under", art: "pan", size: 10, n: 6, done: "Прокладка поддона заменена", sub: "Поддон сухой — масло больше не капает"},
  crank_seal: {bg: "under", art: "seal", size: 13, n: 4, done: "Сальник заменён", sub: "Новый сальник коленвала — течи нет"},
  gearbox_kit: {bg: "under", art: "gearbox", size: 13, n: 6, done: "Коробка перебрана", sub: "Новые фрикционы — передачи щёлкают мягко"},
  gearbox_oil: {bg: "under", art: "gearpan", size: 13, n: 6, done: "Масло в коробке заменено", sub: "Свежее масло АКПП"},
  ac_compressor: {bg: "bay", art: "compressor", size: 13, n: 3, done: "Компрессор заменён", sub: "Кондиционер снова дует холодом"}
};
const UC = [210, 262];   // центр детали
function uniPart(kind, fresh) {
  const [cx, cy] = UC;
  const B = fresh ? "" : "bad";
  const out = {
    panel: `<path d="M70,150 Q210,120 350,150 L360,380 Q210,400 60,380 Z" fill="url(#r-body)"/><path d="M80,170 Q210,142 340,170 L342,210 Q210,186 78,210 Z" fill="url(#r-refl)"/>
      ${fresh ? "" : `<path d="M150,300 q20,-7 40,0 t40,0 t40,0" stroke="rgba(255,255,255,.2)" stroke-width="3" fill="none"/>`}`,
    glass: `<path d="M86,150 L334,150 L362,372 L58,372 Z" fill="url(#r-glass)" opacity=".95"/><path d="M110,160 L180,160 L120,360 L70,360 Z" fill="rgba(255,255,255,.08)"/>
      ${fresh ? "" : `<path d="M170,250 L214,236 L262,262 M214,236 L232,196 M214,236 L200,300" stroke="#fff" stroke-width="1.8" fill="none" opacity=".9"/>`}`,
    pan: `<path d="M90,190 L330,190 L310,340 L110,340 Z" fill="url(#r-alu)" stroke="#5f666e" stroke-width="2"/><path d="M120,220 L300,220 L286,316 L134,316 Z" fill="none" stroke="rgba(0,0,0,.18)" stroke-width="3"/>
      <circle cx="${cx}" cy="300" r="10" fill="#2b2e33" stroke="#c9ced3" stroke-width="2"/>${fresh ? "" : `<path d="M150,340 q4,16 -2,26 M250,340 q4,12 0,22" stroke="#1c1307" stroke-width="5" stroke-linecap="round" fill="none"/>`}`,
    gearpan: `<rect x="100" y="190" width="220" height="150" rx="14" fill="url(#r-alu)" stroke="#5f666e" stroke-width="2"/>
      ${[0, 1, 2, 3, 4, 5].map(i => `<path d="M${124 + i * 34},204 V326" stroke="rgba(0,0,0,.15)" stroke-width="5"/>`).join("")}`,
    gearbox: `<path d="M90,200 Q120,160 210,160 Q300,160 330,200 L330,330 Q300,368 210,368 Q120,368 90,330 Z" fill="url(#r-alu)" stroke="#5f666e" stroke-width="2"/>
      <circle cx="${cx}" cy="${cy}" r="56" fill="none" stroke="rgba(0,0,0,.15)" stroke-width="8"/><circle cx="${cx}" cy="${cy}" r="18" fill="#2b2e33"/>`,
    seal: `<circle cx="${cx}" cy="${cy}" r="96" fill="#1d1f23"/><circle cx="${cx}" cy="${cy}" r="84" fill="none" stroke="#33363c" stroke-width="10" stroke-dasharray="3 5"/>
      <circle cx="${cx}" cy="${cy}" r="62" fill="url(#r-alu)"/><circle cx="${cx}" cy="${cy}" r="36" fill="${fresh ? "#2a2d33" : "#4a2a1a"}" stroke="${fresh ? "#111" : "#2b140a"}" stroke-width="8"/><circle cx="${cx}" cy="${cy}" r="14" fill="#15171a"/>`,
    compressor: `<rect x="120" y="190" width="200" height="150" rx="48" fill="url(#r-alu)" stroke="#5f666e" stroke-width="2"/>
      <circle cx="132" cy="${cy}" r="64" fill="#1d1f23"/><circle cx="132" cy="${cy}" r="56" fill="none" stroke="#33363c" stroke-width="8" stroke-dasharray="2 4"/><circle cx="132" cy="${cy}" r="20" fill="url(#r-alu)"/>
      <rect x="250" y="176" width="30" height="20" rx="4" fill="#2b2e33"/><rect x="290" y="330" width="24" height="18" rx="4" fill="#2b2e33"/>`
  }[kind];
  const outline = {panel: "M70,150 Q210,120 350,150 L360,380 Q210,400 60,380 Z", glass: "M86,150 L334,150 L362,372 L58,372 Z", pan: "M90,190 L330,190 L310,340 L110,340 Z",
    gearpan: "M100,190 H320 V340 H100 Z", gearbox: "M90,200 Q120,160 210,160 Q300,160 330,200 L330,330 Q300,368 210,368 Q120,368 90,330 Z",
    seal: `M${cx - 96},${cy} a96,96 0 1,0 192,0 a96,96 0 1,0 -192,0`, compressor: "M68,198 H320 V326 H68 Z"}[kind];
  return out + (B ? bad(outline) : tag(cx, 150, -4));
}
function uniBolts(kind, n) {
  const [cx, cy] = UC;
  if (kind === "seal") return [0, 1, 2, 3].map(k => { const [x, y] = P(cx, cy, 50, 45 + 90 * k); return {x, y}; });
  if (kind === "compressor") return [[178, 182], [300, 200], [250, 352]].map(([x, y]) => ({x, y}));
  if (kind === "glass") return [[120, 430], [300, 430]].map(([x, y]) => ({x, y}));
  const box = {panel: [80, 150, 340, 380], pan: [98, 192, 322, 338], gearpan: [106, 196, 314, 334], gearbox: [104, 190, 316, 344]}[kind];
  const [x0, y0, x1, y1] = box;
  const all = [[x0 + 14, y0 + 14], [x1 - 14, y0 + 14], [x1 - 14, y1 - 14], [x0 + 14, y1 - 14], [(x0 + x1) / 2, y0 + 10], [(x0 + x1) / 2, y1 - 10]];
  return all.slice(0, n).map(([x, y]) => ({x, y}));
}
function uniBg(bg) {
  if (bg === "under") return `<rect x="-20" y="-20" width="460" height="600" fill="#15171a"/>
    <g class="under"><rect x="-20" y="-20" width="460" height="470" fill="url(#r-dark)"/>
      <rect x="0" y="40" width="44" height="420" fill="#23262b"/><rect x="376" y="40" width="44" height="420" fill="#23262b"/>
      <path d="M20,70 H400 M20,430 H400" stroke="#2c2f35" stroke-width="16"/>
      <path d="M350,-20 C360,120 372,300 360,470" stroke="url(#r-steelH)" stroke-width="22" fill="none"/>
      <rect x="60" y="100" width="300" height="320" rx="20" fill="#1f2226"/></g>
    <rect class="floor" x="-20" y="450" width="460" height="140" fill="url(#r-floor)"/>
    <g class="ujack"><path d="M60,520 H140 L146,540 H54 Z" fill="url(#r-jack)"/><rect x="92" y="470" width="16" height="50" fill="#a81b22"/><rect x="80" y="462" width="40" height="10" rx="3" fill="#2f3237"/></g>`;
  if (bg === "bay") return `<rect x="-20" y="-20" width="460" height="600" fill="url(#r-bay)"/>
    <rect x="40" y="60" width="340" height="80" rx="16" fill="#2b2e34"/><rect x="60" y="400" width="300" height="90" rx="16" fill="#202327"/>
    <path d="M20,120 C120,90 300,96 400,140" stroke="#0e0f11" stroke-width="10" fill="none"/><circle cx="360" cy="440" r="40" fill="#15171a" stroke="#2c2f35" stroke-width="6"/>`;
  if (bg === "glass") return `${BG(520)}<path d="M20,100 L400,100 L430,420 L-10,420 Z" fill="url(#r-hood)"/><path d="M60,140 L360,140 L392,396 L28,396 Z" fill="#101215"/>
    <rect x="-10" y="420" width="440" height="40" fill="#15171a"/>`;
  return `${BG(520)}<rect x="40" y="110" width="340" height="300" rx="30" fill="#1b1d21"/><path d="M60,140 H360 M60,380 H360" stroke="#2c2f35" stroke-width="6"/>`;
}
SCENES.uni = async (rig, o) => {
  if (NEW_SCENES[o.part]) return NEW_SCENES[o.part](rig, o);
  const u = UNI[o.part], under = u.bg === "under", glass = u.bg === "glass";
  rig.mount(`${uniBg(u.bg)}<g class="part">${uniPart(u.art, false)}</g>
    ${glass ? `<g class="wipers"><path d="M120,430 L250,352 M300,430 L380,350" stroke="#5b6069" stroke-width="7" stroke-linecap="round"/><path d="M120,430 L250,352 M300,430 L380,350" stroke="#2a2d32" stroke-width="3" stroke-linecap="round"/>
        <path d="M150,372 L340,334 M250,376 L405,318" stroke="#1a1c20" stroke-width="6" stroke-linecap="round"/><text x="210" y="472" text-anchor="middle" font-size="13" font-weight="800" fill="#ffb347">ДВОРНИКИ</text></g>
      <g class="seal"><path d="M86,150 L334,150 L362,372 L58,372 Z" fill="none" stroke="#0a0b0c" stroke-width="10" stroke-linejoin="round"/></g>` : ""}`,
    {defs: ENGINE_DEFS + (glass ? `<mask id="r-cutmask" maskUnits="userSpaceOnUse" x="-20" y="-20" width="460" height="600"><rect x="-20" y="-20" width="460" height="600" fill="#fff"/><g class="cutholes"></g></mask>` : "")});
  const gone = o.removed && !under && !glass;
  rig.plan(gone ? 2 : 4 + (under ? 2 : 0) + (glass ? 1 : 0));
  const part = rig.q(".part");
  T(part, {cx: UC[0], cy: UC[1]});
  const bl = uniBolts(u.art, u.n).map(b => ({...b, size: u.size, r: 8, hit: 18}));
  const center = UC;
  if (under) {
    const ug = rig.q(".under"), jk = rig.q(".ujack");
    T(ug); T(jk);
    await rig.step("Подними машину", "Качай домкрат — нажимай на него");
    for (let i = 0; i < 4; i++) {
      await rig.tapAt(100, 500, 46);
      SFX.pump(); hap("medium");
      await tween(240, k => { T(ug, {y: -(i + k) * 8}); });
    }
    rig.setLift(-32);
  }
  if (gone) { T(part, {x: -420, y: 160, r: -20}); part.style.opacity = 0; }
  else rig.addBolts(bl);
  if (gone) {} else if (glass) {
    await rig.step("Открути гайки дворников", `Головка ${u.size} мм`);
    rig.tools(true); await rig.bolts(bl, "out", {center: [210, 300]}); rig.tools(false);
    const wp = rig.q(".wipers"); await tween(300, k => wp.setAttribute("opacity", f1(1 - k))); wp.style.pointerEvents = "none";
    await rig.step("Срежь старое стекло", "Проведи пальцем по краю стекла — режем клей");
    const seal = rig.q(".seal"); seal.setAttribute("mask", "url(#r-cutmask)");
    const pp = [];
    for (let i = 0; i <= 20; i++) { pp.push([lerp(86, 334, i / 20), 150]); pp.push([lerp(58, 362, i / 20), 372]); pp.push([lerp(86, 58, i / 20), lerp(150, 372, i / 20)]); pp.push([lerp(334, 362, i / 20), lerp(150, 372, i / 20)]); }
    await rig.wipe({holes: rig.q(".cutholes"), oil: seal, space: seal, pts: pp, brush: 20, need: .75, word: "Прорезано", sound: SFX.glass,
      tool: `<g><rect x="-30" y="-4" width="60" height="8" rx="4" fill="#c9ced3"/><rect x="-36" y="-9" width="12" height="18" rx="4" fill="#ff9f32"/><rect x="24" y="-9" width="12" height="18" rx="4" fill="#ff9f32"/></g>`});
    seal.remove();
  } else {
    await rig.step(`Открути ${bl.length} болт${bl.length < 5 ? "а" : "ов"}`, `Головка ${u.size} мм`);
    rig.tools(true); await rig.bolts(bl, "out", {center}); rig.tools(false);
  }
  if (!gone) {
  await rig.step(glass ? "Сними старое стекло" : "Сними старую деталь", "Потяни деталь на себя");
  await rig.drag(part, {mode: "away", min: 50, onMove: t => T(part, {s: 1 + Math.min(.1, Math.hypot(t.x, t.y) / 600)}), guide: [210, 262, 150, 380]});
  SFX.lift(); hap("medium");
  await rig.toss(part, -420, 160, -20);
  }
  part.innerHTML = uniPart(u.art, true); part.style.opacity = "";
  await rig.step(glass ? "Поставь новое стекло" : "Поставь новую деталь", "Подтащи её на место");
  await rig.arrive(part, {x: 420, y: 120, s: .8, r: 15}, {x: 60, y: 90, s: .85, r: 4}, 600);
  await rig.drag(part, {mode: "place", center: {x: UC[0], y: UC[1]}, target: {x: UC[0], y: UC[1]}, snap: 40,
    onMove: t => T(part, {s: .85 + .15 * clamp(1 - Math.hypot(t.x, t.y) / 120, 0, 1), r: 4 * clamp(Math.hypot(t.x, t.y) / 120, 0, 1)}), guide: [270, 352, 214, 266]});
  T(part, {s: 1, r: 0}); const tg = part.querySelector(".tag"); tg && tg.remove();
  SFX.place(); hap("medium");
  if (glass) { const wp = rig.q(".wipers"); await tween(300, k => wp.setAttribute("opacity", f1(k))); }
  if (gone) rig.addBolts(bl);
  await rig.step(glass ? "Закрути гайки дворников" : "Закрути болты", `Головка ${u.size} мм`);
  rig.tools(true); await rig.bolts(bl, "in", {center: glass ? [210, 300] : center}); rig.tools(false);
  if (under) {
    const ug = rig.q(".under");
    await rig.step("Опусти машину", "Нажми на домкрат — стравить давление");
    await rig.tapAt(100, 500, 46);
    SFX.release(); hap("heavy");
    rig.hideBolts(bl);
    await tween(800, k => T(ug, {y: -32 * (1 - k)}), E.io);
  }
  return {title: u.done, sub: u.sub};
};

// =====================================================================
// ПОНЯТНЫЕ СЦЕНЫ: снять крышку/узел → заменить деталь внутри → собрать
// =====================================================================
const UNDER_BG = `<rect x="-20" y="-20" width="460" height="600" fill="#15171a"/>
  <rect x="-20" y="-20" width="460" height="470" fill="url(#r-dark)"/>
  <rect x="0" y="40" width="44" height="420" fill="#23262b"/><rect x="376" y="40" width="44" height="420" fill="#23262b"/>
  <path d="M20,70 H400 M20,430 H400" stroke="#2c2f35" stroke-width="16"/>
  <path d="M352,-20 C362,120 374,300 362,470" stroke="url(#r-steelH)" stroke-width="20" fill="none"/>`;
const UNDER_FLOOR = `<rect x="-20" y="450" width="460" height="140" fill="url(#r-floor)"/>
  <g class="ujack"><path d="M300,524 H380 L386,544 H294 Z" fill="url(#r-jack)"/><rect x="332" y="476" width="16" height="50" fill="#a81b22"/><rect x="320" y="468" width="40" height="10" rx="3" fill="#2f3237"/></g>`;
const ring = (x0, y0, x1, y1, r, w) => `M${x0},${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x1 - r} Q${x1},${y0} ${x1},${y0 + r} V${y1 - r} Q${x1},${y1} ${x1 - r},${y1} H${x0 + r} Q${x0},${y1} ${x0},${y1 - r} Z
  M${x0 + w},${y0 + r} Q${x0 + w},${y0 + w} ${x0 + r},${y0 + w} H${x1 - r} Q${x1 - w},${y0 + w} ${x1 - w},${y0 + r} V${y1 - r} Q${x1 - w},${y1 - w} ${x1 - r},${y1 - w} H${x0 + r} Q${x0 + w},${y1 - w} ${x0 + w},${y1 - r} Z`;
const circ = (cx, cy, r) => `M${cx - r},${cy} a${r},${r} 0 1,0 ${2 * r},0 a${r},${r} 0 1,0 ${-2 * r},0 Z`;
const label = (x, y, text) => `<g class="lbl" transform="translate(${x} ${y})"><rect x="${-text.length * 3.6 - 8}" y="-11" width="${text.length * 7.2 + 16}" height="22" rx="11" fill="rgba(10,11,14,.78)" stroke="rgba(255,255,255,.18)"/><text y="4.5" text-anchor="middle" font-size="11.5" font-weight="800" fill="#fff">${text}</text></g>`;

// Масляный поддон, вид снизу
const PAN = {
  block: `<rect x="70" y="170" width="280" height="196" rx="16" fill="#262a30"/><rect x="70" y="170" width="280" height="196" rx="16" fill="none" stroke="#3a3f46" stroke-width="3"/>
    ${[[92, 192], [210, 188], [328, 192], [92, 344], [210, 348], [328, 344]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5" fill="#0d0e10"/>`).join("")}`,
  gasket: fresh => `<path d="${ring(80, 180, 340, 356, 14, 14)}" fill-rule="evenodd" fill="${fresh ? "#2f6e9e" : "#4a2a12"}"/>
    ${fresh ? "" : `<path d="M110,356 q3,14 -1,22 M250,356 q4,10 0,18" stroke="#1c1307" stroke-width="5" stroke-linecap="round" fill="none"/>`}`,
  pan: fresh => `<rect x="80" y="180" width="260" height="176" rx="14" fill="url(#r-alu)" stroke="#59606a" stroke-width="2"/>
    <rect x="106" y="206" width="208" height="124" rx="10" fill="#b7bdc4" stroke="rgba(0,0,0,.18)" stroke-width="3"/>
    ${[0, 1, 2, 3].map(i => `<path d="M128,${226 + i * 26} H292" stroke="rgba(0,0,0,.12)" stroke-width="5"/>`).join("")}
    <circle cx="210" cy="300" r="11" fill="#2b2e33" stroke="#c9ced3" stroke-width="2"/>
    ${fresh ? "" : `<path d="M150,330 q5,14 -1,24 M276,322 q4,12 0,20" stroke="#1c1307" stroke-width="6" stroke-linecap="round" fill="none" opacity=".85"/>`}`,
  bolts: [[92, 192], [210, 188], [328, 192], [92, 344], [210, 348], [328, 344]],
};
// Шкив и сальник коленвала, вид спереди-снизу
const CRANK = {
  block: `<rect x="70" y="140" width="280" height="250" rx="26" fill="#262a30" stroke="#3a3f46" stroke-width="3"/>
    <circle cx="210" cy="262" r="64" fill="#1b1e22"/><circle cx="210" cy="262" r="20" fill="#0d0e10"/>`,
  seal: fresh => `<path d="${circ(210, 262, 46)} ${circ(210, 262, 24)}" fill-rule="evenodd" fill="${fresh ? "#2b2e34" : "#4a2a12"}" stroke="${fresh ? "#111" : "#2b140a"}" stroke-width="3"/>
    <circle cx="210" cy="262" r="35" fill="none" stroke="${fresh ? "#ff9f32" : "#6b3a17"}" stroke-width="2" stroke-dasharray="3 4"/>
    ${fresh ? "" : `<path d="M196,308 q4,16 -2,28 M226,306 q4,12 0,22" stroke="#1c1307" stroke-width="5" stroke-linecap="round" fill="none"/>`}`,
  pulley: () => `<circle cx="210" cy="262" r="92" fill="#1d1f23"/><circle cx="210" cy="262" r="86" fill="none" stroke="#3a3e45" stroke-width="10" stroke-dasharray="2 4"/>
    <circle cx="210" cy="262" r="66" fill="url(#r-alu)"/>${[0, 72, 144, 216, 288].map(a => { const [x, y] = P(210, 262, 42, a); return `<circle cx="${f1(x)}" cy="${f1(y)}" r="9" fill="#5b616a"/>`; }).join("")}
    <circle cx="210" cy="262" r="20" fill="#2b2e33"/>`,
  bolts: [[210, 262]],
};
// АКПП: крышка и пакет фрикционов
const BOX = {
  block: `<path d="M60,190 Q80,140 210,136 Q340,140 360,190 L360,350 Q340,396 210,398 Q80,396 60,350 Z" fill="#30343b" stroke="#454a52" stroke-width="3"/>
    <circle cx="210" cy="268" r="104" fill="#1c1f23"/>`,
  pack: fresh => `${[96, 80, 64, 48].map((r, i) => `<circle cx="210" cy="268" r="${r}" fill="none" stroke="${fresh ? (i % 2 ? "#c8cdd3" : "#c47a2c") : (i % 2 ? "#5a5148" : "#3a2414")}" stroke-width="12"/>`).join("")}
    <circle cx="210" cy="268" r="30" fill="url(#r-steelH)"/><circle cx="210" cy="268" r="12" fill="#15171a"/>`,
  cover: () => `<circle cx="210" cy="268" r="112" fill="url(#r-alu)" stroke="#59606a" stroke-width="2"/>
    <circle cx="210" cy="268" r="80" fill="none" stroke="rgba(0,0,0,.14)" stroke-width="6"/><circle cx="210" cy="268" r="26" fill="#9aa1a9"/>`,
  bolts: [0, 60, 120, 180, 240, 300].map(a => P(210, 268, 100, a - 90)),
};
// Компрессор кондиционера в моторном отсеке
const COMP = {
  bay: `<rect x="-20" y="-20" width="460" height="600" fill="url(#r-bay)"/>
    <rect x="30" y="70" width="360" height="90" rx="18" fill="#2b2e34"/>${label(210, 110, "ДВИГАТЕЛЬ")}
    <circle cx="96" cy="400" r="46" fill="#1d1f23" stroke="#3a3e45" stroke-width="8"/><circle cx="96" cy="400" r="14" fill="url(#r-alu)"/>
    <path d="M300,160 C340,170 380,150 400,120" stroke="#2a2d33" stroke-width="12" fill="none"/>`,
  belt: () => `<path d="M96,354 L222,236 M96,446 L262,320" stroke="#0e0f11" stroke-width="9" stroke-linecap="round"/>
    <circle cx="242" cy="278" r="46" fill="none" stroke="#0e0f11" stroke-width="9"/>`,
  comp: fresh => `<g><rect x="250" y="208" width="34" height="22" rx="6" fill="#3a3e45"/><rect x="250" y="328" width="34" height="22" rx="6" fill="#3a3e45"/>
    <rect x="150" y="226" width="186" height="104" rx="40" fill="url(#r-alu)" stroke="#59606a" stroke-width="2"/>
    <path d="M300,226 V214 M320,232 V206" stroke="#2b2e33" stroke-width="10" stroke-linecap="round"/>
    <circle cx="242" cy="278" r="38" fill="#1d1f23"/><circle cx="242" cy="278" r="30" fill="none" stroke="#3a3e45" stroke-width="6" stroke-dasharray="2 4"/><circle cx="242" cy="278" r="12" fill="url(#r-alu)"/>
    <path d="M330,252 L360,240 M330,300 L362,312" stroke="#5b616a" stroke-width="14" stroke-linecap="round"/>
    ${fresh ? "" : `<path d="M180,250 l10,8 m-4,-12 l6,14" stroke="#6b3a17" stroke-width="3"/>`}</g>`,
  outline: "M150,266 Q150,226 190,226 H296 Q336,226 336,266 V290 Q336,330 296,330 H190 Q150,330 150,290 Z",
  bolts: [[267, 219], [267, 339], [362, 240]],
};
// Крыша — вид сверху на машину
const ROOF = {
  car: `${BG(560)}<path d="M120,20 Q210,4 300,20 L320,150 Q326,300 320,470 Q210,500 100,470 Q94,300 100,150 Z" fill="url(#r-body)"/>
    <path d="M128,128 Q210,112 292,128 L300,170 Q210,158 120,170 Z" fill="url(#r-glass)"/>
    <path d="M122,400 Q210,410 298,400 L292,436 Q210,446 128,436 Z" fill="url(#r-glass)"/>
    ${label(210, 60, "КАПОТ")}${label(210, 470, "БАГАЖНИК")}`,
  roof: fresh => `<path d="M122,176 Q210,164 298,176 L304,392 Q210,402 116,392 Z" fill="url(#r-body)" stroke="rgba(255,255,255,.16)" stroke-width="2"/>
    <path d="M150,190 Q210,182 270,190 L272,240 Q210,234 148,240 Z" fill="url(#r-refl)"/>
    ${fresh ? "" : `<path d="M170,300 q18,-10 36,0 t36,0" stroke="rgba(255,255,255,.28)" stroke-width="3" fill="none"/><circle cx="240" cy="330" r="10" fill="rgba(0,0,0,.25)"/>`}`,
  outline: "M122,176 Q210,164 298,176 L304,392 Q210,402 116,392 Z",
  bolts: [[132, 196], [132, 286], [130, 376], [288, 196], [288, 286], [290, 376]],
};
// Крышка багажника — вид сзади
const TRUNK = {
  car: `${BG(500)}<rect x="-20" y="490" width="460" height="100" fill="url(#r-floor)"/>
    <path d="M40,150 Q60,100 120,92 H300 Q360,100 380,150 L392,420 Q210,440 28,420 Z" fill="url(#r-body)"/>
    <path d="M110,100 H310 L290,40 Q210,30 130,40 Z" fill="url(#r-glass)"/>
    <rect x="40" y="260" width="70" height="44" rx="10" fill="url(#r-tail)"/><rect x="310" y="260" width="70" height="44" rx="10" fill="url(#r-tail)"/>
    <rect x="30" y="420" width="360" height="50" rx="14" fill="#15171a"/><rect x="166" y="432" width="88" height="24" rx="3" fill="#fff" stroke="#111" stroke-width="1.5"/>
    <text x="210" y="449" text-anchor="middle" font-size="12" font-weight="800" fill="#111">П 777 ЕР</text>
    <path d="M128,112 L150,126 M292,112 L270,126" stroke="#9aa1a9" stroke-width="8" stroke-linecap="round"/>`,
  lid: fresh => `<path d="M118,118 H302 Q322,120 324,140 L318,250 Q210,262 102,250 L96,140 Q98,120 118,118 Z" fill="url(#r-body)" stroke="rgba(255,255,255,.16)" stroke-width="2"/>
    <path d="M128,136 H292 L290,170 Q210,176 130,170 Z" fill="url(#r-refl)"/>
    <rect x="190" y="214" width="40" height="14" rx="4" fill="url(#r-chrome)"/>
    ${fresh ? "" : `<path d="M150,190 q16,-8 32,0 t32,0" stroke="rgba(255,255,255,.28)" stroke-width="3" fill="none"/>`}`,
  outline: "M118,118 H302 Q322,120 324,140 L318,250 Q210,262 102,250 L96,140 Q98,120 118,118 Z",
  bolts: [[132, 126], [162, 128], [258, 128], [288, 126]],
};

async function liftUp(rig, groups) {
  await rig.step("Подними машину", "Качай домкрат — нажимай на него");
  for (let i = 0; i < 4; i++) {
    await rig.tapAt(340, 500, 46);
    SFX.pump(); hap("medium");
    await tween(240, k => groups.forEach(g => T(g, {y: -(i + k) * 8})));
  }
  rig.setLift(-32);
}
async function liftDown(rig, groups, bl) {
  await rig.step("Опусти машину", "Нажми на домкрат — стравить давление");
  await rig.tapAt(340, 500, 46);
  SFX.release(); hap("heavy");
  rig.hideBolts(bl);
  await tween(800, k => groups.forEach(g => T(g, {y: -32 * (1 - k)})), E.io);
  rig.setLift(0);
}
const unscrew = async (rig, bl, size, text, center) => {
  await rig.step(text, `Головка ${size} мм`);
  rig.tools(true); await rig.bolts(bl, "out", center ? {center} : {}); rig.tools(false);
};
const screwIn = async (rig, bl, size, text, center) => {
  await rig.step(text, `Головка ${size} мм`);
  rig.tools(true); await rig.bolts(bl, "in", center ? {center} : {}); rig.tools(false);
};
// Точка, за которую реально можно схватить деталь (у рамок и колец середина пустая).
function grabPoint(rig, el) {
  const r = el.getBoundingClientRect();
  const cand = [[.5, .5], [.5, .92], [.5, .08], [.08, .5], [.92, .5], [.3, .5], [.7, .5], [.5, .75], [.5, .25]];
  const m = rig.ov.getScreenCTM();
  for (const [fx, fy] of cand) {
    const x = r.left + r.width * fx, y = r.top + r.height * fy;
    const hit = document.elementsFromPoint(x, y).find(n => el.contains(n));
    if (hit && m) { const pt = rig.ov.createSVGPoint(); pt.x = x; pt.y = y; const q = pt.matrixTransform(m.inverse()); return [q.x, q.y]; }
  }
  return null;
}
function autoGuide(rig, el, guide, dx, dy) {
  const g = grabPoint(rig, el);
  if (!g) return guide;
  return [g[0], g[1], g[0] + dx, g[1] + dy];
}
async function takeOff(rig, el, title, sub, guide, to = [-420, 160, -20]) {
  await rig.step(title, sub);
  guide = autoGuide(rig, el, guide, guide[2] - guide[0], guide[3] - guide[1]);
  await rig.drag(el, {mode: "away", min: 50, guide});
  SFX.lift(); hap("medium");
  await rig.toss(el, ...to);
}
async function putOn(rig, el, title, sub, c, from, guide) {
  await rig.step(title, sub);
  await rig.arrive(el, from, {x: from.x * .25, y: from.y * .4, s: .9}, 600);
  guide = autoGuide(rig, el, guide, -from.x * .25, -from.y * .4);
  await rig.drag(el, {mode: "place", center: {x: c[0], y: c[1]}, target: {x: c[0], y: c[1]}, snap: 44,
    onMove: t => T(el, {s: .9 + .1 * clamp(1 - Math.hypot(t.x, t.y) / 120, 0, 1)}), guide});
  T(el, {s: 1}); const t = el.querySelector(".tag"); t && t.remove();
  SFX.place(); hap("medium");
}
const pl = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c;


// ---------- электрика: аккумулятор, генератор, провод массы, предохранитель, реле ----------
const ELEC_BAY = `<rect x="-20" y="-20" width="460" height="600" fill="url(#r-bay)"/>
  <rect x="24" y="58" width="372" height="66" rx="18" fill="#2b2e34"/>
  <path d="M20,470 C120,440 300,450 400,486" stroke="#0e0f11" stroke-width="12" fill="none"/>`;
const BATT = {
  body: fresh => `<rect x="92" y="196" width="236" height="200" rx="14" fill="#24262b" stroke="#0d0e10" stroke-width="3"/>
    <rect x="100" y="204" width="220" height="46" rx="9" fill="#30333a"/>
    ${[0, 1, 2, 3, 4].map(i => `<circle cx="${162 + i * 24}" cy="227" r="6" fill="#18191c"/>`).join("")}
    <rect x="92" y="302" width="236" height="20" fill="${fresh ? "#ff9f32" : "#6e6047"}"/>
    <path d="M118,262 L106,288 L116,288 L110,306 L130,276 L120,276 L127,262 Z" fill="${fresh ? "#ffcf3a" : "#7d725c"}"/>
    <text x="222" y="290" text-anchor="middle" font-size="27" font-weight="900" fill="${fresh ? "#fff" : "#8e949c"}">ПЕРЕКУП</text>
    <text x="210" y="352" text-anchor="middle" font-size="14" font-weight="800" fill="#aeb5c0">12V · 60Ah · 540A</text>
    <circle cx="128" cy="213" r="13" fill="#1d1f24"/><circle cx="292" cy="213" r="13" fill="#c62828"/>
    <circle cx="128" cy="213" r="8" fill="#a3a8ae"/><circle cx="292" cy="213" r="8" fill="#a3a8ae"/>
    ${fresh ? "" : `<g fill="#e3eadf" opacity=".85"><circle cx="117" cy="206" r="6"/><circle cx="140" cy="205" r="5"/><circle cx="302" cy="204" r="5"/><circle cx="281" cy="223" r="4"/><circle cx="135" cy="224" r="3.5"/></g>`}`,
  outline: "M92,210 Q92,196 106,196 H314 Q328,196 328,210 V382 Q328,396 314,396 H106 Q92,396 92,382 Z",
  clamps: `<path d="M112,210 C70,200 30,170 -24,158" stroke="#141518" stroke-width="13" fill="none" stroke-linecap="round"/>
    <path d="M308,210 C350,200 390,170 444,158" stroke="#b71c1c" stroke-width="13" fill="none" stroke-linecap="round"/>
    <rect x="108" y="198" width="40" height="30" rx="6" fill="url(#r-alu)" stroke="#5f666e"/>
    <rect x="272" y="198" width="40" height="30" rx="6" fill="url(#r-alu)" stroke="#5f666e"/>
    <path d="M268,200 Q268,190 278,190 H306 Q316,190 316,200 V204 H268 Z" fill="#d32f2f"/>`,
  bolts: [[128, 213], [292, 213]],
};
const ALT = {
  alt: fresh => `<g><circle cx="242" cy="278" r="92" fill="url(#r-alu)" stroke="#59606a" stroke-width="2"/>
    ${Array.from({length: 18}, (_, i) => { const [x0, y0] = P(242, 278, 62, i * 20), [x1, y1] = P(242, 278, 88, i * 20); return `<path d="M${f1(x0)},${f1(y0)} L${f1(x1)},${f1(y1)}" stroke="rgba(0,0,0,.28)" stroke-width="5"/>`; }).join("")}
    <circle cx="242" cy="278" r="58" fill="#3a3f46"/><circle cx="242" cy="278" r="38" fill="#1d1f23"/>
    <circle cx="242" cy="278" r="31" fill="none" stroke="#3a3e45" stroke-width="6" stroke-dasharray="2 4"/><circle cx="242" cy="278" r="11" fill="url(#r-alu)"/>
    <rect x="322" y="196" width="28" height="22" rx="6" fill="#c62828"/><path d="M336,196 C340,170 370,150 410,140" stroke="#b71c1c" stroke-width="8" fill="none" stroke-linecap="round"/>
    ${fresh ? "" : `<path d="M196,214 q14,10 6,24 M290,330 q10,-12 22,-6" stroke="#4a2a12" stroke-width="5" fill="none" stroke-linecap="round"/><circle cx="214" cy="330" r="9" fill="rgba(40,20,8,.55)"/>`}</g>`,
  outline: `M150,278 a92,92 0 1,0 184,0 a92,92 0 1,0 -184,0 Z`,
  bolts: [[168, 206], [316, 350]],
};
const GND = {
  bg: `${ELEC_BAY}<rect x="252" y="150" width="200" height="320" rx="26" fill="#30343b" stroke="#454a52" stroke-width="3"/>
    <rect x="-30" y="170" width="152" height="280" rx="10" fill="#22252a" stroke="#2f333a" stroke-width="3"/>
    <path d="M-30,250 H122 M-30,370 H122" stroke="#2b2f36" stroke-width="5"/>`,
  strap: fresh => `<path d="M98,310 C150,250 226,346 290,300" stroke="${fresh ? "#cdd2d8" : "#55705a"}" stroke-width="20" fill="none" stroke-linecap="round"/>
    <path d="M98,310 C150,250 226,346 290,300" stroke="${fresh ? "#8d939b" : "#2e4a36"}" stroke-width="20" fill="none" stroke-dasharray="2.5 3" stroke-linecap="round"/>
    <circle cx="98" cy="310" r="17" fill="url(#r-alu)" stroke="#5f666e"/><circle cx="290" cy="300" r="17" fill="url(#r-alu)" stroke="#5f666e"/>
    ${fresh ? "" : `<g fill="#8fd6a8" opacity=".75"><circle cx="150" cy="284" r="6"/><circle cx="212" cy="322" r="7"/><circle cx="252" cy="316" r="5"/><circle cx="110" cy="298" r="4"/></g>`}`,
  outline: "M78,312 C140,236 230,352 310,298",
  bolts: [[98, 310], [290, 300]],
};
// блок предохранителей сверху: 2 ряда по 5 и три реле
const FUSE_C = ["#2f6fd6", "#2fae62", "#d8343a", "#2f6fd6", "#2fae62", "#2f6fd6", "#a0662f", "#d8343a", "#f2c230", "#e9e4d4"];
const FBOX = {
  box: `${ELEC_BAY}<rect x="56" y="132" width="308" height="300" rx="24" fill="#1e2024" stroke="#2c2f35" stroke-width="3"/>
    ${Array.from({length: 10}, (_, i) => `<rect x="${78 + (i % 5) * 54}" y="${(i < 5 ? 176 : 250)}" width="40" height="22" rx="4" fill="#060607"/>`).join("")}
    ${[0, 1, 2].map(i => `<rect x="${90 + i * 84}" y="330" width="64" height="62" rx="8" fill="#060607"/>`).join("")}`,
  fuse: (i, fresh) => `<g><rect x="${80 + (i % 5) * 54}" y="${(i < 5 ? 150 : 224)}" width="36" height="34" rx="5" fill="${FUSE_C[i]}" stroke="rgba(0,0,0,.3)"/>
    <rect x="${80 + (i % 5) * 54}" y="${(i < 5 ? 150 : 224)}" width="36" height="12" rx="5" fill="rgba(255,255,255,.35)"/>
    ${fresh === false ? `<path d="M${88 + (i % 5) * 54},${(i < 5 ? 172 : 246)} l8,-6 l6,6 l8,-6" stroke="#1a0d05" stroke-width="4" fill="none"/>` : ""}</g>`,
  relay: (i, fresh) => `<g><rect x="${92 + i * 84}" y="306" width="60" height="70" rx="8" fill="#15161a" stroke="#2f333a" stroke-width="2"/>
    <rect x="${100 + i * 84}" y="316" width="44" height="14" rx="3" fill="${fresh === false ? "#5a3a1a" : "#2a2d33"}"/><text x="${122 + i * 84}" y="356" text-anchor="middle" font-size="11" font-weight="900" fill="#7d838b">12V</text></g>`,
  lid: `<rect x="48" y="124" width="324" height="316" rx="26" fill="#26292f" stroke="#3a3e45" stroke-width="3"/>
    <path d="M222,214 L190,282 L212,282 L200,338 L240,262 L218,262 L232,214 Z" fill="rgba(255,210,80,.85)"/>`,
};

async function boxScene(rig, o, kind) {
  const relay = kind === "relay", idx = relay ? 1 : 1;
  const others = relay ? [0, 1, 2].filter(i => i !== idx) : Array.from({length: 10}, (_, i) => i).filter(i => i !== idx);
  rig.mount(`${FBOX.box}${others.map(i => relay ? FBOX.relay(i) : FBOX.fuse(i)).join("")}
    ${relay ? Array.from({length: 10}, (_, i) => FBOX.fuse(i)).join("") : [0, 1, 2].map(i => FBOX.relay(i)).join("")}
    <g class="part">${relay ? FBOX.relay(idx, false) : FBOX.fuse(idx, false)}</g><g class="lid">${FBOX.lid}</g>${label(210, 112, "БЛОК ПРЕДОХРАНИТЕЛЕЙ")}`, {defs: ENGINE_DEFS});
  rig.plan(4);
  const lid = rig.q(".lid"), part = rig.q(".part");
  const c = relay ? [122 + idx * 84, 341] : [98 + (idx % 5) * 54, idx < 5 ? 167 : 241];
  T(lid, {cx: 210, cy: 282}); T(part, {cx: c[0], cy: c[1]});
  await rig.step("Открой крышку блока", "Нажми на крышку — защёлки отщёлкнутся");
  await rig.tapAt(210, 282, 60);
  SFX.lift(); hap("light");
  await tween(420, k => { T(lid, {y: -340 * k, r: -12 * k}); lid.setAttribute("opacity", f1(1 - k)); });
  // открытая крышка невидима, но лежит поверх сцены — без этого она ловила касания и новый предохранитель не тянулся
  lid.style.pointerEvents = "none";
  part.insertAdjacentHTML("beforeend", bad(relay ? `M${c[0] - 34},${c[1] - 39} h68 v78 h-68 Z` : `M${c[0] - 22},${c[1] - 21} h44 v42 h-44 Z`));
  await takeOff(rig, part, relay ? "Вынь залипшее реле" : "Вынь сгоревший предохранитель", "Потяни его вверх", [c[0], c[1], c[0], c[1] - 150], [0, -380, 10]);
  part.innerHTML = (relay ? FBOX.relay(idx, true) : FBOX.fuse(idx, true)) + tag(c[0], c[1] - (relay ? 50 : 32), 0, "НОВОЕ");
  part.style.opacity = "";
  await putOn(rig, part, relay ? "Вставь новое реле" : "Вставь новый предохранитель", "Вдави его в гнездо до щелчка", c, {x: 0, y: -300}, [c[0], c[1] - 150, c[0], c[1]]);
  await rig.step("Закрой крышку", "Нажми — крышка встанет на место");
  await rig.tapAt(210, 282, 60);
  await tween(420, k => { T(lid, {y: -340 * (1 - k), r: -12 * (1 - k)}); lid.setAttribute("opacity", f1(k)); });
  lid.style.pointerEvents = "";
  SFX.place(); hap("medium");
  return relay ? {title: "Реле заменено", sub: "Новое реле щёлкает как надо"} : {title: "Предохранитель заменён", sub: "Новый предохранитель на месте"};
}

const NEW_SCENES = {
  async battery(rig) {
    rig.mount(`${ELEC_BAY}<rect x="70" y="170" width="280" height="250" rx="18" fill="#15171a"/>
      <g class="batt">${BATT.body(false)}${bad(BATT.outline)}</g><g class="clamps">${BATT.clamps}</g>${label(210, 150, "АККУМУЛЯТОР")}`, {defs: ENGINE_DEFS});
    rig.plan(6);
    const batt = rig.q(".batt"), clamps = rig.q(".clamps"), lb = rig.q(".lbl");
    T(batt, {cx: 210, cy: 296}); T(clamps);
    const bl = BATT.bolts.map(([x, y]) => ({x, y, size: 10, r: 7, hit: 18}));
    rig.addBolts(bl);
    lb.style.display = "none";
    await unscrew(rig, bl, 10, "Ослабь клеммы", null);
    await rig.step("Сними клеммы", "Сначала минус, потом плюс — нажми на клемму «−»");
    await rig.tapAt(128, 213, 34);
    SFX.lift(); hap("light");
    await tween(420, k => T(clamps, {y: -70 * k}));
    rig.hideBolts(bl);
    await takeOff(rig, batt, "Вынь старый аккумулятор", "Он тяжёлый — тяни вверх", [210, 300, 210, 120], [0, -420, 0]);
    batt.innerHTML = BATT.body(true) + tag(210, 186, 0);
    await putOn(rig, batt, "Поставь новый аккумулятор", "Опусти его на площадку", [210, 296], {x: 0, y: -330}, [210, 120, 210, 290]);
    await rig.step("Надень клеммы", "Сначала плюс, потом минус — нажми на «+»");
    await rig.tapAt(292, 213, 34);
    await tween(420, k => T(clamps, {y: -70 * (1 - k)}));
    SFX.place(); hap("medium");
    rig.addBolts(bl);
    await screwIn(rig, bl, 10, "Затяни клеммы", null);
    return {title: "Аккумулятор заменён", sub: "Новый аккумулятор: 12,7 В — заведётся в любой мороз"};
  },
  async alternator(rig) {
    rig.mount(`${COMP.bay}<g class="belt">${COMP.belt()}</g><g class="alt">${ALT.alt(false)}${bad(ALT.outline)}</g>${label(243, 168, "ГЕНЕРАТОР")}`, {defs: ENGINE_DEFS});
    rig.plan(6);
    const alt = rig.q(".alt"), belt = rig.q(".belt"), lb = rig.q(".lbl");
    T(alt, {cx: 242, cy: 278});
    await rig.step("Сними приводной ремень", "Нажми на ремень — ослабим натяжитель");
    await rig.tapAt(160, 380, 34);
    SFX.lift(); await tween(380, k => belt.setAttribute("opacity", f1(1 - k))); belt.style.pointerEvents = "none";
    lb.style.display = "none";
    const bl = ALT.bolts.map(([x, y]) => ({x, y, size: 13, r: 8, hit: 18}));
    rig.addBolts(bl);
    await unscrew(rig, bl, 13, "Открути 2 болта генератора", [242, 278]);
    await takeOff(rig, alt, "Сними старый генератор", "Потяни его на себя", [242, 278, 150, 440]);
    alt.innerHTML = ALT.alt(true) + tag(242, 176, 0);
    await putOn(rig, alt, "Поставь новый генератор", "Подтащи его на кронштейн", [242, 278], {x: -300, y: 130}, [130, 420, 238, 290]);
    await screwIn(rig, bl, 13, "Закрути 2 болта", [242, 278]);
    await rig.step("Надень ремень", "Нажми на шкив генератора");
    await rig.tapAt(242, 278, 40);
    SFX.place(); await tween(380, k => belt.setAttribute("opacity", f1(k)));
    return {title: "Генератор заменён", sub: "Новый генератор на месте"};
  },
  async ground_strap(rig) {
    rig.mount(`${GND.bg}<g class="strap">${GND.strap(false)}${bad(GND.outline)}</g>${label(352, 136, "ДВИГАТЕЛЬ")}${label(46, 156, "КУЗОВ")}`, {defs: ENGINE_DEFS});
    rig.plan(4);
    const strap = rig.q(".strap");
    T(strap, {cx: 194, cy: 302});
    const bl = GND.bolts.map(([x, y]) => ({x, y, size: 10, r: 7.5, hit: 18}));
    rig.addBolts(bl);
    await unscrew(rig, bl, 10, "Открути провод массы", [194, 302]);
    await takeOff(rig, strap, "Сними окисленный провод", "Он позеленел — потяни", [194, 300, 194, 460], [0, 380, 0]);
    strap.innerHTML = GND.strap(true) + tag(194, 250, 0, "НОВЫЙ");
    await putOn(rig, strap, "Поставь новый провод", "Подтащи его к болтам", [194, 302], {x: 0, y: 300}, [194, 460, 194, 310]);
    await screwIn(rig, bl, 10, "Затяни оба болта", [194, 302]);
    return {title: "Провод массы заменён", sub: "Новый провод массы — без окислов"};
  },
  fuse: rig => boxScene(rig, {}, "fuse"),
  relay: rig => boxScene(rig, {}, "relay"),
  async oil_pan_gasket(rig) {
    rig.mount(`${UNDER_BG}<g class="lift"><g>${PAN.block}</g><g class="gk">${PAN.gasket(false)}${bad(ring(80, 180, 340, 356, 14, 14))}</g><g class="pan">${PAN.pan(false)}${bad("M80,194 Q80,180 94,180 H326 Q340,180 340,194 V342 Q340,356 326,356 H94 Q80,356 80,342 Z")}</g>${label(210, 150, "ПОДДОН ДВИГАТЕЛЯ")}</g>${UNDER_FLOOR}`, {defs: ENGINE_DEFS});
    rig.plan(8);
    const lift = rig.q(".lift"), pan = rig.q(".pan"), gk = rig.q(".gk"), lb = rig.q(".lbl");
    [lift, pan, gk].forEach(g => T(g)); T(pan, {cx: 210, cy: 268}); T(gk, {cx: 210, cy: 268});
    await liftUp(rig, [lift]);
    const bl = PAN.bolts.map(([x, y]) => ({x, y, size: 10, r: 7.5, hit: 16}));
    rig.addBolts(bl);
    lb.style.display = "none";
    await unscrew(rig, bl, 10, "Открути 6 болтов поддона", [210, 268]);
    await takeOff(rig, pan, "Сними поддон", "Потяни поддон вниз", [210, 300, 210, 410], [0, 360, 0]);
    pan.innerHTML = PAN.pan(true);
    await takeOff(rig, gk, "Сними старую прокладку", "Она в масле и рассохлась — потяни", [92, 268, 40, 380]);
    gk.innerHTML = PAN.gasket(true) + tag(210, 168, 0);
    await putOn(rig, gk, "Положи новую прокладку", "Подтащи её на привалочную плоскость", [210, 268], {x: -320, y: 120}, [130, 400, 200, 290]);
    await putOn(rig, pan, "Поставь поддон на место", "Подними поддон к блоку", [210, 268], {x: 0, y: 330}, [210, 430, 210, 300]);
    await screwIn(rig, bl, 10, "Закрути 6 болтов", [210, 268]);
    await liftDown(rig, [lift], bl);
    return {title: "Прокладка поддона заменена", sub: "Поддон сухой — масло больше не капает"};
  },
  async crank_seal(rig) {
    rig.mount(`${UNDER_BG}<g class="lift"><g>${CRANK.block}</g><g class="seal">${CRANK.seal(false)}${bad(circ(210, 262, 48))}</g><g class="pul">${CRANK.pulley()}</g>${label(210, 118, "ПЕРЕДНИЙ САЛЬНИК КОЛЕНВАЛА")}</g>${UNDER_FLOOR}`, {defs: ENGINE_DEFS});
    rig.plan(8);
    const lift = rig.q(".lift"), pul = rig.q(".pul"), seal = rig.q(".seal");
    [lift, pul, seal].forEach(g => T(g, {cx: 210, cy: 262}));
    await liftUp(rig, [lift]);
    const bl = CRANK.bolts.map(([x, y]) => ({x, y, size: 13, r: 9, hit: 20}));
    rig.addBolts(bl);
    await unscrew(rig, bl, 13, "Открути болт шкива", null);
    await takeOff(rig, pul, "Сними шкив коленвала", "Потяни шкив на себя", [210, 262, 330, 400], [420, 200, 30]);
    await takeOff(rig, seal, "Выковырни старый сальник", "Он задубел и течёт — потяни", [210, 262, 110, 390]);
    seal.innerHTML = CRANK.seal(true) + tag(210, 204, 0);
    await putOn(rig, seal, "Вставь новый сальник", "Запрессуй его на место", [210, 262], {x: -300, y: 120}, [120, 390, 205, 275]);
    await putOn(rig, pul, "Надень шкив обратно", "Посади шкив на вал", [210, 262], {x: 300, y: 120}, [320, 400, 215, 275]);
    await screwIn(rig, bl, 13, "Затяни болт шкива", null);
    await liftDown(rig, [lift], bl);
    return {title: "Сальник коленвала заменён", sub: "Новый сальник — течи больше нет"};
  },
  async gearbox_kit(rig) {
    rig.mount(`${UNDER_BG}<g class="lift"><g>${BOX.block}</g><g class="pack">${BOX.pack(false)}${bad(circ(210, 268, 104))}</g><g class="cov">${BOX.cover()}</g>${label(210, 112, "АВТОМАТИЧЕСКАЯ КОРОБКА")}</g>${UNDER_FLOOR}`, {defs: ENGINE_DEFS});
    rig.plan(8);
    const lift = rig.q(".lift"), cov = rig.q(".cov"), pack = rig.q(".pack");
    [lift, cov, pack].forEach(g => T(g, {cx: 210, cy: 268}));
    await liftUp(rig, [lift]);
    const bl = BOX.bolts.map(([x, y]) => ({x, y, size: 13, r: 7.5, hit: 16}));
    rig.addBolts(bl);
    await unscrew(rig, bl, 13, "Открути 6 болтов крышки", [210, 268]);
    await takeOff(rig, cov, "Сними крышку коробки", "Потяни крышку вниз", [210, 300, 210, 420], [0, 380, 0]);
    await takeOff(rig, pack, "Вынь сгоревшие фрикционы", "Пакет весь чёрный — тяни его", [210, 268, 90, 400]);
    pack.innerHTML = BOX.pack(true) + tag(210, 160, 0, "РЕМКОМПЛЕКТ");
    await putOn(rig, pack, "Поставь новый пакет фрикционов", "Подтащи его в корпус", [210, 268], {x: -320, y: 120}, [110, 400, 205, 280]);
    await putOn(rig, cov, "Закрой крышку", "Подними крышку на место", [210, 268], {x: 0, y: 340}, [210, 440, 210, 300]);
    await screwIn(rig, bl, 13, "Закрути 6 болтов", [210, 268]);
    await liftDown(rig, [lift], bl);
    return {title: "Коробка перебрана", sub: "Новые фрикционы — передачи щёлкают мягко"};
  },
  async gearbox_oil(rig) {
    rig.mount(`${UNDER_BG}<g class="lift"><g>${BOX.block}</g><g>${BOX.cover()}</g>
      <g class="fill"><rect x="300" y="166" width="30" height="20" rx="5" fill="#2b2e33"/></g>
      ${label(210, 112, "АВТОМАТИЧЕСКАЯ КОРОБКА")}</g>
      ${UNDER_FLOOR}
      <g class="stream" opacity="0"><path d="M210,330 Q206,380 212,446" stroke="#2a1c0b" stroke-width="10" stroke-linecap="round" fill="none"/></g>
      <g class="basin"><ellipse cx="210" cy="478" rx="74" ry="7" fill="rgba(0,0,0,.25)"/><path d="M140,436 H280 L266,476 H154 Z" fill="#3a3e45" stroke="#22252a" stroke-width="3"/>
        <path d="M140,436 H280" stroke="#8b929b" stroke-width="5" stroke-linecap="round"/><rect class="lvl" x="156" y="472" width="108" height="0" fill="#2a1c0b"/>
        ${label(210, 500, "ТАЗ ПОД МАСЛО")}</g>`, {defs: ENGINE_DEFS});
    rig.plan(8);
    const lift = rig.q(".lift"), basin = rig.q(".basin"), stream = rig.q(".stream"), lvl = rig.q(".lvl");
    T(lift); T(basin, {cx: 210, cy: 456}); basin.style.display = "none";
    await liftUp(rig, [lift]);
    await rig.step("Подставь ёмкость под слив", "Перетащи таз под коробку");
    await rig.arrive(basin, {x: -260, y: 20}, {x: -160, y: 20}, 500);
    await rig.drag(basin, {mode: "place", center: {x: 210, y: 456}, target: {x: 210, y: 456}, snap: 40, guide: autoGuide(rig, basin, [50, 476, 205, 470], 160, 0)});
    SFX.place(); basin.querySelector(".lbl")?.remove();
    const plug = [{x: 210, y: 300, size: 13, r: 9, hit: 20}];
    rig.addBolts(plug);
    rig.pin("СЛИВНАЯ ПРОБКА", 210, 272, 1);
    await unscrew(rig, plug, 13, "Открути сливную пробку", null);
    await rig.step("Слей старое масло", "Оно чёрное и пахнет гарью — ждём");
    stream.setAttribute("opacity", 1);
    await tween(2200, k => { lvl.setAttribute("y", f1(472 - 22 * k)); lvl.setAttribute("height", f1(22 * k)); stream.setAttribute("opacity", f1(k < .85 ? 1 : (1 - k) / .15)); }, E.lin);
    await screwIn(rig, plug, 13, "Закрути сливную пробку", null);
    rig.pin("ЗАЛИВНАЯ ГОРЛОВИНА", 300, 118, 1);
    await rig.step("Залей новое масло", "Нажми на заливную горловину");
    await rig.tapAt(315, 144, 30);
    SFX.wipe && SFX.wipe(); hap("medium");
    await liftDown(rig, [lift], plug);
    return {title: "Масло в коробке заменено", sub: "Свежее масло АКПП — передачи переключаются мягко"};
  },
  async ac_compressor(rig) {
    rig.mount(`${COMP.bay}<g class="belt">${COMP.belt()}</g><g class="comp">${COMP.comp(false)}${bad(COMP.outline)}</g>${label(243, 194, "КОМПРЕССОР КОНДИЦИОНЕРА")}`, {defs: ENGINE_DEFS});
    rig.plan(6);
    const comp = rig.q(".comp"), belt = rig.q(".belt"), lb = rig.q(".lbl");
    T(comp, {cx: 243, cy: 278});
    await rig.step("Сними приводной ремень", "Нажми на ремень — ослабим натяжитель");
    await rig.tapAt(160, 380, 34);
    SFX.lift(); await tween(380, k => belt.setAttribute("opacity", f1(1 - k))); belt.style.pointerEvents = "none";
    lb.style.display = "none";
    const bl = COMP.bolts.map(([x, y]) => ({x, y, size: 13, r: 7.5, hit: 16}));
    rig.addBolts(bl);
    await unscrew(rig, bl, 13, "Открути 3 болта компрессора", [243, 278]);
    await takeOff(rig, comp, "Сними старый компрессор", "Потяни компрессор на себя", [243, 278, 150, 430]);
    comp.innerHTML = COMP.comp(true) + tag(243, 214, 0);
    await putOn(rig, comp, "Поставь новый компрессор", "Подтащи его на кронштейн", [243, 278], {x: -300, y: 130}, [130, 420, 238, 290]);
    await screwIn(rig, bl, 13, "Закрути 3 болта", [243, 278]);
    await rig.step("Надень ремень", "Нажми на шкив компрессора");
    await rig.tapAt(243, 278, 40);
    SFX.place(); await tween(380, k => belt.setAttribute("opacity", f1(k)));
    return {title: "Компрессор заменён", sub: "Кондиционер снова дует холодом"};
  },
  async roof(rig) {
    rig.mount(`${ROOF.car}<g class="rf">${ROOF.roof(false)}${bad(ROOF.outline)}</g>`, {defs: ENGINE_DEFS});
    rig.plan(4);
    const rf = rig.q(".rf"); T(rf, {cx: 210, cy: 284});
    const bl = ROOF.bolts.map(([x, y]) => ({x, y, size: 10, r: 7, hit: 15}));
    rig.addBolts(bl);
    await unscrew(rig, bl, 10, "Открути 6 креплений крыши", [210, 284]);
    await takeOff(rig, rf, "Сними мятую крышу", "Потяни крышу вбок", [210, 284, 380, 300], [440, 40, 15]);
    rf.innerHTML = ROOF.roof(true) + tag(210, 196, 0);
    await putOn(rig, rf, "Положи новую крышу", "Подтащи её на кузов", [210, 284], {x: 300, y: 40}, [380, 300, 215, 288]);
    await screwIn(rig, bl, 10, "Закрути 6 креплений", [210, 284]);
    return {title: "Крыша заменена", sub: "Новая крыша без вмятин и перекраса"};
  },
  async trunk(rig, o = {}) {
    rig.mount(`${TRUNK.car}<g class="lid">${TRUNK.lid(false)}${bad(TRUNK.outline)}</g>${label(210, 300, "КРЫШКА БАГАЖНИКА")}`, {defs: ENGINE_DEFS});
    rig.plan(o.removed ? 2 : 4);
    const lid = rig.q(".lid"), lb = rig.q(".lbl"); T(lid, {cx: 210, cy: 188});
    const bl = TRUNK.bolts.map(([x, y]) => ({x, y, size: 10, r: 7, hit: 15, ang: 90}));
    lb.style.display = "none";
    if (o.removed) lid.style.display = "none";   // крышки нет — сразу ставим новую
    else {
      rig.addBolts(bl);
      await unscrew(rig, bl, 10, "Открути 4 болта петель", [210, 188]);
      await takeOff(rig, lid, "Сними крышку багажника", "Потяни её вверх", [210, 190, 210, 60], [0, -360, 0]);
    }
    lid.innerHTML = TRUNK.lid(true) + tag(210, 118, 0);
    await putOn(rig, lid, "Поставь новую крышку", o.removed ? "Крышки нет — опусти новую на петли" : "Опусти её на петли", [210, 188], {x: 0, y: -280}, [210, 40, 210, 180]);
    if (o.removed) rig.addBolts(bl);
    await screwIn(rig, bl, 10, "Закрути 4 болта", [210, 188]);
    return {title: o.removed ? "Крышка багажника установлена" : "Крышка багажника заменена", sub: "Новая крышка в цвет кузова"};
  },
};

// =====================================================================
// какая сцена у какой работы
// =====================================================================
const WHEEL_NAMES = {fl: "переднее левое", fr: "переднее правое", rl: "заднее левое", rr: "заднее правое"};
function sceneFor(job) {
  if (job.combo) return ["engine", {variant: "multi", list: job.combo, title: job.title, zone: "hood"}];
  if (job.wheelList) return ["wheel", {list: job.wheelList, variant: job.wheelList[0], pos: job.pos, where: WHEEL_NAMES[job.pos] + " колесо", title: job.title, zone: "wheel_" + job.pos}];
  const p = job.part, i = +(String(job.id).split(":")[1] || 0) || 0;
  const t = job.title;
  if (p === "tire") { const pos = ["fl", "fr", "rl", "rr"][i % 4]; return ["wheel", {variant: "tire", pos, where: WHEEL_NAMES[pos] + " колесо", title: `Шина · ${WHEEL_NAMES[pos]}`, zone: "wheel_" + pos}]; }
  if (p === "brake_disc") { const pos = i % 2 ? "fr" : "fl"; return ["wheel", {variant: "disc", pos, title: `${t} · ${pos === "fl" ? "левый" : "правый"}`, zone: "wheel_" + pos}]; }
  if (p === "brake_pads") return ["wheel", {variant: "pads", pos: "fl", title: t, zone: "wheel_fl"}];
  if (p === "arm_l" || p === "arm_r") { const pos = p === "arm_l" ? "fl" : "fr"; return ["wheel", {variant: "arm", pos, title: t, zone: "wheel_" + pos}]; }
  if (p === "strut_l" || p === "strut_r") { const pos = p === "strut_l" ? "fl" : "fr"; return ["wheel", {variant: "strut", pos, title: t, zone: "wheel_" + pos}]; }
  const removed = !!job.removed;
  if (/_door$/.test(p)) return ["door", {pos: p.slice(0, 2), title: t, zone: p, removed}];
  if (/_fender$/.test(p)) return ["fender", {pos: p.slice(0, 2), title: t, zone: p, removed}];
  if (p === "sill_l" || p === "sill_r") return ["sill", {side: p.slice(-1), title: t, zone: p}];
  if (p === "valve_gasket") return ["engine", {variant: "valve", title: t, zone: "hood"}];
  if (p === "spark_plugs") return ["engine", {variant: "plugs", title: t, zone: "hood"}];
  if (p === "ignition_coil") return ["engine", {variant: "coil", title: t, zone: "hood"}];
  if (p === "headlight_l" || p === "headlight_r") return ["front", {variant: "headlight", side: p.slice(-1), title: t, zone: "front", removed}];
  if (p === "fbumper") return ["front", {variant: "bumper", title: t, zone: "front", removed}];
  if (p === "rbumper") return ["front", {variant: "bumper", rear: true, title: t, zone: "rear", removed}];
  if (p === "hood") return ["front", {variant: "hood", title: t, zone: "hood", removed}];
  if (["battery", "alternator", "ground_strap", "fuse", "relay"].includes(p)) return ["uni", {part: p, title: t, zone: "hood"}];
  if (UNI[p]) return ["uni", {part: p, removed, title: t, zone: {roof: "roof", trunk: "rear", windshield: "hood", ac_compressor: "hood"}[p] || "under"}];
  return ["uni", {part: "oil_pan_gasket", title: t, zone: "under"}];
}

return {run, sceneFor, unlock: () => SFX.unlock(), sfx: SFX};
})();
