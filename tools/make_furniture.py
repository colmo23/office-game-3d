"""Builds the office furniture models from scratch (modelled on the photos in pics/) and exports them as .glb.

    blender -b --python-exit-code 1 --python tools/make_furniture.py -- models/furniture [preview.png]

Everything is in map units (about 21 to the metre), sits on z = 0 and faces +x, which is what game.js expects.
Blender's +y becomes -z in the game. Each model is a single mesh with one material slot per finish.
"""
import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Vector

args = sys.argv[sys.argv.index('--') + 1:]
OUT = args[0]
PREVIEW = args[1] if len(args) > 1 else None
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(4)

DESK_H = 16


def linear(hexcol):
    out = []
    for i in (1, 3, 5):
        c = int(hexcol[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1)


def material(name, col, rough, metal=0.0, two_sided=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = linear(col)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    m.use_backface_culling = not two_sided  # exported as glTF doubleSided
    return m


WHITE = material('WhitePlastic', '#e9e9e6', 0.45)
MESH = material('GreyMesh', '#b9bdc1', 0.9)
SEAT = material('GreyFabric', '#a3a8ad', 0.95)
BLACK = material('BlackMetal', '#1c1d20', 0.45, 0.3)
BLACKP = material('BlackPlastic', '#17181b', 0.5)
RUBBER = material('Rubber', '#26272a', 0.85)
CHROME = material('Chrome', '#c9ccd0', 0.2, 1.0)
CREAM = material('CreamFabric', '#ddd8cc', 0.95)
SHELL = material('GreyShell', '#9da1a5', 0.5)
LEG = material('GreyMetal', '#85898e', 0.4, 0.6)
TOP = material('DeskTop', '#eceded', 0.35)
SCREEN = material('ScreenFabric', '#c3c7ca', 0.95)
KEY = material('Keys', '#33353a', 0.7)
SOIL = material('Soil', '#2e241b', 1.0)
BARK = material('Bark', '#6b5a45', 0.95)
POT_BLUE = material('PotBlue', '#1f3d6e', 0.3)
POT_BLACK = material('PotBlack', '#202124', 0.35)
LEAF_A = material('LeafDark', '#33682b', 0.55, two_sided=True)
LEAF_B = material('LeafLight', '#569040', 0.55, two_sided=True)

parts = []


def finish(ob, mat, smooth=True):
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    for p in ob.data.polygons:
        p.use_smooth = smooth
    parts.append(ob)
    return ob


def modify(ob, kind, **kw):
    m = ob.modifiers.new(kind, kind)
    for k, v in kw.items():
        setattr(m, k, v)
    return m


def box(mat, size, at, bevel=0.3, seg=2, rot=(0, 0, 0)):
    """A bevelled box: `size` and `at` (its centre) are x, y, z."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=at, rotation=rot)
    ob = bpy.context.object
    ob.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        modify(ob, 'BEVEL', width=min(bevel, min(size) * 0.45), segments=seg)
        modify(ob, 'WEIGHTED_NORMAL', keep_sharp=True)
    return finish(ob, mat)


def mesh(mat, verts, faces, smooth=True):
    me = bpy.data.meshes.new('m')
    me.from_pydata(verts, [], faces)
    me.update()
    ob = bpy.data.objects.new('m', me)
    bpy.context.collection.objects.link(ob)
    return finish(ob, mat, smooth)


def tube(mat, pts, r, sides=8, r_end=None):
    """A round bar through `pts`."""
    pts = [Vector(p) for p in pts]
    verts, faces = [], []
    n = len(pts)
    ref = None
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        if ref is None:
            ref = d.orthogonal().normalized()
        u = (ref - d * ref.dot(d)).normalized()
        ref = u
        v = d.cross(u)
        rad = r if r_end is None else r + (r_end - r) * i / (n - 1)
        for k in range(sides):
            a = k / sides * math.tau
            verts.append(p + (u * math.cos(a) + v * math.sin(a)) * rad)
    for i in range(n - 1):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    faces.append(tuple(reversed(range(sides))))
    faces.append(tuple(range((n - 1) * sides, n * sides)))
    ob = mesh(mat, verts, faces)
    sharpen(ob)
    return ob


def sharpen(ob, deg=40):
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(deg))


def lathe(mat, profile, sides=24, at=(0, 0, 0)):
    """Revolve (radius, z) points, listed from the bottom up on the outside, about z."""
    verts, faces = [], []
    for r, z in profile:
        for k in range(sides):
            a = k / sides * math.tau
            verts.append((at[0] + r * math.cos(a), at[1] + r * math.sin(a), at[2] + z))
    for i in range(len(profile) - 1):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    ob = mesh(mat, verts, faces)
    sharpen(ob)
    return ob


def sheet(mat, f, nu, nv, thick, sub=1):
    """A curved panel: f(u, v) gives the point for u, v in 0..1; it is thickened and smoothed."""
    verts = [f(i / nu, j / nv) for i in range(nu + 1) for j in range(nv + 1)]
    faces = [(i * (nv + 1) + j, (i + 1) * (nv + 1) + j, (i + 1) * (nv + 1) + j + 1, i * (nv + 1) + j + 1)
             for i in range(nu) for j in range(nv)]
    ob = mesh(mat, verts, faces)
    modify(ob, 'SOLIDIFY', thickness=thick, offset=0)
    if sub:
        modify(ob, 'SUBSURF', levels=sub, render_levels=sub)
    return ob


def bezier(p, t):
    p = [Vector(q) for q in p]
    while len(p) > 1:
        p = [a.lerp(b, t) for a, b in zip(p, p[1:])]
    return p[0]


def curve(p, n=6):
    return [bezier(p, i / n) for i in range(n + 1)]


models = {}


def done(name):
    """Join everything built since the last call into one model and export it."""
    global parts
    bpy.ops.object.select_all(action='DESELECT')
    for ob in parts:
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
    bpy.ops.object.convert(target='MESH')  # applies the modifiers
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = ob.data.name = name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # No textures, so no UVs.
    while ob.data.uv_layers:
        ob.data.uv_layers.remove(ob.data.uv_layers[0])
    path = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                              export_animations=False, export_apply=True, export_yup=True)
    ob.data.calc_loop_triangles()
    lo = [min(v.co[i] for v in ob.data.vertices) for i in range(3)]
    hi = [max(v.co[i] for v in ob.data.vertices) for i in range(3)]
    print(f'MODEL {name}: {len(ob.data.loop_triangles)} tris, {os.path.getsize(path) // 1024} KB, '
          f'x {lo[0]:.1f}..{hi[0]:.1f}  y {lo[1]:.1f}..{hi[1]:.1f}  z {lo[2]:.1f}..{hi[2]:.1f}')
    models[name] = ob
    parts = []


# ---------- Task chair: white frame, grey mesh back, five-star base on castors ----------
def task_chair():
    for i in range(5):
        a = i / 5 * math.tau
        c, s = math.cos(a), math.sin(a)
        tube(WHITE, [(c * 0.8, s * 0.8, 2.9), (c * 3.4, s * 3.4, 2.5), (c * 6, s * 6, 1.9)], 0.6, 6, 0.42)
        for side in (-0.42, 0.42):
            bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.85, depth=0.45,
                                                location=(c * 6 - s * side, s * 6 + c * side, 0.85),
                                                rotation=(math.pi / 2, 0, a))
            finish(bpy.context.object, RUBBER)
            sharpen(bpy.context.object)
    lathe(WHITE, [(0, 2.2), (1.2, 2.2), (1.2, 3.6), (0.8, 3.8), (0.8, 6.2), (0, 6.2)], 12)
    lathe(CHROME, [(0.5, 6), (0.5, 9)], 10)
    box(BLACKP, (5, 4, 1), (-0.4, 0, 8.7), 0.3)

    def seat(u, v):
        x, y = -4.6 + 9.6 * u, (v - 0.5) * 2
        w = 4.9 - 0.7 * abs(u - 0.45) ** 2 * 4
        return (x, y * w, 10.2 + 0.35 * y * y - 1.1 * max(0, u - 0.7) ** 2 * 6)
    sheet(SEAT, seat, 5, 4, 1.4)

    def back_x(z):  # the back's profile: lumbar curve, then leaning away
        t = (z - 11.5) / 13
        return -4.9 + 0.9 * math.sin(t * math.pi) * (1 - t) - 2.1 * t * t

    def back(u, v):
        z, y = 11.8 + 12.4 * u, (v - 0.5) * 2
        w = 4.3 - 1.0 * u * u - 0.5 * (1 - u) ** 2
        return (back_x(z) + 0.9 * y * y, y * w, z)
    sheet(MESH, back, 6, 4, 0.25)
    # Frame round the edge of the mesh, and the spine up from the seat.
    rim = [back(0, v / 4) for v in range(5)] + [back(u / 6, 1) for u in range(1, 7)] \
        + [back(1, v / 4) for v in range(3, -1, -1)] + [back(u / 6, 0) for u in range(5, -1, -1)]
    tube(WHITE, rim, 0.38, 6)
    tube(WHITE, curve([(-1.5, 0, 8.8), (-7, 0, 8.2), (-6.4, 0, 13), (back_x(18) - 0.5, 0, 18)], 6), 0.6, 6, 0.4)
    for s in (-1, 1):
        tube(WHITE, curve([(-1.2, s * 3.4, 9), (-1.2, s * 7, 9), (-1.2, s * 5.8, 14.2)], 5), 0.45, 6)
        box(RUBBER, (5.4, 1.5, 0.7), (-0.4, s * 5.8, 14.5), 0.3)


# ---------- Board room chair: black mesh tub back with arms, cream seat, chrome four-star ----------
def board_chair():
    for i in range(4):
        a = (i + 0.5) / 4 * math.tau
        c, s = math.cos(a), math.sin(a)
        tube(CHROME, [(0, 0, 2.4), (c * 3, s * 3, 1.7), (c * 6.4, s * 6.4, 0.6)], 0.45, 6, 0.32)
    lathe(CHROME, [(0.6, 1.8), (0.6, 9.2)], 12)

    def seat(u, v):
        y = (v - 0.5) * 2
        return (-4.4 + 9.2 * u, y * (4.6 - 0.8 * (1 - u) ** 2), 10.3 + 0.3 * y * y - 0.9 * max(0, u - 0.75) * u)
    sheet(CREAM, seat, 5, 4, 1.7)

    # The back wraps round into the arms.
    def tub(u, v):
        a = (v - 0.5) * 2 * 1.75
        edge = abs(v - 0.5) * 2
        top = 20.5 - 5.3 * max(0, (edge - 0.35) / 0.65) ** 1.4
        z = 11.2 + (top - 11.2) * u
        r = 5.2 + 0.7 * u
        return (0.6 - math.cos(a) * r * 1.05, math.sin(a) * r, z)
    sheet(BLACKP, tub, 3, 10, 0.35)
    tube(BLACK, [tub(1, v / 14) for v in range(15)], 0.36, 6)
    tube(BLACK, [tub(0, v / 14) for v in range(15)], 0.3, 6)


# ---------- Canteen chair: one-piece moulded shell on four splayed legs ----------
def canteen_chair():
    prof = [(4.9, 0, 9.3), (4.2, 0, 10), (1.5, 0, 9.6), (-2.6, 0, 9.4), (-4.6, 0, 10.4), (-5.0, 0, 13), (-5.7, 0, 16.5), (-6.5, 0, 19.8)]

    def shell(u, v):
        t = u * (len(prof) - 1)
        i = min(int(t), len(prof) - 2)
        p = Vector(prof[i]).lerp(Vector(prof[i + 1]), t - i)
        y = (v - 0.5) * 2
        w = (4.3, 4.7, 4.9, 4.8, 4.6, 4.6, 4.4, 3.5)
        half = w[i] + (w[i + 1] - w[i]) * (t - i)
        lift = y ** 4  # rolled sides on the seat, wings on the back
        k = min(1, max(0, (u - 0.45) / 0.2))
        return (p.x + 1.1 * lift * k, y * half, p.z + 0.9 * lift * (1 - k) * min(1, u * 4))
    sheet(SHELL, shell, 7, 4, 0.4)
    for sx in (-1, 1):
        for sy in (-1, 1):
            tube(LEG, [(sx * 2.6 - 0.3, sy * 3, 9.1), (sx * 4.6 - 0.3, sy * 4.3, 0)], 0.42, 8, 0.34)
        tube(LEG, [(sx * 2.6 - 0.3, -3, 8.9), (sx * 2.6 - 0.3, 3, 8.9)], 0.35, 6)


# ---------- Monitor: two back to back on one stand; the lit panels are game.js's own box, set in the frames ----------
def monitor():
    # The screens' box is 2.3 deep (x), 15.2 wide (y) and spans z 1.6..9.8.
    W, Z0, Z1, D = 16, 1.2, 10.2, 2.7
    zc, h = (Z0 + Z1) / 2, Z1 - Z0
    for s in (-1, 1):
        box(BLACKP, (D, 0.5, h), (0, s * (W / 2 - 0.25), zc), 0.15)
    box(BLACKP, (D, W, 0.4), (0, 0, Z1 - 0.2), 0.15)
    box(BLACKP, (D, W, 0.7), (0, 0, Z0 + 0.35), 0.15)
    box(BLACK, (1.2, 2, 2), (0, 0, 0.9), 0.2)
    box(BLACK, (5.6, 6, 0.35), (0, 0, 0.18), 0.15)


# ---------- Keyboard and mouse, for the +x side of a desk ----------
def keyboard():
    box(BLACKP, (4.2, 12, 0.45), (0, 0, 0.23), 0.15)
    for r in range(4):
        x = 1.35 - r * 0.9
        n = 12 if r else 5  # the space bar row is nearest the typist (+x)
        for k in range(n):
            w = 11.2 / n
            box(KEY, (0.7, w - 0.16, 0.25), (x, -5.6 + w * (k + 0.5), 0.5), 0)
    lathe(KEY, [(1, 0), (1.0, 0.5), (0.7, 0.85), (0, 0.95)], 10, (0.3, 8.4, 0))


# ---------- Bench desk: 65 x 165, four bays a side, fabric screen down the middle ----------
def bench_desk():
    W, L = 65, 165
    bays = [(0, 45), (45, 85), (85, 125), (125, 165)]  # the seats are at 25, 65, 105, 145
    y0 = L / 2  # game z runs the other way from Blender y
    for a, b in bays:
        mid, ln = y0 - (a + b) / 2, b - a
        for s in (-1, 1):
            box(TOP, (W / 2 - 0.9, ln - 0.3, 1.3), (s * (W / 4 + 0.25), mid, DESK_H - 0.65), 0.35)
            # Cable tray under the back edge.
            box(BLACK, (4.5, ln - 8, 2.2), (s * 5, mid, DESK_H - 3.4), 0.3)
        box(SCREEN, (1.5, ln - 1, 9), (0, mid, DESK_H + 3.8), 0.7, 3)
    for a in (3, 45, 85, 125, 162):
        y = y0 - a
        for s in (-1, 1):
            box(BLACK, (1.7, 1.7, DESK_H - 1.3), (s * (W / 2 - 4), y, (DESK_H - 1.3) / 2), 0.3)
            box(BLACK, (7, 1.9, 0.8), (s * (W / 2 - 4.5), y, 0.4), 0.3)
        box(BLACK, (W - 8, 1.5, 1.5), (0, y, DESK_H - 2.2), 0.25)
    for t in (25, 65, 105, 145):
        y = y0 - (t + 12)
        for s in (-1, 1):
            # Pedestal on castors with three drawers, handles toward the seat.
            cx = s * 11
            box(BLACKP, (15, 8, 11.4), (cx, y, 6.5), 0.35)
            for z, h in ((9.9, 3), (6.8, 2.7), (3.1, 4.1)):
                box(BLACK, (0.5, 7.4, h), (cx + s * 7.6, y, z), 0.15)
                box(LEG, (0.4, 2.6, 0.35), (cx + s * 8, y, z + h / 2 - 0.7), 0)
            for px in (-6, 6):
                for py in (-3, 3):
                    box(RUBBER, (1, 0.8, 1), (cx + px, y + py, 0.5), 0.2)


# ---------- Office desk: 60 x 32 ----------
def office_desk():
    W, D = 60, 32
    box(TOP, (W, D, 1.4), (0, 0, DESK_H - 0.7), 0.35)
    for s in (-1, 1):
        x = s * (W / 2 - 3)
        for e in (-1, 1):
            box(BLACK, (1.7, 1.7, DESK_H - 1.4), (x, e * (D / 2 - 3), (DESK_H - 1.4) / 2), 0.3)
        box(BLACK, (1.9, D - 3, 0.8), (x, 0, 0.4), 0.3)
        box(BLACK, (1.5, D - 5, 1.4), (x, 0, DESK_H - 2.1), 0.25)
    box(BLACK, (W - 6, 1.4, 1.4), (0, 0, DESK_H - 2.1), 0.25)


# ---------- Canteen table: 120 x 30, two white tops on splayed grey legs ----------
def canteen_table():
    W, D = 120, 30
    for s in (-1, 1):
        box(TOP, (W / 2 - 0.15, D, 1.3), (s * W / 4, 0, DESK_H - 0.65), 0.3)
    for x in (-W / 2 + 5, 0, W / 2 - 5):
        for s in (-1, 1):
            tube(LEG, [(x, s * (D / 2 - 5), DESK_H - 1.3), (x, s * (D / 2 - 1.8), 0)], 0.95, 8, 0.75)
        box(LEG, (1.6, D - 9, 1.5), (x, 0, DESK_H - 2.1), 0.3)
    for s in (-1, 1):
        box(LEG, (W - 10, 1.2, 1.4), (0, s * (D / 2 - 6), DESK_H - 2.1), 0.2)


# ---------- Plants ----------
def blade(mat, at, yaw, up, length, width, droop):
    """A long leaf that rises from `at` at angle `up`, then droops; folded along its middle."""
    n = 5
    d = Vector((math.cos(yaw), math.sin(yaw), 0))
    side = Vector((-math.sin(yaw), math.cos(yaw), 0))
    p, a = Vector(at), up
    verts, faces = [], []
    for i in range(n + 1):
        t = i / n
        w = width * (0.45 + 1.1 * t) if t < 0.5 else width * 2 * (1 - t) ** 0.8
        verts += [p - side * w / 2 + Vector((0, 0, w * 0.22)), p.copy(), p + side * w / 2 + Vector((0, 0, w * 0.22))]
        p = p + (d * math.cos(a) + Vector((0, 0, math.sin(a)))) * (length / n)
        a -= droop / n
    for i in range(n):
        k = i * 3
        faces += [(k, k + 1, k + 4, k + 3), (k + 1, k + 2, k + 5, k + 4)]
    mesh(mat, verts, faces)


def pot(mat, r, h):
    lathe(mat, [(0, 0), (r * 0.7, 0), (r * 0.74, 0.4), (r, h - 0.5), (r, h), (r * 0.9, h), (r * 0.88, h - 1.2)], 24)
    lathe(SOIL, [(r * 0.89, h - 1.1), (r * 0.4, h - 0.8), (0, h - 0.7)], 16)


def dracaena():
    pot(POT_BLUE, 5.6, 11)
    for x, y, h, n in ((0, 0, 30, 30), (1.6, -1, 19, 20)):
        top = (x * 1.9, y * 1.9, 10 + h)
        tube(BARK, [(x, y, 10), (x * 1.3 + 0.4, y * 1.2, 10 + h * 0.5), top], 0.65, 7, 0.5)
        for i in range(n):
            f = i / n
            blade(random.choice((LEAF_A, LEAF_B)), (top[0], top[1], top[2] - 1.5 + 2.5 * f), i * 2.4 + random.uniform(-.2, .2),
                  0.1 + 1.25 * f, random.uniform(9, 12.5), 1.1, random.uniform(0.9, 1.7))


def palm():
    pot(POT_BLACK, 6.2, 10)
    for i in range(11):
        yaw, up = i * 2.4, random.uniform(1.3, 1.5)
        ln = random.uniform(17, 25)
        d = Vector((math.cos(yaw), math.sin(yaw), 0))
        pts, p, a = [], Vector((d.x, d.y, 9)), up
        for k in range(9):
            pts.append(p.copy())
            p = p + (d * math.cos(a) + Vector((0, 0, math.sin(a)))) * (ln / 8)
            a -= random.uniform(0.05, 0.13)
        tube(LEAF_A, pts, 0.35, 5, 0.12)
        for k in range(3, 9):
            for s in (-1, 1):
                size = 7 - abs(k - 5) * 0.9
                blade(LEAF_B if (i + k) % 3 else LEAF_A, pts[k], yaw + s * (1.15 - 0.09 * k), 0.35, size, 1.3, 1.1)


for build in (task_chair, board_chair, canteen_chair, monitor, keyboard, bench_desk, office_desk, canteen_table, dracaena, palm):
    build()
    done(build.__name__)

if PREVIEW:
    layout = {'task_chair': (0, 0), 'board_chair': (20, 0), 'canteen_chair': (40, 0), 'monitor': (60, 0), 'keyboard': (76, 0),
              'dracaena': (98, 6), 'palm': (130, 6), 'office_desk': (20, 45), 'canteen_table': (10, 95), 'bench_desk': (125, 125)}
    for n, (x, y) in layout.items():
        models[n].location = (x, y, 0)
        if 'chair' in n:
            models[n].rotation_euler.z = -1.0
    bpy.ops.mesh.primitive_plane_add(size=900)
    finish(bpy.context.object, material('Floor', '#8f8b84', 0.9))
    sc = bpy.context.scene
    sc.world = bpy.data.worlds.new('w')
    sc.world.use_nodes = True
    bg = sc.world.node_tree.nodes.get('Background') or sc.world.node_tree.nodes.new('ShaderNodeBackground')
    bg.inputs[0].default_value = (0.8, 0.88, 1, 1)
    bg.inputs[1].default_value = 0.6
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy, sun.data.angle = 3, 0.1
    sun.rotation_euler = (0.6, 0.35, 0)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.location = (50, -105, 85)
    cam.rotation_euler = (Vector((62, 40, 5)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens, cam.data.clip_end = 34, 2000
    for o in (sun, cam):
        sc.collection.objects.link(o)
    sc.camera = cam
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 8
    sc.cycles.use_denoising = False
    sc.render.resolution_x, sc.render.resolution_y = 1000, 640
    sc.render.filepath = os.path.abspath(PREVIEW)
    bpy.ops.render.render(write_still=True)
