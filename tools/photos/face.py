# -*- coding: utf-8 -*-
"""Лицо и корма машины: гладкая оболочка вместо чужой решётки и фар, на неё — своя решётка, фары, бампер, номер.
Координаты лица: u — от −1 до 1 по ширине, v — от 0 (низ бампера) до 1 (кромка капота / багажника)."""
import numpy as np, scipy.sparse as sp
from scipy.sparse.linalg import spsolve
from scipy.ndimage import gaussian_filter, binary_dilation, binary_erosion, label, maximum_filter1d
from shape import scene_of
STEP = .012


def normals(P, T):
    n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]); a = np.zeros_like(P)
    for j in range(3): np.add.at(a, T[:, j], n)
    return a / np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 1e-12)


def smooth_poly(pts, k=3, n=96):
    """Скругление углов (Чайкин) и ровный шаг по контуру."""
    p = np.asarray(pts, float)
    for _ in range(k):
        q = np.roll(p, -1, 0); p = np.stack([p * .75 + q * .25, p * .25 + q * .75], 1).reshape(-1, 2)
    return resample(p, n)


def round_poly(pts, r=.03, n=96):
    """Контур со скруглёнными углами радиуса r (в метрах)."""
    p = np.asarray(pts, float); m = len(p); out = []
    for i in range(m):
        a, b, c = p[i - 1], p[i], p[(i + 1) % m]; u, v = a - b, c - b; lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        if lu < 1e-6 or lv < 1e-6: continue
        k = min(r, lu * .48, lv * .48); q0, q1 = b + u / lu * k, b + v / lv * k; t = np.linspace(0, 1, 9)[:, None]
        out.append((1 - t) ** 2 * q0 + 2 * t * (1 - t) * b + t ** 2 * q1)
    return resample(np.concatenate(out), n)


def resample(p, n=96):
    q = np.concatenate([p, p[:1]]); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]; t = np.linspace(0, d[-1], n, endpoint=False)
    return np.stack([np.interp(t, d, q[:, i]) for i in (0, 1)], 1)


def ell(cu, cv, ru, rv, n=72):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False); return np.stack([cu + ru * np.cos(a), cv + rv * np.sin(a)], 1)


