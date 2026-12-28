# -*- coding: utf-8 -*-
"""Фотостудия в Blender: машина (куски по материалам) + место + свет → снимок в двух слоях (отражения и свет на краске)."""
import warnings; warnings.filterwarnings('ignore')
import bpy, math, os, sys, json, numpy as np
from mathutils import Vector, Matrix
import conf
BPY = bpy.utils.resource_path('LOCAL')
HDR = BPY + '/datafiles/studiolights/world/'               # панорамы Poly Haven из комплекта Blender
D = bpy.data
lin = lambda h: tuple(((int(h[i:i + 2], 16) / 255) ** 2.2) for i in (1, 3, 5))
g3 = lambda p: np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)              # игра → Blender


def init(res=640, samples=40):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; c = sc.cycles
    c.samples = samples; c.use_adaptive_sampling = True; c.adaptive_threshold = .03; c.use_denoising = True; c.max_bounces = 5; c.diffuse_bounces = 2; c.glossy_bounces = 3; c.transmission_bounces = 3
    c.transparent_max_bounces = 8; c.sample_clamp_indirect = 4; c.caustics_reflective = c.caustics_refractive = False; c.blur_glossy = 1
    sc.render.resolution_x = sc.render.resolution_y = res; sc.render.use_persistent_data = True; sc.render.film_transparent = False
    sc.view_settings.view_transform = 'Raw' if 'Raw' in [i.identifier for i in sc.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Standard'
    sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_depth = '16'; sc.render.threads_mode = 'AUTO'
    cam = D.cameras.new('cam'); co = D.objects.new('cam', cam); sc.collection.objects.link(co); sc.camera = co
    w = D.worlds.new('w'); sc.world = w; w.use_nodes = True
    return sc


def principled(name, col=(.5, .5, .5), rough=.5, metal=0, coat=0, alpha=1, emis=0, attr=False, spec=.5, coat_rough=.03):
    m = D.materials.get(name)
    if m: return m
    m = D.materials.new(name); m.use_nodes = True; nt = m.node_tree; p = nt.nodes['Principled BSDF']; I = p.inputs
    I['Roughness'].default_value = rough; I['Metallic'].default_value = metal; I['Coat Weight'].default_value = coat; I['Coat Roughness'].default_value = coat_rough; I['Alpha'].default_value = alpha
    I['Specular IOR Level'].default_value = spec
    if attr:
        a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'c'; nt.links.new(a.outputs[0], I['Base Color'])
        if emis: nt.links.new(a.outputs[0], I['Emission Color']); I['Emission Strength'].default_value = emis
    else:
        I['Base Color'].default_value = (*col, 1)
        if emis: I['Emission Color'].default_value = (*col, 1); I['Emission Strength'].default_value = emis
    return m


def mats():
    M = {}
    M['paint'] = principled('paint', (.0, .0, .0), .42, 0, 1, coat_rough=.02)
    M['glass'] = principled('glass', (.012, .016, .02), .03, 0, 1, .55)
    M['tint'] = principled('tint', (.006, .007, .009), .03, 0, 1, .93)
    M['head'] = principled('head', attr=True, rough=.12, metal=.35, coat=1, emis=.22)
    M['tail'] = principled('tail', attr=True, rough=.25, coat=1, emis=.25)
    M['vinyl'] = principled('vinyl', attr=True, rough=.42, coat=1, coat_rough=.02)
    M['tire'] = principled('tire', attr=True, rough=.85, spec=.25); M['rubber'] = principled('rubber', (.018, .018, .019), .8, spec=.3)
    M['chrome'] = principled('chrome', (.82, .83, .85), .10, 1)
    M['rim'] = principled('rim', attr=True, rough=.24, metal=.85)
    M['interior'] = principled('interior', attr=True, rough=.7)
    M['other'] = principled('other', attr=True, rough=.45)
    M['gloss'] = principled('gloss', (.012, .012, .014), .12, 0, 1)           # чёрный глянец
    M['plastic'] = principled('plastic', (.022, .022, .024), .6)
    M['lamp'] = principled('lamp', (.80, .82, .86), .16, .92, .6)
    M['lens'] = principled('lens', (.55, .58, .62), .03, 0, 1, .10)
    M['red'] = principled('red', (.36, .008, .008), .2, 0, 1, emis=.10)
    M['lensr'] = principled('lensr', (.22, .004, .004), .03, 0, 1, .42)
    M['glow'] = principled('glow', (1., .06, .03), .3, 0, 0, emis=1.3)
    M['amber'] = principled('amber', (.85, .28, .02), .2, 0, 1, emis=.10)
    M['plate'] = principled('plate', (.78, .78, .76), .5)
    M['drl'] = principled('drl', (.9, .95, 1.), .3, 0, 0, emis=1.6)
    M['dark'] = principled('dark', (.006, .006, .007), .75)
    return M


def mesh(name, P, T, N=None, col=None, mat=None):
    """P, N — уже в осях Blender."""
    me = D.meshes.new(name); nv, nt = len(P), len(T)
    me.vertices.add(nv); me.vertices.foreach_set('co', P.astype(np.float32).ravel())
    me.loops.add(nt * 3); me.loops.foreach_set('vertex_index', T.astype(np.int32).ravel())
    me.polygons.add(nt); me.polygons.foreach_set('loop_start', np.arange(0, nt * 3, 3, dtype=np.int32))
    try: me.polygons.foreach_set('loop_total', np.full(nt, 3, np.int32))
    except Exception: pass
    me.update(calc_edges=True)
    if N is not None:
        me.polygons.foreach_set('use_smooth', np.ones(nt, bool)); me.normals_split_custom_set_from_vertices(N.tolist())
    if col is not None:
        cl = me.color_attributes.new('c', 'FLOAT_COLOR', 'POINT'); cl.data.foreach_set('color', np.concatenate([np.clip(col, 0, 1) ** 2.2, np.ones((nv, 1))], 1).astype(np.float32).ravel())
    if mat: me.materials.append(mat)
    ob = D.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); return ob


