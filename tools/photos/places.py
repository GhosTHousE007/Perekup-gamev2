# -*- coding: utf-8 -*-
"""Где стоит машина на фото: двор, гаражи, паркинг, салон и панорамы (Poly Haven, CC0). Земля в панорамах — сама панорама."""
import math, os, random, numpy as np, bpy
from mathutils import Matrix, Vector
from PIL import Image, ImageDraw, ImageFilter
import conf, studio as S, shape
D = bpy.data
TEX = conf.WORK + '/tex/'
VIEW = dict(city=[.02, .10, .19, .27, .42, .50, .56, .66, .80, .88, .95], sunset=[.05, .13, .22, .35, .50, .62, .72, .90, .97], courtyard=[.05, .15, .45, .52, .60, .85, .95], forest=[.02, .12, .25, .38, .45, .60, .75, .90], sunrise=[.05, .17, .32, .45, .70, .85])
EB = {}


def ebar(name):
    """Средний свет сверху — чтобы знать выдержку и альбедо земли."""
    if name not in EB:
        im = D.images.load(S.HDR + name + '.exr', check_existing=True); w, h = im.size; px = np.empty(w * h * im.channels, np.float32); im.pixels.foreach_get(px); a = px.reshape(h, w, im.channels)[..., :3]
        th = (np.arange(h) + .5) / h * math.pi - math.pi / 2; dw = np.cos(th) * (math.pi / h) * (2 * math.pi / w); up = np.maximum(np.sin(th), 0); EB[name] = (np.minimum(a, 3000) * (up * dw)[:, None, None]).sum((0, 1)) / math.pi
    return EB[name]