class Flat:
    def __init__(self, C, end=1, keep=(), pull=.10, low=0, flat=False, whole=False):
        """whole — менять всю корму целиком, а не только дырки. flat — вертикальная плоская морда. low — до какой высоты v считать низ бампера чужим (спортивные обвесы). end: 1 — перед, −1 — зад. keep — роли, которые не заделывать; pull — натяжение заплатки (больше — площе)."""
        self.pull = pull; self.under = []; self.whole = whole
        self.C, self.end, self.out = C, end, []
        P, T, role = C['pos'], C['tri'], C['role']; t = C['t']; self.half = t['half']
        skip = np.isin(role, ['glass', 'interior', 'drop']) | (C['wheel'] >= 0)
        cen = P[T].mean(1)
        edge = (t['F'] + t['r'] * .55) if end > 0 else (t['R'] - t['r'] * .55)
        zone = (cen[:, 0] > edge) if end > 0 else (cen[:, 0] < edge)
        if end > 0:                                                    # стекло впереди колёс — это стекло фар
            g = (role == 'glass') & zone & (C['wheel'] < 0) & (cen[:, 0] > t['cowl'] + .25); role = C['role'] = np.where(g, 'head', role); skip = skip & ~g
        use = np.nonzero(~skip & zone)[0]; self.use = use
        z = np.arange(-self.half - .02, self.half + .021, STEP); y = np.arange(.08, t['belt'] + .20, STEP); self.z, self.y = z, y
        o = np.zeros((len(y) * len(z), 3)); o[:, 0] = end * 20; o[:, 1] = np.repeat(y, len(z)); o[:, 2] = np.tile(z, len(y)); d = np.tile([-end, 0, 0], (len(o), 1))
        sc = scene_of(P, T[use]); h = sc.run(o.astype(np.float32), d.astype(np.float32)); far = sc.run(o.astype(np.float32), d.astype(np.float32), query='DISTANCE')
        X = np.where(h >= 0, 20 - far, np.nan).reshape(len(y), len(z)); R = np.where(h >= 0, role[use][np.maximum(h, 0)], '').reshape(X.shape)     # X — вперёд от машины
        self.nose = np.nanpercentile(X, 99.5); ok = np.isfinite(X) & (X > self.nose - .80)
        lab, k = label(ok); big = np.argmax(np.bincount(lab.ravel())[1:]) + 1 if k else 0; ok &= lab == big
        paint = ok & np.isin(R, ['paint']) ; paint = binary_erosion(paint, iterations=1) | (paint & ~binary_dilation(ok & ~np.isin(R, ['paint']), iterations=2))
        # одинокие островки краски внутри решётки не считаем
        lab, k = label(paint); cnt = np.bincount(lab.ravel()); paint &= cnt[lab] > 260
        for r in keep: paint |= ok & (R == r)
        inside = binary_dilation(ok, iterations=6); inside = binary_erosion(inside, iterations=6) | ok
        mid = np.abs(z) < .3; rows = np.nonzero(inside[:, mid].mean(1) > .5)[0]; yb = y[rows[0]]; zz = np.abs(z) / self.half        # низ — ровная линия, к углам чуть выше
        ybot = yb + .012 + .012 * np.clip((zz - .55) / .45, 0, 1) ** 2; Y_ = y[:, None]
        zmax = np.array([np.abs(z[inside[i]]).max() if inside[i].any() else 0 for i in range(len(y))]); zt = np.percentile(zmax[(y > yb + .10) & (y < yb + .45)], 85)
        lowm = (Y_ >= ybot[None]) & (Y_ < yb + .30) & (np.abs(z)[None] <= zt - .006); inside |= lowm; self.ybot = ybot
        paint &= Y_ >= ybot[None] - .02
        if low:
            top = t['e1'] if end > 0 else t['e2']; paint &= ~((Y_ < yb + low * (top - yb)) & (np.abs(z)[None] < self.half * .95))
        lab, k = label(inside & ~paint); cnt = np.bincount(lab.ravel(), minlength=k + 1); small = (lab > 0) & (cnt[lab] < 160) & (cnt[lab] > 6)
        small &= Y_ > yb + .90 * ((t['e1'] if end > 0 else t['e2']) - yb); lab = np.where(small, lab, 0)
        for i in np.unique(lab[lab > 0]):
            a, b = np.nonzero(lab == i)
            if np.ptp(b) + 1 < 2.2 * (np.ptp(a) + 1): small[lab == i] = False                         # круглое (место под значок) заделаем заплаткой
        if small.any():                                                                               # чужие наклейки и петельки на капоте — просто в цвет кузова
            q = use[np.unique(h.reshape(X.shape)[small])]; c = P[T[q]].mean(1); C['role'] = role = role.copy(); role[q] = 'paint'; near = use[~np.isin(role[use], ['paint', 'glass'])]; cn = P[T[near]].mean(1); i = np.clip(((cn[:, 1] - y[0]) / STEP).round().astype(int), 0, len(y) - 1); j = np.clip(((cn[:, 2] - z[0]) / STEP).round().astype(int), 0, len(z) - 1); role[near[binary_dilation(small, iterations=2)[i, j] & (cn[:, 0] * end > X[i, j] - .05)]] = 'paint'; paint |= small
        self.ok, self.inside, self.known, self.role = ok, inside, paint, R
        inside &= Y_ >= ybot[None]; self.inside = inside
        if whole:                                                                                       # кромки чужих фонарей и ниш заплатку не портят
            from scipy.ndimage import grey_closing
            Xf = np.where(np.isfinite(X), X, self.nose - .6); paint &= ~((grey_closing(Xf, size=(1, 57)) - Xf > .010) & (np.abs(z)[None] < self.half * .80))          # ниша под номер — не форма кормы
            far = paint & ~binary_dilation(inside & ~paint, iterations=3); paint = far if far.sum() > 1500 else paint; self.known = paint
        self.flat = flat
        if flat:                                                                                        # перед плоской мордой — ровная пластина, чуть впереди всего старого
            top = t['e1'] if end > 0 else t['e2']; k0 = .66 if C.get('boxy') else .36; g = ok & (Y_ > yb + k0 * (top - yb)) & (Y_ < yb + .97 * (top - yb)); env = np.nanmax(np.where(g, X, np.nan), 0); k = np.isfinite(env); env = np.interp(z, z[k], env[k])
            env = gaussian_filter(maximum_filter1d(gaussian_filter(env, 3), 5), 5) + .010; X = np.where(inside, np.repeat(env[None], len(y), 0), np.nan); paint = inside.copy()
        X0 = np.where(paint, X, np.nan); self.X = self.fill(X0, inside); soft = None if flat else self.sweep(X, ok, paint, inside)
        if soft is not None: self.X = self.fill(X0, inside, soft)
        G = np.gradient(gaussian_filter(self.X, 1.2), STEP); self.ny, self.nz = -G[0], -G[1]
        m = np.abs(z) < .25; row = (self.inside[:, m]).mean(1) > .5; ys = y[row]; self.y0 = float(ys.min()); self.y1 = t['e1'] if end > 0 else t['e2']      # низ бампера и кромка капота/багажника
        self.hole = inside & ~paint

    def sweep(self, X, ok, paint, inside):
        """Низ бампера: углы уходят к колёсам так же, как на поясе над ним, а не торчат вперёд. Возвращает (вес, куда тянуть)."""
        y, z = self.y, self.z; az = np.abs(z); w = np.array([az[inside[i]].max() if inside[i].any() else 0 for i in range(len(y))]); side = np.zeros(len(y))
        for i in range(len(y)):
            e = inside[i] & (az > w[i] - .16); side[i] = paint[i][e].mean() if e.any() else 0
        lo, hi = np.searchsorted(y, y[inside.any(1)].min() + .12), np.searchsorted(y, y[inside.any(1)].min() + .62); good = [i for i in range(lo, min(hi, len(y))) if side[i] > .8 and w[i] > w.max() * .93]
        if not good: return None
        k = good[0]; row = np.median(self.X[k:k + 3], 0); row = (row + row[::-1]) / 2; j0 = np.argmin(az); lim = w[k]; T = np.full(X.shape, np.nan); W = np.zeros(X.shape)
        for i in range(k):
            if not inside[i].any(): continue
            c = np.interp(az * lim / max(w[i], .1), z[j0:], row[j0:]); d = (y[k] - y[i]); mid = np.median(self.X[i][az < .25]) - np.median(row[az < .25]); T[i] = c + mid - .10 * np.clip((az / max(w[i], .1) - .72) / .28, 0, 1) ** 2 * np.clip(d / .25, 0, 1); W[i] = .30 * np.clip(d / .06, 0, 1) * np.clip((az / self.half - .45) / .25, .12, 1)
        return W, T

    def fill(self, X, inside, soft=None):
        """Натянуть гладкую поверхность (бигармоника) через дырки. soft — мягкие подсказки (вес, значение)."""
        ny, nx = X.shape; un = inside & ~np.isfinite(X); idx = np.full(X.shape, -1); idx[un] = np.arange(un.sum()); n = int(un.sum())
        base = np.where(np.isfinite(X), X, 0)
        if n:
            rows, cols, vals, rhs = [], [], [], []; e = 0
            ring = binary_dilation(un, iterations=2) & inside
            for axis in (0, 1):                                  # вторые разности по строкам и столбцам
                a = np.moveaxis(np.stack(np.meshgrid(np.arange(ny), np.arange(nx), indexing='ij')), 0, -1)
                if axis == 0: A, B_, C_ = a[:-2], a[1:-1], a[2:]
                else: A, B_, C_ = a[:, :-2], a[:, 1:-1], a[:, 2:]
                A, B_, C_ = (q.reshape(-1, 2) for q in (A, B_, C_)); m = inside[A[:, 0], A[:, 1]] & inside[B_[:, 0], B_[:, 1]] & inside[C_[:, 0], C_[:, 1]] & ring[B_[:, 0], B_[:, 1]]
                m &= un[A[:, 0], A[:, 1]] | un[B_[:, 0], B_[:, 1]] | un[C_[:, 0], C_[:, 1]]; A, B_, C_ = A[m], B_[m], C_[m]; k = len(A); r = np.zeros(k)
                for q, w in ((A, 1), (B_, -2), (C_, 1)):
                    i = idx[q[:, 0], q[:, 1]]; g = i >= 0; rows.append(np.arange(k)[g] + e); cols.append(i[g]); vals.append(np.full(g.sum(), float(w))); r -= np.where(g, 0, w * base[q[:, 0], q[:, 1]])
                rhs.append(r); e += k
            for axis in (0, 1):                                  # натяжение: первые разности, чтобы не вспухало
                a = np.moveaxis(np.stack(np.meshgrid(np.arange(ny), np.arange(nx), indexing='ij')), 0, -1); A, B_ = (a[:-1], a[1:]) if axis == 0 else (a[:, :-1], a[:, 1:]); A, B_ = A.reshape(-1, 2), B_.reshape(-1, 2)
                m = inside[A[:, 0], A[:, 1]] & inside[B_[:, 0], B_[:, 1]] & (un[A[:, 0], A[:, 1]] | un[B_[:, 0], B_[:, 1]]); A, B_ = A[m], B_[m]; k = len(A); r = np.zeros(k)
                for q, w in ((A, -self.pull), (B_, self.pull)):
                    i = idx[q[:, 0], q[:, 1]]; g = i >= 0; rows.append(np.arange(k)[g] + e); cols.append(i[g]); vals.append(np.full(g.sum(), float(w))); r -= np.where(g, 0, w * base[q[:, 0], q[:, 1]])
                rhs.append(r); e += k
            if soft is not None:
                i = idx[un]; w = soft[0][un]; g = np.isfinite(soft[1][un]) & (w > 0); k = int(g.sum()); rows.append(np.arange(k) + e); cols.append(i[g]); vals.append(w[g] * .3); rhs.append(w[g] * .3 * soft[1][un][g]); e += k
            M = sp.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), (e, n)); b = np.concatenate(rhs)
            L = (M.T @ M + 1e-7 * sp.eye(n)).tocsc(); s = spsolve(L, M.T @ b + 1e-7 * np.full(n, np.nanmedian(X[inside & np.isfinite(X)]))); base[un] = s
        # наружу — продолжить край
        out = ~inside
        if out.any():
            from scipy.ndimage import distance_transform_edt
            ix = distance_transform_edt(out, return_distances=False, return_indices=True); base[out] = base[ix[0][out], ix[1][out]]
        return base

    # ---------- точка на лице
    def at(self, q, off=0.):
        """q — (z, y) в метрах → точка на оболочке, приподнятая на off по нормали."""
        q = np.asarray(q, float); i = np.clip((q[:, 1] - self.y[0]) / STEP, 0, len(self.y) - 1.001); j = np.clip((q[:, 0] - self.z[0]) / STEP, 0, len(self.z) - 1.001)
        i0, j0 = i.astype(int), j.astype(int); fi, fj = i - i0, j - j0
        L = lambda A: (A[i0, j0] * (1 - fj) + A[i0, j0 + 1] * fj) * (1 - fi) + (A[i0 + 1, j0] * (1 - fj) + A[i0 + 1, j0 + 1] * fj) * fi
        X, ny, nz = L(self.X), np.clip(L(self.ny), -2, 2.5), np.clip(L(self.nz), -2.5, 2.5); n = np.stack([np.ones(len(q)), ny, nz], 1); n /= np.linalg.norm(n, axis=1, keepdims=True)
        off = np.reshape(off, (-1, 1)) + (.006 * np.clip(np.hypot(ny, nz) / 2.5, 0, 1) ** 2)[:, None]                      # на крутом борту сетка грубее — приподнять
        p = np.stack([X, q[:, 1], q[:, 0]], 1) + n * off; p[:, 0] *= self.end; return p

    def hide(self):
        """Старая краска под фарами, решёткой и бампером не нужна: иначе проступает клочьями."""
        from PIL import Image, ImageDraw
        if not self.under or self.flat: return
        K = 250; z0, y0 = self.z[0], self.y[0]; W, H = int((self.z[-1] - z0) * K) + 2, int((self.y[-1] - y0) * K) + 2; im = Image.new('1', (W, H)); d = ImageDraw.Draw(im)
        for b in self.under: d.polygon([(float((q[0] - z0) * K), float((q[1] - y0) * K)) for q in b], fill=1)
        m = binary_erosion(np.asarray(im), iterations=1); P, T, role = self.C['pos'], self.C['tri'], self.C['role']; f = self.use[role[self.use] == 'paint']; v = P[T[f]]; i = np.clip(((v[..., 1] - y0) * K).astype(int), 0, H - 1); j = np.clip(((v[..., 2] - z0) * K).astype(int), 0, W - 1); c = v.mean(1)
        a = np.clip(((c[:, 1] - y0) / STEP).round().astype(int), 0, len(self.y) - 1); b = np.clip(((c[:, 2] - z0) / STEP).round().astype(int), 0, len(self.z) - 1); kill = m[i, j].all(1) & (c[:, 0] * self.end > self.X[a, b] - .06) & (np.abs(self.nz[a, b]) < 2.) & (np.abs(c[:, 2]) < .90 * self.half); role = role.copy(); role[f[kill]] = 'drop'; self.C['role'] = role

    def fit(self, b, gap=.012, level=False):
        """Контур — в пределах лица: не выше кромки капота и не дальше борта."""
        b = np.array(b, float); j = np.clip(((b[:, 0] - self.z[0]) / STEP).round().astype(int), 0, len(self.z) - 1)
        if not hasattr(self, 'ytop'):
            g = self.inside & (self.ny < 2.4); self.ytop = np.array([self.y[np.nonzero(g[:, k])[0].max()] if g[:, k].any() else 0 for k in range(len(self.z))]); self.zlim = np.array([np.abs(self.z[self.inside[i]]).max() if self.inside[i].any() else 0 for i in range(len(self.y))])
        cap = np.maximum(self.ytop[j] - gap, self.y0 + .1)
        if level: up = b[:, 1] > (b[:, 1].min() + b[:, 1].max()) / 2; cap = np.full(len(b), np.percentile(cap[up], 12) if up.any() else cap.min())      # верх решётки — ровный
        b[:, 1] = np.minimum(b[:, 1], cap); i = np.clip(((b[:, 1] - self.y[0]) / STEP).round().astype(int), 0, len(self.y) - 1); lim = np.maximum(self.zlim[i] - gap, .1)
        b[:, 0] = np.clip(b[:, 0], -lim, lim); return b

    def mm(self, uv):
        """(u, v) → (z, y) в метрах."""
        uv = np.array(uv, float)
        if self.C.get('boxy'): uv[:, 1] = np.where(uv[:, 1] >= .42, .60 + .40 * (uv[:, 1] - .42) / .58, uv[:, 1])          # лицо — только на верхней панели
        return np.stack([uv[:, 0] * self.half, self.y0 + uv[:, 1] * (self.y1 - self.y0)], 1)

    def add(self, mat, P, T, flip=None):
        # лицом наружу
        n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]).sum(0)
        if n[0] * self.end < 0: T = T[:, [0, 2, 1]]
        self.out.append((mat, P, T, normals(P, T)))

    # ---------- детали
    def cover(self, only=None, off=.0015):
        """Заделать краской всё, что было не краской. only — функция (z, y) → где заделывать."""
        if self.flat:
            P, T0, role = self.C['pos'], self.C['tri'], self.C['role'].copy(); f = self.use; c = P[T0[f]].mean(1); v = (c[:, 1] - self.y0) / (self.y1 - self.y0)
            if self.C.get('boxy'):                                      # угловатый внедорожник: бампер — свой, но чёрный, над ним — ровная панель вместо чужой решётки и фар
                role[f[(v < .60) & (role[f] == 'paint') & (c[:, 0] * self.end > self.nose - .42)]] = 'plastic'; role[f[(v < .68) & np.isin(role[f], ['head', 'chrome', 'tail'])]] = 'plastic'; self.C['role'] = role
                b = round_poly(self.mm([(-.895, .42), (.895, .42), (.895, 1.03), (-.895, 1.03)]), .03); self.patch(b, 'paint', 0., metric=True); self.frame(b, .012, 'paint', -.045, .045, metric=True, inner=-.004); return
            role[f[(v < .40) & np.isin(role[f], ['chrome', 'other', 'head', 'tail']) & (c[:, 0] * self.end > self.nose - .35)]] = 'drop'; self.C['role'] = role; return
        m = (self.inside if self.whole else binary_dilation(self.hole, iterations=2)) & self.inside; Z, Y = np.meshgrid(self.z, self.y)
        if only is not None: m &= only(Z / self.half, (Y - self.y0) / (self.y1 - self.y0))
        c = m[:-1, :-1] & m[1:, :-1] & m[:-1, 1:] & m[1:, 1:]; k = np.arange(m.size).reshape(m.shape); a, b, d, e = k[:-1, :-1][c], k[:-1, 1:][c], k[1:, :-1][c], k[1:, 1:][c]
        T = np.concatenate([np.stack([a, b, e], 1), np.stack([a, e, d], 1)]); u, iv = np.unique(T, return_inverse=True); q = np.stack([Z.ravel()[u], Y.ravel()[u]], 1)
        if len(u): self.add('paint', self.at(q, off), iv.reshape(-1, 3))
        # прежние детали под заплаткой убрать
        P, T0, role = self.C['pos'], self.C['tri'], self.C['role']; f = self.use; cen = P[T0[f]].mean(1); i = np.clip(((cen[:, 1] - self.y[0]) / STEP).round().astype(int), 0, len(self.y) - 1); j = np.clip(((cen[:, 2] - self.z[0]) / STEP).round().astype(int), 0, len(self.z) - 1)
        tv = P[T0[f]]; iv_ = np.clip(((tv[..., 1] - self.y[0]) / STEP).round().astype(int), 0, len(self.y) - 1); jv = np.clip(((tv[..., 2] - self.z[0]) / STEP).round().astype(int), 0, len(self.z) - 1)
        nn = np.cross(tv[:, 1] - tv[:, 0], tv[:, 2] - tv[:, 0]); nl = np.maximum(np.linalg.norm(nn, axis=1), 1e-12); nz = np.abs(nn[:, 2]) / nl; nx = np.abs(nn[:, 0]) / nl; front = nz < .80
        full = (m[iv_, jv] | (tv[..., 1] < self.ybot[jv] + .012)).all(1)                                                   # грань целиком под заплаткой или ниже бампера
        if self.whole:
            core = binary_erosion(m, iterations=2) | (m & (Y < self.y0 + .05)); xv = tv[..., 0] * self.end - self.X[iv_, jv]; g = (core[iv_, jv] | (tv[..., 1] < self.ybot[jv] + .012)).all(1) & ~np.isin(role[f], ['glass', 'interior']) & (cen[:, 0] * self.end > self.X[i, j] - .30) & ((role[f] != 'paint') | (xv.max(1) > -.003)); role = role.copy(); role[f[g]] = 'drop'
            z_ = np.abs(cen[:, 2]) < .42; g = (role[f] == 'chrome') & z_ & (cen[:, 1] > self.y0 + .90 * (self.y1 - self.y0)) & (cen[:, 1] < self.y1 + .16) & (cen[:, 0] * self.end > self.nose - .45); role[f[g]] = 'drop'; self.C['role'] = role        # чужие буквы и кольца на крышке
        x = cen[:, 0] * self.end; r0 = role[f]; low_ = cen[:, 1] < self.y0 + .52 * (self.y1 - self.y0); body = ~np.isin(r0, ['glass', 'interior'])
        kill = m[i, j] & body & (r0 != 'paint') & (x > self.X[i, j] - .30) & (full | low_ | (x > self.X[i, j] + .005) | ((x > self.X[i, j] - .02) & ~np.isin(r0, ['head', 'tail']))); kill &= ~(np.isin(r0, ['head', 'tail']) & ((nz > .50) | (nx < .45)) & (x < self.X[i, j] + .005)); role = role.copy(); role[f[kill]] = 'drop'      # боковой хвостик фары не убираем — красим
        skirt = body & full & front & (cen[:, 1] < self.ybot[j] + .012) & (x > self.X[i, j] - .45); role[f[skirt]] = 'drop'      # клочья старого бампера у земли
        kp = full & (r0 == 'paint') & (x > self.X[i, j] + .001) & self.hole[i, j]; role[f[kp]] = 'drop'
        kp = (r0 == 'paint') & low_ & m[i, j] & self.hole[i, j] & (x > self.X[i, j] + .004); role[f[kp]] = 'drop'
        rest = np.isin(role[f], ['head', 'tail']) | (np.isin(role[f], ['other', 'chrome']) & (cen[:, 1] > self.y0 + .52 * (self.y1 - self.y0)) & (np.abs(cen[:, 2]) > .52 * self.half) & (cen[:, 1] < self.y1 + .22))
        if only is not None: rest &= only(cen[:, 2] / self.half, (cen[:, 1] - self.y0) / (self.y1 - self.y0))
        role[f[rest]] = 'paint'; self.C['role'] = role                     # хвостики старых фар на борту — в цвет кузова
        self.m = m; self.rec = np.zeros(len(T0), bool); self.rec[f[rest]] = True
        for s in (1, -1): self.fender(s)

    def fender(self, s):
        """Крыло сбоку: на месте хвоста чужой фары — ровная поверхность, без щелей и ступенек."""
        P, T, role, t, e = self.C['pos'], self.C['tri'], self.C['role'], self.C['t'], self.end; ax, r = (t['F'] if e > 0 else t['R']), t['r']; k = np.nonzero((role != 'drop') & (self.C['wheel'] < 0))[0]; c = P[T[k]].mean(1); k = k[(c[:, 2] * s > .25) & ((c[:, 0] - ax) * e > -.30)]; n0 = len(k)
        ps, ts, o = [P], [T[k]], len(P)
        for m, p, q, _ in self.out: ps.append(p); ts.append(q + o); o += len(p)
        P2, T2 = np.concatenate(ps), np.concatenate(ts); sc = scene_of(P2, T2); st = .012; xs = np.arange(ax - .20 if e > 0 else -self.nose, self.nose if e > 0 else ax + .20, st); ys = np.arange(t['r'] * 1.2, t['belt'] + .06, st); Y, Xg = np.meshgrid(ys, xs, indexing='ij'); g = np.stack([Xg.ravel(), Y.ravel(), np.full(Xg.size, 3. * s)], 1).astype(np.float32); d = np.tile(np.array([0, 0, -s], np.float32), (len(g), 1))
        h = sc.run(g, d).reshape(Y.shape); Z = (3 - sc.run(g, d, query='DISTANCE')).reshape(Y.shape); hit = h >= 0; own = hit & (h < n0); q = k[np.clip(h, 0, n0 - 1)]; ro = np.where(own, role[q], ''); rec = own & self.rec[q]; wheel = np.hypot(Xg - ax, Y - r) < r + .125
        good = hit & ~rec & np.where(own, ro == 'paint', True) & (Z > .3); deep = own & good & (Z < gaussian_filter(np.where(good, Z, 0), 3) / np.maximum(gaussian_filter(good.astype(float), 3), 1e-3) - .012); good &= ~deep
        hull = binary_erosion(binary_dilation(good | wheel, iterations=9), iterations=9); bad = hull & ~good & ~wheel; lab, m = label(binary_dilation(bad, iterations=2) & hull & ~wheel)
        if not m: return
        fix = np.zeros_like(bad)
        for i in range(1, m + 1):
            a = lab == i; x = np.abs(Xg[a] - ax); 
            if a.sum() > 2600 or (a & (rec | (own & (ro != 'paint')))).sum() < 8: continue
            fix |= a
        if not fix.any(): return
        i = np.clip(((Y - self.y[0]) / STEP).round().astype(int), 0, len(self.y) - 1); j = np.clip(((Z * s - self.z[0]) / STEP).round().astype(int), 0, len(self.z) - 1); core = binary_dilation(bad & fix, iterations=1); fix &= core | ~(self.m[i, j] & (np.abs(self.nz[i, j]) < 2.2))            # спереди это место уже закрыто
        gy = np.abs(np.gradient(gaussian_filter(np.where(good, Z, 0), 2) / np.maximum(gaussian_filter(good.astype(float), 2), 1e-3), axis=0)) / st; fix &= core | (gy < 1.3)                                  # капот сбоку не трогаем
        if fix.sum() < 8: return
        zone = binary_dilation(fix, iterations=8) & hull & ~wheel; X = np.where(zone & good & ~binary_dilation(bad, iterations=1), Z, np.nan)
        if np.isfinite(X).sum() < 60: return
        F = self.fill(np.where(zone, X, np.nan), zone); idx = np.arange(F.size).reshape(F.shape); c4 = fix[:-1, :-1] & fix[1:, :-1] & fix[:-1, 1:] & fix[1:, 1:]; a, b, c_, d_ = idx[:-1, :-1][c4], idx[:-1, 1:][c4], idx[1:, :-1][c4], idx[1:, 1:][c4]; T3 = np.concatenate([np.stack([a, b, d_], 1), np.stack([a, d_, c_], 1)])
        if not len(T3): return
        u, iv = np.unique(T3, return_inverse=True); T3 = iv.reshape(-1, 3); q = np.stack([Xg.ravel()[u], Y.ravel()[u], (F.ravel()[u] + .0012) * s], 1); n = np.cross(q[T3[:, 1]] - q[T3[:, 0]], q[T3[:, 2]] - q[T3[:, 0]])[:, 2].sum()
        if n * s < 0: T3 = T3[:, [0, 2, 1]]
        self.out.append(('paint', q, T3, normals(q, T3))); c = P[T[k]].mean(1); i = np.clip(((c[:, 1] - ys[0]) / st).round().astype(int), 0, len(ys) - 1); j = np.clip(((c[:, 0] - xs[0]) / st).round().astype(int), 0, len(xs) - 1); kill = fix[i, j] & (np.abs(c[:, 2]) > F[i, j] + .0005) & (self.rec[k] | (role[k] != 'paint')) & (np.abs(c[:, 1] - ys[i]) < .02) & (np.abs(c[:, 0] - xs[j]) < .02); role[k[kill]] = 'drop'

    def patch(self, uv, mat, off=.004, bulge=0., metric=False, center=None, rings=9):
        b = np.asarray(uv, float) if metric else self.mm(uv); c = b.mean(0) if center is None else np.asarray(center); n = len(b); K = max(rings, int(np.ceil(np.ptp(b[:, 0]) / 2 / .03))); r = np.linspace(0, 1, K + 1)[1:]
        q = np.concatenate([c[None]] + [c + (b - c) * k for k in r]); o = np.concatenate([[off + bulge]] + [np.full(n, off + bulge * (1 - k * k)) for k in r]); P = self.at(q, o); i = np.arange(n); j = (i + 1) % n
        T = [np.stack([np.zeros(n, int), 1 + i, 1 + j], 1)]
        for k in range(K - 1):
            a, d = 1 + k * n, 1 + (k + 1) * n; T += [np.stack([a + i, d + i, d + j], 1), np.stack([a + i, d + j, a + j], 1)]
        self.add(mat, P, np.concatenate(T))
        if mat in ('gloss', 'lamp', 'plastic', 'dark', 'amber', 'red', 'tint', 'glow') and np.ptp(b[:, 0]) > .06: self.under.append(b)
        return b

    def frame(self, uv, w, mat='chrome', off=.004, h=.010, metric=False, inner=0.):
        """Рамка по контуру: w — ширина в метрах, h — высота валика."""
        b = np.asarray(uv, float) if metric else self.mm(uv); n = len(b); d = np.roll(b, -1, 0) - np.roll(b, 1, 0); nn = np.stack([d[:, 1], -d[:, 0]], 1); nn /= np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-9)
        if ((b - b.mean(0)) * nn).sum() < 0: nn = -nn
        L = [(inner - .0, off), (inner + w * .3, off + h), (inner + w * .7, off + h), (inner + w, off)]; P = np.concatenate([self.at(b + nn * a, o) for a, o in L]); i = np.arange(n); j = (i + 1) % n
        T = np.concatenate([np.concatenate([np.stack([k * n + i, (k + 1) * n + i, (k + 1) * n + j], 1), np.stack([k * n + i, (k + 1) * n + j, k * n + j], 1)]) for k in range(3)]); self.add(mat, P, T)

    def strip(self, a, b, h, mat, off=.004, bulge=.006, metric=True, n=40):
        """Планка между точками a и b (z, y), толщина h."""
        a, b = np.asarray(a, float), np.asarray(b, float)
        if not metric: a, b = self.mm([a, b])
        t = np.linspace(0, 1, n)[:, None]; c = a + (b - a) * t; d = (b - a) / max(np.linalg.norm(b - a), 1e-9); m = np.array([-d[1], d[0]]) * h / 2
        P = np.concatenate([self.at(c - m, off), self.at(c, off + bulge), self.at(c + m, off)]); i = np.arange(n - 1)
        T = np.concatenate([np.concatenate([np.stack([k * n + i, k * n + i + 1, (k + 1) * n + i + 1], 1), np.stack([k * n + i, (k + 1) * n + i + 1, (k + 1) * n + i], 1)]) for k in range(2)]); self.add(mat, P, T)

    @staticmethod
    def scan(b, v, axis):
        """Пересечения контура с линией: axis 1 — горизонталь на высоте v, 0 — вертикаль."""
        q = np.roll(b, -1, 0); s = (b[:, axis] - v) * (q[:, axis] - v) < 0
        if s.sum() < 2: return None
        p, r = b[s], q[s]; k = (v - p[:, axis]) / (r[:, axis] - p[:, axis]); o = p[:, 1 - axis] + (r[:, 1 - axis] - p[:, 1 - axis]) * k; return o.min(), o.max()

    def bars(self, uv, n=0, h=.012, mat='chrome', vert=False, off=.006, bulge=.008, inset=.006, step=None, metric=False, skip=None):
        b = np.asarray(uv, float) if metric else self.mm(uv); ax = 0 if vert else 1; lo, hi = b[:, ax].min(), b[:, ax].max()
        if step: n = max(1, int((hi - lo) / step) - 1)
        for k in range(n):
            v = lo + (hi - lo) * (k + 1) / (n + 1); s = self.scan(b, v, ax)
            if s is None or s[1] - s[0] < .03 or (skip and skip(v)): continue
            p, q = (s[0] + inset, v), (s[1] - inset, v)
            if vert: p, q = p[::-1], q[::-1]
            self.strip(p, q, h, mat, off, bulge)

    def mesh(self, uv, step=.035, w=.006, mat='gloss', off=.006, metric=False):
        """Сетка ромбами."""
        b = np.asarray(uv, float) if metric else self.mm(uv); c = b.mean(0); R = np.array([[np.cos(.9), -np.sin(.9)], [np.sin(.9), np.cos(.9)]])
        for S_ in (R, R.T):
            r = (b - c) @ S_.T; lo, hi = r[:, 1].min(), r[:, 1].max()
            for v in np.arange(lo + step / 2, hi, step):
                s = self.scan(r, v, 1)
                if s is None or s[1] - s[0] < .02: continue
                p = np.array([[s[0] + .004, v], [s[1] - .004, v]]) @ S_ + c; self.strip(p[0], p[1], w, mat, off, .004, n=12)

    @staticmethod
    def clip(b, axis, v, low=True, n=72):
        """Часть контура ниже (low) или выше линии."""
        s = 1 if low else -1; out = []; m = len(b)
        for k in range(m):
            p, q = b[k], b[(k + 1) % m]; a, c = (v - p[axis]) * s, (v - q[axis]) * s
            if a >= 0: out.append(p)
            if a * c < 0: out.append(p + (q - p) * (a / (a - c)))
        return resample(np.array(out), n) if len(out) > 2 else None

    def slope(self, z, y):
        i = int(np.clip((y - self.y[0]) / STEP, 0, len(self.y) - 1)); j = int(np.clip((z - self.z[0]) / STEP, 0, len(self.z) - 1)); return 1 / np.sqrt(1 + min(abs(self.ny[i, j]), 6) ** 2)

    def disc(self, z, y, r, mat='chrome', off=.006, bulge=.008, ry=None):
        ry = (ry or r) * self.slope(z, y)
        self.patch(ell(z, y, r, ry or r, 40), mat, off, bulge, metric=True, rings=4)

    def ring(self, z, y, r, w=.012, mat='chrome', off=.006, h=.010, ry=None):
        ry = (ry or r) * self.slope(z, y)
        self.frame(ell(z, y, r, ry or r, 48), w, mat, off, h, metric=True)