def clear(prefix):
    for o in [o for o in D.objects if o.name.startswith(prefix)]:
        me = o.data; D.objects.remove(o, do_unlink=True)
        if isinstance(me, bpy.types.Mesh) and not me.users: D.meshes.remove(me)


def put_car(C, M, prefix='car', at=(0, 0), yaw=0, paint=None):
    """C — машина: pos, nrm, col, tri, role (по граням); extra — наклейки [(материал, P, T, N)]."""
    obs = []; R = Matrix.Translation((at[0], at[1], 0)) @ Matrix.Rotation(yaw, 4, 'Z')
    P, N = g3(C['pos']), g3(C['nrm']); role = C['role']
    for r in np.unique(role):
        if r == 'drop': continue
        f = C['tri'][role == r]; u, iv = np.unique(f, return_inverse=True)
        mt = paint if r == 'paint' and paint else M.get(r, M['other'])
        obs.append(mesh(f'{prefix}_{r}', P[u], iv.reshape(-1, 3), N[u], C['col'][u], mt))
    for i, (r, p, t, n) in enumerate(C.get('extra', [])):
        obs.append(mesh(f'{prefix}_x{i}', g3(p), t, g3(n) if n is not None else None, None, paint if r == 'paint' and paint else M[r]))
    for o in obs: o.matrix_world = R
    return obs


PLATES = {}


