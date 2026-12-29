// Файлы игры: адреса с отпечатком содержимого и память телефона.
// Assets.url("vendor/three.min.js") — адрес с ?h=…: пока файл не изменился, телефон берёт его у себя, не спрашивая сервер.
// Assets.bin("/static/models/e34.bin") — 3D-модель. Лежит в памяти телефона (IndexedDB): обычный кеш Telegram
// маленький и большие файлы забывает, из-за этого модели качались при каждом входе.
window.Assets = (() => {
  const MAP = window.__ASSETS || {};
  const url = p => "/static/" + p + (MAP[p] ? "?h=" + MAP[p] : "");
  const KEEP = 4e6;                       // полные модели для музея (6–7 МБ) не храним: их смотрят редко
  let dbP = null;
  const flag = v => { try { if (v === undefined) return localStorage.getItem("assets-idb"); localStorage.setItem("assets-idb", v); } catch (e) {} return null; };
  const later = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);

  function db() {
    if (!dbP) dbP = later(new Promise(res => {
      try {
        const q = indexedDB.open("perekup-assets", 1);
        q.onupgradeneeded = () => q.result.createObjectStore("files");
        q.onsuccess = () => { q.result.onversionchange = () => q.result.close(); res(q.result); };
        q.onerror = q.onblocked = () => res(null);
      } catch (e) { res(null); }
    }), 1500);                            // на части iPhone открытие иногда зависает — тогда просто качаем
    return dbP;
  }
  async function read(key) {
    const d = await db();
    if (!d) return null;
    return later(new Promise(res => {
      try { const q = d.transaction("files").objectStore("files").get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); }
    }), 2500);
  }
  async function write(key, rec) {
    const d = await db();
    if (!d) return;
    try {
      const t = d.transaction("files", "readwrite");
      t.objectStore("files").put(rec, key);
      t.oncomplete = () => flag("1");
      t.onerror = t.onabort = () => flag("0");      // нет места — больше не надеемся, хватит обычного кеша
    } catch (e) { flag("0"); }
  }
  async function get(u, opts) {
    const r = await fetch(u, opts);
    if (!r.ok) throw new Error("файл не загрузился: " + r.status);
    return r.arrayBuffer();
  }

  const now = {};                         // адрес → что уже качается: две сцены не тянут одно и то же дважды
  function bin(path) {
    const m = String(path).match(/^\/static\/(.+)\.bin(?:\?.*)?$/);
    return m ? keep(m[1] + ".pk") : get(path);             // не наш файл: например, модель под покрывалом на торгах
  }
  // Любой файл игры, который жалко качать каждый раз: 3D-модели, фон меню
  function keep(p) {
    const h = MAP[p];
    if (now[p]) return now[p].then(b => b.slice(0));
    const job = (async () => {
      if (!h) return get(url(p));
      const mine = flag() !== "0" ? await read(p) : null;
      if (mine && mine.h === h && mine.b && mine.b.byteLength) return mine.b;
      const b = await get(url(p), flag() === "1" ? {cache: "no-store"} : undefined);     // хранится у нас — в кеше страницы не нужен
      if (b.byteLength <= KEEP && flag() !== "0") setTimeout(() => write(p, {h, b: b.slice(0)}), 2500);
      return b;
    })();
    now[p] = job;
    const free = () => { if (now[p] === job) delete now[p]; };
    job.then(free, free);
    return job;
  }

  // ---- распаковка (tools/models/pack.py): столбцы по байтам, числа — разности с соседом ----
  function reader(buf, o) {
    const d = new Uint8Array(buf);
    return {
      raw(n) { const a = d.slice(o, o + n); o += n; return a; },
      u16(nv, n) {
        const out = new Uint16Array(nv * n);
        for (let k = 0; k < n; k++) {
          const lo = o, hi = o + nv; o += nv * 2;
          for (let i = 0, v = 0, j = k; i < nv; i++, j += n) { const z = d[lo + i] | d[hi + i] << 8; v = v + (z >>> 1 ^ -(z & 1)) & 65535; out[j] = v; }
        }
        return out;
      },
      u8(nv, n) {
        const out = new Uint8Array(nv * n);
        for (let k = 0; k < n; k++) { for (let i = 0, v = 0, j = k; i < nv; i++, j += n) { const z = d[o + i]; v = v + (z >>> 1 ^ -(z & 1)) & 255; out[j] = v; } o += nv; }
        return out;
      },
      tri(nt) {
        const out = new Uint32Array(nt * 3), col = c => { const p = o + c * nt * 3; return i => { const z = d[p + i] | d[p + nt + i] << 8 | d[p + nt * 2 + i] << 16; return z & 1 ? -(z + 1 >>> 1) : z >>> 1; }; };
        const A = col(0), B = col(1), C = col(2);
        for (let i = 0, a = 0, j = 0; i < nt; i++, j += 3) { a += A(i); out[j] = a; out[j + 1] = a + B(i); out[j + 2] = a + C(i); }
        o += nt * 9;
        return out;
      },
    };
  }
  return {url, bin, keep, reader};
})();