def refine(C, pick, size=.035, rounds=4):
    """Крупные грани — помельче (делим пополам по рёбрам): дальше каждую решаем отдельно, оставить её или убрать."""
    P, N, K, T, role, wheel = C['pos'], C['nrm'], C['col'], C['tri'], C['role'], C['wheel']; pick = pick.copy()
    for _ in range(rounds):
        e = np.stack([np.linalg.norm(P[T[:, a]] - P[T[:, b]], axis=1) for a, b in ((0, 1), (1, 2), (2, 0))], 1); big = np.nonzero(pick & (e.max(1) > size))[0]
        if not len(big): break
        t = T[big]; ed = np.sort(np.stack([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]], 1).reshape(-1, 2), 1); u, iv = np.unique(ed, axis=0, return_inverse=True); iv = iv.reshape(-1, 3) + len(P)
        n = N[u[:, 0]] + N[u[:, 1]]; P = np.concatenate([P, (P[u[:, 0]] + P[u[:, 1]]) / 2]); N = np.concatenate([N, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)]); K = np.concatenate([K, (K[u[:, 0]] + K[u[:, 1]]) / 2])
        a, b, c = t.T; ab, bc, ca = iv.T; new = np.concatenate([np.stack(q, 1) for q in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))]); keep = np.ones(len(T), bool); keep[big] = False
        T = np.concatenate([T[keep], new]); role = np.concatenate([role[keep], np.tile(role[big], 4)]); wheel = np.concatenate([wheel[keep], np.tile(wheel[big], 4)]); pick = np.concatenate([pick[keep], np.ones(len(new), bool)])
    C.update(pos=P, nrm=N, col=K, tri=T, role=role, wheel=wheel)