def plate_img(text, region='77'):
    """Номер: белый, российский."""
    from PIL import Image, ImageDraw, ImageFont
    W, H = 520, 112; im = Image.new('RGB', (W, H), (246, 246, 242)); d = ImageDraw.Draw(im); F = '/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf'
    d.rounded_rectangle([3, 3, W - 4, H - 4], 9, outline=(20, 20, 20), width=4); d.line([404, 4, 404, H - 4], fill=(20, 20, 20), width=3)
    def put(ch, x, size, base):
        f = ImageFont.truetype(F, size); b = d.textbbox((0, 0), ch, font=f); d.text((x - (b[2] - b[0]) / 2 - b[0], base - b[3]), ch, font=f, fill=(16, 16, 18))
    for ch, x, z in zip(text, (46, 112, 170, 228, 290, 350), (74, 96, 96, 96, 74, 74)): put(ch, x, z, 94)
    for i, ch in enumerate(region): put(ch, 404 + 58 + (i - (len(region) - 1) / 2) * 34, 58, 66)
    put('RUS', 440, 20, 96); d.rectangle([466, 80, 496, 87], fill=(250, 250, 250)); d.rectangle([466, 87, 496, 93], fill=(28, 71, 184)); d.rectangle([466, 93, 496, 99], fill=(213, 43, 30))
    return im


def plate_tex(text, region='77'):
    key = f'pl_{text}_{region}'
    if key in PLATES: return PLATES[key]
    im = plate_img(text, region); fn = f'{conf.WORK}/_pl{os.getpid()}.png'; im.save(fn); img = D.images.load(fn, check_existing=False); img.pack(); img.name = key
    m = D.materials.new(key); m.use_nodes = True; nt = m.node_tree; t = nt.nodes.new('ShaderNodeTexImage'); t.image = img; nt.links.new(t.outputs[0], nt.nodes['Principled BSDF'].inputs['Base Color']); nt.nodes['Principled BSDF'].inputs['Roughness'].default_value = .45
    PLATES[key] = m; return m


def put_plates(C, text, region, prefix='car', M0=None):
    obs = []
    for i, (x, y, w, h, end, *zc) in enumerate(C.get('plates', [])):
        s = end; P = np.array([[x, y - h / 2, s * -w / 2 * -1], [x, y - h / 2, s * w / 2 * -1], [x, y + h / 2, s * w / 2 * -1], [x, y + h / 2, s * -w / 2 * -1]], float); T = np.array([[0, 1, 2], [0, 2, 3]]) if True else None
        P[:, 2] += zc[0] if zc else 0; n = np.cross(P[1] - P[0], P[2] - P[0]); uv = [(0, 0), (1, 0), (1, 1), (0, 1)]
        if n[0] * end < 0: T = T[:, [0, 2, 1]]
        o = mesh(f'{prefix}_pl{i}', g3(P), T, None, None, plate_tex(text, region)); l = o.data.uv_layers.new(name='uv'); l.data.foreach_set('uv', np.array([uv[v] for v in T.ravel()], np.float32).ravel()); obs.append(o)
        if M0 is not None: o.matrix_world = M0
    return obs


def world(hdr, rot=0, power=1, tint=None):
    w = bpy.context.scene.world; nt = w.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld'); bg = nt.nodes.new('ShaderNodeBackground'); e = nt.nodes.new('ShaderNodeTexEnvironment'); m = nt.nodes.new('ShaderNodeMapping'); t = nt.nodes.new('ShaderNodeTexCoord')
    e.image = D.images.load(HDR + hdr + '.exr', check_existing=True); m.inputs['Rotation'].default_value[2] = rot
    nt.links.new(t.outputs['Generated'], m.inputs[0]); nt.links.new(m.outputs[0], e.inputs[0]); bg.inputs[1].default_value = power
    if tint is not None:
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1; nt.links.new(e.outputs[0], mx.inputs[6]); mx.inputs[7].default_value = (*tint, 1); nt.links.new(mx.outputs[2], bg.inputs[0])
    else: nt.links.new(e.outputs[0], bg.inputs[0])
    nt.links.new(bg.outputs[0], out.inputs[0])


