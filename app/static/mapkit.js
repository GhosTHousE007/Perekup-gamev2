// Мини-движок карт: щипок, перетаскивание с инерцией, двойной тап, плавный перелёт камеры.
// Используется картой России и картой города.
(() => {
    const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    function PanZoom(box, layer, opts) {
        // box — контейнер (pointer-события), layer — <g>, который двигаем; opts: {w, h, maxZoom, onChange, pad}
        const pz = { k: 1, x: 0, y: 0, minK: 1, maxK: 4, w: opts.w, h: opts.h };
        const ptrs = new Map();
        let last = null, vel = { x: 0, y: 0, t: 0 }, inertia = null, anim = null, lastTap = 0, moved = 0, multi = false;
        const vw = () => box.clientWidth, vh = () => box.clientHeight;

        function fitK() { return Math.min(vw() / pz.w, vh() / pz.h); }
        function clamp() {
            const W = pz.w * pz.k, H = pz.h * pz.k;
            const slack = opts.slack ?? 0.18;
            if (W <= vw()) pz.x = (vw() - W) / 2; else pz.x = Math.min(vw() * slack, Math.max(vw() - W - vw() * slack, pz.x));
            if (H <= vh()) pz.y = (vh() - H) / 2; else pz.y = Math.min(vh() * slack, Math.max(vh() - H - vh() * slack, pz.y));
        }
        function apply() {
            layer.setAttribute("transform", `translate(${pz.x.toFixed(2)},${pz.y.toFixed(2)}) scale(${pz.k.toFixed(5)})`);
            opts.onChange && opts.onChange(pz);
        }
        function zoomAt(sx, sy, k) {
            k = Math.max(pz.minK, Math.min(pz.maxK, k));
            const mx = (sx - pz.x) / pz.k, my = (sy - pz.y) / pz.k;
            pz.k = k; pz.x = sx - mx * k; pz.y = sy - my * k;
        }
        function stop() { cancelAnimationFrame(inertia); cancelAnimationFrame(anim); inertia = anim = null; }
        function local(e) { const r = box.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

        function down(e) {
            stop();
            box.setPointerCapture?.(e.pointerId);
            ptrs.set(e.pointerId, local(e));
            if (ptrs.size === 1) { moved = 0; multi = false; } else multi = true;
            last = null;
            vel = { x: 0, y: 0, t: performance.now() };
        }
        function move(e) {
            if (!ptrs.has(e.pointerId)) return;
            ptrs.set(e.pointerId, local(e));
            const p = [...ptrs.values()];
            const cx = p.reduce((s, q) => s + q[0], 0) / p.length, cy = p.reduce((s, q) => s + q[1], 0) / p.length;
            const d = p.length > 1 ? Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) : 0;
            if (last && last.n === p.length) {
                const dx = cx - last.cx, dy = cy - last.cy;
                moved += Math.abs(dx) + Math.abs(dy);
                if (p.length > 1 && last.d > 0) zoomAt(cx, cy, pz.k * d / last.d);
                pz.x += dx; pz.y += dy;
                // скорость сглаживаем: события двух пальцев приходят почти одновременно
                const now = performance.now(), dt = Math.max(12, now - vel.t);
                vel = { x: vel.x * 0.4 + dx / dt * 16 * 0.6, y: vel.y * 0.4 + dy / dt * 16 * 0.6, t: now };
                clamp(); apply();
            }
            last = { cx, cy, d, n: p.length };
        }
        function up(e) {
            if (!ptrs.has(e.pointerId)) return;
            ptrs.delete(e.pointerId);
            last = null;
            if (ptrs.size) return;
            const now = performance.now();
            if (moved < 8) {
                if (now - lastTap < 320) { const [sx, sy] = local(e); flyZoom(sx, sy, pz.k * 2.2); lastTap = 0; return; }
                lastTap = now;
                return;
            }
            // после щипка карта не «улетает» по инерции
            if (!multi && now - vel.t < 80 && Math.hypot(vel.x, vel.y) > 1) {
                const step = () => {
                    vel.x *= 0.93; vel.y *= 0.93;
                    pz.x += vel.x; pz.y += vel.y; clamp(); apply();
                    if (Math.hypot(vel.x, vel.y) > 0.3) inertia = requestAnimationFrame(step);
                };
                inertia = requestAnimationFrame(step);
            }
        }
        function wheel(e) {
            e.preventDefault(); stop();
            const [sx, sy] = local(e);
            zoomAt(sx, sy, pz.k * Math.exp(-e.deltaY * 0.0022)); clamp(); apply();
        }
        function flyZoom(sx, sy, k) {
            k = Math.max(pz.minK, Math.min(pz.maxK, k));
            const mx = (sx - pz.x) / pz.k, my = (sy - pz.y) / pz.k;
            flyTo(mx, my, k, 520, [sx, sy]);
        }
        // Перелёт камеры: точка (mx, my) карты окажется в центре (или в at) при зуме k.
        function flyTo(mx, my, k, ms = 900, at = null, arc = true) {
            stop();
            k = Math.max(pz.minK, Math.min(pz.maxK, k));
            const ax = at ? at[0] : vw() / 2, ay = at ? at[1] : vh() / 2;
            const from = { k: pz.k, x: pz.x, y: pz.y };
            const tx = ax - mx * k, ty = ay - my * k;
            const t0 = performance.now();
            // лёгкий «отлёт» на длинных перелётах — как в картах
            const far = arc && Math.hypot((from.x - tx) / vw(), (from.y - ty) / vh()) > 0.8 && ms > 600;
            return new Promise(res => {
                const step = now => {
                    const t = Math.min(1, (now - t0) / ms), e = ease(t);
                    let kk = from.k + (k - from.k) * e;
                    if (far) kk *= 1 - 0.35 * Math.sin(Math.PI * t);
                    // интерполируем центр, а не сдвиг — так перелёт ровнее
                    const cx0 = (vw() / 2 - from.x) / from.k, cy0 = (vh() / 2 - from.y) / from.k;
                    const cx1 = (ax - tx) / k, cy1 = (ay - ty) / k;
                    const cx = cx0 + (cx1 - cx0) * e, cy = cy0 + (cy1 - cy0) * e;
                    const axx = vw() / 2 + (ax - vw() / 2) * e, ayy = vh() / 2 + (ay - vh() / 2) * e;
                    pz.k = kk; pz.x = axx - cx * kk; pz.y = ayy - cy * kk;
                    if (t >= 1) { pz.k = k; pz.x = tx; pz.y = ty; clamp(); }
                    apply();
                    if (t < 1) anim = requestAnimationFrame(step); else { anim = null; res(); }
                };
                anim = requestAnimationFrame(step);
            });
        }
        function fitBox(x0, y0, x1, y1, ms = 900, padPx = 40) {
            const k = Math.min((vw() - padPx * 2) / Math.max(1, x1 - x0), (vh() - padPx * 2) / Math.max(1, y1 - y0));
            return flyTo((x0 + x1) / 2, (y0 + y1) / 2, k, ms, null, false);
        }
        function reset() {
            pz.minK = fitK() * (opts.minFit ?? 1);
            pz.maxK = fitK() * (opts.maxZoom || 6);
            pz.k = fitK(); clamp(); apply();
        }

        box.addEventListener("pointerdown", down);
        box.addEventListener("pointermove", move);
        box.addEventListener("pointerup", up);
        box.addEventListener("pointercancel", up);
        box.addEventListener("wheel", wheel, { passive: false });
        reset();
        return {
            state: pz, flyTo, fitBox, reset, apply,
            zoomBy: f => flyZoom(vw() / 2, vh() / 2, pz.k * f),
            toScreen: (mx, my) => [mx * pz.k + pz.x, my * pz.k + pz.y],
            destroy: () => { stop(); box.removeEventListener("pointerdown", down); box.removeEventListener("pointermove", move); box.removeEventListener("pointerup", up); box.removeEventListener("pointercancel", up); box.removeEventListener("wheel", wheel); },
            moved: () => moved,
        };
    }

    // Раскладка подписей без наложений. items: [{el, x, y, w, h, prio, show, center, abs, own}],
    // blockers — занятые прямоугольники (точки городов, уже поставленные подписи). Возвращает поставленные.
    function placeLabels(items, vw, vh, blockers = []) {
        const taken = blockers.slice(), placed = [];
        const hit = (r, own) => taken.some(t => (!own || t.id !== own) && r.x < t.x + t.w && r.x + r.w > t.x && r.y < t.y + t.h && r.y + r.h > t.y);
        items.sort((a, b) => b.prio - a.prio);
        for (const it of items) {
            if (!it.show) { it.el.style.opacity = 0; continue; }
            const g = 10;
            const cands = it.center ? [[it.x - it.w / 2, it.y - it.h / 2], [it.x - it.w * 0.15, it.y - it.h / 2], [it.x - it.w / 2, it.y + it.h * 0.7],
                                       [it.x - it.w / 2, it.y - it.h * 1.7], [it.x - it.w * 0.85, it.y - it.h / 2]]
                : [[it.x + g, it.y - it.h / 2], [it.x - g - it.w, it.y - it.h / 2], [it.x - it.w / 2, it.y - g - it.h], [it.x - it.w / 2, it.y + g],
                   [it.x + g - 2, it.y - it.h - 2], [it.x + g - 2, it.y + 2], [it.x - g - it.w + 2, it.y - it.h - 2], [it.x - g - it.w + 2, it.y + 2]];
            let ok = null;
            for (const [x, y] of cands) {
                const r = { x, y, w: it.w, h: it.h };
                if (x < -4 || y < -4 || x + it.w > vw + 4 || y + it.h > vh + 4) continue;
                if (!hit(r, it.own)) { ok = r; break; }
            }
            if (!ok && it.force) {
                // «ты здесь» и выбранный город подписываем всегда — даже если тесно
                for (const [x, y] of cands) if (x >= -4 && y >= -4 && x + it.w <= vw + 4 && y + it.h <= vh + 4) { ok = { x, y, w: it.w, h: it.h }; break; }
            }
            if (!ok) { it.el.style.opacity = 0; continue; }
            taken.push(ok); placed.push(ok);
            it.el.style.opacity = 1;
            it.el.style.transform = it.abs ? `translate(${ok.x.toFixed(1)}px, ${ok.y.toFixed(1)}px)`
                                           : `translate(${(ok.x - it.x).toFixed(1)}px, ${(ok.y - it.y).toFixed(1)}px)`;
        }
        return placed;
    }

    window.MapKit = { PanZoom, placeLabels, ease };
})();