def plug_top(C, sockets=True):
    """Капот сверху: гнёзда чужих фар, ноздри, значки и щербины — ровной краской. Щели между панелями не трогаем."""
    from scipy.ndimage import grey_closing, binary_opening
    P, T, role, t = C['pos'], C['tri'], C['role'], C['t']; H = t['half']; x0, x1 = t['cowl'] + .22, t['nose'] - .015; c = P[T].mean(1); f = np.nonzero((C['wheel'] < 0) & ~np.isin(role, ['interior', 'drop']) & (c[:, 0] > x0 - .15) & (c[:, 1] > t['r']) & ~((role == 'glass') & (c[:, 0] < x0)))[0]
    xs = np.arange(x0, x1, STEP); zs = np.arange(-H, H + STEP, STEP); X, Z = np.meshgrid(xs, zs, indexing='ij'); o = np.stack([X.ravel(), np.full(X.size, 3.), Z.ravel()], 1).astype(np.float32); d = np.tile(np.array([0, -1., 0], np.float32), (len(o), 1)); sc = scene_of(P, T[f]); h = sc.run(o, d); Y = np.where(h >= 0, 3 - sc.run(o, d, query='DISTANCE'), np.nan).reshape(X.shape); R = np.where(h >= 0, role[f][np.maximum(h, 0)], '').reshape(X.shape)
    top = np.nanmedian(np.where(np.abs(Z) < .25, Y, np.nan), 1); ok = np.isfinite(Y) & (Y > top[:, None] - .30); Yf = np.where(ok, Y, top[:, None] - .30); inside = binary_erosion(np.pad(binary_dilation(np.pad(ok, 12), iterations=8)[12:-12, 12:-12], 12), iterations=8)[12:-12, 12:-12] | ok; sl = np.hypot(*np.gradient(gaussian_filter(np.where(ok, Y, top[:, None]), 2), STEP)); flat = sl < 1.5
    pad = np.pad(Yf, 24, mode='reflect', reflect_type='odd'); dip = (grey_closing(pad, size=(31, 31)) - pad)[24:-24, 24:-24]; arch = (X < t['F'] + t['r'] * 1.25) & (np.abs(Z) > H - .22)
    lamp = np.isin(R, ['head', 'glass', 'chrome', 'dark']); bad = inside & ((flat & ((R != 'paint') | (dip > .008)) & (np.abs(Z) < H - .03)) | (lamp & (sl < 2.6))) & ~arch; bad = binary_dilation(binary_opening(bad, iterations=2), iterations=3); bad = binary_erosion(binary_dilation(np.pad(bad, 8), iterations=6), iterations=6)[8:-8, 8:-8] & inside & ~arch; lab, n = label(bad); keep = np.zeros(n + 1, bool)
    for k in range(1, n + 1):
        q = lab == k; keep[k] = q.sum() > 24 and np.ptp(np.nonzero(q)[1]) * STEP < .75
    bad = keep[lab] & (lab > 0)
    if not bad.any(): return C
    ring = binary_dilation(bad, iterations=10) & inside; known = np.where(ring & ~bad & (R == 'paint') & ok, Y, np.nan)
    if np.isfinite(known).sum() < 50: return C
    fl = Flat.__new__(Flat); fl.pull = .12; F = fl.fill(np.where(ring, known, np.nan), ring); m = binary_dilation(bad, iterations=2) & ring; q = m[:-1, :-1] & m[1:, :-1] & m[:-1, 1:] & m[1:, 1:]; k = np.arange(m.size).reshape(m.shape); a, b, e, g = k[:-1, :-1][q], k[:-1, 1:][q], k[1:, :-1][q], k[1:, 1:][q]; Q = np.concatenate([np.stack([a, b, g], 1), np.stack([a, g, e], 1)]); u, iv = np.unique(Q, return_inverse=True); Q = iv.reshape(-1, 3); V = np.stack([X.ravel()[u], F.ravel()[u] + .0012, Z.ravel()[u]], 1)
    if np.cross(V[Q[:, 1]] - V[Q[:, 0]], V[Q[:, 2]] - V[Q[:, 0]])[:, 1].sum() < 0: Q = Q[:, [0, 2, 1]]
    v = P[T[f]]; i = np.clip(((v[..., 0] - x0) / STEP).round().astype(int), 0, len(xs) - 1); j = np.clip(((v[..., 2] + H) / STEP).round().astype(int), 0, len(zs) - 1); c = v.mean(1); ic = np.clip(((c[:, 0] - x0) / STEP).round().astype(int), 0, len(xs) - 1); jc = np.clip(((c[:, 2] + H) / STEP).round().astype(int), 0, len(zs) - 1); here = (c[:, 0] > x0) & (c[:, 1] > F[ic, jc] - .22)
    kill = here & bad[ic, jc] & (m[i, j].all(1) | (role[f] != 'paint') | (c[:, 1] > F[ic, jc] + .002)); role = role.copy(); role[f[kill]] = 'drop'; n0 = len(P)
    return {**C, 'pos': np.concatenate([P, V]), 'nrm': np.concatenate([C['nrm'], normals(V, Q)]), 'col': np.concatenate([C['col'], np.full((len(V), 3), .5)]), 'tri': np.concatenate([T, Q + n0]), 'role': np.concatenate([role, np.full(len(Q), 'paint', role.dtype)]), 'wheel': np.concatenate([C['wheel'], np.full(len(Q), -1)])}