def aim(pts, az, el, lens=42, fill=.9, cy=.53, roll=0, focus=None, fstop=3.2):
    """Камера: азимут от носа (градусы, + — слева), высота камеры el (м), машина на fill ширины кадра, центр — на cy высоты."""
    sc = bpy.context.scene; co = sc.camera; cam = co.data; cam.lens = lens; cam.sensor_width = 36; cam.shift_x = cam.shift_y = 0
    Q = g3(np.asarray(pts, float)); a = math.radians(az); d = np.array([math.cos(a), math.sin(a)]); tan = 18 / lens; c = np.array([0, 0, (Q[:, 2].max()) * .47])
    lo, hi = 2., 40.
    for _ in range(40):
        D0 = (lo + hi) / 2; o = np.array([d[0] * D0, d[1] * D0, el]); f = c - o; f /= np.linalg.norm(f); r = np.cross(f, [0, 0, 1]); r /= np.linalg.norm(r); u = np.cross(r, f)
        v = Q - o; z = v @ f; X = v @ r / z / tan; Y = v @ u / z / tan; w = max((X.max() - X.min()) / 2, (Y.max() - Y.min()) / 2 / .86)
        if z.min() < .5 or w > fill: lo = D0
        else: hi = D0
    co.location = Vector(o); q = Vector(f).to_track_quat('-Z', 'Y'); co.rotation_euler = (q.to_matrix().to_4x4() @ Matrix.Rotation(math.radians(roll), 4, 'Z')).to_euler()
    cam.shift_x = float((X.max() + X.min()) / 4); cam.shift_y = float((Y.max() + Y.min()) / 4 + (cy - .5))
    sx, sy = .5 + X / 2 - cam.shift_x, .5 + Y / 2 - cam.shift_y; global FRAME; FRAME = [max(0, float(sx.min()) - .035), min(1, float(sx.max()) + .035), max(0, float(sy.min()) - .035), min(1, float(sy.max()) + .035)]
    cam.dof.use_dof = fstop > 0; cam.dof.focus_distance = float(np.percentile(z, 30)) if focus is None else focus; cam.dof.aperture_fstop = fstop or 8
    return D0


FRAME = [0, 1, 0, 1]


class Oidn:
    """Шумодав из комплекта Blender напрямую: слои чистим по отдельности, снимок один."""
    def __init__(self, n):
        import ctypes as c
        p = os.path.dirname(BPY) + '/lib/libOpenImageDenoise.so.2'; L = self.L = c.CDLL(p); V, Z, S = c.c_void_p, c.c_size_t, c.c_char_p
        for f, r, a in (('oidnNewDevice', V, [c.c_int]), ('oidnCommitDevice', None, [V]), ('oidnNewFilter', V, [V, S]), ('oidnSetSharedFilterImage', None, [V, S, V, c.c_int, Z, Z, Z, Z, Z]), ('oidnSetFilterBool', None, [V, S, c.c_bool]), ('oidnSetFilterInt', None, [V, S, c.c_int]), ('oidnCommitFilter', None, [V]), ('oidnExecuteFilter', None, [V]), ('oidnGetDeviceError', c.c_int, [V, c.POINTER(S)])): g = getattr(L, f); g.restype = r; g.argtypes = a
        self.S = S; self.d = L.oidnNewDevice(1); L.oidnCommitDevice(self.d); self.buf = {k: np.zeros((n, n, 3), np.float32) for k in ('color', 'albedo', 'normal', 'output')}; f = self.f = L.oidnNewFilter(self.d, b'RT')
        for k, b in self.buf.items(): L.oidnSetSharedFilterImage(f, k.encode(), b.ctypes.data, 3, n, n, 0, 0, 0)
        L.oidnSetFilterBool(f, b'hdr', True); L.oidnSetFilterInt(f, b'quality', 5); L.oidnCommitFilter(f); self.check()

    def check(self):
        import ctypes as c
        m = self.S(); e = self.L.oidnGetDeviceError(self.d, c.byref(m))
        if e: raise RuntimeError(f'OIDN {e} {m.value}')

    def __call__(self, color, albedo, normal):
        for k, v in (('color', color), ('albedo', albedo), ('normal', normal)): self.buf[k][:] = v
        self.L.oidnExecuteFilter(self.f); self.check(); return self.buf['output'].copy()