# ------------------------------------------------------------------ текстуры
def noise(w, h, s, seed, amp=255):
    r = np.random.default_rng(seed); n = np.zeros((h, w)); a = 1.
    for k in range(5):
        c = max(2, int(w / s * 2 ** k)); d = max(2, int(h / s * 2 ** k)); q = Image.fromarray((r.random((d, c)) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC); n += np.asarray(q, float) / 255 * a; a *= .5
    n = (n - n.min()) / (n.max() - n.min()); return n * amp


def dirty(im, seed, k=.25, s=300):
    a = np.asarray(im, float); n = noise(im.size[0], im.size[1], s, seed, 1.); v = noise(im.size[0], im.size[1], 40, seed + 1, 1.); return Image.fromarray(np.clip(a * (1 - k + k * 1.5 * n)[..., None] * (.94 + .12 * v)[..., None], 0, 255).astype(np.uint8))


def facade(seed):
    """Панельный дом."""
    f = TEX + f'dom{seed}.jpg'
    if os.path.exists(f): return f
    r = random.Random(seed); fl = 5 if seed % 2 else 9; W, ph = 2304, 120; H = fl * ph + 70; pw = 128; base = r.choice([(196, 190, 178), (176, 180, 184), (205, 196, 170), (188, 178, 172)]); im = Image.new('RGB', (W, H), base); d = ImageDraw.Draw(im)
    accent = r.choice([(150, 96, 74), (86, 116, 140), (120, 132, 96), (170, 140, 90)]); bal = [i for i in range(W // pw) if i % 4 in (1, 2)]
    for j in range(fl):
        y = 40 + j * ph
        for i in range(W // pw):
            x = i * pw; c = base if (i // 4) % 2 else tuple(int(v * .96) for v in base); d.rectangle([x, y, x + pw, y + ph], fill=c, outline=tuple(int(v * .72) for v in base), width=2)
            lit = r.random(); g = (44, 52, 62) if lit < .72 else (92, 100, 108) if lit < .9 else (222, 190, 120)
            if i in bal:
                col = r.choice([accent, (214, 212, 206), (120, 90, 70), (92, 120, 100), (160, 164, 170), accent]); d.rectangle([x + 6, y + 60, x + pw - 6, y + 112], fill=col, outline=(60, 60, 60)); d.rectangle([x + 6, y + 14, x + pw - 6, y + 60], fill=g, outline=(230, 230, 228), width=3)
                for q in (1, 2, 3): d.line([x + 6 + q * 29, y + 14, x + 6 + q * 29, y + 60], fill=(230, 230, 228), width=3)
            else:
                d.rectangle([x + 34, y + 24, x + 96, y + 86], fill=g, outline=(236, 236, 234), width=5); d.line([x + 74, y + 24, x + 74, y + 86], fill=(236, 236, 234), width=4)
                if r.random() < .5: d.rectangle([x + 40, y + 30, x + 40 + r.randint(8, 22), y + 80], fill=r.choice([(190, 180, 170), (150, 120, 120), (200, 200, 205)]))
                if r.random() < .18: d.rectangle([x + 100, y + 40, x + 122, y + 58], fill=(220, 220, 220), outline=(120, 120, 120))
    y = H - 34; d.rectangle([0, y, W, H], fill=(110, 108, 104))
    for i in range(1, W // pw, 6): d.rectangle([i * pw + 30, H - 92, i * pw + 100, H], fill=r.choice([(96, 60, 44), (70, 80, 90), (60, 90, 70)]), outline=(50, 50, 50), width=3); d.rectangle([i * pw + 10, H - 104, i * pw + 120, H - 94], fill=(150, 150, 150))
    dirty(im, seed, .28).save(f, quality=92); return f


def gates(seed):
    """Гаражный ряд."""
    f = TEX + f'gar{seed}.jpg'
    if os.path.exists(f): return f
    r = random.Random(seed); n = 7; u = 330; W, H = n * u, 300; brick = r.choice([(150, 92, 70), (172, 160, 146), (138, 134, 130)]); im = Image.new('RGB', (W, H), brick); d = ImageDraw.Draw(im)
    for y in range(0, H, 9):
        d.line([0, y, W, y], fill=tuple(int(v * .84) for v in brick))
        for x in range((y // 9 % 2) * 12, W, 24): d.line([x, y, x, y + 9], fill=tuple(int(v * .84) for v in brick))
    d.rectangle([0, 0, W, 34], fill=(96, 94, 92)); d.rectangle([0, 28, W, 36], fill=(60, 58, 56))
    for i in range(n):
        x = i * u + 34; c = r.choice([(74, 96, 74), (96, 62, 46), (92, 98, 106), (60, 82, 108), (120, 112, 98), (70, 74, 70)]); d.rectangle([x, 60, x + u - 68, H], fill=c, outline=(36, 36, 36), width=4); m = x + (u - 68) // 2; d.line([m, 60, m, H], fill=(30, 30, 30), width=4)
        for q in range(1, 4): d.line([x + 6, 60 + q * 60, x + u - 74, 60 + q * 60], fill=tuple(int(v * .8) for v in c), width=3)
        d.rectangle([m - 26, 170, m - 8, 184], fill=(24, 24, 24)); d.rectangle([m + 30, 96, m + 100, H], outline=tuple(int(v * .66) for v in c), width=3)
        for q in range(9): a, b = r.randint(x, x + u - 80), r.randint(200, H); d.ellipse([a, b, a + r.randint(6, 40), b + r.randint(8, 50)], fill=tuple(int(v * .5 + w * .5) for v, w in zip(c, (120, 66, 36))))
        d.text((x + 14, 70), str(r.randint(10, 480)), fill=(230, 230, 230))
    dirty(im, seed, .35, 200).save(f, quality=92); return f


def tree(seed):
    f = TEX + f'tree{seed}.png'
    if os.path.exists(f): return f
    r = random.Random(seed); W, H = 700, 900; im = Image.new('RGBA', (W, H), (60, 52, 44, 0)); d = ImageDraw.Draw(im)
    def br(x, y, a, l, w):
        if l < 9 or w < .8: return
        x2, y2 = x + math.cos(a) * l, y - math.sin(a) * l; d.line([x, y, x2, y2], fill=(r.randint(52, 74), r.randint(44, 60), r.randint(36, 50), 255), width=max(1, int(w)))
        for k in range(r.choice([2, 2, 3])): br(x2, y2, a + r.uniform(-.62, .62), l * r.uniform(.68, .86), w * .66)
    br(W / 2, H, math.pi / 2 + r.uniform(-.06, .06), 190, 24)
    if seed % 3 == 0:                                                   # ёлка
        im = Image.new('RGBA', (W, H), (40, 60, 44, 0)); d = ImageDraw.Draw(im); d.rectangle([W / 2 - 9, H - 90, W / 2 + 9, H], fill=(70, 54, 40, 255))
        for k in range(1500): t = r.random() ** .7; y = 40 + t * (H - 130); w = 20 + t * 250; x = W / 2 + r.uniform(-w, w) * r.random(); d.line([x, y, x + r.uniform(-26, 26), y + r.uniform(10, 34)], fill=(r.randint(26, 52), r.randint(56, 84), r.randint(36, 54), 255), width=4)
    im.save(f); return f


def asphalt(seed, kind='asph'):
    f = TEX + f'{kind}{seed}.jpg'
    if os.path.exists(f): return f
    n = 1536; r = random.Random(seed); g = np.random.default_rng(seed); base = {'asph': (108, 108, 111), 'dirt': (128, 116, 100), 'conc': (150, 149, 146)}[kind]; a = np.ones((n, n, 3)) * base; big = noise(n, n, 700, seed, 1.)[..., None]; mid = noise(n, n, 110, seed + 1, 1.)[..., None]; a *= (.80 + .32 * big) * (.88 + .22 * mid); a += g.normal(0, 7, (n, n, 1)); im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im, 'RGBA')
    for k in range(5 if kind == 'asph' else 2):                           # заплатки
        x, y = r.randint(0, n), r.randint(0, n); w, h = r.randint(120, 420), r.randint(100, 300); d.rectangle([x, y, x + w, y + h], fill=(70, 70, 74, 90))
    for k in range(16):                                                    # трещины
        x, y, q = r.randint(0, n), r.randint(0, n), r.uniform(0, 6.3)
        for j in range(r.randint(20, 60)): x2, y2 = x + math.cos(q) * 16, y + math.sin(q) * 16; d.line([x, y, x2, y2], fill=(44, 44, 46, 170), width=2); x, y = x2, y2; q += r.uniform(-.5, .5)
    for k in range(6): x, y = r.randint(0, n), r.randint(0, n); q = r.randint(20, 90); d.ellipse([x, y, x + q, y + q * .7], fill=(40, 40, 42, 70))
    im.filter(ImageFilter.GaussianBlur(.6)).save(f, quality=90); return f


# ------------------------------------------------------------------ сборка сцены
def imgmat(name, path, rough=.8, alpha=False, scale=None, wet=0, spec=.4, emis=0):
    m = D.materials.get(name)
    if m: return m
    m = D.materials.new(name); m.use_nodes = True; nt = m.node_tree; p = nt.nodes['Principled BSDF']; t = nt.nodes.new('ShaderNodeTexImage'); t.image = D.images.load(path, check_existing=True); t.extension = 'MIRROR' if scale else 'EXTEND'; nt.links.new(t.outputs[0], p.inputs['Base Color']); p.inputs['Roughness'].default_value = rough; p.inputs['Specular IOR Level'].default_value = spec
    if alpha: nt.links.new(t.outputs[1], p.inputs['Alpha'])
    if emis: nt.links.new(t.outputs[0], p.inputs['Emission Color']); p.inputs['Emission Strength'].default_value = emis
    if scale:
        c = nt.nodes.new('ShaderNodeTexCoord'); mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / scale,) * 3; nt.links.new(c.outputs['Object'], mp.inputs[0]); nt.links.new(mp.outputs[0], t.inputs[0])
        if wet:                                                           # лужи
            n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = .35; r = nt.nodes.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position = .56; r.color_ramp.elements[1].position = .62; r.color_ramp.elements[0].color = (rough,) * 3 + (1,); r.color_ramp.elements[1].color = (.05,) * 3 + (1,); nt.links.new(c.outputs['Object'], n.inputs['Vector']); nt.links.new(n.outputs[0], r.inputs[0]); nt.links.new(r.outputs[0], p.inputs['Roughness'])
    return m


def quad(name, pts, mat, uv=((0, 0), (1, 0), (1, 1), (0, 1))):
    me = D.meshes.new(name); me.from_pydata([tuple(p) for p in pts], [], [(0, 1, 2, 3)]); l = me.uv_layers.new(name='uv'); l.data.foreach_set('uv', np.array(uv, np.float32).ravel()); me.materials.append(mat); o = D.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o


def boxm(name, c, s, mat):
    x, y, z = c; a, b, h = s[0] / 2, s[1] / 2, s[2] / 2; v = [(x + i * a, y + j * b, z + k * h) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]; me = D.meshes.new(name); me.from_pydata(v, [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]); me.materials.append(mat); o = D.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o


def lamp(name, loc, size, power, color=(1, 1, 1), rot=(0, 0, 0)):
    l = D.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = size; l.energy = power; l.color = color; o = D.objects.new(name, l); o.location = loc; o.rotation_euler = rot; bpy.context.scene.collection.objects.link(o); return o


NEIGH = {}


def neighbour(i, base, col, M):
    """Чужая машина на заднем плане (одна сетка на базу)."""
    k = f'nb_{base}'
    if k not in NEIGH:
        C = shape.base(base); C = shape.morph(C, shape.target(C)); C = shape.rims(C); obs = S.put_car(C, M, k, paint=S.principled(k + '_p', (.1, .1, .1), .4, 0, 1)); NEIGH[k] = [o.data for o in obs]
        for o in obs: D.objects.remove(o)
    out = []; pm = S.principled(f'np_{i}', (.1, .1, .1), .4, 0, 1); pm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*S.lin(col), 1)
    for me in NEIGH[k]:
        o = D.objects.new(f'pl_nb{i}', me); bpy.context.scene.collection.objects.link(o)
        if me.materials[0].name.endswith('_p'): o.material_slots[0].link = 'OBJECT'; o.material_slots[0].material = pm
        out.append(o)
    return out


def pano_ground(name, cam, rot, eb):
    """Земля = панорама, увиденная из камеры; свет делим, чтобы легла тень машины."""
    m = D.materials.get('pano') or D.materials.new('pano'); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); N = nt.nodes.new; L = nt.links.new
    g = N('ShaderNodeNewGeometry'); s = N('ShaderNodeVectorMath'); s.operation = 'SUBTRACT'; s.inputs[1].default_value = cam; nz = N('ShaderNodeVectorMath'); nz.operation = 'NORMALIZE'; mp = N('ShaderNodeMapping'); mp.inputs['Rotation'].default_value[2] = rot; e = N('ShaderNodeTexEnvironment'); e.image = D.images.load(S.HDR + name + '.exr', check_existing=True)
    sc = N('ShaderNodeVectorMath'); sc.operation = 'DIVIDE'; sc.inputs[1].default_value = tuple(np.maximum(eb, 1e-3)); b = N('ShaderNodeBsdfPrincipled'); b.inputs['Roughness'].default_value = 1; b.inputs['Specular IOR Level'].default_value = 0; o = N('ShaderNodeOutputMaterial')
    n = N('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 55; n.inputs['Detail'].default_value = 3; rr = N('ShaderNodeMapRange'); rr.inputs['To Min'].default_value = .72; rr.inputs['To Max'].default_value = 1.28; mu = N('ShaderNodeVectorMath'); mu.operation = 'SCALE'
    L(g.outputs['Position'], s.inputs[0]); L(s.outputs[0], nz.inputs[0]); L(nz.outputs[0], mp.inputs[0]); L(mp.outputs[0], e.inputs[0]); L(e.outputs[0], sc.inputs[0]); L(g.outputs['Position'], n.inputs['Vector']); L(n.outputs[0], rr.inputs['Value']); L(sc.outputs[0], mu.inputs[0]); L(rr.outputs[0], mu.inputs['Scale']); L(mu.outputs[0], b.inputs['Base Color']); L(b.outputs[0], o.inputs[0]); return m


def setup(place, seed, az, M):
    """Поставить место. az — азимут камеры. Возвращает функцию, которую зовут после наводки камеры, и выдержку."""
    r = random.Random(seed); sc = bpy.context.scene
    for o in [o for o in D.objects if o.name.startswith('pl_')]:
        data = o.data; D.objects.remove(o, do_unlink=True)
        if isinstance(data, bpy.types.Mesh) and not data.users and not data.name.startswith('nb_'): D.meshes.remove(data)
        elif isinstance(data, bpy.types.Light) and not data.users: D.lights.remove(data)
    th = math.radians(az); R = Matrix(((-math.sin(th), -math.cos(th), 0, 0), (math.cos(th), -math.sin(th), 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))); obs = []
    P = lambda *a, **k: obs.append(quad('pl_' + a[0], *a[1:], **k)); put = lambda o, T=Matrix.Identity(4): (setattr(o, 'matrix_world', R @ T))
    bases = ['wagon', 'suv', 'hatch', 'smotra_md', 'e38_md', 'vladivostok_md', 'oom500_md', 'kopeika_md', 'minivan']; cols = ['#e9ecef', '#26282d', '#aab2bd', '#6f7782', '#2f5fb3', '#c43a31', '#6e1d2a', '#2e7d4f', '#cdb48f']
    def cars(spots, only=None):
        for i, (x, y, a) in enumerate(spots):
            for o in neighbour(i, r.choice(only or bases), r.choice(cols), M): put(o, Matrix.Translation((x, y, 0)) @ Matrix.Rotation(math.radians(a), 4, 'Z'))
    after = None
    if place in VIEW:
        u0 = VIEW[place][seed % len(VIEW[place])]; phi = th + math.pi; rot = (.5 - u0) * 2 * math.pi - phi; S.world(place, rot, 1); eb = ebar(place); e = float(eb @ [.3, .59, .11]); ev = dict(city=.80, sunset=.95, courtyard=.95, forest=.95, sunrise=.85)[place] / e
        def after(cam):
            m = pano_ground(place, tuple(cam), rot, eb); o = quad('pl_gr', [(-90, -90, 0), (90, -90, 0), (90, 90, 0), (-90, 90, 0)], m)
        return after, ev
    if place in ('yard', 'garage'):
        S.world('city', r.uniform(0, 6.28), 1.0); e = float(ebar('city') @ [.3, .59, .11]); ev = 1.12 / e
        k = seed % 4; g = imgmat(f'gr_{place}{k}', asphalt(k, 'asph' if place == 'yard' or k % 2 else 'dirt'), .82, scale=7., wet=1 if k in (1, 2) else 0); P('gr', [(-60, -40, 0), (60, -40, 0), (60, 60, 0), (-60, 60, 0)], g)
        if place == 'yard':
            s = seed % 6; f = facade(s); im = Image.open(f); H = im.size[1] / 120 * 2.8; W = im.size[0] / 128 * 3.0; y = r.uniform(15, 21); q = r.uniform(-.25, .25); P('dom', [(-W / 2, y - W / 2 * q, 0), (W / 2, y + W / 2 * q, 0), (W / 2, y + W / 2 * q, H), (-W / 2, y - W / 2 * q, H)], imgmat(f'dom{s}', f, .85))
            y0 = y - 5.2; gr = S.principled('grass', (.075, .085, .035), .95); obs.append(boxm('pl_lawn', (0, y0 + 2.4, .06), (90, 4.2, .12), gr)); obs.append(boxm('pl_curb', (0, y0 + .22, .08), (90, .16, .16), S.principled('curb', (.42, .42, .40), .9)))
            for i in range(4): x = r.uniform(-14, 14); h = r.uniform(5, 9); t = r.randint(0, 5); P(f'tr{i}', [(x - h * .39, y0 + 1.5 + i * .5, .1), (x + h * .39, y0 + 1.5 + i * .5, .1), (x + h * .39, y0 + 1.5 + i * .5, h), (x - h * .39, y0 + 1.5 + i * .5, h)], imgmat(f'tree{t}', tree(t), .9, True))
            x = r.uniform(-9, -6); n = 0; sp = []
            while x < 9:
                if r.random() < .72: sp.append((x, y0 - 1.6, 90 + r.uniform(-4, 4) + r.choice([0, 180])))
                x += r.uniform(2.7, 3.4)
            cars(sp[:4])
        else:
            s = seed % 5; f = gates(s); y = r.uniform(4.6, 6.4); W, H = 7 * 3.3, 3.0; q = r.uniform(-.30, .30); P('gar', [(-W / 2, y - W / 2 * q, 0), (W / 2, y + W / 2 * q, 0), (W / 2, y + W / 2 * q, H), (-W / 2, y - W / 2 * q, H)], imgmat(f'gar{s}', f, .8))
            for i in range(3): x = r.uniform(-10, 10); h = r.uniform(7, 10); t = r.randint(0, 5); P(f'tr{i}', [(x - h * .39, y + 7 + i, 0), (x + h * .39, y + 7 + i, 0), (x + h * .39, y + 7 + i, h), (x - h * .39, y + 7 + i, h)], imgmat(f'tree{t}', tree(t), .9, True))
        for o in obs: put(o)
        return None, ev
    w = sc.world; nt = w.node_tree; nt.nodes.clear(); out = nt.nodes.new('ShaderNodeOutputWorld'); bg = nt.nodes.new('ShaderNodeBackground'); nt.links.new(bg.outputs[0], out.inputs[0])
    if place == 'parking':
        bg.inputs[0].default_value = (.10, .11, .12, 1); bg.inputs[1].default_value = 1; tone = r.choice([(1, .97, .92), (.92, .97, 1), (1, .93, .84)]); con = imgmat('conc_w', asphalt(3, 'conc'), .85, scale=6.)
        P('gr', [(-30, -12, 0), (30, -12, 0), (30, 24, 0), (-30, 24, 0)], imgmat(f'pk_fl{seed % 2}', asphalt(seed % 2, 'conc'), .22, scale=9., spec=.5)); P('ceil', [(-30, -12, 3.1), (30, -12, 3.1), (30, 24, 3.1), (-30, 24, 3.1)], S.principled('ceil', (.36, .36, .35), .9)); P('back', [(-30, 15, 0), (30, 15, 0), (30, 15, 3.1), (-30, 15, 3.1)], con)
        P('strip', [(-30, 14.97, .0), (30, 14.97, .0), (30, 14.97, .9), (-30, 14.97, .9)], S.principled(f'pk_s{seed % 3}', [(.55, .30, .04), (.05, .20, .42), (.08, .33, .16)][seed % 3], .5)); x0 = r.uniform(-2.5, 2.5); yl = S.principled('line', (.72, .70, .62), .5)
        for i in range(-3, 4):
            x = x0 + i * 5.6; obs.append(boxm(f'pl_col{i}', (x, 7.2, 1.55), (.55, .55, 3.1), con)); obs.append(boxm(f'pl_cs{i}', (x, 7.2, .55), (.57, .57, 1.1), S.principled('colst', (.62, .45, .03), .5)))
            for j in (-1, 0, 1): P(f'ln{i}{j}', [(x + j * 1.87 + 2.8 - .05, 8, .004), (x + j * 1.87 + 2.8 + .05, 8, .004), (x + j * 1.87 + 2.8 + .05, 13.4, .004), (x + j * 1.87 + 2.8 - .05, 13.4, .004)], yl)
        em = S.principled('tube', tone, .5, emis=9)
        for i in range(-2, 3):
            for y in (-3, 2.4, 9.5): obs.append(boxm(f'pl_tb{i}{y}', (x0 + i * 4.2 + 1, y, 3.02), (1.6, .14, .06), em)); obs.append(lamp(f'pl_l{i}{y}', (x0 + i * 4.2 + 1, y, 2.96), (1.6, .3), 62, tone))
        cars([(x0 + i * 5.6 + 2.8 + j, 10.6, 90 + r.choice([0, 180])) for i, j in ((-2, 0), (-1, .1), (0, -.1), (1, 0)) if r.random() < .8])
        for o in obs: put(o)
        return None, 2.1
    # автосалон
    bg.inputs[0].default_value = (.50, .52, .55, 1); bg.inputs[1].default_value = .55; dark = seed % 2; fl = S.principled(f'sh_fl{dark}', [(.55, .55, .55), (.035, .036, .04)][dark], .14, spec=.5); wl = S.principled(f'sh_w{seed % 4}', [(.62, .63, .65), (.05, .052, .058), (.30, .31, .33), (.12, .10, .09)][seed % 4], .6)
    P('gr', [(-30, -14, 0), (30, -14, 0), (30, 26, 0), (-30, 26, 0)], fl); y = r.uniform(7.5, 11); P('back', [(-30, y, 0), (30, y, 0), (30, y, 7), (-30, y, 7)], wl); em = S.principled('sh_led', (1, .98, .95), .5, emis=5)
    for i in range(-4, 5): x = i * 3.4 + r.uniform(-.1, .1) * 0; obs.append(boxm(f'pl_led{i}', (x, y - .04, 3.4), (.07, .05, 6.2 if seed % 3 else .07), em))
    obs.append(boxm('pl_ledh', (0, y - .05, .12), (60, .05, .08), em))
    for i, (x, yy, a, b, p) in enumerate([(-2.6, .5, 1.4, 7.5, 420), (2.6, .5, 1.4, 7.5, 420), (0, -5.5, 8, 2.2, 260), (0, 5.4, 9, 1.6, 200)]): obs.append(lamp(f'pl_sb{i}', (x, yy, 5.4), (a, b), p))
    if seed % 5 < 3: cars([(-7.5, y - 3.4, r.choice([35, 145])), (7.8, y - 3.2, r.choice([35, 145]))], ['wagon', 'suv', 'coupe', 'smotra_md', 'hatch'])
    for o in obs: put(o)
    return None, 1.5