def bonnet(C, lam=260.):
    """Капот суперкара — целиком новой гладкой поверхностью: чужие ноздри, каналы и гнёзда фар складками больше не проступают."""
    from scipy.ndimage import grey_closing, distance_transform_edt, minimum_filter1d
    P, T, role, t = C['pos'], C['tri'], C['role'], C['t']; H = t['half']; x0, x1 = t['cowl'] + .16, t['nose'] - .012; c = P[T].mean(1); f = np.nonzero((C['wheel'] < 0) & ~np.isin(role, ['interior', 'drop']) & (c[:, 0] > x0 - .15) & (c[:, 1] > t['r']) & ~((role == 'glass') & (c[:, 0] < x0)))[0]
    xs = np.arange(x0, x1, STEP); n = int(np.ceil(H / STEP)); zs = np.arange(-n, n + 1) * STEP; X, Z = np.meshgrid(xs, zs, indexing='ij'); o = np.stack([X.ravel(), np.full(X.size, 3.), Z.ravel()], 1).astype(np.float32); d = np.tile(np.array([0, -1., 0], np.float32), (len(o), 1)); sc = scene_of(P, T[f]); h = sc.run(o, d); Y = np.where(h >= 0, 3 - sc.run(o, d, query='DISTANCE'), np.nan).reshape(X.shape); R = np.where(h >= 0, role[f][np.maximum(h, 0)], '').reshape(X.shape)
    top = np.nanmedian(np.where(np.abs(Z) < .25, Y, np.nan), 1); ok = np.isfinite(Y) & (Y > top[:, None] - .30); lab, k = label(ok); ok &= lab == (np.argmax(np.bincount(lab.ravel())[1:]) + 1 if k else 0); Yf = np.where(ok, Y, top[:, None] - .30); inside = np.pad(ok, 12); inside = binary_erosion(binary_dilation(inside, iterations=8), iterations=8)[12:-12, 12:-12] | ok
    pad = np.pad(Yf, 30, mode='reflect', reflect_type='odd'); dip = (grey_closing(pad, size=(45, 45)) - pad)[30:-30, 30:-30]; good = ok & (R == 'paint') & (dip < .007); rim = ok & (R == 'paint') & (dip < .03) & (np.abs(Z) > H - .27) & (X > t['F']); good = binary_erosion(good, iterations=2) | rim; good &= good[:, ::-1]          # rim — полоска крыла снаружи фары: капот должен прийти ровно на неё
    idx = np.full(X.shape, -1); idx[inside] = np.arange(inside.sum()); m = int(inside.sum()); rows, cols, vals = [], [], []; e = 0
    def diff(cells, w):
        nonlocal e
        q = np.all([idx[a] >= 0 for a, _ in cells], 0); k = int(q.sum()); r = np.arange(k) + e
        g = w * soft[cells[0][0]][q]
        for a, v in cells: rows.append(r); cols.append(idx[a][q]); vals.append(v * g)
        e += k
    S = np.s_; q = lam ** .5; soft = 1 - .72 * np.clip((np.abs(Z) - (H - .32)) / .12, 0, 1) * np.clip((X - t['F'] + .1) / .1, 0, 1)
    diff([(S[:-2, :], 1.), (S[1:-1, :], -2.), (S[2:, :], 1.)], q); diff([(S[:, :-2], 1.), (S[:, 1:-1], -2.), (S[:, 2:], 1.)], q); diff([(S[:-1, :-1], 1.), (S[1:, :-1], -1.), (S[:-1, 1:], -1.), (S[1:, 1:], 1.)], q * 2 ** .5)
    D = sp.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), (e, m)); D = (D.T @ D).tocsc(); y = np.where(np.isfinite(Y), Y, 0)[inside]; w = good[inside].astype(float); F = None
    r = t['r'] + .030; tyre = (t['r'] + np.sqrt(np.maximum(r * r - (X - t['F']) ** 2, 0)))[inside]; near = ((np.abs(X - t['F']) < r) & (np.abs(Z) > H - .30) & (np.abs(Z) < H - .03))[inside]          # крыло не ниже шины
    for _ in range(4):
        F = spsolve(D + sp.diags(w + 1e-6), w * y + 1e-6 * np.nanmedian(top)); y1 = np.where(np.isfinite(Y), Y, 0)[inside]; w = np.where(rim[inside], good[inside], good[inside] / (1 + ((F - y1) / .004) ** 2)); low = near & (F < tyre); y = np.where(low, tyre, y1); w = np.where(low, 1., w)
    G = np.full(X.shape, np.nan); G[inside] = (F + F.reshape(-1)) / 2; ix = distance_transform_edt(~inside, return_distances=False, return_indices=True); G = G[ix[0], ix[1]]; G = (G + G[:, ::-1]) / 2
    sl = np.hypot(*np.gradient(G, STEP)); sock = binary_dilation(ok & np.isin(R, ['head', 'glass', 'chrome']) & (X > t['F'] - .30), iterations=7); zone = inside & (((np.abs(Z) < H - .055) & (sl < 1.5)) | ((sock | ((G > t['e1'] - .02) & (X > t['F'] + .12))) & (sl < 4)))
    s0 = np.hypot(*np.gradient(gaussian_filter(np.where(ok, Y, top[:, None] - .30), 1), STEP)); side = (np.abs(Z) > H - .24) & ((s0 > 1.05) | ~ok); side[sock.any(1)] = False; edge = np.array([min([abs(zs[q]) for q in np.nonzero(side[r])[0]] + [H]) for r in range(len(xs))])          # где крыло уже уходит вниз, капот кончается
    edge = gaussian_filter(minimum_filter1d(edge, 5), 3); zone &= sock | (np.abs(Z) < edge[:, None] - .012); lab, k = label(zone); zone = lab == (np.argmax(np.bincount(lab.ravel())[1:]) + 1 if k else 0); zone = binary_erosion(np.pad(binary_dilation(zone, iterations=2), 2), iterations=2)[2:-2, 2:-2] & inside
    dist = distance_transform_edt(np.pad(zone, 1))[1:-1, 1:-1]; b = np.clip((dist - 1) / 7, 0, 1); b = b * b * (3 - 2 * b); own = ok & (R == 'paint') & (np.abs(Y - G) < np.where(rim, .07, .03)); d0 = np.where(own, np.nan_to_num(Y) - G, 0); near = gaussian_filter(own.astype(float), 2); d0 = np.where(own, d0, np.where(near > .02, gaussian_filter(d0, 2) / np.maximum(near, .02), 0)); V = G + (1 - b) * d0 + .0012          # у края — ровно на старое крыло
    q = zone[:-1, :-1] & zone[1:, :-1] & zone[:-1, 1:] & zone[1:, 1:]; k = np.arange(zone.size).reshape(zone.shape); a, b_, e_, g = k[:-1, :-1][q], k[:-1, 1:][q], k[1:, :-1][q], k[1:, 1:][q]; Q = np.concatenate([np.stack([a, g, b_], 1), np.stack([a, e_, g], 1)]); u, iv = np.unique(Q, return_inverse=True); Q = iv.reshape(-1, 3); W = np.stack([X.ravel()[u], V.ravel()[u], Z.ravel()[u]], 1)
    if np.cross(W[Q[:, 1]] - W[Q[:, 0]], W[Q[:, 2]] - W[Q[:, 0]])[:, 1].sum() < 0: Q = Q[:, [0, 2, 1]]
    v = P[T[f]]; i = np.clip(((v[..., 0] - x0) / STEP).round().astype(int), 0, len(xs) - 1); j = np.clip((v[..., 2] / STEP).round().astype(int) + n, 0, len(zs) - 1); c = v.mean(1); ic = np.clip(((c[:, 0] - x0) / STEP).round().astype(int), 0, len(xs) - 1); jc = np.clip((c[:, 2] / STEP).round().astype(int) + n, 0, len(zs) - 1); core = binary_erosion(zone); here = (c[:, 0] > x0) & (c[:, 1] > V[ic, jc] - .20) & (c[:, 1] < V[ic, jc] + .08)
    kill = here & (core[i, j].all(1) | (zone[i, j].all(1) & ((role[f] != 'paint') | (c[:, 1] > V[ic, jc] + .001)))); role = role.copy(); role[f[kill]] = 'drop'; n0 = len(P)
    return {**C, 'cap': (x0, n, V, zone), 'pos': np.concatenate([P, W]), 'nrm': np.concatenate([C['nrm'], normals(W, Q)]), 'col': np.concatenate([C['col'], np.full((len(W), 3), .5)]), 'tri': np.concatenate([T, Q + n0]), 'role': np.concatenate([role, np.full(len(Q), 'paint', role.dtype)]), 'wheel': np.concatenate([C['wheel'], np.full(len(Q), -1)])}


