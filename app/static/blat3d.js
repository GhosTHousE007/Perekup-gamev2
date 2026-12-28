// Выпал блатной номер — сцена на весь экран. Чем выше рейтинг, тем она мощнее:
//   4 «Блатной» — жидкое золото, 5 «Легендарный» — кузница и огонь, 6 «Неприкасаемый» — космос и бриллианты.
// Рисует тем же рендером, что и пресс (press3d.js): второй видеоконтекст телефону не нужен.
//   const show = BlatShow.create({ T, R, canvas, low, shot }); show.play({ num, tier, marks, … }) → { step(dt), skip(), done }
window.BlatShow = (() => {
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, k) => a + (b - a) * k, rnd = (a, b) => a + Math.random() * (b - a);
    const E = {
        lin: k => k, in: k => k * k * k, in2: k => k * k, out: k => 1 - Math.pow(1 - k, 3), out5: k => 1 - Math.pow(1 - k, 5), io: k => k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2,
        back: k => { const c = 1.9; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); }, bell: k => Math.sin(k * Math.PI), pow: k => k >= 1 ? 1 : 1 - Math.pow(2, -9 * k),
    };

    // =================================================================
    // ШЕЙДЕРЫ
    // =================================================================
    const NOISE = `
        float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        vec2 h22(vec2 p){ float n = h2(p); return vec2(n, h2(p + n + 7.13)); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1., 0.)), f.x), mix(h2(i + vec2(0., 1.)), h2(i + vec2(1., 1.)), f.x), f.y); }
        float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + vec2(17.1, 9.2); a *= .5; } return s; }`;
    // комната с лампами, которая отражается в металле и камнях; sw — где сейчас бегущая лампа
    const STUDIO = `
        float sq(float x){ return x * x; }
        vec3 studio(vec3 d, float sw){
            float top = smoothstep(.18, .75, d.y) * 1.05, run = exp(-sq((d.x - sw) * 4.6)) * 2.4;
            float side = exp(-sq((d.x + .74) * 6.)) * .95 + exp(-sq((d.x - .8) * 7.)) * .75;
            return vec3(.05) + vec3(1., .97, .92) * (top + run + side) + vec3(.55, .68, 1.) * smoothstep(-.1, -.85, d.y) * .16;
        }`;
    const FULL = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }";
    const FIRE = "vec3 fire(float x){ return vec3(x * 1.75, x * x * .62, pow(x, 4.) * .22) * (.35 + .95 * x); }";

    // ---------- фоны: считаются в мелкой картинке и растягиваются ----------
    const BG = {
        4: `${NOISE} varying vec2 vUv; uniform float uT, uRay, uHit; uniform vec2 uView, uC;
        void main(){
            vec2 p = (vUv - .5) * uView, q = p - uC; float r = length(q * vec2(1., 1.12)); vec2 d = normalize(q + 1e-4);
            vec3 c = vec3(.0035, .0018, .0008) + vec3(.120, .042, .006) * exp(-r * r * .11) * (.55 + .6 * uHit) * uRay;
            float a = vn(d * 4.2 + vec2(uT * .13, -uT * .08)) * vn(d * 9.5 + vec2(-uT * .15, uT * .11) + 5.);
            c += vec3(1., .47, .085) * pow(a, 2.1) * 2.7 * uRay * exp(-r * .34) * (1. + uHit * .9);
            for (int i = 0; i < 2; i++) {
                float k = float(i), s = .62 + k * .55; vec2 g = p * s + vec2(k * 7.3 + sin(uT * .2 + k) * .3, -uT * (.10 + .06 * k)), id = floor(g), f = fract(g) - .5;
                vec2 o = (h22(id) - .5) * .5; float b = h2(id + 3.3), w = .10 + .17 * b, l = length(f - o);
                c += vec3(1., .46, .09) * (smoothstep(w, w - .05, l) * .7 + smoothstep(.05, .0, abs(l - w + .03)) * .5) * step(.56, b) * (.026 + .020 * sin(uT * 1.4 + b * 40.)) * uRay;
            }
            gl_FragColor = vec4(c, 1.);
        }`,
        5: `${NOISE} ${FIRE} varying vec2 vUv; uniform float uT, uFlame, uHit, uRay; uniform vec2 uView, uC;
        void main(){
            vec2 p = (vUv - .5) * uView; float y = p.y + uView.y * .5, t = uT;
            vec2 q = vec2(p.x * .62, p.y * .46 - t * 1.25), w = vec2(fbm(q + vec2(0., -t * .4)), fbm(q + vec2(5.2, 1.3 - t * .25)));
            float n = fbm(q * 1.55 + w * 1.9), h = max(.05, uFlame) * (.72 + .6 * vn(vec2(p.x * .8, t * .8)));
            float f = clamp(n * 1.85 - y / h * 1.22 - .10, 0., 1.); f = f * f * (1.35 - .35 * f);
            float r = length((p - uC) * vec2(.8, 1.1));
            vec3 c = vec3(.0030, .0010, .0009) + vec3(.062, .0052, .0007) * exp(-r * r * .13) * uRay * (.6 + 1.1 * uHit) * (.55 + .9 * n);
            c += vec3(.085, .0085, .0012) * exp(-y * .30) * min(1., uFlame * .5) * (.4 + 1.2 * w.x);
            c += fire(f) * min(1., uFlame);
            gl_FragColor = vec4(c, 1.);
        }`,
        6: `${NOISE} varying vec2 vUv; uniform float uT, uNeb, uAur, uCore, uHit, uRay; uniform vec2 uView, uC;
        void main(){
            vec2 p = (vUv - .5) * uView, q = p - uC, s = p * .17 + vec2(uT * .016, -uT * .010);
            vec2 w = vec2(fbm(s * 1.6 + 3.1), fbm(s * 1.6 + 9.7)); float n = fbm(s * 2.3 + w * 2.5 + uT * .02), m = fbm(s * 1.4 - w * 1.7 + 11.);
            vec3 c = vec3(.0010, .0016, .0055); n = smoothstep(.34, .86, n); m = smoothstep(.40, .88, m);
            c += (vec3(.004, .070, .215) * n * n * 1.25 + vec3(.150, .008, .235) * m * m * m * 1.5 + vec3(.0, .26, .30) * pow(n * m, 1.5) * 2.2) * uNeb;
            vec3 a = vec3(0.);
            for (int i = 0; i < 3; i++) {
                float k = float(i), yy = uC.y + 1.35 + k * 1.05 + .62 * sin(p.x * .62 + uT * .33 + k * 1.9) + .36 * sin(p.x * 1.45 - uT * .25 + k * 4.1), d = p.y - yy;
                float cur = d > 0. ? exp(-d * .62) : exp(d * 5.), st = .42 + .75 * vn(vec2(p.x * 3.6 + sin(uT * .23 + k) * .9, uT * .4 + k * 8.));
                a += mix(vec3(.02, 1., .62), vec3(.55, .12, 1.), clamp(d * .42 + k * .26, 0., 1.)) * cur * st * st * .17;
            }
            c += a * uAur; vec2 e = normalize(q + 1e-4); float r = length(q);
            float ra = vn(e * 5. + vec2(uT * .10, -uT * .07)) * vn(e * 11. + vec2(-uT * .12, uT * .09) + 5.);
            c += (.55 + .45 * cos(6.283 * (atan(q.y, q.x) * .32 + r * .10 - uT * .05 + vec3(0., .33, .67)))) * vec3(.60, .90, 1.15) * pow(ra, 2.2) * 2.1 * uRay * exp(-r * .30) * (1. + uHit);
            c += (vec3(.16, .52, 1.) * exp(-dot(q, q) * 1.5) + vec3(.02, .09, .24) * exp(-dot(q, q) * .28)) * uCore;
            gl_FragColor = vec4(c, 1.);
        }`,
    };

    // ---------- сам номер ----------
    // tM: r — всё, что нарисовано чёрным, g — высота выдавленных знаков, b — свечение вокруг них
    const PV = `varying vec2 vP; varying vec3 vN, vT, vB, vV; void main(){ vP = position.xy * 100.; vN = normalize(normalMatrix * vec3(0., 0., 1.)); vT = normalize(normalMatrix * vec3(1., 0., 0.)); vB = normalize(normalMatrix * vec3(0., 1., 0.));
        vec4 m = modelViewMatrix * vec4(position, 1.); vV = -m.xyz; gl_Position = projectionMatrix * m; }`;
    const plateFS = mode => `#define MODE ${mode}
        ${NOISE} ${STUDIO} varying vec2 vP; varying vec3 vN, vT, vB, vV;
        uniform sampler2D tP, tM, tBg; uniform float uT, uA, uW, uSw, uHit, uGlow, uCrack; uniform float uH[7]; uniform vec2 uRes;
        float sdR(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
        float heat(float x){ float z = x < 79. ? 0. : x < 134. ? 1. : x < 188. ? 2. : x < 246. ? 3. : x < 306. ? 4. : x < 395. ? 5. : 6., h = 0.; for (int i = 0; i < 7; i++) if (float(i) == z) h = uH[i]; return h; }
        vec3 vor(vec2 p){ vec2 i = floor(p), f = fract(p), id = vec2(0.); float a = 9., b = 9.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)), o = h22(i + g) * .8 + .1, r = g + o - f; float d = dot(r, r); if (d < a) { b = a; a = d; id = i + g; } else if (d < b) b = d; } return vec3(sqrt(b) - sqrt(a), id); }
        // редкие яркие блики-звёздочки, которые вспыхивают по очереди
        float glint(vec2 p, float s, float rare){ vec2 g = p / s, id = floor(g), f = fract(g) - .5 - (h22(id) - .5) * .6; float h = h2(id + 2.7); if (h < rare) return 0.; float k = pow(clamp(.5 + .5 * sin(uT * (1.4 + 2.2 * h2(id)) + h * 90.), 0., 1.), 14.), d = length(f); return k * (exp(-d * 15.) + .55 * exp(-abs(f.x) * 42. - abs(f.y) * 5.) + .55 * exp(-abs(f.y) * 42. - abs(f.x) * 5.)); }
        void main(){
            float sd = sdR(vP, vec2(260., 56.), 10.), al = clamp(.5 - sd / max(fwidth(sd), .001), 0., 1.); if (al < .004) discard;
            vec2 uv = vP / vec2(520., 112.) + .5, e = vec2(2.2 / 1040., 2.2 / 224.); vec3 m = texture2D(tM, uv).rgb, P = texture2D(tP, uv).rgb; P *= P;
            float hx = texture2D(tM, uv + vec2(e.x, 0.)).g - texture2D(tM, uv - vec2(e.x, 0.)).g, hy = texture2D(tM, uv + vec2(0., e.y)).g - texture2D(tM, uv - vec2(0., e.y)).g;
            float rim = smoothstep(-6.5, -1., sd); vec2 rg = vec2(sdR(vP + vec2(1., 0.), vec2(260., 56.), 10.), sdR(vP + vec2(0., 1.), vec2(260., 56.), 10.)) - sd;
            vec3 v = normalize(vV), n = normalize(vN - vT * (hx * 3.4 - rg.x * rim * .7) - vB * (hy * 3.4 - rg.y * rim * .7));
            if (dot(vN, v) < 0.) { vec3 k = studio(reflect(-v, -vN), uSw) * vec3(.62, .66, .72) * (.7 + .3 * vn(vP * vec2(.02, 1.4))); gl_FragColor = vec4(k, al); return; }
            vec3 r = reflect(-v, n), rs = reflect(-v, normalize(vN - vT * rg.x * rim * -.7 - vB * rg.y * rim * -.7)), L = normalize(vec3(-.35, .55, .9));
            float fr = .045 + .955 * pow(1. - max(dot(vN, v), 0.), 5.);
            vec3 paint = P * (.30 + .82 * max(dot(n, L), 0.)) + studio(rs, uSw) * fr * 1.1, c = paint; float a = al;
            #if MODE == 4
                float w = uv.x + (vn(vP * vec2(.035, .05) + uT * .6) - .5) * .10, k = smoothstep(uW, uW - .035, w), fw = exp(-abs(w - uW) * 30.) * step(-.08, uW) * step(uW, 1.14);
                vec3 sg = studio(r, uSw), gold = sg * vec3(.74, .325, .046) + vec3(.050, .017, .0012) + vec3(1.5, .92, .30) * pow(sg.r * .36, 3.5); gold += vec3(3.4, 2.5, 1.2) * glint(vP + v.xy * 40., 17., .55) * 1.5;
                vec3 lac = vec3(.0030, .0024, .0022) + studio(rs, uSw) * vec3(1., .86, .66) * (fr * .55 + .004) + vec3(2.2, 1.2, .30) * glint(vP, 23., .80) * .8 + vec3(1., .36, .03) * m.b * .010 * uGlow;
                vec3 g = mix(lac, gold, max(m.r, rim * .96)); float fl = smoothstep(.16, .4, max(P.r, max(P.g, P.b)) - min(P.r, min(P.g, P.b))); g = mix(g, P * .9 + .02, fl);
                c = mix(paint, g, k); c += vec3(3.2, 1.35, .22) * fw * (.35 + .9 * m.r + .4 * vn(vP * .12 - uT * 3.));
            #elif MODE == 5
                float h = heat(vP.x + 260.), nz = fbm(vP * vec2(.030, .045) - vec2(0., uT * .5)), br = vn(vP * vec2(.018, 1.3)) * .6 + vn(vP * vec2(.05, 3.1)) * .4;
                vec3 st = vec3(.0085, .0072, .0068) * (.5 + .9 * br) + studio(rs, uSw) * (.010 + .024 * br) * vec3(1., .78, .62) + studio(r, uSw) * rim * vec3(.55, .42, .36) * .7;
                vec2 cw = vP * .026 + vec2(fbm(vP * .035), fbm(vP * .035 + 9.)) * 1.5; vec3 cr = vor(cw); float ck = smoothstep(.030 + .045 * nz, .0, cr.x) * uCrack * smoothstep(.42, .70, fbm(vP * .022 + 4.)) * (.5 + 1.2 * nz);
                st += vec3(1.5, .16, .010) * ck * (.22 + .8 * m.b + .8 * uHit);
                float on = step(.001, h), q = clamp(h * (.80 + .42 * nz) + uHit * .18, 0., 1.25);
                vec3 em = mix(vec3(.42, .016, .001), vec3(1.35, .165, .006), smoothstep(.25, .72, q)); em = mix(em, vec3(3.4, 1.7, .52), smoothstep(.80, 1.18, q)); em *= .55 + .65 * m.g;
                float ln = step(m.g, .012) * m.r;                         // рамка, RUS: не знаки, светятся слабее
                c = mix(st, em, m.r * on * (1. - ln)); c = mix(c, mix(vec3(.010), vec3(.95, .115, .008), uGlow * .8), ln * step(.001, uGlow + .001));
                c += vec3(.62, .058, .004) * m.b * (1. - m.r) * min(1.2, h) * (.35 + .8 * nz) * on;
                float fl = smoothstep(.16, .4, max(P.r, max(P.g, P.b)) - min(P.r, min(P.g, P.b))); c = mix(c, P * .5, fl * uGlow);
            #else
                float nz = fbm(vP * vec2(.020, .030)), k = smoothstep(nz - .12, nz + .12, uA * 1.35 - .15); if (k < .004) discard;
                vec2 su = gl_FragCoord.xy / uRes; vec3 back = texture2D(tBg, su + vN.xy * .10 + (n.xy - vN.xy) * .05).rgb;
                vec3 gl = vec3(.004, .010, .026) + back * .55 + studio(rs, uSw) * vec3(.75, .92, 1.1) * (fr + .035);
                gl += vec3(.04, .42, .85) * m.b * (1. - m.r) * .28 * uGlow * (1. + uHit);
                vec3 cr = vor(vP * .118); vec2 id = cr.yz, l = vP * .118 - id - (h22(id) * .8 + .1); float an = atan(l.y, l.x + 1e-4) + h2(id) * 6.28, s8 = floor(an / .785398) * .785398 + .39, tb = smoothstep(.20, .17, length(l));
                vec2 tl = (h22(id + 5.) - .5) * .55 + vec2(cos(s8), sin(s8)) * .62 * (1. - tb); vec3 nn = normalize(vN + vT * tl.x + vB * tl.y - vT * hx * 1.2 - vB * hy * 1.2), rr = reflect(-v, nn);
                float sp = 0.; for (int i = 0; i < 3; i++) { float z = float(i) * 2.1 + uT * (.7 + .2 * float(i)); sp += pow(max(dot(rr, normalize(vec3(cos(z) * .8, sin(z * 1.3) * .6, .75))), 0.), 70.); }
                vec3 hue = .5 + .5 * cos(6.283 * (dot(rr.xy, vec2(1.3, 1.9)) + uT * .06 + vec3(0., .33, .67)));
                vec3 sg = studio(rr, uSw); float lum = dot(sg, vec3(.33)); vec3 dia = sg * mix(vec3(.42, .60, .74), hue * vec3(1.05, 1.0, 1.15), .50) * .62 + vec3(.012, .040, .085) + mix(vec3(1.), hue * 1.6, .45) * sp * 2.6 + vec3(2.6, 3., 3.4) * glint(vP + v.xy * 40., 15., .62) * 1.6; dia *= (.25 + .95 * smoothstep(.0, .13, cr.x)) * (.45 + .75 * h2(id + 1.7)) * (.65 + .6 * m.g);
                vec3 pt = studio(r, uSw) * vec3(.86, 1., 1.14) * 1.1 + vec3(.03, .06, .10); float ln = step(m.g, .012) * m.r;
                c = mix(gl, dia, m.r * (1. - ln)); c = mix(c, pt, max(ln, rim * .97));
                float fl = smoothstep(.16, .4, max(P.r, max(P.g, P.b)) - min(P.r, min(P.g, P.b))); c = mix(c, P * 1.1, fl);
                c += vec3(.9, 2.2, 3.4) * exp(-abs(uA * 1.35 - .15 - nz) * 16.) * step(uA, .999); a *= k;
            #endif
            gl_FragColor = vec4(c, a);
        }`;

    // ---------- картинка пресса, которая уходит: заливает золотом (4) или сгорает (5) ----------
    const LEAVE = mode => `#define MODE ${mode}
        ${NOISE} ${STUDIO} ${FIRE} varying vec2 vUv; uniform sampler2D tShot; uniform vec4 uRect; uniform vec2 uView, uC; uniform float uT, uK, uLeak, uAsp; uniform vec3 uCol;
        void main(){
            vec2 s = (vUv - uRect.xy) / uRect.zw; float in1 = step(0., s.x) * step(s.x, 1.) * step(0., s.y) * step(s.y, 1.);
            vec3 c = texture2D(tShot, clamp(s, .002, .998)).rgb; c = pow(c, vec3(2.2)) * in1; vec2 p = (vUv - .5) * uView, q = p - uC; float r = length(q), a = 1.;
            float slit = exp(-sq(q.y * 2.6 / (.25 + uLeak))) * smoothstep(3.1, 2.2, abs(q.x)); c = c * (1. - uLeak * .35) + uCol * (slit * uLeak * 1.05 + exp(-r * r * .35) * uLeak * uLeak * .16);
            #if MODE == 4
                float wob = (fbm(p * .55 + uT * .35) - .5) * 2.6 + (vn(normalize(q + 1e-4) * 3.5 + uT * .6) - .5) * 1.3, R0 = uK * 14.5 - 1.5, R1 = max(0., uK - .30) * 15.5;
                float o = R0 - r - wob, i = r - (R1 + wob * .9 - (R1 < .01 ? 9. : 0.));
                vec2 g = p * .62 + vec2(fbm(p * .4 - uT * .25), fbm(p * .4 + 7. + uT * .22)) * 2.2; float d = .035, h = fbm(g); vec3 n = normalize(vec3(h - fbm(g + vec2(d, 0.)), h - fbm(g + vec2(0., d)), .021));
                n = normalize(n + vec3(normalize(q + 1e-4) * (smoothstep(.55, 0., o) - smoothstep(.55, 0., i)) * 1.2, 0.));
                vec3 gold = studio(reflect(vec3(0., 0., -1.), n), sin(uT * 1.6) * .6) * vec3(.82, .305, .040) + vec3(.055, .016, .0012);
                float cov = smoothstep(0., .07, o) * step(.001, uK); c = mix(c, gold, cov); c += vec3(1.3, .48, .06) * exp(-abs(o) * 6.) * step(.001, uK); a = smoothstep(-.02, .06, i);
                c += vec3(1.9, .80, .13) * exp(-abs(i) * 8.) * step(.301, uK);
            #else
                float n = fbm(p * .80 + 3.) * .82 + vn(p * 3.4) * .13 + r * .052, b = n - uK * 1.42; a = smoothstep(0., .012, b);
                float ch = smoothstep(.20, .03, b) * step(.001, uK); c = mix(c, c * vec3(.10, .055, .04), ch);
                c += (fire(clamp(1.15 - b * 15., 0., 1.15)) * 1.9 + vec3(1.1, .09, .004) * exp(-b * 30.)) * step(.001, uK) * step(-.02, b);
            #endif
            gl_FragColor = vec4(c, a);
        }`;
    // осколки: экран с прессом бьётся, как стекло
    const SHARD_V = `attribute vec2 aC; attribute vec4 aS; uniform float uK, uCr, uAsp; uniform vec4 uRect; varying vec2 vU; varying float vL, vA, vE; attribute float aE;
        mat3 rot(vec3 u, float a){ float s = sin(a), c = cos(a), o = 1. - c; return mat3(o*u.x*u.x+c, o*u.x*u.y-u.z*s, o*u.z*u.x+u.y*s, o*u.x*u.y+u.z*s, o*u.y*u.y+c, o*u.y*u.z-u.x*s, o*u.z*u.x-u.y*s, o*u.y*u.z+u.x*s, o*u.z*u.z+c); }
        void main(){
            vec2 cl = position.xy; vU = (cl * .5 + .5 - uRect.xy) / uRect.zw; vE = aE;
            float r = length(aC * vec2(uAsp, 1.)), t = max(0., uK - r * .22) , j = uCr * (.25 + .75 * smoothstep(1.4, 0., r)); vec3 ax = normalize(aS.xyz - .5 + 1e-3);
            vec3 q = vec3((cl - aC) * vec2(uAsp, 1.), 0.); q = rot(ax, j * (aS.w - .5) * .30 + t * (2.2 + 5. * aS.x) * (aS.y > .5 ? 1. : -1.)) * q;
            vec2 dir = normalize(aC * vec2(uAsp, 1.) + (aS.yz - .5) * .15 + 1e-4);
            vec3 w = vec3(aC * vec2(uAsp, 1.) + dir * (j * .006 + t * (.5 + 1.3 * aS.z)) , 0.) + q; w.y -= t * t * .5; w.z += t * (.55 + 1.9 * aS.w) + j * .02 * (aS.w - .5);
            vec3 n = rot(ax, j * (aS.w - .5) * .30 + t * (2.2 + 5. * aS.x) * (aS.y > .5 ? 1. : -1.)) * vec3(0., 0., 1.);
            vL = pow(abs(dot(n, normalize(vec3(.35, .55, .8)))), 9.) * min(1., t * 5. + j * .35); vA = smoothstep(1.55, .8, t);
            float z = max(.06, 1.9 - w.z) / 1.9; gl_Position = vec4(w.x / uAsp, w.y, 0., z); if (w.z > 1.85) gl_Position = vec4(9., 9., 9., 1.);
        }`;
    const SHARD_F = `varying vec2 vU; varying float vL, vA, vE; uniform sampler2D tShot; uniform float uLeak, uCr; void main(){ float in1 = step(0., vU.x) * step(vU.x, 1.) * step(0., vU.y) * step(vU.y, 1.);
            vec3 c = pow(texture2D(tShot, clamp(vU, .002, .998)).rgb, vec3(2.2)) * in1 * (1. - uLeak * .3); c += vec3(.002, .006, .014) + vec3(.55, .85, 1.2) * vL * .9 + vec3(.35, .85, 1.4) * smoothstep(.05, 0., vE) * uCr * .32; gl_FragColor = vec4(c, vA); }`;

    // ---------- пламя от букв ----------
    const LICK = `${NOISE} ${FIRE} varying vec2 vP; uniform sampler2D tM; uniform float uT, uK, uHit; uniform float uH[7];
        void main(){
            float x = vP.x / 100., y = (vP.y + 46.) / 100., t = uT; vec2 q = vec2(x * .95, y * .72 - t * 1.65), w = vec2(fbm(q + vec2(0., -t * .5)), fbm(q + vec2(5.2, 1.3 - t * .3)));
            float n = fbm(q * 1.6 + w * 2.1), h = max(.05, uK * (2.7 + .9 * uHit)) * (.55 + .95 * vn(vec2(x * 1.35, t * 1.15))), e = smoothstep(2.95, 2.25, abs(x) + (n - .5) * 1.3);
            float f = clamp(n * 2.15 - y / h * 1.25 - .02, 0., 1.) * e * smoothstep(-.1, .25, y); f = f * f * (1.3 - .3 * f);
            gl_FragColor = vec4(fire(f) * (.95 + uHit * .6) * min(1., uK), 1.);
        }`;

    // ---------- частицы ----------
    // искры: летят сами, процессор только запускает
    const SPARK_V = `attribute vec3 aO, aV, aC; attribute vec4 aB; uniform float uT, uAsp; varying vec2 vQ; varying vec3 vC; varying float vF;
        void main(){
            float t = uT - aB.x, l = aB.y; vQ = position.xy; vC = aC; if (t < 0. || t > l) { gl_Position = vec4(9., 9., 9., 1.); return; }
            float e = exp(-2.1 * t); vec3 p = aO + aV * (1. - e) / 2.1 + vec3(0., -.5 * aB.w * t * t, 0.), v = aV * e + vec3(0., -aB.w * t, 0.);
            vec4 a = projectionMatrix * viewMatrix * vec4(p, 1.), b = projectionMatrix * viewMatrix * vec4(p - v * .080, 1.);
            vec2 d = (a.xy / a.w - b.xy / b.w) * vec2(uAsp, 1.); float n = length(d); d = n > 1e-4 ? d / n : vec2(1., 0.); vec2 s = vec2(-d.y, d.x);
            float w = aB.z * .62 * projectionMatrix[1][1] / a.w; vec2 c = mix(b.xy / b.w, a.xy / a.w, position.x * .5 + .5) + (d * position.x * w + s * position.y * w) / vec2(uAsp, 1.);
            vF = pow(max(0., 1. - t / l), .8) * smoothstep(0., .02, t); gl_Position = vec4(c, 0., 1.);
        }`;
    const SPARK_F = "varying vec2 vQ; varying vec3 vC; varying float vF; void main(){ float d = exp(-vQ.y * vQ.y * 5.) * smoothstep(1., .92, vQ.x) * pow(clamp(vQ.x * .5 + .5, 0., 1.), 1.6) * 1.5; gl_FragColor = vec4(vC * d * vF, 1.); }";
    // сусальное золото: чешуйки кувыркаются и вспыхивают
    const FLAKE_V = `attribute vec4 aS; attribute vec4 aR; uniform float uT, uB, uOn; uniform vec2 uView, uC; varying float vG, vA; varying vec2 vQ;
        mat3 rot(vec3 u, float a){ float s = sin(a), c = cos(a), o = 1. - c; return mat3(o*u.x*u.x+c, o*u.x*u.y-u.z*s, o*u.z*u.x+u.y*s, o*u.x*u.y+u.z*s, o*u.y*u.y+c, o*u.y*u.z-u.x*s, o*u.z*u.x-u.y*s, o*u.y*u.z+u.x*s, o*u.z*u.z+c); }
        void main(){
            vQ = position.xy; float H = uView.y + 2., y = mod(aS.y * H - uT * (.55 + .8 * aR.x) - uB * 0., H) - H * .5; vec3 p = vec3((aS.x - .5) * (uView.x + 1.) + sin(uT * (.6 + aR.y) + aS.z * 20.) * .35, y, (aS.z - .45) * 7.);
            vec3 d = normalize(aR.xyz - .5 + 1e-3) * vec3(1.5, 1.35, 1.); float k = 1. - exp(-uB * 2.4); vec3 b = vec3(uC + vec2((aS.x - .5) * 5., (aS.y - .5) * .7), 0.) + d * k * (1.8 + 4.2 * aR.w) + vec3(0., -uB * uB * .55, 0.);
            float m = smoothstep(.55, 2.3, uB); p = mix(b, p, m);
            float a = uT * (2.2 + 5. * aR.w) + aS.w * 20.; mat3 R = rot(normalize(aR.zxy - .5 + 1e-3), a); vec3 n = R * vec3(0., 0., 1.); float s = (.030 + .070 * aS.w * aS.w) * (aS.z > .86 ? 1.5 : 1.);
            vG = pow(abs(dot(n, normalize(vec3(.25, .45, .85)))), 16.) * 3.6 + .10 + .25 * abs(n.y); vA = uOn * smoothstep(0., .05, uB) * smoothstep(9.8, 7., p.z + 4.);
            gl_Position = projectionMatrix * viewMatrix * vec4(p + R * vec3(position.xy * s * vec2(1., .72), 0.), 1.);
        }`;
    const FLAKE_F = "varying float vG, vA; varying vec2 vQ; void main(){ float e = smoothstep(1., .82, pow(abs(vQ.x), 1.7) + pow(abs(vQ.y), 1.7)); gl_FragColor = vec4(vec3(1.35, .74, .19) * vG, vA * e); }";
    // угольки и пыль: точки, что плывут вверх или висят
    const DUST_V = `attribute vec4 aS; uniform float uT, uOn, uUp, uPx; uniform vec2 uView; varying float vF; varying float vH;
        void main(){ float H = uView.y + 1.5, k = .5 + aS.w; vec3 p = vec3((aS.x - .5) * (uView.x + 1.) + sin(uT * (.8 + aS.z * 1.7) + aS.w * 30.) * (.18 + .3 * aS.z), mod(aS.y * H + uT * uUp * k, H) - H * .5, (aS.z - .5) * 6.);
            vec4 m = viewMatrix * vec4(p, 1.); vF = uOn * (.35 + .65 * sin(uT * (3. + 6. * aS.w) + aS.x * 50.)); vH = aS.w; gl_Position = projectionMatrix * m; gl_PointSize = uPx * (.05 + .10 * aS.w * aS.w) * projectionMatrix[1][1] / -m.z; }`;
    const DUST_F = "uniform vec3 uC1, uC2; varying float vF, vH; void main(){ float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(mix(uC1, uC2, vH) * exp(-d * d * 4.5) * max(vF, 0.), 1.); }";
    // звёзды: сначала галактика, потом слетаются в номер, потом разлетаются
    const STAR_V = `attribute vec4 aG; attribute vec4 aT; uniform float uT, uM, uX, uOn, uPx, uSpin; uniform vec3 uP; uniform mat3 uRot; varying vec3 vC;
        void main(){
            float an = aG.y + uSpin * (.55 + .50 / (1. + aG.x)), r = aG.x; vec3 g = vec3(cos(an) * r, aG.z * (.25 + .5 / (1. + r)), sin(an) * r); float ct = cos(1.02), st = sin(1.02); g = vec3(g.x, g.y * ct - g.z * st, g.y * st + g.z * ct); float c2 = cos(.35), s2 = sin(.35); g.xy = mat2(c2, s2, -s2, c2) * g.xy;
            float k = clamp(uM * 1.6 - aG.w * .6, 0., 1.); k = k * k * (3. - 2. * k); vec3 t = uRot * vec3(aT.xy, .05), p = mix(g, t, k); float sw = sin(k * 3.1416); p += vec3(sin(aG.w * 40. + k * 5.), cos(aG.w * 53. + k * 5.), sin(aG.w * 71.)) * sw * (.25 + .8 * aT.z);
            vec3 d = normalize(vec3(aT.xy * vec2(.35, 1.6), 0.) + (vec3(aT.z, aT.w, aG.w) - .5) * 2.2); p += d * (1. - exp(-uX * 2.2)) * (2.5 + 7. * aT.w);
            vec4 m = viewMatrix * vec4(p + uP, 1.); float tw = .6 + .4 * sin(uT * (4. + 9. * aT.z) + aG.w * 60.);
            vec3 cg = mix(vec3(1.5, 1.15, .95), mix(vec3(.25, .55, 1.5), vec3(1.1, .30, 1.3), aT.z), smoothstep(.3, 2.6, r)), cn = mix(vec3(.55, 1.1, 1.6), vec3(1.5, 1.5, 1.6), aT.w);
            vC = mix(cg * (.10 + .30 * smoothstep(.0, 2.4, r)), cn * .62, k) * tw * uOn * exp(-uX * 1.9); gl_Position = projectionMatrix * m; gl_PointSize = uPx * mix(.045 + .07 * aT.w * aT.w, .030 + .022 * aT.w, k) * (1. + sw * .5) * projectionMatrix[1][1] / -m.z;
        }`;
    const STAR_F = "varying vec3 vC; void main(){ float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(vC * (exp(-d * d * 7.) * 1.6 + exp(-d * 3.5) * .35) * step(d, 1.), 1.); }";
    // сверхскорость: звёзды вытягиваются в лучи
    const WARP_V = `attribute vec4 aS; uniform float uZ, uL, uOn, uAsp; uniform vec2 uC; varying vec2 vQ; varying vec3 vC;
        void main(){ vQ = position.xy; float D = 60., z = mod(aS.z * D + uZ, D), r = 1.0 + 9. * aS.y * aS.y + .6 * aS.w, a = aS.x * 6.2832 + z * .010; vec2 c = vec2(cos(a), sin(a)) * r;
            vec4 A = projectionMatrix * viewMatrix * vec4(c + uC, z - 52., 1.), B = projectionMatrix * viewMatrix * vec4(c + uC, z - 52. - uL * (1. + aS.w), 1.);
            if (A.w < .2) { gl_Position = vec4(9., 9., 9., 1.); return; } vec2 s0 = B.xy / B.w, s1 = A.xy / A.w, d = (s1 - s0) * vec2(uAsp, 1.); float n = length(d); d = n > 1e-5 ? d / n : vec2(1., 0.); vec2 q = vec2(-d.y, d.x);
            float w0 = .028 * projectionMatrix[1][1] / B.w, w1 = .028 * projectionMatrix[1][1] / A.w, w = mix(w0, w1, position.x * .5 + .5); vec2 p = mix(s0, s1, position.x * .5 + .5) + (d * position.x * w + q * position.y * w) / vec2(uAsp, 1.);
            vec3 h = mix(vec3(.25, .7, 1.6), mix(vec3(1.3, .35, 1.6), vec3(1.4, 1.5, 1.7), step(.6, aS.w)), step(.3, aS.w)); vC = h * .85 * uOn * smoothstep(0., 9., z) * smoothstep(D, D - 6., z); gl_Position = vec4(p, 0., 1.); }`;
    const WARP_F = "varying vec2 vQ; varying vec3 vC; void main(){ gl_FragColor = vec4(vC * exp(-vQ.y * vQ.y * 5.) * smoothstep(-1., .7, vQ.x) * smoothstep(1., .93, vQ.x), 1.); }";
    // бриллианты на орбите: одна сетка — те, что за номером, другая — те, что перед ним
    const GEM_V = `attribute vec4 aS; attribute vec3 aE; uniform float uT, uOn, uSide; uniform vec3 uP; varying vec3 vN, vV, vE; varying float vA;
        mat3 rot(vec3 u, float a){ float s = sin(a), c = cos(a), o = 1. - c; return mat3(o*u.x*u.x+c, o*u.x*u.y-u.z*s, o*u.z*u.x+u.y*s, o*u.x*u.y+u.z*s, o*u.y*u.y+c, o*u.y*u.z-u.x*s, o*u.z*u.x-u.y*s, o*u.y*u.z+u.x*s, o*u.z*u.z+c); }
        void main(){ vE = aE; float a = aS.x * 6.2832 + uT * (.42 + .10 * aS.y), in1 = uOn * uOn; vec3 o = vec3(cos(a) * (2.35 + .55 * aS.y), sin(a) * 1.32 + (aS.w - .5) * .75 + cos(a * 2.) * .15, sin(a) * -2.7) * (1.9 - .9 * in1);
            mat3 R = rot(normalize(aS.yzw - .5 + 1e-3), uT * (.7 + 1.3 * aS.z) + aS.w * 9.); float s = (.13 + .17 * aS.z * aS.z) * smoothstep(aS.y * .5, aS.y * .5 + .5, uOn);
            if ((o.z > 0. ? 1. : -1.) != uSide || s < .001) { gl_Position = vec4(9., 9., 9., 1.); return; }
            vec4 m = viewMatrix * vec4(uP + o + R * position * s, 1.); vN = mat3(viewMatrix) * (R * normal); vV = -m.xyz; vA = 1.; gl_Position = projectionMatrix * m; }`;
    const GEM_F = `${STUDIO} varying vec3 vN, vV, vE; varying float vA; uniform float uT, uSw, uHit; void main(){ float ed = min(vE.x, min(vE.y, vE.z)), ew = fwidth(ed) + 1e-4; ed = 1. - smoothstep(ew * .4, ew * 1.7, ed); vec3 v = normalize(vV), n = normalize(vN); float d = abs(dot(n, v)), f = pow(1. - d, 3.); vec3 r = reflect(-v, n), q = reflect(refract(-v, n, .55), normalize(vec3(n.x * .3, .9, -.35)));
            vec3 h = .5 + .5 * cos(6.283 * (dot(q.xy + n.xy, vec2(1.6, 2.1)) + uT * .08 + vec3(0., .33, .67))); float b = pow(max(dot(q, normalize(vec3(sin(uT * 1.1) * .8, .4, .7))), 0.), 6.), g = pow(max(dot(r, normalize(vec3(sin(uT * 1.7) * .8, .55, .75))), 0.), 42.);
            vec3 c = vec3(.006, .030, .075) * (.4 + .9 * d) + h * h * vec3(.45, .85, 1.2) * (.040 + 2.6 * b) + studio(r, uSw) * vec3(.55, .85, 1.15) * (.055 + .75 * f) + vec3(1.5, 2., 2.5) * g * 1.3 + vec3(.20, .36, .50) * ed; gl_FragColor = vec4(c * (1. + uHit * .7), .96); }`;

    // ---------- обработка кадра ----------
    const BRIGHT = "varying vec2 vUv; uniform sampler2D tS; uniform vec2 uPx; uniform float uCut; void main(){ vec3 c = vec3(0.); c += texture2D(tS, vUv + uPx * vec2(-.5, -.5)).rgb; c += texture2D(tS, vUv + uPx * vec2(.5, -.5)).rgb; c += texture2D(tS, vUv + uPx * vec2(-.5, .5)).rgb; c += texture2D(tS, vUv + uPx * vec2(.5, .5)).rgb; c = clamp(c * .25, 0., 12.); float l = max(c.r, max(c.g, c.b)); if (!(l < 13.)) { c = vec3(0.); l = 0.; } gl_FragColor = vec4(c * smoothstep(uCut, uCut + .7, l), 1.); }";
    const DOWN = "varying vec2 vUv; uniform sampler2D tS; uniform vec2 uPx; void main(){ vec3 c = texture2D(tS, vUv).rgb * 4.; c += texture2D(tS, vUv + uPx * vec2(-1., -1.)).rgb; c += texture2D(tS, vUv + uPx * vec2(1., -1.)).rgb; c += texture2D(tS, vUv + uPx * vec2(-1., 1.)).rgb; c += texture2D(tS, vUv + uPx * vec2(1., 1.)).rgb; gl_FragColor = vec4(c / 8., 1.); }";
    const UPS = "varying vec2 vUv; uniform sampler2D tS, tA; uniform vec2 uPx; uniform float uMix; void main(){ vec3 c = vec3(0.); c += texture2D(tS, vUv + uPx * vec2(-2., 0.)).rgb + texture2D(tS, vUv + uPx * vec2(2., 0.)).rgb + texture2D(tS, vUv + uPx * vec2(0., 2.)).rgb + texture2D(tS, vUv + uPx * vec2(0., -2.)).rgb; c += 2. * (texture2D(tS, vUv + uPx * vec2(-1., 1.)).rgb + texture2D(tS, vUv + uPx * vec2(1., 1.)).rgb + texture2D(tS, vUv + uPx * vec2(1., -1.)).rgb + texture2D(tS, vUv + uPx * vec2(-1., -1.)).rgb); gl_FragColor = vec4(c / 12. * uMix + texture2D(tA, vUv).rgb, 1.); }";
    const SHAFT = "varying vec2 vUv; uniform sampler2D tS; uniform vec2 uC; void main(){ vec2 d = (uC - vUv) / 14. * .92, p = vUv; vec3 c = vec3(0.); float w = 1.; for (int i = 0; i < 14; i++) { p += d; c += texture2D(tS, p).rgb * w; w *= .90; } gl_FragColor = vec4(c / 7., 1.); }";
    const FINAL = `${NOISE} varying vec2 vUv; uniform sampler2D tS, tB, tR; uniform vec4 uWave; uniform float uT, uAb, uExp, uBl, uSh, uFlash, uHaze, uAsp, uZoom; uniform vec3 uWc, uFc; uniform vec2 uC;
        vec3 aces(vec3 x){ return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
        void main(){
            vec2 uv = uC + (vUv - uC) * (1. - uZoom), d = (uv - uWave.xy) * vec2(uAsp, 1.); float r = length(d), b = r - uWave.z, k = exp(-b * b * 1100.) * uWave.w; uv -= d / max(r, .001) / vec2(uAsp, 1.) * k * .024;
            if (uHaze > .001) uv += (vec2(vn(vec2(uv.x * 16., uv.y * 22. - uT * 3.2)), vn(vec2(uv.x * 19. + 7., uv.y * 18. - uT * 2.7))) - .5) * .0065 * uHaze * smoothstep(.02, .16, abs(uv.y - uC.y));
            vec2 e = uv - .5; float ab = uAb * (.35 + dot(e, e) * 2.); vec3 c = vec3(texture2D(tS, uv + e * ab).r, texture2D(tS, uv).g, texture2D(tS, uv - e * ab).b);
            c += texture2D(tB, uv).rgb * uBl + texture2D(tR, uv).rgb * uSh + uWc * k * k * .16;
            if (!(dot(c, c) < 1e8)) c = vec3(0.); c = pow(aces(max(c, 0.) * uExp), vec3(1. / 2.2)); c *= 1. - .55 * smoothstep(.28, 1.05, length((vUv - .5) * vec2(.95, 1.1)) * 1.25); c = mix(c, uFc, uFlash); c += (h2(vUv * 917. + fract(uT)) - .5) * .014;
            gl_FragColor = vec4(c, 1.);
        }`;

    // =================================================================
    // ЗВУК: синтез, своя реверберация
    // =================================================================
    function sound(c) {
        if (!c) return new Proxy({}, { get: () => () => {} });
        const out = c.createDynamicsCompressor(), top = c.createGain(), bus = c.createGain(), wet = c.createGain(), rv = c.createConvolver(), now = () => c.currentTime;
        out.threshold.value = -15; out.ratio.value = 5; out.attack.value = .004; out.release.value = .22; bus.gain.value = .85; bus.connect(out); top.gain.value = .74; out.connect(top); top.connect(c.destination);
        { const n = Math.floor(c.sampleRate * 2.6), ir = c.createBuffer(2, n, c.sampleRate); for (let k = 0; k < 2; k++) { const x = ir.getChannelData(k); let z = 0; for (let i = 0; i < n; i++) { z += ((Math.random() * 2 - 1) - z) * lerp(.75, .12, i / n); x[i] = z * Math.pow(1 - i / n, 2.7) * (i < 500 ? i / 500 : 1); } } rv.buffer = ir; }
        wet.gain.value = 1.5; wet.connect(rv); rv.connect(bus);
        const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); { const x = nb.getChannelData(0); for (let i = 0; i < x.length; i++) x[i] = Math.random() * 2 - 1; }
        const gain = (t, a, v, d) => { const g = c.createGain(); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(.0002, v), t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); g.connect(bus); return g; };
        const send = (g, k) => { if (k) { const s = c.createGain(); s.gain.value = k; g.connect(s); s.connect(wet); } };
        const A = {
            osc(f, d, v, o = {}) { const t = now() + (o.at || 0), x = c.createOscillator(), g = gain(t, o.a || .005, v, d); x.type = o.type || "sine"; x.frequency.setValueAtTime(f, t); if (o.to) x.frequency.exponentialRampToValueAtTime(o.to, t + d); if (o.det) x.detune.value = o.det; x.connect(g); send(g, o.wet); x.start(t); x.stop(t + (o.a || .005) + d + .05); },
            nz(d, v, o = {}) { const t = now() + (o.at || 0), s = c.createBufferSource(), b = c.createBiquadFilter(), g = gain(t, o.a || .004, v, d); s.buffer = nb; s.loop = true; b.type = o.type || "bandpass"; b.frequency.setValueAtTime(o.f || 1000, t); if (o.to) b.frequency.exponentialRampToValueAtTime(o.to, t + (o.a || 0) + d); b.Q.value = o.q || .8; s.connect(b); b.connect(g); send(g, o.wet); s.start(t, Math.random()); s.stop(t + (o.a || .004) + d + .05); },
            bell(f, d, v, at = 0) { [[1, 1, 1], [2.005, .5, .7], [2.76, .34, .5], [4.07, .22, .34], [5.43, .14, .22]].forEach(([k, a, q]) => A.osc(f * k, d * q, v * a, { at, wet: .5 })); },
            pad(fs, d, v, o = {}) { const t = now() + (o.at || 0), b = c.createBiquadFilter(), g = gain(t, o.a || .06, v, d); b.type = "lowpass"; b.Q.value = .7; b.frequency.setValueAtTime(o.cut || 900, t); b.frequency.exponentialRampToValueAtTime(o.cutTo || 2600, t + (o.a || .06) + d * .35); b.connect(g); send(g, o.wet ?? .7); fs.forEach(f => [-7, 6].forEach(k => { const x = c.createOscillator(); x.type = o.type || "sawtooth"; x.frequency.value = f; x.detune.value = k; x.connect(b); x.start(t); x.stop(t + (o.a || .06) + d + .05); })); },
            choir(fs, d, v, o = {}) { const t = now() + (o.at || 0), g = gain(t, o.a || .25, v, d), m = c.createGain(); m.gain.value = 1; [[700, 6, 1], [1120, 9, .55], [2650, 11, .28]].forEach(([f, q, k]) => { const b = c.createBiquadFilter(), z = c.createGain(); b.type = "bandpass"; b.frequency.value = f; b.Q.value = q; z.gain.value = k * 2.4; m.connect(b); b.connect(z); z.connect(g); }); send(g, 1.1); fs.forEach(f => [-11, 0, 10].forEach(k => { const x = c.createOscillator(); x.type = "sawtooth"; x.frequency.value = f; x.detune.value = k; x.connect(m); x.start(t); x.stop(t + (o.a || .25) + d + .05); })); },
            boom(v = 1, at = 0, f = 60) { A.osc(f * 2.6, .75, .95 * v, { to: f * .55, at }); A.osc(f, 1.1, .55 * v, { to: f * .6, at, a: .01 }); A.nz(.5, .55 * v, { type: "lowpass", f: 900, to: 90, at, wet: .5 }); A.nz(.05, .5 * v, { f: 2600, q: .5, at }); },
            clang(k = 1, v = 1, at = 0) { [517, 1183, 1741, 2633, 3911].forEach((f, i) => A.osc(f * k, .55 - i * .07, (.13 - i * .018) * v, { to: f * k * .985, at, wet: .45 })); A.osc(150 * k, .16, .6 * v, { to: 55, at }); A.nz(.07, .5 * v, { f: 3400, q: .7, at, wet: .3 }); },
            rise(d, v, at = 0, f = 220, to = 5200) { A.nz(.12, v, { f, to: to, a: d, q: 1.1, at, wet: .3 }); A.osc(f * .35, .1, v * .5, { type: "sawtooth", to: f * .36, a: d, at }); },
            glass(v = 1, at = 0) { A.nz(.5, .5 * v, { type: "highpass", f: 3200, at, wet: .6 }); for (let i = 0; i < 26; i++) A.osc(rnd(2100, 7400), rnd(.08, .5), .055 * v * Math.random() + .008, { type: "triangle", at: at + Math.pow(Math.random(), 1.8) * .85, wet: .7 }); A.osc(190, .3, .5 * v, { to: 60, at }); },
            chime(f, v = .1, at = 0) { [1, 1.5, 2, 3].forEach((k, i) => A.osc(f * k, .9 - i * .15, v / (1 + i * .8), { type: i ? "sine" : "triangle", at: at + i * .018, wet: .8 })); },
            crackle(d, v, at = 0) { for (let i = 0, n = Math.round(d * 26); i < n; i++) A.nz(rnd(.006, .03), v * Math.random(), { f: rnd(1200, 5200), q: 2, at: at + Math.random() * d }); },
            hush() { const t = now(); bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(bus.gain.value, t); bus.gain.linearRampToValueAtTime(.0001, t + .16); },
            back() { const t = now(); bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(.85, t + .01); },
            end() { setTimeout(() => { try { out.disconnect(); top.disconnect(); } catch (e) {} }, 400); A.hush(); },
        };
        return A;
    }

    // =================================================================
    // ПОСТАНОВКА
    // =================================================================
    function create({ T, R, low }) {
        const full = new T.BufferGeometry(); full.setAttribute("position", new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); full.setAttribute("uv", new T.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
        const U = {                                               // общие для всех ручки: их крутит расписание
            uT: 0, uRay: 0, uHit: 0, uFlame: 0, uNeb: 0, uAur: 0, uCore: 0, uA: 0, uW: -.2, uSw: -2, uGlow: 0, uCrack: 0, uK: 0, uLeak: 0, uCr: 0, uB: 0, uOn: 0, uUp: 0, uM: 0, uX: 0, uSpin: 0, uZ: 0, uL: .1, uAb: 0, uExp: 1.15, uBl: .55, uSh: 0, uFlash: 0, uHaze: 0, uAsp: .5, uZoom: 0, uPx: 800, uCut: .85, uMix: 1, uSide: 1,
        };
        const G = {}; Object.keys(U).forEach(k => { G[k] = { value: U[k] }; });
        const vec = { uView: new T.Vector2(5.8, 12), uC: new T.Vector2(), uP: new T.Vector3(), uRes: new T.Vector2(1, 1), uRect: new T.Vector4(0, 0, 1, 1), uWave: new T.Vector4(.5, .5, 0, 0), uWc: new T.Vector3(1, 1, 1), uFc: new T.Vector3(1, 1, 1), uCol: new T.Vector3(1, .7, .3), uC1: new T.Vector3(1, 1, 1), uC2: new T.Vector3(1, 1, 1), uRot: new T.Matrix3() };
        Object.keys(vec).forEach(k => { G[k] = { value: vec[k] }; });
        G.uH = { value: [0, 0, 0, 0, 0, 0, 0] }; ["tP", "tM", "tBg", "tShot", "tS", "tA", "tB", "tR"].forEach(k => { G[k] = { value: null }; });
        const mats = {}, geos = {};
        // материал берёт ровно те ручки, что упомянуты в его коде; own — свои, отдельные от общих
        function mat(name, vs, fs, o = {}) {
            if (mats[name]) return mats[name];
            const uniforms = {}, code = vs + fs; Object.keys(G).forEach(k => { if (new RegExp(`\\b${k}\\b`).test(code)) uniforms[k] = o.own && k in o.own ? { value: o.own[k] } : G[k]; });
            return mats[name] = new T.ShaderMaterial({ uniforms, vertexShader: vs, fragmentShader: "precision highp float;\n" + fs, depthTest: false, depthWrite: false, transparent: true, blending: o.add ? T.AdditiveBlending : o.solid ? T.NoBlending : T.NormalBlending, side: T.DoubleSide, toneMapped: false, extensions: { derivatives: true } });
        }
        const post = () => ({
            bright: mat("bright", FULL, BRIGHT, { solid: 1, own: { tS: null, uPx: new T.Vector2() } }), down: mat("down", FULL, DOWN, { solid: 1, own: { tS: null, uPx: new T.Vector2() } }), ups: mat("ups", FULL, UPS, { solid: 1, own: { tS: null, tA: null, uPx: new T.Vector2(), uMix: 1 } }),
            shaft: mat("shaft", FULL, SHAFT, { solid: 1, own: { tS: null, uC: new T.Vector2() } }), final: mat("final", FULL, FINAL, { solid: 1, own: { uC: new T.Vector2(.5, .5) } }), show: mat("show", FULL, "varying vec2 vUv; uniform sampler2D tBg; void main(){ gl_FragColor = vec4(texture2D(tBg, vUv).rgb, 1.); }", { solid: 1 }),
        });
        const quad = () => geos.quad || (geos.quad = new T.PlaneGeometry(2, 2));
        const rand4 = n => { const a = new Float32Array(n * 4); for (let i = 0; i < a.length; i++) a[i] = Math.random(); return a; };
        const inst = (base, n, attrs) => { const g = new T.InstancedBufferGeometry(); g.index = base.index; g.setAttribute("position", base.attributes.position); ["normal", "aE"].forEach(k => base.attributes[k] && g.setAttribute(k, base.attributes[k])); g.instanceCount = n; Object.entries(attrs).forEach(([k, [a, s]]) => g.setAttribute(k, new T.InstancedBufferAttribute(a, s))); return g; };
        const N = low ? { spark: 160, flake: 90, dust: 60, star: 2200, warp: 160, gem: 9 } : { spark: 460, flake: 230, dust: 150, star: 5600, warp: 380, gem: 15 };
        const mesh = (g, m, order, points) => { const o = points ? new T.Points(g, m) : new T.Mesh(g, m); o.frustumCulled = false; o.renderOrder = order; return o; };

        // камень с огранкой: площадка, корона, павильон
        function brilliant() {
            const p = [], tri = (a, b, c) => p.push(...a, ...b, ...c), ring = (r, y, s) => Array.from({ length: 8 }, (_, i) => { const a = (i + s) * Math.PI / 4; return [Math.cos(a) * r, y, Math.sin(a) * r]; }), t = ring(.58, .42, 0), g = ring(1, .08, .5), b = [0, -.95, 0], c = [0, .42, 0];
            for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; tri(c, t[j], t[i]); tri(t[i], t[j], g[i]); tri(t[j], g[j], g[i]); tri(g[i], g[j], b); }
            const q = new T.BufferGeometry(); q.setAttribute("position", new T.Float32BufferAttribute(p, 3)); q.setAttribute("aE", new T.Float32BufferAttribute(Array.from({ length: p.length / 9 }, () => [1, 0, 0, 0, 1, 0, 0, 0, 1]).flat(), 3)); q.computeVertexNormals(); return q;
        }
        // трещины расходятся от удара кольцами и лучами; каждый осколок — свой треугольник
        function shards(cx, cy, asp) {
            const S = 15, Q = [0, .10, .24, .45, .75, 1.15, 1.7, 2.6], an = Array.from({ length: S }, (_, i) => (i + rnd(-.32, .32)) / S * Math.PI * 2), pt = Q.map((r, k) => an.map(a => { const q = r * rnd(.80, 1.2), z = a + rnd(-.1, .1) * (k ? 1 : 0); return [cx + Math.cos(z) * q / asp, cy + Math.sin(z) * q]; }));
            const pos = [], cen = [], see = [], edge = [], tri = (...v) => { const c = [(v[0][0] + v[1][0] + v[2][0]) / 3, (v[0][1] + v[1][1] + v[2][1]) / 3], s = [Math.random(), Math.random(), Math.random(), Math.random()]; const m = [c, c, c]; void m;
                for (let k = 0; k < 3; k++) { const a = v[k], b = v[(k + 1) % 3]; [[a, 0], [b, 0], [c, 1]].forEach(([q, e]) => { pos.push(q[0], q[1], 0); cen.push(...c); see.push(...s); edge.push(e); }); } };
            for (let k = 0; k < Q.length - 1; k++) for (let i = 0; i < S; i++) { const j = (i + 1) % S, a = pt[k][i], b = pt[k][j], c = pt[k + 1][i], d = pt[k + 1][j]; if (!k) tri(pt[0][0], c, d); else if (Math.random() < .5) { tri(a, c, d); tri(a, d, b); } else { tri(a, c, b); tri(b, c, d); } }
            const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setAttribute("aC", new T.Float32BufferAttribute(cen, 2)); g.setAttribute("aS", new T.Float32BufferAttribute(see, 4)); g.setAttribute("aE", new T.Float32BufferAttribute(edge, 1)); return g;
        }
        // номер в двух картинках: как напечатан и «что где»: краска, высота, свечение
        function maps(num) {
            const cv = () => { const c = document.createElement("canvas"); c.width = 1040; c.height = 224; const x = c.getContext("2d"); x.scale(2, 2); return [c, x]; }, [a, x] = cv(), [b, y] = cv(), [c, z] = cv(), [o, w] = cv(), Lx = Plate.layout(num), all = [...Lx.cells, ...Lx.reg];
            Plate.draw(x, num, {});
            y.fillStyle = z.fillStyle = "#000"; y.fillRect(0, 0, 520, 112); z.fillRect(0, 0, 520, 112);
            y.globalCompositeOperation = "lighter"; y.strokeStyle = "rgba(255,255,255,.052)"; for (let e = 3; e > -11.5; e -= .74) all.forEach(g => Plate.glyph(y, g, e));      // знак сложен из всё более тонких слоёв: грани, как у чеканки
            {   // свечение: знаки в мелкой картинке, размытые дважды
                const q = document.createElement("canvas"), W1 = 260, H1 = 56; q.width = W1; q.height = H1; const k = q.getContext("2d"); k.fillStyle = "#000"; k.fillRect(0, 0, W1, H1); k.scale(.5, .5); k.strokeStyle = "#fff"; all.forEach(g => Plate.glyph(k, g, 2));
                const im = k.getImageData(0, 0, W1, H1), a1 = new Float32Array(W1 * H1), b1 = new Float32Array(W1 * H1); for (let i = 0; i < a1.length; i++) a1[i] = im.data[i * 4] / 255; const src = a1.slice();
                const blur = (from, to, dx, dy, R) => { for (let y0 = 0; y0 < H1; y0++) for (let x0 = 0; x0 < W1; x0++) { let v = 0, n = 0; for (let d = -R; d <= R; d++) { const X = x0 + dx * d, Y = y0 + dy * d, g = 1 - Math.abs(d) / (R + 1); n += g; if (X >= 0 && X < W1 && Y >= 0 && Y < H1) v += from[Y * W1 + X] * g; } to[y0 * W1 + x0] = v / n; } };
                blur(a1, b1, 1, 0, 9); blur(b1, a1, 0, 1, 9); for (let i = 0; i < a1.length; i++) { const v = 255 * clamp(a1[i] * 1.5 + src[i] * .35, 0, 1); im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; } k.setTransform(1, 0, 0, 1, 0, 0); k.putImageData(im, 0, 0); z.imageSmoothingQuality = "high"; z.drawImage(q, 0, 0, 520, 112);
            }
            const A = x.getImageData(0, 0, 1040, 224).data, B = y.getImageData(0, 0, 1040, 224).data, C = z.getImageData(0, 0, 1040, 224).data, out = w.createImageData(1040, 224), D = out.data;
            for (let i = 0; i < D.length; i += 4) { const l = (A[i] * .3 + A[i + 1] * .59 + A[i + 2] * .11) / 255, s = (Math.max(A[i], A[i + 1], A[i + 2]) - Math.min(A[i], A[i + 1], A[i + 2])) / 255; D[i] = 255 * clamp((.60 - l) * 2.6, 0, 1) * clamp(1.4 - s * 4, 0, 1); D[i + 1] = B[i]; D[i + 2] = C[i]; D[i + 3] = 255; }
            w.setTransform(1, 0, 0, 1, 0, 0); w.putImageData(out, 0, 0);
            const t = q => { const k = new T.CanvasTexture(q); k.anisotropy = 4; k.generateMipmaps = true; k.minFilter = T.LinearMipmapLinearFilter; return k; };
            return { P: t(a), M: t(o), ink: D };
        }

        // ---------- промежуточные картинки ----------
        const gl = R.getContext(), W2 = R.capabilities.isWebGL2;
        let kind = null;
        function halfFloat() {                                    // яркость выше единицы нужна для свечения; не умеет телефон — обойдёмся
            if (kind !== null) return kind;
            kind = T.UnsignedByteType; if (!W2) return kind;
            gl.getExtension("EXT_color_buffer_half_float"); gl.getExtension("EXT_color_buffer_float");
            const t = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, depthBuffer: false }); R.setRenderTarget(t); if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) kind = T.HalfFloatType; R.setRenderTarget(null); t.dispose(); while (gl.getError()) { /* проверка могла ругнуться */ } return kind;
        }
        let rt = null, W = 0, H = 0, pr = 1, scale = 1;
        const target = (w, h) => new T.WebGLRenderTarget(Math.max(2, Math.round(w)), Math.max(2, Math.round(h)), { type: halfFloat(), format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false, stencilBuffer: false });
        const drop = () => { if (rt) { [rt.s, rt.bg, ...rt.b, ...rt.u, rt.r].forEach(t => t.dispose()); rt = null; } };
        const cam = new T.PerspectiveCamera(30, .5, .1, 90), one = new T.Scene(), flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), tri = mesh(full, null, 0); one.add(tri);
        const DIST = 11;
        function size(w, h) {
            W = w; H = h; drop(); pr = Math.min(low ? 1.25 : 2, window.devicePixelRatio || 1) * scale; R.setPixelRatio(pr); R.setSize(w, h, false);
            const a = w / h, vw = Math.max(5.72, 9.4 * a), X = w * pr, Y = h * pr; vec.uView.set(vw, vw / a); cam.aspect = a; cam.fov = 2 * Math.atan(vw / 2 / a / DIST) * 180 / Math.PI; cam.position.set(0, 0, DIST); cam.rotation.set(0, 0, 0); cam.updateProjectionMatrix(); U.uAsp = a; U.uPx = Y / 2; vec.uRes.set(X, Y);
            const b = [2, 4, 8, 16].map(k => target(X / k, Y / k)); rt = { s: target(X, Y), bg: target(Math.min(X, 420 * (low ? .6 : 1)), Math.min(X, 420 * (low ? .6 : 1)) / a), b, u: b.slice(0, 3).map(t => target(t.width, t.height)), r: target(X / 4, Y / 4) };
        }
        const draw = (m, to) => { tri.material = m; R.setRenderTarget(to); R.render(one, flat); };

        function play(o) {
            const tier = o.tier, ps = post(), snd = sound(o.ctx), scene = new T.Scene(), junk = [], own = x => { junk.push(x); return x; }, img = maps(o.num); own(img.P); own(img.M); G.tP.value = img.P; G.tM.value = img.M; G.tShot.value = o.shot || null;
            Object.assign(U, { uT: 0, uRay: 0, uHit: 0, uFlame: 0, uNeb: 0, uAur: 0, uCore: 0, uA: tier === 6 ? 0 : 1, uW: -.2, uSw: -2, uGlow: 0, uCrack: 0, uK: 0, uLeak: 0, uCr: 0, uB: 0, uOn: 0, uUp: 0, uM: 0, uX: 0, uSpin: 0, uZ: 0, uL: .1, uAb: 0, uExp: 1.15, uBl: tier === 4 ? .42 : tier === 5 ? .50 : .55, uSh: 0, uFlash: 0, uHaze: 0, uZoom: 0 }); G.uH.value.fill(0); vec.uWave.set(.5, .5, 0, 0);
            size(o.w, o.h);
            const px = { x: o.spot.x / o.w, y: 1 - o.spot.y / o.h }, C = new T.Vector2((px.x - .5) * vec.uView.x, (px.y - .5) * vec.uView.y); vec.uC.copy(C); vec.uP.set(C.x, C.y, 0); ps.final.uniforms.uC.value.set(px.x, px.y); ps.shaft.uniforms.uC.value.set(px.x, px.y);

            // ---------- что стоит на сцене ----------
            const bg = mat("bg" + tier, FULL, BG[tier], { solid: 1 }); scene.add(mesh(full, ps.show, -10));
            const plate = mesh(own(new T.PlaneGeometry(5.24, 1.16)), mat("plate" + tier, PV, plateFS(tier)), 10); const hold = new T.Group(); hold.position.set(C.x, C.y, 0); hold.add(plate); scene.add(hold); plate.visible = false;
            const spark = (() => { const n = N.spark, a = { aO: new Float32Array(n * 3), aV: new Float32Array(n * 3), aC: new Float32Array(n * 3), aB: new Float32Array(n * 4).fill(-9) }, g = own(inst(quad(), n, { aO: [a.aO, 3], aV: [a.aV, 3], aC: [a.aC, 3], aB: [a.aB, 4] })); scene.add(mesh(g, mat("spark", SPARK_V, SPARK_F, { add: 1 }), 20)); let i = 0;
                return (k, f) => { for (let j = 0; j < k; j++) { const s = f(j, k), q = i * 3; a.aO.set(s.o, q); a.aV.set(s.v, q); a.aC.set(s.c, q); a.aB.set([U.uT + (s.at || 0), s.life, s.size, s.g ?? 5], i * 4); i = (i + 1) % n; } Object.keys(a).forEach(x => { g.attributes[x].needsUpdate = true; }); }; })();
            const dust = mesh(own((() => { const g = new T.BufferGeometry(), a = rand4(N.dust); g.setAttribute("position", new T.BufferAttribute(new Float32Array(N.dust * 3), 3)); g.setAttribute("aS", new T.BufferAttribute(a, 4)); return g; })()), mat("dust", DUST_V, DUST_F, { add: 1 }), 18, true); scene.add(dust);
            let flakes = null, stars = null, warp = null, gems = null, lick = null, leave = null, glass = null, front = null;
            if (tier === 4) { flakes = mesh(own(inst(quad(), N.flake, { aS: [rand4(N.flake), 4], aR: [rand4(N.flake), 4] })), mat("flake", FLAKE_V, FLAKE_F, { own: { uOn: 0 } }), 16); scene.add(flakes); vec.uC1.set(1.5, .8, .2); vec.uC2.set(1.2, .5, .08); }
            if (tier === 5) {
                lick = mesh(own((() => { const g = new T.PlaneGeometry(6.8, 4.6); g.translate(0, 1.75, 0); return g; })()), mat("lick", PV, LICK, { add: 1, own: { uK: 0 } }), 9); hold.add(lick); vec.uC1.set(2.2, .55, .08); vec.uC2.set(1.6, .22, .02);
                front = mesh(full, mat("front", FULL, "varying vec2 vUv; uniform sampler2D tBg; uniform float uFlame; void main(){ vec3 c = texture2D(tBg, vUv * vec2(1., .92) + vec2(0., .01)).rgb; gl_FragColor = vec4(c * smoothstep(.20, .0, vUv.y) * .55 * min(1., uFlame), 1.); }", { add: 1 }), 22); scene.add(front);
            }
            if (tier === 6) {
                const n = N.star, aG = new Float32Array(n * 4), aT = new Float32Array(n * 4), ok = []; for (let i = 0; i < img.ink.length; i += 4) if (img.ink[i] > 128 && (img.ink[i + 1] > 60 || Math.random() < .25)) ok.push(i / 4);
                for (let i = 0; i < n; i++) { const arm = i % 2, r = Math.pow(Math.random(), 1.2) * 4.9 + .04, j = ok[Math.floor(Math.random() * ok.length)]; aG.set([r, arm * 3.1416 + Math.log(r + .25) * 2.3 + rnd(-1, 1) * rnd(0, 1) * (Math.random() < .8 ? .42 : 2.6), rnd(-1, 1) * rnd(0, 1), Math.random()], i * 4); aT.set([((j % 1040) / 1040 - .5) * 5.2, (.5 - Math.floor(j / 1040) / 224) * 1.12, Math.random(), Math.random()], i * 4); }
                const g = own(new T.BufferGeometry()); g.setAttribute("position", new T.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute("aG", new T.BufferAttribute(aG, 4)); g.setAttribute("aT", new T.BufferAttribute(aT, 4)); stars = mesh(g, mat("star", STAR_V, STAR_F, { add: 1, own: { uOn: 0 } }), 14, true); scene.add(stars);
                warp = mesh(own(inst(quad(), N.warp, { aS: [rand4(N.warp), 4] })), mat("warp", WARP_V, WARP_F, { add: 1, own: { uOn: 0 } }), 5); scene.add(warp);
                const b = own(brilliant()), s = own(inst(b, N.gem, { aS: [(() => { const a = rand4(N.gem); for (let i = 0; i < N.gem; i++) a[i * 4] = (i + Math.random() * .5) / N.gem; return a; })(), 4] })); gems = [-1, 1].map(k => mesh(s, mat("gem" + k, GEM_V, GEM_F, { own: { uSide: k, uOn: 0 } }), k < 0 ? 8 : 19)); gems.forEach(q => { q.material.side = T.FrontSide; scene.add(q); }); vec.uC1.set(.5, 1.1, 1.7); vec.uC2.set(1.4, .6, 1.8);
                glass = mesh(own(shards(px.x * 2 - 1, px.y * 2 - 1, U.uAsp)), mat("glass", SHARD_V, SHARD_F, { own: { uK: 0 } }), 30); scene.add(glass);
            } else { leave = mesh(full, mat("leave" + tier, FULL, LEAVE(tier), { own: { uK: 0 } }), 30); scene.add(leave); }
            const seen = { flakes: v => { flakes.material.uniforms.uOn.value = v; }, stars: v => { stars.material.uniforms.uOn.value = v; stars.visible = v > .001; }, warp: v => { warp.material.uniforms.uOn.value = v; warp.visible = v > .001; }, gems: v => gems.forEach(g => { g.material.uniforms.uOn.value = v; g.visible = v > .001; }), gone: v => { const m = leave || glass; m.material.uniforms.uK.value = v; m.visible = v < (glass ? 1.9 : 1); }, lick: v => { lick.material.uniforms.uK.value = v; } };
            seen.gone(0); if (stars) { seen.stars(0); seen.warp(0); seen.gems(0); } if (flakes) seen.flakes(0); if (lick) seen.lick(0);

            // ---------- расписание ----------
            const ev = [], tr = []; let t = 0, quiet = false, over = false, kick = 0, hitTo = 0, shake = 0, waveT = 9, waveP = 1, sway = 0, sw = -2, swNext = 0, end = 99, slow = 1, frames = 0, spent = 0;
            const at = (s, f) => ev.push({ t: s, f }), go = (a, b, f, e = E.lin) => tr.push({ a, b, f, e }), snap = (k, v) => (z => { U[k] = lerp(v[0], v[1], z); });
            const jolt = (p, wave = 1) => { if (quiet) return; kick = Math.max(kick, p); shake = Math.max(shake, p); hitTo = Math.max(hitTo, p); if (wave) { waveT = 0; waveP = wave; vec.uWave.x = px.x; vec.uWave.y = px.y; } };
            const flash = (v, r = 1, g = 1, b = 1) => { if (quiet) return; U.uFlash = Math.max(U.uFlash, v); vec.uFc.set(r, g, b); };
            const sing = f => { if (!quiet) f(snd); }, buzz = k => { if (!quiet && o.haptic) o.haptic(k); }, ui = o.ui;
            const ringOf = (n, pow, col, y = 0, g = 4) => { if (!quiet) spark(n, () => { const a = rnd(0, 6.283), s = pow * rnd(.35, 1.15); return { o: [C.x + Math.cos(a) * rnd(0, 2.3), C.y + y + Math.sin(a) * .35, rnd(-.2, .5)], v: [Math.cos(a) * s, Math.sin(a) * s * .95 + .6, rnd(-1, 3.4)], c: col(), life: rnd(.45, 1.25), size: rnd(.012, .034), g }; }); };
            const letters = Plate.layout(o.num).cells.map(c => (c.cx - 260) / 100).concat(1.99);

            // Общее начало: пресс замер внизу, камера летит к щели, из неё бьёт свет
            const b = o.rect, r0 = [b.x / o.w, 1 - (b.y + b.h) / o.h, b.w / o.w, b.h / o.h], big = Math.max(1, o.h / b.h) * 1.18, fx = .5, fy = .335;
            const rect = k => { const z = lerp(1, big, k), w = r0[2] * z, h = r0[3] * z, cx = lerp(r0[0] + r0[2] * fx, px.x, k), cy = lerp(r0[1] + r0[3] * fy, px.y, k); vec.uRect.set(cx - w * fx, cy - h * fy, w, h); };
            rect(0);
            const COL = { 4: [2.6, 1.35, .32], 5: [3, .62, .08], 6: [.8, 1.9, 3] }[tier]; vec.uCol.set(...COL); vec.uWc.set(...COL.map(v => v * .5));
            const T0 = tier === 6 ? .78 : .55; go(0, T0 + .5, rect, E.io); go(0, T0, k => { U.uLeak = k * k * 1.25; }); at(0, () => { flash(.85, tier === 6 ? .85 : 1, tier === 5 ? .72 : .93, tier === 4 ? .66 : tier === 5 ? .5 : 1); jolt(.7); buzz("heavy"); });

            // Множители бьют по номеру один за другим, цена растёт
            const marks = o.marks, scaleOf = { 4: [587.3, 740, 880, 987.8, 1174.7, 1318.5, 1480], 5: [329.6, 392, 440, 493.9, 587.3, 659.3, 784], 6: [523.3, 659.3, 740, 987.8, 1046.5, 1318.5, 1480] }[tier];
            function strikes(from, gap) {
                marks.forEach((m, i) => at(from + i * gap, () => {
                    const last = i === marks.length - 1, p = .45 + .5 * i / Math.max(1, marks.length - 1); ui.mark(m, i, quiet); jolt(last ? 1.05 : p, last ? 1.25 : .7); buzz(last ? "heavy" : "medium"); sw = -1.5; const f = scaleOf[Math.min(6, Math.max(0, 7 - marks.length + i))];
                    if (tier === 4) { ringOf(last ? 90 : 34, last ? 9 : 6.4, () => rnd(0, 1) < .3 ? [3, 2.4, 1.3] : [2.6, 1.15, .2]); sing(s => { s.boom(last ? .8 : .34, 0, 70); s.chime(f, .11); s.bell(f * 2, 1.1, .05, .02); for (let k = 0; k < 4; k++) s.osc(rnd(2600, 4200), .12, .03, { type: "triangle", at: k * .045, wet: .4 }); }); }
                    else if (tier === 5) { ringOf(last ? 110 : 44, last ? 10.5 : 7.5, () => rnd(0, 1) < .3 ? [4, 2.6, 1] : [3.2, .75, .08], -.2, 6); go(t, t + .5, k => { U.uFlame = lerp(last ? 11 : 8, 6, k); }, E.out); sing(s => { s.boom(last ? 1.1 : .7, 0, 52); s.pad([f / 4, f / 2, f / 2 * 1.5], .5, .10, { a: .01, cut: 700, cutTo: 2600 }); s.clang(1 + i * .06, .35); s.nz(.35, .16, { f: 700, to: 2600, q: .5 }); }); }
                    else { ringOf(last ? 110 : 40, last ? 10 : 7, () => { const h = Math.random(); return [1.2 + 1.6 * Math.cos(6.28 * h), 1.4 + 1.4 * Math.cos(6.28 * (h + .33)), 2 + 1.4 * Math.cos(6.28 * (h + .67))].map(v => Math.max(.2, v)); }, 0, 2); sing(s => { s.boom(last ? 1 : .5, 0, 58); s.chime(f, .12); s.chime(f * 1.5, .06, .06); s.choir([f / 4, f / 2], .5, .05, { a: .02 }); s.nz(.3, .09, { type: "highpass", f: 5200, wet: .7 }); }); }
                }));
                return from + marks.length * gap;
            }
            const finale = (s, pause) => { at(s, () => { ui.title(quiet); jolt(.8, 1); buzz("heavy"); }); end = s + pause; at(end, () => ui.card(quiet)); };

            if (tier === 4) {
                // ---------- ЗОЛОТО ----------
                at(0, () => sing(s => { s.boom(1, 0, 48); s.rise(.5, .16, .05, 260, 3800); s.pad([73.4, 110, 146.8], 1.1, .10, { cut: 300, cutTo: 1200, a: .35 }); }));
                go(T0, T0 + 1.15, k => seen.gone(k), k => k * (.55 + .45 * k)); at(T0, () => { jolt(.5, 0); sing(s => { s.nz(.7, .20, { f: 420, to: 1500, q: .6, a: .25, wet: .4 }); s.osc(62, 1, .4, { to: 40, a: .1 }); }); });
                go(T0 + .1, T0 + .9, snap("uRay", [0, 1]), E.out);
                const A = T0 + .42; at(A, () => { plate.visible = true; }); go(A, A + .95, k => { hold.position.z = lerp(-34, 0, E.out(k)); hold.rotation.x = lerp(-Math.PI * 3, 0, E.out(k)); hold.rotation.z = lerp(.5, 0, k); });
                const B = A + .80; at(B, () => { jolt(1, 1.2); flash(.30, 1, .86, .5); seen.flakes(1); U.uB = .001; ringOf(low ? 60 : 130, 9, () => rnd(0, 1) < .35 ? [3.2, 2.6, 1.5] : [2.8, 1.25, .22]); sing(s => { s.boom(1.1, 0, 56); s.clang(.75, .5); s.pad([146.8, 220, 293.7, 370], 1.8, .10, { a: .02, cut: 1800, cutTo: 3200 }); }); buzz("heavy"); });
                go(B, B + 60, k => { U.uB = .001 + k * 60; });
                const D = B + .42, F = D + 1.0; go(D, F, snap("uW", [-.12, 1.16]), k => k); go(D, F, k => { if (!quiet && k < 1) { const x = lerp(-2.6, 2.6, clamp(U.uW, 0, 1)); spark(low ? 3 : 7, () => ({ o: [C.x + x + rnd(-.08, .08), C.y + rnd(-.5, .5), .1], v: [rnd(.5, 4), rnd(-.5, 3.8), rnd(0, 3)], c: Math.random() < .4 ? [4, 3, 1.6] : [3, 1.3, .2], life: rnd(.3, .9), size: rnd(.010, .026), g: 7 })); } });
                at(D, () => sing(s => { s.nz(.25, .13, { f: 1400, to: 6800, a: .85, q: 1.4, wet: .5 }); [587, 740, 880, 1175, 1480, 1760, 2349].forEach((f, i) => s.bell(f, .7, .045, i * .13)); }));
                go(D, F, snap("uGlow", [0, 1]));
                const M = strikes(F + .18, .40); finale(M + .16, .75);
                at(M + .16, () => { flash(.22, 1, .9, .6); ringOf(low ? 60 : 150, 11, () => rnd(0, 1) < .4 ? [3.4, 2.8, 1.7] : [2.8, 1.2, .2]); sing(s => { s.boom(1.1, 0, 50); s.pad([146.8, 220, 293.7, 370, 440, 587.3], 3.2, .13, { a: .03, cut: 1500, cutTo: 4200 }); s.choir([293.7, 370, 440, 587.3], 2.6, .06, { a: .1 }); [1175, 1480, 1760, 2349, 2960].forEach((f, i) => s.bell(f, 1.6, .05, .05 + i * .09)); }); });
                go(M, M + .6, snap("uSh", [0, .16]));
            } else if (tier === 5) {
                // ---------- ОГОНЬ ----------
                at(0, () => sing(s => { s.boom(1.1, 0, 44); s.nz(3.4, .20, { type: "lowpass", f: 160, to: 260, a: .5 }); s.rise(.5, .13, .05, 180, 2600); s.crackle(4.5, .22, .2); }));
                at(T0, () => { jolt(.4, 0); sing(s => { s.nz(.9, .30, { f: 480, to: 2400, q: .5, a: .12, wet: .4 }); }); }); go(T0, T0 + .95, k => seen.gone(k), E.lin);
                go(T0, T0 + .9, snap("uFlame", [.4, 3.6]), E.out); go(T0, T0 + .6, snap("uUp", [0, 1.5])); go(T0, T0 + 1, snap("uOn", [0, 1])); go(T0, T0 + 1.2, snap("uHaze", [0, .5])); go(T0, T0 + 1, snap("uRay", [0, .45]));
                at(T0 + .1, () => { plate.visible = true; }); go(T0 + .05, T0 + .95, k => { hold.position.z = lerp(3.2, 0, k); hold.rotation.x = lerp(-.55, 0, k); hold.position.y = C.y + lerp(-1.1, 0, k); }, E.out);
                // знаки вбивают по одному, всё быстрее
                const hits = [.80, 1.14, 1.42, 1.66, 1.86, 2.03, 2.34].map(v => v + T0); hits.forEach((s, i) => { at(s, () => {
                    G.uH.value[i] = 1.25; const last = i === 6, x = letters[i]; jolt(last ? .95 : .5, last ? 1 : .55); vec.uWave.x = clamp(px.x + x / vec.uView.x, 0, 1); buzz(last ? "heavy" : "rigid"); hold.rotation.y = -x * .035; hold.rotation.x = .09; hold.position.z = -.5;
                    if (!quiet) spark(last ? 80 : 40, () => { const a = rnd(.1, 3.04), v = rnd(2.5, last ? 11 : 8.5); return { o: [C.x + x + rnd(-.18, .18), C.y + rnd(-.3, .3), .15], v: [Math.cos(a) * v, Math.sin(a) * v, rnd(0, 5)], c: Math.random() < .35 ? [4.4, 3.2, 1.5] : [3.6, 1.0, .10], life: rnd(.35, 1.1), size: rnd(.012, .032), g: 9 }; });
                    sing(q => { q.clang(.80 + i * .055, last ? 1.05 : .85); q.boom(last ? .9 : .5, 0, 58); });
                }); go(s, s + (i === 6 ? 1.5 : 1.8), k => { G.uH.value[i] = lerp(1.25, .52, k); }, E.out); });
                go(0, 90, () => { hold.rotation.y *= .90; if (t > T0 + 1) { hold.rotation.x *= .86; hold.position.z *= .84; } });
                // вспыхивает целиком
                const X = hits[6] + .62; go(X - .5, X, k => { U.uFlame = lerp(3.6, 1.5, k); U.uZoom = -.03 * k; }, E.in2); at(X - .5, () => sing(s => s.rise(.46, .20, 0, 200, 4600)));
                at(X, () => { jolt(1.35, 1.6); flash(.55, 1, .80, .5); buzz("heavy"); G.uH.value.fill(1.1); ringOf(low ? 90 : 210, 13, () => rnd(0, 1) < .35 ? [4.6, 3.4, 1.6] : [3.8, 1.0, .1], 0, 5); sing(s => { s.boom(1.35, 0, 42); s.nz(1.4, .55, { type: "lowpass", f: 2600, to: 180, wet: .8 }); s.pad([82.4, 123.5, 164.8, 247], 2.6, .15, { a: .02, cut: 700, cutTo: 2400 }); s.crackle(5, .24); }); });
                go(X, X + .9, k => { U.uFlame = lerp(15, 6, k); U.uZoom = lerp(.06, 0, k); for (let i = 0; i < 7; i++) G.uH.value[i] = lerp(1.1, .66, k); }, E.out); go(X, X + .5, snap("uGlow", [0, 1])); go(X, X + .8, snap("uCrack", [0, 1])); go(X, X + .45, k => seen.lick(k), E.out); go(X, X + .4, snap("uRay", [.45, 1.15])); go(X, X + .5, snap("uHaze", [.5, 1])); go(X, X + .6, snap("uSh", [0, .15])); at(X, () => { U.uUp = 2.6; });
                const M = strikes(X + .75, .42); finale(M + .18, .8);
                at(M + .18, () => { flash(.25, 1, .78, .45); ringOf(low ? 70 : 170, 12.5, () => rnd(0, 1) < .35 ? [4.6, 3.2, 1.4] : [3.6, .9, .1], 0, 5); sing(s => { s.boom(1.25, 0, 41); s.pad([82.4, 164.8, 207.7, 247, 329.6, 415.3], 3.6, .15, { a: .03, cut: 1100, cutTo: 3600 }); s.choir([164.8, 247, 329.6, 415.3], 3, .085, { a: .12 }); s.crackle(4, .2, .3); }); }); go(M + .18, M + 1.1, k => { U.uFlame = lerp(13, 6.2, k); }, E.out);
            } else {
                // ---------- КОСМОС ----------
                at(0, () => sing(s => { s.boom(1.2, 0, 46); s.osc(5200, .75, .035, { wet: .6, a: .06 }); s.osc(5230, .75, .03, { wet: .6, a: .06 }); s.osc(48, .28, .6, { to: 36, at: .36 }); }));
                [.18, .36, .52, .64].forEach((s, i) => at(s, () => { U.uCr = [.22, .45, .72, 1][i]; shake = quiet ? 0 : Math.max(shake, .25 + i * .1); buzz("light"); sing(q => { q.nz(.05, .4, { type: "highpass", f: 3800, wet: .5 }); for (let k = 0; k < 4; k++) q.osc(rnd(2600, 6200), .1, .05, { type: "triangle", at: k * .012, wet: .5 }); }); }));
                U.uCore = 1.2; go(T0 - .2, T0, snap("uCore", [1.2, 2.6])); at(T0, () => { jolt(1.2, 1.5); flash(.6, .86, .96, 1); buzz("heavy"); sing(s => { s.glass(1.15); s.boom(.9, 0, 50); s.rise(1.5, .22, .12, 160, 7200); }); }); go(T0, T0 + 1.9, k => seen.gone(k * 1.9));
                go(T0, T0 + .5, snap("uCore", [2.6, .30]), E.out); go(T0, T0 + 1, snap("uNeb", [0, .75]));
                // разгон
                const V = T0 + .10, S = V + 1.85; go(V, V + .5, k => seen.warp(k)); go(V, S, k => { U.uZ = Math.pow(k, 2.3) * 330; U.uL = .15 + 15 * E.in2(k); U.uAb = Math.max(U.uAb, k * .035); U.uZoom = -.04 * k; U.uCore = .30 + 3.2 * Math.pow(k, 6); });
                at(S, () => { flash(.92, .9, .97, 1); jolt(.9, 1); seen.warp(0); buzz("heavy"); sing(s => { s.hush(); }); }); at(S + .17, () => sing(s => { s.back(); s.osc(41, 1.5, .55, { to: 33, a: .03 }); s.choir([261.6, 392, 587.3], 2.4, .055, { a: .7 }); s.pad([130.8, 196, 293.7, 329.6], 2.6, .06, { a: .8, cut: 500, cutTo: 2200, wet: 1 }); }));
                // галактика собирается в номер
                go(S, S + .3, k => { seen.stars(k); U.uZoom = lerp(-.04, 0, k); }); go(S, S + .5, snap("uCore", [3, .42]), E.out); go(S, S + .4, snap("uNeb", [.75, 1.15])); go(S, S + 40, k => { U.uSpin = 40 * k * .85; });
                const Q = S + .95, Z = Q + 1.25; go(Q, Z, snap("uM", [0, 1]), E.io); go(Q, Z, k => { U.uCore = lerp(.42, .05, k); }); at(Q, () => sing(s => { s.rise(1.15, .13, 0, 300, 6400); for (let i = 0; i < 22; i++) s.osc([1046, 1318, 1568, 1976, 2093, 2637, 3136][i % 7], .35, .022 + i * .0012, { type: "triangle", at: i * .052, wet: .9 }); }));
                // номер из бриллиантов
                const X = Z + .28; go(Z, X, k => { U.uZoom = -.035 * k; U.uCore = lerp(.05, 1.5, k * k); }); at(X - .02, () => { plate.visible = true; });
                at(X, () => { jolt(1.5, 1.8); flash(.75, .88, .97, 1); buzz("heavy"); ringOf(low ? 90 : 220, 13, () => { const h = Math.random(); return [1.4 + 1.8 * Math.cos(6.28 * h), 1.6 + 1.6 * Math.cos(6.28 * (h + .33)), 2.4 + 1.6 * Math.cos(6.28 * (h + .67))].map(v => Math.max(.3, v)); }, 0, 1.5); sing(s => { s.boom(1.45, 0, 40); s.nz(1.6, .4, { type: "highpass", f: 1800, to: 6000, wet: 1 }); s.choir([130.8, 196, 293.7, 329.6, 493.9, 740], 3.2, .12, { a: .04 }); s.pad([65.4, 130.8, 196, 293.7, 329.6, 493.9], 3.4, .13, { a: .02, cut: 1200, cutTo: 5200, wet: 1 }); }); });
                go(X, X + .55, snap("uA", [0, 1])); go(X, X + 1.6, snap("uX", [0, 1.9])); at(X + 1.7, () => seen.stars(0)); go(X, X + .9, k => { U.uZoom = lerp(.07, 0, k); U.uCore = lerp(1.6, .12, k); hold.scale.setScalar(lerp(1.22, 1, k)); }, E.out);
                go(X, X + .7, snap("uRay", [0, 1])); go(X + .1, X + 1.8, snap("uAur", [0, 1.15]), E.out); go(X, X + .6, snap("uGlow", [0, 1])); go(X + .15, X + 1.15, k => seen.gems(k), E.out); go(X, X + .6, snap("uSh", [0, .16])); go(X, X + 1, snap("uOn", [0, .9])); at(X, () => { U.uUp = .35; });
                const M = strikes(X + .85, .46); finale(M + .2, .9);
                at(M + .2, () => { flash(.3, .88, .97, 1); ringOf(low ? 70 : 200, 12.5, () => { const h = Math.random(); return [1.4 + 1.8 * Math.cos(6.28 * h), 1.6 + 1.6 * Math.cos(6.28 * (h + .33)), 2.4 + 1.6 * Math.cos(6.28 * (h + .67))].map(v => Math.max(.3, v)); }, 0, 1.5); sing(s => { s.boom(1.4, 0, 39); s.choir([261.6, 392, 493.9, 587.3, 740, 987.8], 4.2, .11, { a: .15 }); s.pad([65.4, 130.8, 196, 293.7, 392, 493.9, 740], 4.6, .14, { a: .05, cut: 1200, cutTo: 5200, wet: 1 }); [1046, 1318, 1480, 1976, 2093, 2637, 2960, 3951].forEach((f, i) => s.chime(f, .06, .1 + i * .11)); }); });
            }
            ev.sort((a, c) => a.t - c.t);

            function step(dt) {
                if (over) return; dt = Math.min(dt, .05);
                // телефон не тянет — рисуем мельче, но не роняем кадры
                if (!o.steady) { frames++; if (frames > 6) spent += dt; if (frames === 26 && spent / 20 > .034 && scale > .5) { scale *= .72; size(W, H); frames = 0; spent = 0; } }
                t += dt * slow; U.uT = t; U.uHit += (hitTo - U.uHit) * Math.min(1, dt * 26); hitTo *= Math.pow(.004, dt); kick *= Math.pow(.0016, dt); shake *= Math.pow(.0022, dt); U.uFlash *= Math.pow(.0009, dt); if (U.uFlash < .004) U.uFlash = 0;
                U.uAb = kick * .030; waveT += dt; vec.uWave.z = .02 + waveT * 1.5; vec.uWave.w = Math.pow(Math.max(0, 1 - waveT / .7), 1.4) * waveP;
                for (const e of ev) if (!e.done && e.t <= t) { e.done = true; e.f(); }
                for (const e of tr) if (!e.end && e.a <= t) { const k = clamp((t - e.a) / Math.max(1e-4, e.b - e.a), 0, 1); e.f(e.e(k)); if (k >= 1) e.end = true; }
                // номер живёт: покачивается, по нему ходит свет
                sway += dt; const calm = clamp((t - (tier === 4 ? 2.3 : tier === 5 ? 4 : 6)) / 1.2, 0, 1); plate.rotation.y = Math.sin(sway * 1.05) * .20 * calm; plate.rotation.x = Math.sin(sway * .8 + 1) * .10 * calm; plate.position.y = Math.sin(sway * 1.2) * .05 * calm;
                if (sw < 1.6) sw += dt * 2.6; else { swNext += dt; if (swNext > 1.5) { swNext = 0; sw = -1.6; } } U.uSw = sw;
                plate.scale.setScalar(1 + U.uHit * .055); vec.uRot.setFromMatrix4(new T.Matrix4().makeRotationFromEuler(plate.rotation));
                const n = o.calm ? 0 : shake; cam.position.set(Math.sin(t * 71) * .10 * n, Math.sin(t * 87) * .12 * n, DIST - .35 * kick); cam.rotation.z = Math.sin(t * 59) * .010 * n;
                paint();
            }
            function paint() {
                Object.keys(U).forEach(k => { G[k].value = U[k]; }); mats.final.uniforms.uT && (mats.final.uniforms.uT.value = U.uT);
                const auto = R.autoClear; R.autoClear = false;
                draw(bg, rt.bg); G.tBg.value = rt.bg.texture;
                R.setRenderTarget(rt.s); R.render(scene, cam);
                const px2 = (m, s) => m.uniforms.uPx.value.set(1 / s.width, 1 / s.height); ps.bright.uniforms.tS.value = rt.s.texture; px2(ps.bright, rt.s); draw(ps.bright, rt.b[0]);
                for (let i = 1; i < 4; i++) { ps.down.uniforms.tS.value = rt.b[i - 1].texture; px2(ps.down, rt.b[i - 1]); draw(ps.down, rt.b[i]); }
                let src = rt.b[3]; for (let i = 2; i >= 0; i--) { ps.ups.uniforms.tS.value = src.texture; ps.ups.uniforms.tA.value = rt.b[i].texture; ps.ups.uniforms.uMix.value = [.85, .95, 1.05][i]; px2(ps.ups, src); draw(ps.ups, rt.u[i]); src = rt.u[i]; }
                ps.shaft.uniforms.tS.value = rt.u[1].texture; draw(ps.shaft, rt.r); G.tS.value = rt.s.texture; G.tB.value = rt.u[0].texture; G.tR.value = rt.r.texture; draw(ps.final, null);
                R.autoClear = auto;
            }
            function skip() {                                     // коснулся — сразу к итогу
                if (t >= end) return false;
                quiet = true; snd.hush(); for (const e of [...ev, ...tr.map(z => ({ z, t: z.a }))].sort((a, c) => a.t - c.t)) { if (e.t > end) continue; if (e.z) { if (!e.z.end) { const k = clamp((end - e.z.a) / Math.max(1e-4, e.z.b - e.z.a), 0, 1); e.z.f(e.z.e(k)); if (k >= 1) e.z.end = true; } } else if (!e.done) { e.done = true; e.f(); } }
                t = end; quiet = false; kick = shake = 0; snd.back(); jolt(.9, 1); flash(.6, 1, tier === 5 ? .8 : .96, tier === 4 ? .7 : tier === 5 ? .5 : 1); buzz("heavy"); sing(s => { s.boom(1, 0, 50); s.pad(tier === 4 ? [146.8, 220, 293.7, 370] : tier === 5 ? [82.4, 164.8, 247, 415.3] : [130.8, 196, 293.7, 493.9], 2.6, .13, { cut: 1300, cutTo: 3600 }); }); return true;
            }
            function stop() { if (over) return; over = true; snd.end(); junk.forEach(x => x.dispose()); if (o.shot) o.shot.dispose(); drop(); R.setRenderTarget(null); }
            return { step, skip, stop, resize: (w, h) => size(w, h), get t() { return t; }, get end() { return end; } };
        }
        // Собрать программы заранее, по одной, чтобы сцена началась без заминки
        function* warm(tier) {
            const build = m => { tri.material = m; R.compile(one, flat); }, ps = post(); for (const k of Object.keys(ps)) { build(ps[k]); yield; }
            build(mat("bg" + tier, FULL, BG[tier], { solid: 1 })); yield; build(mat("plate" + tier, PV, plateFS(tier))); yield; build(mat("spark", SPARK_V, SPARK_F, { add: 1 })); yield; build(mat("dust", DUST_V, DUST_F, { add: 1 })); yield;
            if (tier === 4) { build(mat("flake", FLAKE_V, FLAKE_F, { own: { uOn: 0 } })); yield; } if (tier === 5) { build(mat("lick", PV, LICK, { add: 1, own: { uK: 0 } })); yield; }
            if (tier === 6) { build(mat("star", STAR_V, STAR_F, { add: 1, own: { uOn: 0 } })); yield; build(mat("warp", WARP_V, WARP_F, { add: 1, own: { uOn: 0 } })); yield; build(mat("glass", SHARD_V, SHARD_F, { own: { uK: 0 } })); yield; for (const k of [-1, 1]) { build(mat("gem" + k, GEM_V, GEM_F, { own: { uSide: k, uOn: 0 } })); yield; } }
            else { build(mat("leave" + tier, FULL, LEAVE(tier), { own: { uK: 0 } })); yield; }
        }
        function dispose() { drop(); Object.values(mats).forEach(m => m.dispose()); Object.values(geos).forEach(g => g.dispose()); full.dispose(); }
        return { play, warm, dispose };
    }
    return { create };
})();
