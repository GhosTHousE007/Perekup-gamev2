// Диагностический сканер: планшет на проводе, скан блоков 0–100%, коды ошибок с описанием.
window.Scanner = (() => {
const MODULES = [["DME", "Двигатель"], ["EGS", "Коробка передач"], ["ABS", "Тормоза ABS"], ["SRS", "Подушки безопасности"], ["IHKA", "Климат"], ["KOMBI", "Приборная панель"], ["ZKE", "Центральный замок"], ["EWS", "Иммобилайзер"]];
const $ = id => document.getElementById(id);
const wait = ms => new Promise(r => setTimeout(r, ms));
const fmt = n => Number(n || 0).toLocaleString("ru-RU").replace(/,/g, " ");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
let run = 0, onClose = null, bound = false, scene, screen;

function haptic(kind) {
  try {
    const h = window.Telegram?.WebApp?.HapticFeedback;
    if (!h) return;
    if (kind === "light") h.impactOccurred("light");
    else h.notificationOccurred(kind);
  } catch (e) {}
}
function show(id) { ["sc-pBoot", "sc-pScan", "sc-pRes"].forEach(p => $(p).classList.toggle("show", p === id)); }

function layoutCable() {
  const dash = scene.querySelector(".sc-dash").getBoundingClientRect(), tab = $("sc-tab").getBoundingClientRect();
  const x0 = innerWidth / 2, y0 = dash.height * .72, x1 = tab.left + tab.width * .72, y1 = innerHeight - tab.height - 14 + 4;
  const d = `M${x0} ${y0} C ${x0} ${y0 + 90}, ${x1 + 60} ${y1 - 120}, ${x1} ${y1}`;
  for (const p of [$("sc-c1"), $("sc-c2")]) { p.setAttribute("d", d); p.style.setProperty("--len", p.getTotalLength()); }
  for (const id of ["sc-plug", "sc-spark"]) Object.assign($(id).style, {left: x0 + "px", top: y0 + "px"});
}

function bind() {
  if (bound) return;
  bound = true;
  scene = $("sc-scene"); screen = $("sc-screen");
  $("sc-close").onclick = close;
  $("sc-shade").onclick = close;
  addEventListener("resize", () => scene.classList.contains("on") && layoutCable());
}

async function open(opts) {
  bind();
  const my = ++run;
  const scan = opts.scan || {errors: []};
  onClose = opts.onClose || null;
  $("sc-carName").textContent = opts.carName || "";
  scene.className = "sc-scene ready";
  $("sc-det").classList.remove("show"); show(null); $("sc-led").classList.remove("on");
  $("sc-bootBar").style.width = "0"; $("sc-progBar").style.width = "0"; $("sc-pct").textContent = "0";
  void scene.offsetWidth;
  layoutCable();
  scene.classList.add("on");
  await wait(650); if (my !== run) return;
  scene.classList.add("plugged");
  await wait(1000); if (my !== run) return;
  haptic("light");
  screen.classList.remove("boot"); void screen.offsetWidth; screen.classList.add("boot");
  $("sc-led").classList.add("on");
  show("sc-pBoot"); await wait(60); $("sc-bootBar").style.width = "100%";
  await wait(1300); if (my !== run) return;
  await doScan(scan, my);
}

async function doScan(scan, my) {
  show("sc-pScan");
  const bad = new Set((scan.errors || []).map(e => e.module || "DME"));
  $("sc-mods").innerHTML = MODULES.map(([k, n]) => `<div class="sc-mod" id="sc-m-${k}"><span>${k} · ${n}</span><em>…</em></div>`).join("");
  const total = 4200 + Math.random() * 900, t0 = performance.now();
  let lastMod = -1;
  await new Promise(resolve => {
    function tick(now) {
      if (my !== run) return resolve();
      const k = Math.min(1, (now - t0) / total);
      const p = Math.max(0, Math.min(100, Math.floor((k + Math.sin(k * 9) * .025) * 100)));
      $("sc-pct").textContent = p; $("sc-progBar").style.width = p + "%";
      const mi = Math.min(MODULES.length - 1, Math.floor(k * MODULES.length));
      if (mi !== lastMod) {
        if (lastMod >= 0) markMod(lastMod, bad);
        lastMod = mi;
        const el = $(`sc-m-${MODULES[mi][0]}`); el.classList.add("cur"); el.querySelector("em").textContent = "скан";
      }
      if (k < 1) requestAnimationFrame(tick);
      else { markMod(lastMod, bad); $("sc-pct").textContent = 100; $("sc-progBar").style.width = "100%"; resolve(); }
    }
    requestAnimationFrame(tick);
  });
  if (my !== run) return;
  await wait(500);
  haptic(scan.errors?.length || scan.mileage_rolled ? "warning" : "success");
  results(scan);
}
function markMod(i, bad) {
  const [k] = MODULES[i], el = $(`sc-m-${k}`);
  el.classList.remove("cur");
  const isBad = bad.has(k);
  el.classList.add(isBad ? "err" : "ok"); el.querySelector("em").textContent = isBad ? "ОШИБКА" : "OK";
}

function results(scan) {
  const errors = scan.errors || [];
  const rolled = !!scan.mileage_rolled;
  const miles = `<div class="sc-miles"><div>Одометр<b>${fmt(scan.odometer)} км</b></div><div class="${rolled ? "bad" : ""}">В блоке<b>${fmt(scan.ecu_mileage)} км</b></div></div>`;
  const rolledNote = rolled ? `<div class="sc-sum bad" style="margin:4px 0 0">Пробег скручен на ${fmt(scan.ecu_mileage - scan.odometer)} км</div>` : "";
  let html;
  if (errors.length) {
    html = `<div class="sc-sum bad">⚠ Найдено ошибок: ${errors.length}</div><div class="sc-list">` +
      errors.map((e, i) => `<button class="sc-ebtn" data-i="${i}" style="animation-delay:${i * .12}s"><span class="sc-code ${e.severity === "mid" ? "warn" : ""}">${esc(e.code)}</span><span>${esc(e.text)}</span><i>›</i></button>`).join("") +
      miles + rolledNote + `</div>`;
    $("sc-resHint").textContent = "нажми на ошибку";
  } else {
    html = `<div class="sc-noerr"><div class="sc-ring">✓</div><b>Ошибок не найдено</b><span>Все блоки ответили без замечаний</span></div>${miles}${rolledNote}`;
    $("sc-resHint").textContent = "";
  }
  $("sc-resBody").innerHTML = html;
  show("sc-pRes");
  $("sc-resBody").querySelectorAll(".sc-ebtn").forEach(b => b.onclick = () => detail(errors[+b.dataset.i]));
}

function detail(e) {
  const mod = MODULES.find(m => m[0] === e.module) || MODULES[0];
  $("sc-det").innerHTML = `<button class="sc-back" id="sc-back">‹ НАЗАД</button>
    <span class="sc-code ${e.severity === "mid" ? "warn" : ""}">${esc(e.code)}</span>
    <h3>${esc(e.text)}</h3>
    <div class="sc-sys">${mod[0]} · ${mod[1].toUpperCase()}<span class="sc-sev ${e.severity === "mid" ? "mid" : "hi"}">${e.severity === "mid" ? "СРЕДНЕ" : "СЕРЬЁЗНО"}</span></div>
    <p>${esc(e.description || "")}</p>
    <div class="sc-row"><span>Ремонт</span><b>${esc(e.repair || "—")}</b></div>
    <div class="sc-row"><span>Чем грозит</span><b style="text-align:right">${esc(e.risk || "—")}</b></div>`;
  $("sc-det").classList.add("show");
  haptic("light");
  $("sc-back").onclick = () => $("sc-det").classList.remove("show");
}

async function close() {
  const finished = scene.querySelector("#sc-pRes.show") !== null;
  run++;
  scene.classList.add("closing");
  await wait(450);
  scene.className = "sc-scene";
  const cb = onClose; onClose = null;
  cb && cb(finished);
}

return {open, close};
})();