class Face(Flat):
    """Оболочка с заходом за углы: посередине лучи вдоль машины, на углах — веером, на бортах — поперёк, до самой колёсной арки.
    Первая координата сетки — путь по обводу (w), вторая — высота. whole — менять всё ниже кромки целиком, а не только дырки."""
    def __init__(self, C, end=1, keep=(), pull=.10, low=0, flat=False, whole=False):
        self.pull, self.under, self.whole, self.flat, self.C, self.end, self.out = pull, [], whole, False, C, end, []; self.over, self.up = (C.get('over', 0), C.get('up', 0)) if end > 0 else (0, C.get('up_r', 0)); self.cap = C.get('cap') if end > 0 else None
        t = C['t']; H = self.half = t['half']; tip = t['nose'] if end > 0 else -t['tail']; ax, r = (t['F'] if end > 0 else -t['R']), t['r']; c = C['pos'][C['tri']].mean(1)
        refine(C, (c[:, 0] * end > ax - .25) & (C['wheel'] < 0) & ~np.isin(C['role'], ['glass', 'interior', 'drop', 'dark']) & (c[:, 1] < t['belt'] + .25)); P, T, role = C['pos'], C['tri'], C['role']
        rho = self.rho = min(.42, H * .48); self.tip, self.xc, self.zc = tip, tip - rho, H - rho; self.arch = ax, r; cen = P[T].mean(1); fx = cen[:, 0] * end
        skip = np.isin(role, ['glass', 'interior', 'drop']) | (C['wheel'] >= 0); zone = fx > ax + r * .45
        g = np.isin(role, ['glass', 'interior']) & zone & (C['wheel'] < 0) & (cen[:, 1] < t['belt'] - .02) & ((cen[:, 0] > t['cowl'] + .25) if end > 0 else ((role == 'interior') & (fx > tip - .28)))           # стекло и нутро впереди колёс — это фары
        role = C['role'] = np.where(g, 'head' if end > 0 else 'tail', role); skip = skip & ~g
        use = self.use = np.nonzero(~skip & zone)[0]; W = self.zc + rho * np.pi / 2 + max(self.xc - (ax + r * .80), .05); n = int(np.ceil(W / STEP)); z = self.z = np.arange(-n, n + 1) * STEP; y = self.y = np.arange(.08, t['belt'] + .20, STEP)
        az = np.abs(z); sg = np.where(z < 0, -1., 1.); a = np.clip((az - self.zc) / rho, 0, np.pi / 2); s = np.maximum(az - self.zc - rho * np.pi / 2, 0); bx = self.xc + rho * np.cos(a) - s; bz = np.where(az <= self.zc, az, self.zc + rho * np.sin(a)); dx, dz = np.cos(a), np.sin(a); self.base = bx, bz * sg, dx, dz * sg
        M0 = .30; one = np.ones(len(y))[:, None]; o = np.stack([one * (bx + dx * M0) * end, y[:, None] * np.ones(len(z)), one * (bz + dz * M0) * sg], -1).reshape(-1, 3).astype(np.float32); d = np.stack([one * -dx * end, one * 0 * dx, one * -dz * sg], -1).reshape(-1, 3).astype(np.float32)
        sc = scene_of(P, T[use]); h = sc.run(o, d); X = np.where(h >= 0, M0 - sc.run(o, d, query='DISTANCE'), np.nan).reshape(len(y), len(z)); R = np.where(h >= 0, role[use][np.maximum(h, 0)], '').reshape(X.shape); Y_ = y[:, None]
        lim = np.where(az < self.zc - .04, .80, np.where(s > 0, .34, rho - .05)); ok = np.isfinite(X) & (X > -lim); arch = (np.hypot(bx[None] - ax, Y_ - r) < r + .045) & (a > .9)[None]; ok &= ~arch; self.nose = tip
        lab, k = label(ok); ok &= lab == (np.argmax(np.bincount(lab.ravel())[1:]) + 1 if k else 0)
        paint = ok & (R == 'paint'); paint = binary_erosion(paint, iterations=1) | (paint & ~binary_dilation(ok & (R != 'paint'), iterations=2)); lab, k = label(paint); cnt = np.bincount(lab.ravel()); paint &= cnt[lab] > 260
        for q in keep: paint |= ok & (R == q)
        inside = np.pad(ok | arch, 12); inside = binary_erosion(binary_dilation(inside, iterations=9), iterations=9)[12:-12, 12:-12]; inside = (inside | ok) & ~arch; mid = az < .3; rows = np.nonzero(inside[:, mid].mean(1) > .5)[0]; yb = y[rows[0]]; zz = np.minimum(az / H, 1.4)
        ybot = yb + .012 + .022 * np.clip((zz - .60) / .60, 0, 1) ** 2; zmax = np.array([az[inside[i]].max() if inside[i].any() else 0 for i in range(len(y))]); zt = np.percentile(zmax[(y > yb + .10) & (y < yb + .45)], 85)
        inside |= (Y_ >= ybot[None]) & (Y_ < yb + .30) & (az[None] <= zt - .006) & ~arch; inside &= Y_ >= ybot[None]; self.ybot = ybot; top = t['e1'] if end > 0 else t['e2']; paint &= inside & (Y_ >= ybot[None] - .02)
        if low: paint &= ~((Y_ < yb + low * (top - yb)) & (az[None] < self.zc + rho * 1.35))
        if self.over: paint &= ~((Y_ > yb + .74 * (top - yb)) & (Y_ < top + self.over * .7) & (az[None] < H * .92))          # чужая кромка капота с уступом над фарой — не в счёт
        self.ok, self.role, hole = ok, R, inside & ~paint
        if whole:
            from scipy.ndimage import grey_closing
            Xf = np.where(np.isfinite(X), X, -.6); paint &= ~((grey_closing(Xf, size=(1, 57)) - Xf > .010) & (az[None] < H * .8)); paint &= ~((grey_closing(Xf, size=(19, 19)) - Xf > .007) & (Y_ < yb + .80 * (top - yb))); far = paint & ~binary_dilation(inside & ~paint, iterations=3 if end < 0 else 2); paint = far if far.sum() > 1500 else paint      # ниши и кромки чужих фонарей форму не портят
        self.inside, self.known, self.hole = inside, paint, hole; self.X = self.fill(np.where(paint, X, np.nan), inside)
        S = gaussian_filter(self.X, 1.2); G = np.gradient(S, STEP); self.ny, self.nz = -G[0], -G[1]; pos = lambda X: np.stack([(bx + dx * X) * end, np.repeat(Y_, len(z), 1), (bz + dz * X) * sg], -1)
        self.G = pos(self.X); Q = pos(S); n = np.cross(np.gradient(Q, axis=1), np.gradient(Q, axis=0)); out = np.stack([dx * end, 0 * dx, dz * sg], -1)[None]; n *= np.where((n * out).sum(-1, keepdims=True) < 0, -1, 1); self.N = n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-12)
        m = az < .25; row = inside[:, m].mean(1) > .5; self.y0 = float(y[row].min()); self.y1 = top; self.wmax = np.array([az[inside[i]].max() if inside[i].any() else 0 for i in range(len(y))])

    def loc(self, P):
        """Точки в пространстве → (w, y, отступ от обвода)."""
        fx, y, z = P[..., 0] * self.end, P[..., 1], P[..., 2]; az = np.abs(z); r = self.rho; vx, vz = fx - self.xc, az - self.zc; side = vx <= 0; mid = az <= self.zc
        w = np.where(mid, az, np.where(side, self.zc + r * np.pi / 2 - vx, self.zc + r * np.arctan2(np.maximum(vz, 0), np.maximum(vx, 1e-9)))); d = np.where(mid, fx - self.tip, np.where(side, az - self.half, np.hypot(vx, vz) - r)); return w * np.where(z < 0, -1., 1.), y, d

    def cell(self, w, y): return np.clip(((y - self.y[0]) / STEP).round().astype(int), 0, len(self.y) - 1), np.clip(((w - self.z[0]) / STEP).round().astype(int), 0, len(self.z) - 1)

    def at(self, q, off=0.):
        q = np.asarray(q, float); i = np.clip((q[:, 1] - self.y[0]) / STEP, 0, len(self.y) - 1.001); j = np.clip((q[:, 0] - self.z[0]) / STEP, 0, len(self.z) - 1.001); i0, j0 = i.astype(int), j.astype(int); fi, fj = (i - i0)[:, None], (j - j0)[:, None]
        L = lambda A: (A[i0, j0] * (1 - fj) + A[i0, j0 + 1] * fj) * (1 - fi) + (A[i0 + 1, j0] * (1 - fj) + A[i0 + 1, j0 + 1] * fj) * fi
        n = L(self.N); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9); return L(self.G) + n * np.reshape(off, (-1, 1))

    def mm(self, uv):
        """(u, v) → (w, y): u задан на виде спереди (доля полуширины), поэтому ищем по самой поверхности, где она отходит на столько от оси."""
        uv = np.asarray(uv, float); y = self.y0 + uv[:, 1] * (self.y1 - self.y0); t = np.abs(uv[:, 0]) * self.half; i, _ = self.cell(np.zeros(len(uv)), y); j0 = len(self.z) // 2; out = np.zeros(len(uv))
        for k in range(len(uv)):
            r = np.maximum.accumulate(np.abs(self.G[i[k], j0:, 2])); w = self.z[j0:]; n = max(int((w <= self.wmax[i[k]]).sum()), 2); r, w = r[:n], w[:n]; q = np.r_[True, np.diff(r) > 1e-5]; out[k] = np.interp(t[k], r[q], w[q]) + max(0, t[k] - r[-1]) * .8
        return np.stack([out * np.sign(uv[:, 0]), y], 1)

    def round(self, z, y, rx, ry, n=48):
        """Круг по самой поверхности: высоту откладываем по дуге, а то на покатом капоте выходит капля."""
        _, j = self.cell(np.array([z]), np.array([y])); g = np.sqrt(1 + np.clip(gaussian_filter(self.ny[:, max(j[0] - 3, 0):j[0] + 4].mean(1), 1.5), -1, 1) ** 2); s = np.r_[0, np.cumsum((g[1:] + g[:-1]) / 2 * STEP)]; s0 = np.interp(y, self.y, s); a = np.linspace(0, 2 * np.pi, n, endpoint=False); q = np.stack([z + rx * np.cos(a), np.interp(s0 + ry * np.sin(a), s, self.y)], 1); return self.fit(q, gap=.006)

    def disc(self, z, y, r, mat='chrome', off=.006, bulge=.008, ry=None): self.patch(self.round(z, y, r, ry or r, 40), mat, off, bulge, metric=True, rings=4)

    def ring(self, z, y, r, w=.012, mat='chrome', off=.006, h=.010, ry=None): self.frame(self.round(z, y, r, ry or r), w, mat, off, h, metric=True)

    def reach(self, y0, y1):
        """До какого w тянется кузов на этих высотах (до арки)."""
        k = (self.y >= y0 - 1e-6) & (self.y <= y1 + 1e-6); return float(self.wmax[k].min()) if k.any() else self.half

    def add(self, mat, P, T, flip=None):
        c = P[T].mean(1); n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]); fx, z = c[:, 0] * self.end, c[:, 2]; v = np.stack([np.where(np.abs(z) <= self.zc, 1., np.maximum(fx - self.xc, 0)), np.where(np.abs(z) <= self.zc, 0., np.abs(z) - self.zc)], 1)
        if (n[:, 0] * self.end * v[:, 0] + n[:, 2] * np.sign(z) * v[:, 1]).sum() < 0: T = T[:, [0, 2, 1]]
        self.out.append((mat, P, T, normals(P, T)))

    def skin(self, q, off):
        """Краска по оболочке там, где маска."""
        m, (Z, Y) = q, np.meshgrid(self.z, self.y); c = q[:-1, :-1] & q[1:, :-1] & q[:-1, 1:] & q[1:, 1:]; k = np.arange(m.size).reshape(m.shape); a, b, d, e = k[:-1, :-1][c], k[:-1, 1:][c], k[1:, :-1][c], k[1:, 1:][c]; T = np.concatenate([np.stack([a, b, e], 1), np.stack([a, e, d], 1)]); u, iv = np.unique(T, return_inverse=True)
        yy = Y.ravel()[u].copy(); ju = u % m.shape[1]; yy = np.where(yy < self.ybot[ju] + STEP * 1.01, self.ybot[ju], yy)                          # низ — ровной линией, без ступенек
        ww = Z.ravel()[u].copy(); fx = self.base[0][ju]; ax, r = self.arch; vx, vy = fx - ax, yy - r; ra = np.hypot(vx, vy); e = (np.abs(ww) > self.zc + self.rho * 1.5) & (ra < r + .045 + STEP * 1.35); g = (r + .045) / np.maximum(ra, 1e-6)
        nf = ax + vx * g; ww = np.where(e, ww + (fx - nf) * np.sign(ww), ww); yy = np.where(e, np.maximum(r + vy * g, self.ybot[ju]), yy)                                      # край у арки — по дуге
        if len(u): self.add('paint', self.under_cap(self.at(np.stack([ww, yy], 1), off)), iv.reshape(-1, 3))

    def under_cap(self, q):
        """Оболочка не поднимается выше нового капота: где зашла за его кромку — ложится на него."""
        if self.cap is None: return q
        x0, n, V, zone = self.cap; i, j = (q[:, 0] - x0) / STEP, q[:, 2] / STEP + n; a, b = np.clip(i.astype(int), 0, V.shape[0] - 2), np.clip(j.astype(int), 0, V.shape[1] - 2); s, t = np.clip(i - a, 0, 1), np.clip(j - b, 0, 1); h = (V[a, b] * (1 - s) + V[a + 1, b] * s) * (1 - t) + (V[a, b + 1] * (1 - s) + V[a + 1, b + 1] * s) * t
        on = zone[a, b] & zone[a + 1, b] & zone[a, b + 1] & zone[a + 1, b + 1] & (i > 0); q = q.copy(); q[:, 1] = np.where(on, np.minimum(q[:, 1], h + .0008), q[:, 1]); return q

    def cover(self, only=None, off=.0015):
        m = (self.inside if self.whole else binary_dilation(self.hole, iterations=2)) & self.inside; Z, Y = np.meshgrid(self.z, self.y); v = (Y - self.y0) / (self.y1 - self.y0)
        if self.whole: m &= (v < 1.0) | ((Y < self.y1 + self.up) & (np.abs(self.ny) < 4)) | ((Y < self.y1 + self.over) & (np.abs(self.ny) < 5) & (np.abs(Z) > .28)) | (binary_dilation(self.ok & np.isin(self.role, ['head', 'tail']) & (v > .8), iterations=4) & (Y < self.y1 + (.20 if self.end > 0 else .12)) & (np.abs(self.ny) < 4) & ((self.end > 0) | (np.abs(Z) > .45 * self.half)))
        elif only is not None: m &= only(Z / self.half, v)
        self.sk = binary_dilation(m, iterations=2) & self.inside; self.skin(self.sk, off); er = binary_erosion(self.sk)                       # убирать старое можно только там, где новое точно закрыло
        P, T0, role = self.C['pos'], self.C['tri'], self.C['role'].copy(); f = self.use; tv = P[T0[f]]; w, y, dv = self.loc(tv); i, j = self.cell(w, y); xv = dv - self.X[i, j]; wc, yc, dc = self.loc(tv.mean(1)); ic, jc = self.cell(wc, yc); xc = dc - self.X[ic, jc]; r0 = role[f]; body = ~np.isin(r0, ['glass', 'interior'])
        core = binary_erosion(m, iterations=2) | (m & (Y < self.y0 + .05)); low = y < self.ybot[j] + .012; full = ((core & er)[i, j] | low).all(1); paint = r0 == 'paint'; lim = self.z[-1] - STEP; here = np.abs(wc) < lim; k3, _ = self.cell(np.zeros(len(self.z)), self.ybot + 3 * STEP); lip = (y < self.ybot[j] + .030) & er[k3, np.arange(len(self.z))][j]; near = ((m & er)[i, j] | low | lip).all(1) & (np.abs(w) < lim).all(1)      # lip — самый низ, где новая кромка уже есть
        kill = full & body & (xc > -.30) & (~paint | (xv.max(1) > -.003)); part = m[ic, jc] & here & ~paint & body & (xc > -.30); kill |= part & near; kill |= near & paint & (xv.max(1) > .004) & ((np.abs(self.ny[ic, jc]) < 2.2) | lip.all(1)); kill |= low.all(1) & here & body & (xc > -.45); role[f[kill]] = 'drop'
        z_ = np.abs(tv.mean(1)[:, 2]) < .42; g = (role[f] == 'chrome') & z_ & (yc > self.y0 + .90 * (self.y1 - self.y0)) & (yc < self.y1 + .16) & (dc > -.45); role[f[g]] = 'drop'; g = (r0 == 'other') & (np.abs(tv.mean(1)[:, 2]) < .10) & (yc > self.y0 + .88 * (self.y1 - self.y0)) & (yc < self.y1 + .16) & (dc > -.45); role[f[g]] = 'paint'                      # чужие буквы и кольца
        rest = np.isin(role[f], ['head', 'tail']) | (np.isin(role[f], ['other', 'chrome']) & (yc > self.y0 + .52 * (self.y1 - self.y0)) & (np.abs(wc) > .52 * self.half) & (yc < self.y1 + .22)); role[f[rest | (part & ~kill)]] = 'paint'
        if self.cap is not None: q = tv.mean(1); ax, r = self.arch; g = (r0 != 'glass') & (np.hypot(q[:, 0] - ax, q[:, 1] - r) < r + .047) & (q[:, 0] > ax + .15) & (q[:, 1] < r * 1.6) & (np.abs(q[:, 2]) > self.half - .22) & (role[f] == 'paint'); g |= here & (yc < self.y0 + .55 * (self.y1 - self.y0)) & (np.abs(wc) > self.zc) & body & (~paint | (xc > .002)) & (xc > -.10); role[f[g]] = 'drop'          # клочки старого бампера у самого колеса
        self.C['role'] = role; self.m = m

    def hide(self):
        from PIL import Image, ImageDraw
        if not self.under: return
        K = 250; z0, y0 = self.z[0], self.y[0]; W, H = int((self.z[-1] - z0) * K) + 2, int((self.y[-1] - y0) * K) + 2; im = Image.new('1', (W, H)); d = ImageDraw.Draw(im)
        for b in self.under: d.polygon([(float((q[0] - z0) * K), float((q[1] - y0) * K)) for q in b], fill=1)
        big = np.asarray(im); i, j = np.clip(((self.y - y0) * K).astype(int), 0, H - 1), np.clip(((self.z - z0) * K).astype(int), 0, W - 1); soft = np.abs(gaussian_filter(self.ny, 1)) < 3; g = big[np.ix_(i, j)] & self.inside & soft; more = binary_dilation(g, iterations=4) & self.inside & soft
        if (more & ~self.m).any(): q = binary_dilation(more & ~self.m, iterations=2) & self.inside; self.skin(q, .0012); self.sk = self.sk | q                                        # фара зашла выше кромки — оболочка и под ней
        er = binary_erosion(self.sk)
        P, T, role = self.C['pos'], self.C['tri'], self.C['role'].copy(); f = self.use[~np.isin(role[self.use], ['glass', 'interior', 'drop'])]; v = P[T[f]]; w, y, dd = self.loc(v); ic, jc = self.cell(w, y); xv = dd - self.X[ic, jc]; wc, yc, dc = self.loc(v.mean(1)); a, b = self.cell(wc, yc); here = (np.abs(w) < self.z[-1] - STEP).all(1)
        fi, fj = np.clip(((y - y0) * K).astype(int), 0, H - 1), np.clip(((w - z0) * K).astype(int), 0, W - 1); kill = here & big[fi, fj].all(1) & (xv.mean(1) > -.08); kill |= here & ((more & er)[ic, jc].all(1) & (xv.mean(1) > -.08)) | (here & (g & er)[a, b] & er[ic, jc].all(1) & (dc - self.X[a, b] > -.02)); role[f[kill]] = 'drop'; self.C['role'] = role

    def fit(self, b, gap=.012, level=False):
        b = np.array(b, float); j = np.clip(((b[:, 0] - self.z[0]) / STEP).round().astype(int), 0, len(self.z) - 1)
        if not hasattr(self, 'ytop'): g = self.inside & (self.ny < 2.4); self.ytop = np.array([self.y[np.nonzero(g[:, k])[0].max()] if g[:, k].any() else 0 for k in range(len(self.z))])
        cap = np.maximum(self.ytop[j] - gap, self.y0 + .1)
        if level: up = b[:, 1] > (b[:, 1].min() + b[:, 1].max()) / 2; cap = np.full(len(b), np.percentile(cap[up], 12) if up.any() else cap.min())
        b[:, 1] = np.minimum(b[:, 1], cap); i = np.clip(((b[:, 1] - self.y[0]) / STEP).round().astype(int), 0, len(self.y) - 1); lim = np.maximum(self.wmax[i] - gap, .1); b[:, 0] = np.clip(b[:, 0], -lim, lim); return b