def one_pass(M):
    """Настроить съёмку за один проход: свет на краске Cycles отдаёт отдельно."""
    sc = bpy.context.scene; vl = sc.view_layers[0]; sc.cycles.use_denoising = False; vl.use_pass_diffuse_direct = vl.use_pass_diffuse_indirect = vl.use_pass_diffuse_color = True; vl.cycles.denoising_store_passes = True
    if 'paint' not in [a.name for a in vl.aovs]: a = vl.aovs.add(); a.name = 'paint'; a.type = 'VALUE'
    nt = M['paint'].node_tree; o = nt.nodes.new('ShaderNodeOutputAOV'); o.aov_name = 'paint'; o.inputs['Value'].default_value = 1
    lp = nt.nodes.new('ShaderNodeLightPath'); m = nt.nodes.new('ShaderNodeMath'); m.operation = 'MULTIPLY_ADD'; m.inputs[1].default_value = .62; m.inputs[2].default_value = .18; nt.links.new(lp.outputs['Is Camera Ray'], m.inputs[0]); nt.links.new(m.outputs[0], nt.nodes['Principled BSDF'].inputs['Base Color'])   # в кадре белая, в отражениях серая
    sc.render.image_settings.media_type = 'MULTI_LAYER_IMAGE'; sc.render.image_settings.file_format = 'OPEN_EXR_MULTILAYER'; sc.render.image_settings.color_depth = '16'; sc.render.image_settings.exr_codec = 'NONE'; sc.render.image_settings.use_exr_interleave = True; return Oidn(sc.render.resolution_x)


def shoot(M, dn, tmp=f'{conf.WORK}/_r{os.getpid()}'):
    """Один проход → линейные кадры: A — всё, кроме света на краске; B — свет на краске (для белой = 1)."""
    import OpenEXR
    sc = bpy.context.scene; sc.render.filepath = tmp + '.exr'; bpy.ops.render.render(write_still=True)
    ch = {}
    with OpenEXR.File(tmp + '.exr', separate_channels=True) as f:
        for k, v in f.channels().items(): ch[k.split('.', 1)[1] if k.count('.') > 1 else k] = v.pixels
    def g(name, c='RGB'): return np.stack([ch[f'{name}.{x}'] for x in c], -1).astype(np.float32)
    P = g('Combined'); dc = g('Diffuse Color'); D_ = g('Diffuse Direct') + g('Diffuse Indirect'); m = ch['paint.V' if 'paint.V' in ch else 'paint.X'].astype(np.float32)[..., None]; al = g('Denoising Albedo'); no = g('Denoising Normal', 'XYZ')
    w = np.minimum(dc, m * .78); pure = m > .995; w = np.where(pure, dc, w); Bn = D_ * w; A = np.maximum(P - Bn, 0)
    return dn(A, np.clip(al - w, 0, 1), no), np.maximum(dn(Bn / .8, np.clip(w / .8, 0, 1), no), 0) * (m > .002)


def tone(x, ev=1.):
    """Плёночная кривая: тени честные, света мягко."""
    x = np.maximum(x * ev, 0); x = np.where(x < .6, x, .6 + (1 - np.exp(-(x - .6) / .5)) * .5); x = np.clip(x, 0, 1)
    return np.where(x <= .0031308, x * 12.92, 1.055 * np.maximum(x, 1e-6) ** (1 / 2.4) - .055)


WHITE = np.array([0xe9, 0xec, 0xef]) / 255


def layers(A, B, ev=1.):
    """Слои для телефона: цвет × свет, сверху экраном — отражения и фон. Точно на белой, на прочих — близко."""
    a = tone(A, ev); w = tone(A + B * (WHITE ** 2.2), ev)
    b = (1 - (1 - w) / np.maximum(1 - a, .02)) / WHITE
    return a, np.clip(b, 0, 1).mean(2)


def paint_as(a, b, hx):
    c = np.array([int(hx[i:i + 2], 16) / 255 for i in (1, 3, 5)]); return 1 - (1 - a) * (1 - c * b[..., None])