def mirror(p): p = np.asarray(p, float); return p * [-1, 1]


# ================================================================== стили лиц
class Look:
    """Лицо из деталей. Всё в (u, v); правая сторона рисуется и зеркалится."""
    def __init__(self, C, end=1, keep=(), pull=.10, low=0, flat=False, whole=False, plain=False):
        """plain — старым машинам с фарами на крыльях: заделать только середину, вид спереди."""
        self.C = C; self.f = (Flat if flat or plain else Face)(C, end, keep, pull, low, flat, whole); self.plates = []; self.done = False

    def clean(self, only=None): self.f.cover(only); return self

    def finish(self):
        self.f.hide(); self.C.setdefault('extra', []).extend(self.f.out); self.C.setdefault('plates', []).extend(self.plates); return self.C

    def plate(self, v=.46, off=.010, y=None, w=.52, h=.112, out=0.):
        if self.C.get('boxy'): return
        f = self.f; yy = y if y is not None else f.y0 + v * (f.y1 - f.y0); q = f.at([[0, yy], [.01, yy], [0, yy + .01]], off); c = q[0]
        z = f.at([[a * w / 2, yy + b * h / 2] for a in np.linspace(-1, 1, 15) for b in np.linspace(-1, 1, 5)], 0)[:, 0]; x = (z.max() if f.end > 0 else z.min()) + (.022 + out) * f.end
        self.plates.append((x, yy, w, h, f.end)); f.patch(rrect(0, yy, w + .03, h + .03, .01), 'plastic', .010 + out, metric=True, rings=3)

    # --- фары
    def lamp(self, uv, kind='led', drl=None, sides=(1, -1), amber=0, n=2, bezel=None, r=.03):
        if self.C.get('eave'): uv = [(u, min(v, .93)) for u, v in uv]                             # верх фары — под кромкой нового капота
        f = self.f; b0 = f.fit(round_poly(f.mm(uv), r), level=f.flat)
        for s in sides:
            b = b0 * [s, 1]; c = b.mean(0); lo, hi = b.min(0), b.max(0); w, h = hi - lo; ins = lambda k: c + (b - c) * k
            if kind in ('led', 'xenon'):
                f.patch(b, 'gloss', .003, metric=True); f.frame(b, .006, 'gloss' if not bezel else bezel, .003, .006, metric=True, inner=-.004)
                r = min(h * .30, w / (n * 2.3)); a = np.linspace(-.5 + .5 / n, .5 - .5 / n, n) * w * .82 + c[0]
                for z in a:
                    sc = f.scan(b, z, 0)
                    if sc is None: continue
                    yy = (sc[0] + sc[1]) / 2; rr = min(r, (sc[1] - sc[0]) * .34)
                    if rr < .012: continue
                    if kind == 'led': f.patch(rrect(z, yy, rr * 1.9, rr * 1.5, rr * .4), 'lamp', .007, .004, metric=True, rings=3)
                    else: f.ring(z, yy, rr, .008, 'chrome', .005, .008); f.disc(z, yy, rr * .86, 'lamp', .006, .014)
                if drl != 'none': self.edge(b, drl or 'low', 'drl', .009)
                f.patch(b, 'lens', .013, .006, metric=True)
            elif kind == 'halo':                                   # обычная фара: отражатель и круг
                f.patch(b, 'lamp', .003, metric=True); r = min(h * .36, w * .3); z = c[0] + s * (-.12) * w; f.ring(z, c[1], r, .009, 'chrome', .006, .008); f.disc(z, c[1], r * .9, 'lamp', .006, -.02)
                if amber: q = b[(b[:, 0] - c[0]) * s > w * (.5 - amber)] if False else None
                if amber: self.part(b, s, amber, 'amber', .006)
                f.patch(b, 'lens', .012, .006, metric=True)
            elif kind == 'rect':                                   # прямоугольная, как у «семёрки»
                f.patch(b, 'lamp', .004, .006, metric=True, rings=4); f.bars(b, 7, .003, 'lamp', vert=True, off=.010, bulge=.002, inset=.008, metric=True); f.frame(b, .010, bezel or 'gloss', .003, .012, metric=True)
                if amber: self.part(b, s, amber, 'amber', .008)
            elif kind == 'round':
                r = min(w, h) / 2; f.disc(c[0], c[1], r, 'lamp', .006, .030); f.ring(c[0], c[1], r, .016, bezel or 'chrome', .002, .022)
            elif kind == 'slim':                                   # узкая полоска
                f.patch(b, 'gloss', .003, metric=True); f.patch(ins(.62), 'drl', .008, metric=True); f.patch(b, 'lens', .012, .004, metric=True)

    def part(self, b, s, share, mat, off):
        """Наружная доля фары — другого цвета (поворотник)."""
        lo, hi = b[:, 0].min(), b[:, 0].max(); w = hi - lo; x = (hi - share * w) if s > 0 else (lo + share * w); q = self.f.clip(b, 0, x, s < 0)
        if q is not None: self.f.patch(q, mat, off, metric=True, rings=4)

    def edge(self, b, where, mat, w, off=.010):
        """Светодиодная полоска вдоль края фары: low — снизу, top — сверху, out — снаружи, all — кругом."""
        f = self.f; c = b.mean(0); q = c + (b - c) * .88
        if where == 'all': f.frame(q, w, mat, off, .002, metric=True, inner=-w); return
        d = q - c; k = {'low': d[:, 1] < -.25 * np.ptp(b[:, 1]), 'top': d[:, 1] > .22 * np.ptp(b[:, 1]), 'out': d[:, 0] * np.sign(c[0]) > .30 * np.ptp(b[:, 0])}[where]
        if k.sum() < 4: return
        i = np.nonzero(k)[0]; gap = np.nonzero(np.diff(i) > 1)[0]; i = np.roll(i, -(gap[0] + 1)) if len(gap) else i
        for a0, a1 in zip(i[:-1], i[1:]): f.strip(q[a0], q[a1], w, mat, off, .001, n=3)

    # --- фары на капоте (у низких машин он почти лежит, и вид спереди для них не годится): точки — на виде сверху
    def drape(self, q, off=0.):
        """(x, z) на виде сверху → точка на капоте, приподнятая на off по нормали."""
        x0, n, V, _ = self.C['cap']; q = np.asarray(q, float); i, j = np.clip((q[:, 0] - x0) / STEP, 0, V.shape[0] - 1.001), np.clip(q[:, 1] / STEP + n, 0, V.shape[1] - 1.001); a, b = i.astype(int), j.astype(int); s, t = i - a, j - b
        if not hasattr(self, 'gv'): self.gv = np.gradient(gaussian_filter(V, 1.5), STEP)
        L = lambda A: (A[a, b] * (1 - s) + A[a + 1, b] * s) * (1 - t) + (A[a, b + 1] * (1 - s) + A[a + 1, b + 1] * s) * t
        m = np.stack([-np.clip(L(self.gv[0]), -2, 2), np.ones(len(q)), -np.clip(L(self.gv[1]), -2, 2)], 1); m /= np.linalg.norm(m, axis=1, keepdims=True); return np.stack([q[:, 0], L(V), q[:, 1]], 1) + m * np.reshape(off, (-1, 1))

    def top_add(self, mat, P, T):
        if np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])[:, 1].sum() < 0: T = T[:, [0, 2, 1]]
        self.f.out.append((mat, P, T, normals(P, T)))

    def top_patch(self, b, mat, off=.004, bulge=0., rings=12):
        c = b.mean(0); n = len(b); r = np.linspace(0, 1, rings + 1)[1:]; q = np.concatenate([c[None]] + [c + (b - c) * k for k in r]); o = np.concatenate([[off + bulge]] + [np.full(n, off + bulge * (1 - k * k)) for k in r]); P = self.drape(q, o); i = np.arange(n); j = (i + 1) % n; T = [np.stack([np.zeros(n, int), 1 + i, 1 + j], 1)]
        for k in range(rings - 1): a, d = 1 + k * n, 1 + (k + 1) * n; T += [np.stack([a + i, d + i, d + j], 1), np.stack([a + i, d + j, a + j], 1)]
        self.top_add(mat, P, np.concatenate(T))

    def top_frame(self, b, w, mat, off=.003, h=.006, inner=0.):
        n = len(b); d = np.roll(b, -1, 0) - np.roll(b, 1, 0); m = np.stack([d[:, 1], -d[:, 0]], 1); m /= np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9)
        if ((b - b.mean(0)) * m).sum() < 0: m = -m
        P = np.concatenate([self.drape(b + m * a, o) for a, o in ((inner, off), (inner + w * .3, off + h), (inner + w * .7, off + h), (inner + w, off))]); i = np.arange(n); j = (i + 1) % n; self.top_add(mat, P, np.concatenate([np.concatenate([np.stack([k * n + i, (k + 1) * n + i, (k + 1) * n + j], 1), np.stack([k * n + i, (k + 1) * n + j, k * n + j], 1)]) for k in range(3)]))

    def top_poly(self, poly, r=.03):
        """(доля переднего свеса, доля полуширины) → контур в метрах на виде сверху."""
        t = self.C['t']; return round_poly(np.array([(t['F'] + a * (t['nose'] - t['F']), z * t['half']) for a, z in poly]), r)

    def top_lamp(self, poly, drl='out', n=2, r=.03):
        b0 = self.top_poly(poly, r); c0 = b0.mean(0); u = np.linalg.svd(b0 - c0)[2][0]; w = np.array([-u[1], u[0]]); a = (b0 - c0) @ u; ln = np.ptp(a); mid = (a.max() + a.min()) / 2
        for s in (1, -1):
            b = b0 * [1, s]; self.top_patch(b, 'gloss', .004); self.top_frame(b, .007, 'gloss', .002, .006, inner=-.003)
            for k in np.linspace(-.5 + .5 / n, .5 - .5 / n, n) * ln * .80 + mid:                        # линзы вдоль фары
                near = b0[np.abs(a - k) < ln * .07]; h = (near - c0) @ w
                if len(near) < 2 or np.ptp(h) < .035: continue
                rr = min(np.ptp(h) * .30, ln / (n * 3.0), .055); q = c0 + u * k + w * (h.max() + h.min()) / 2; e = np.linspace(0, 2 * np.pi, 28, endpoint=False); o = np.stack([q[0] + rr * np.cos(e), q[1] + rr * np.sin(e)], 1) * [1, s]; self.top_frame(o, .006, 'chrome', .006, .006); self.top_patch(o, 'lamp', .007, .010, 4)
            if drl != 'none':                                                                            # огни — по наружному или переднему краю
                q = b0 + (c0 - b0) * .10; d = b0 - c0; m = d[:, 1] > .10 * np.ptp(b0[:, 1]) if drl == 'out' else d[:, 0] > .10 * np.ptp(b0[:, 0]) if drl == 'front' else np.ones(len(b0), bool); i = np.nonzero(m)[0]; g = np.nonzero(np.diff(i) > 1)[0]; i = np.roll(i, -(g[0] + 1)) if len(g) else i; p = q[i] * [1, s]; d = np.gradient(p, axis=0); d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9); e = np.stack([-d[:, 1], d[:, 0]], 1) * .0042
                P = np.concatenate([self.drape(p - e, .0095), self.drape(p + e, .0095)]); m = len(p); k = np.arange(m - 1); self.top_add('drl', P, np.concatenate([np.stack([k, k + 1, m + k + 1], 1), np.stack([k, m + k + 1, m + k], 1)]))
            self.top_patch(b, 'lens', .015, .006)

    def top_round(self, xf, zf, r, bezel='chrome'):
        """Круглая фара, утопленная в крыло."""
        t = self.C['t']; c = np.array([t['F'] + xf * (t['nose'] - t['F']), zf * t['half']]); self.drape(c[None]); x0, n, V, _ = self.C['cap']; g = [float(k[int((c[0] - x0) / STEP), int(c[1] / STEP + n)]) for k in self.gv]; e = np.linspace(0, 2 * np.pi, 48, endpoint=False); m = np.array([1 / np.hypot(1, g[0]), 1 / np.hypot(1, g[1])])
        for s in (1, -1):
            o = lambda k: (c + np.stack([np.cos(e), np.sin(e)], 1) * r * k * m) * [1, s]; self.top_patch(o(1), 'dark', .003); self.top_frame(o(1), .012, bezel, .003, .012); self.top_patch(o(.88), 'lamp', .012, -.012); self.top_patch(o(.40), 'lamp', .006, .014, 5); self.top_patch(o(.96), 'lens', .013, .016)

    def seam(self, poly, w=.004):
        """Тонкая щель: крышка подъёмной фары."""
        b = self.top_poly(poly, .02)
        for s in (1, -1): self.top_frame(b * [1, s], w, 'dark', .0012, .0006)

    # --- решётки
    def grille(self, uv, fill='bars', mat='gloss', bar='chrome', n=4, h=.014, frame='chrome', fw=.016, step=None, metric=False, r=.035):
        f = self.f; b = np.asarray(uv, float) if metric else f.fit(round_poly(f.mm(uv), r), level=True); f.patch(b, mat, .003, metric=True)
        if fill == 'bars': f.bars(b, n, h, bar, metric=True, step=step)
        elif fill == 'vert': f.bars(b, n, h, bar, vert=True, metric=True, step=step)
        elif fill == 'mesh': f.mesh(b, step or .04, .007, bar, metric=True)
        elif fill == 'grid': f.bars(b, n, h * .7, bar, metric=True); f.bars(b, n * 4, h * .6, bar, vert=True, metric=True)
        elif fill == 'dots':
            lo, hi = b.min(0), b.max(0); st = step or .045
            for i, y in enumerate(np.arange(lo[1] + st / 2, hi[1], st * .8)):
                sc = f.scan(b, y, 1)
                if sc is None: continue
                for z in np.arange(-round(1.2 / st) * st, 1.2, st) + (st / 2 if i % 2 else 0):
                    if sc[0] + .012 < z < sc[1] - .012: f.disc(z, y, .011, bar, .006, .005)
        if frame: f.frame(b, fw, frame, .003, .012, metric=True)
        return b

    def intake(self, uv, bar='gloss', n=3, h=.012, frame=None, r=.03, mirror_=False, mat='plastic', fill='bars'):
        if self.C.get('boxy') and np.mean([q[1] for q in uv]) < .5: return
        for s in ((1, -1) if mirror_ else (1,)):
            b = self.f.fit(round_poly(self.f.mm(uv), r)) * [s, 1]; self.f.patch(b, mat, .006, metric=True)
            if fill == 'mesh': self.f.mesh(b, .035, .006, bar, off=.009, metric=True)
            elif n: self.f.bars(b, n, h, bar, off=.009, metric=True)
            if frame: self.f.frame(b, .012, frame, .006, .008, metric=True)

    def fog(self, u=.72, v=.28, r=.045, bez='plastic', hold=None):
        if self.C.get('boxy'): return
        for s in (1, -1):
            z, y = self.f.mm([[u * s, v]])[0]
            if hold: self.f.patch(ell(z, y, hold[0], hold[1], 40), 'plastic', .003, metric=True, rings=4)
            self.f.disc(z, y, r, 'lamp', .007, .006); self.f.ring(z, y, r, .009, bez, .004, .008)

    def badge(self, v, r=.045, kind='disc', mat='chrome', off=.014):
        if kind in ('shield', 'wing') and self.f.end > 0: v = min(v, .965)                  # выше — уже капот, он почти лежит: значок вытягивается в «клюв»
        z, y = self.f.mm([[0, v]])[0]
        if kind == 'disc': self.f.disc(0, y, r, mat, off, .006); self.f.disc(0, y, r * .72, 'gloss', off + .006, .003)
        elif kind == 'oval': self.f.disc(0, y, r * 1.5, mat, off, .006, ry=r * .85); self.f.disc(0, y, r * 1.2, 'gloss', off + .005, .003, ry=r * .6)
        elif kind == 'shield': self.f.patch(smooth_poly([(-r, y + r), (r, y + r), (r * .9, y - r * .3), (0, y - r * 1.3), (-r * .9, y - r * .3)], 1), mat, off, .005, metric=True, rings=3)
        elif kind == 'wing': self.f.strip((-r * 2.4, y), (r * 2.4, y), r * .5, mat, off, .006); self.f.disc(0, y, r * .7, mat, off + .003, .006)
        elif kind == 'ring': self.f.ring(0, y, r, r * .28, mat, off, .008); self.f.strip((-r * .9, y), (r * .9, y), r * .28, mat, off, .006)

    def bumper(self, v0, v1, mat='plastic', u=.985, off=.018, bulge=.014):
        """Полоса бампера во всю ширину."""
        if self.C.get('boxy'): return
        f = self.f; b = f.mm([(-u, v0), (u, v0), (u, v1), (-u, v1)])
        wrap = isinstance(f, Face)
        if wrap: w = f.reach(b[0, 1], b[2, 1]) - .015; b[:, 0] = np.sign(b[:, 0]) * w; off = min(off, .010)
        b = round_poly(b, .03, 200)
        if not wrap: b[:, 0] = np.clip(b[:, 0], -f.half + .012, f.half - .012)
        f.patch(b, mat, off, bulge, metric=True, rings=8)

    def lip(self, h=.05, mat='plastic', u=.90, off=.006):
        """Чёрная губа по низу бампера."""
        if self.C.get('boxy'): return
        f = self.f; q = np.abs(f.z[f.inside[np.argmin(np.abs(f.y - f.y0 - h))]]); u = (q.max() - .010) / f.half if len(q) else u; z = np.linspace(-u, u, 90) * f.half; yb = np.interp(z, f.z, f.ybot); rows = [(yb + h, off * .3 + .002), (yb + h * .5, off + .002), (yb - .004, off), (yb - .03, -.03), (yb - .03, -.30)]
        P = np.concatenate([f.at(np.stack([z, y], 1), o) for y, o in rows]); n = len(z); i = np.arange(n - 1); T = np.concatenate([np.concatenate([np.stack([k * n + i, k * n + i + 1, (k + 1) * n + i + 1], 1), np.stack([k * n + i, (k + 1) * n + i + 1, (k + 1) * n + i], 1)]) for k in range(len(rows) - 1)]); f.add(mat, P, T)

    def line(self, v, h=.012, mat='chrome', u=.6, off=.006):
        y = self.f.mm([[0, v]])[0, 1]; self.f.strip((-u * self.f.half, y), (u * self.f.half, y), h, mat, off, .006)


def rrect(z, y, w, h, r):
    return round_poly([(z - w / 2, y - h / 2), (z + w / 2, y - h / 2), (z + w / 2, y + h / 2), (z - w / 2, y + h / 2)], r, 64)


def box(u0, v0, u1, v1): return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def trap(w0, v0, w1, v1): return [(-w0, v0), (w0, v0), (w1, v1), (-w1, v1)]
