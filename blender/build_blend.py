"""Сборка модели квартиры в Blender из build/baked.json.

Запуск (без интерфейса):
  blender -b -P blender/build_blend.py -- build/baked.json Квартира.blend renders
Последний аргумент (папка рендеров) необязателен: если указан, сохраняются превью-рендеры.

Структура сцены:
  Квартира/
    Стены и полы/          — стены, полы, ниши
    Двери и окна/
    <Комната>/             — мебель, техника, сантехника, декор, свет
  Вещи на полу (беспорядок)/<Комната>  — то, что можно убрать одним кликом (спрятать/удалить коллекцию)
У каждого предмета есть свойства item_id, kind, category — их видно в панели Object Properties > Custom Properties.
"""
import bpy, bmesh, json, math, sys, os, warnings
warnings.filterwarnings("ignore", category=DeprecationWarning)
from mathutils import Matrix, Euler, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SRC = argv[0] if len(argv) > 0 else "build/baked.json"
OUT = argv[1] if len(argv) > 1 else "Квартира.blend"
RENDERS = argv[2] if len(argv) > 2 else None

data = json.load(open(SRC, encoding="utf-8"))

# ---------- очистка ----------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'

# ---------- материалы ----------
_mats = {}

def hex_rgb(h):
    h = h.lstrip('#')
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    # sRGB -> linear
    f = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (f(r), f(g), f(b), 1.0)

def principled(mat):
    mat.use_nodes = True
    return mat.node_tree.nodes.get("Principled BSDF")

def set_input(bsdf, names, value):
    for n in names:
        if n in bsdf.inputs:
            bsdf.inputs[n].default_value = value
            return

def brick_mat(name, base, mortar, scale, brick_w, row_h, offset=0.5, rough=0.6, mortar_size=0.01):
    """Плитка/ламинат/кирпич через Brick Texture в мировых координатах."""
    mat = bpy.data.materials.new(name)
    bsdf = principled(mat)
    nt = mat.node_tree
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    br = nt.nodes.new("ShaderNodeTexBrick")
    br.offset = offset
    br.inputs["Scale"].default_value = scale
    br.inputs["Brick Width"].default_value = brick_w
    br.inputs["Row Height"].default_value = row_h
    br.inputs["Mortar Size"].default_value = mortar_size
    c1 = hex_rgb(base)
    c2 = tuple(min(1, v * 0.82) for v in c1[:3]) + (1,)
    br.inputs["Color1"].default_value = c1
    br.inputs["Color2"].default_value = c2
    br.inputs["Mortar"].default_value = hex_rgb(mortar)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], br.inputs["Vector"])
    nt.links.new(br.outputs["Color"], bsdf.inputs["Base Color"])
    set_input(bsdf, ["Roughness"], rough)
    return mat

def material(color, m=None, finish=None):
    key = (color, m, finish)
    if key in _mats:
        return _mats[key]
    name = f"{m or finish or 'base'}_{color}"
    if finish == "brick":
        mat = brick_mat(name, "#f1efea", "#d9d6d0", 1.0, 0.25, 0.065, rough=0.85, mortar_size=0.008)
    elif finish in ("tile_beige", "tile_gray"):
        mat = brick_mat(name, color, "#bdb6ad", 1.0, 0.6, 0.3, offset=0.0, rough=0.25, mortar_size=0.003)
    else:
        mat = bpy.data.materials.new(name)
        bsdf = principled(mat)
        bsdf.inputs["Base Color"].default_value = hex_rgb(color)
        rough = {"gloss": 0.15, "metal": 0.3, "mirror": 0.02, "glass": 0.05, "screen": 0.12, "fabric": 0.95, "wood": 0.55, "emit": 0.5}.get(m, 0.6)
        set_input(bsdf, ["Roughness"], rough)
        if m in ("metal", "mirror"):
            set_input(bsdf, ["Metallic"], 1.0)
        if m == "film":  # почти прозрачная плёнка (шторка)
            set_input(bsdf, ["Transmission Weight", "Transmission"], 1.0)
            set_input(bsdf, ["Alpha"], 0.08)
            set_input(bsdf, ["Roughness"], 0.3)
            try:
                mat.surface_render_method = 'BLENDED'
            except Exception:
                pass
            mat.diffuse_color = (*hex_rgb(color)[:3], 0.1)
        if m == "glass":
            set_input(bsdf, ["Transmission Weight", "Transmission"], 0.9)
            set_input(bsdf, ["Alpha"], 0.35)
            try:
                mat.surface_render_method = 'BLENDED'
            except Exception:
                pass
        if m == "emit":
            set_input(bsdf, ["Emission Color", "Emission"], hex_rgb(color))
            set_input(bsdf, ["Emission Strength"], 4.0)
    if m != "film":
        mat.diffuse_color = hex_rgb(color)  # цвет в режиме Solid
    _mats[key] = mat
    return mat

FLOOR_MATS = {}
def floor_material(kind, color):
    if kind in FLOOR_MATS:
        return FLOOR_MATS[kind]
    if kind == "wood":
        m = brick_mat("Пол — ламинат", color, "#7a5634", 1.0, 1.2, 0.2, offset=0.37, rough=0.45, mortar_size=0.002)
    elif kind.startswith("tile"):
        m = brick_mat("Пол — плитка", color, "#9d968e", 1.0, 0.6, 0.6, offset=0.0, rough=0.3, mortar_size=0.004)
    else:
        m = material(color)
    m.diffuse_color = hex_rgb(color)
    FLOOR_MATS[kind] = m
    return m

# ---------- геометрия ----------
def part_matrix(p):
    loc = Matrix.Translation(Vector(p["p"]))
    r = p.get("r") or [0, 0, 0]
    rot = Euler([math.radians(a or 0) for a in r], 'XYZ').to_matrix().to_4x4()
    s = p["s"]
    sc = Matrix.Diagonal(Vector((max(s[0], 1e-4), max(s[1], 1e-4), max(s[2], 1e-4), 1.0)))
    return loc @ rot @ sc

def build_mesh(name, parts, use_finish=False):
    bm = bmesh.new()
    mats, mat_index = [], {}
    for p in parts:
        mat = material(p.get("c") or "#cccccc", p.get("m"), p.get("finish") if use_finish else None)
        if mat.name not in mat_index:
            mat_index[mat.name] = len(mats)
            mats.append(mat)
        mi = mat_index[mat.name]
        M = part_matrix(p)
        before = set(bm.faces)
        t = p["t"]
        if t == "box":
            bmesh.ops.create_cube(bm, size=1.0, matrix=M)
        elif t == "cyl":
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=24, radius1=0.5, radius2=0.5, depth=1.0, matrix=M)
        elif t == "sph":
            bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=0.5, matrix=M)
        elif t == "ext":
            # многоугольник в x–z, выдавленный вдоль y
            pts = p["pts"]
            vf = [bm.verts.new(M @ Vector((x, -0.5, z))) for x, z in pts]
            vb = [bm.verts.new(M @ Vector((x, 0.5, z))) for x, z in pts]
            made = []
            for vs in (vf, vb[::-1]):
                try:
                    made.append(bm.faces.new(vs))
                except ValueError:
                    pass
            n = len(pts)
            for i in range(n):
                j = (i + 1) % n
                try:
                    made.append(bm.faces.new([vf[i], vf[j], vb[j], vb[i]]))
                except ValueError:
                    pass
            bmesh.ops.recalc_face_normals(bm, faces=made)
        new_faces = set(bm.faces) - before
        for f in new_faces:
            f.material_index = mi
            f.smooth = t not in ("box", "ext")
        # стена: отделка (плитка, кирпич, обои) только на грани, обращённой в комнату
        if use_finish and p.get("inner") and p.get("finish") not in (None, "paint"):
            plain = material("#e9e7e3")
            if plain.name not in mat_index:
                mat_index[plain.name] = len(mats)
                mats.append(plain)
            inward = (M.to_3x3() @ Vector((0, p["inner"], 0))).normalized()
            for f in new_faces:
                f.normal_update()
                if f.normal.dot(inward) < 0.9:
                    f.material_index = mat_index[plain.name]
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    return me

def coll(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or scene.collection).children.link(c)
    return c

root = coll(data.get("name") or "Квартира")
c_struct = coll("Стены и полы", root)
c_open = coll("Двери и окна", root)
c_clutter = coll("Вещи на полу (беспорядок)")
room_colls, clutter_colls = {}, {}
room_names = {f["id"]: f["name"] for f in data["floors"]}

def room_coll(rid, name, clutter=False):
    store, parent = (clutter_colls, c_clutter) if clutter else (room_colls, root)
    key = rid or "_none"
    if key not in store:
        store[key] = coll(name if not clutter else f"Беспорядок — {name}", parent)
    return store[key]

# полы
for f in data["floors"]:
    bm = bmesh.new()
    vs = [bm.verts.new((x, y, 0.0)) for x, y in f["poly"]]
    face = bm.faces.new(vs)
    if face.normal.z < 0:
        face.normal_flip()
    me = bpy.data.meshes.new("Пол — " + f["name"])
    bm.to_mesh(me); bm.free()
    me.materials.append(floor_material(f["floor"], f["color"]))
    ob = bpy.data.objects.new("Пол — " + f["name"], me)
    c_struct.objects.link(ob)

# стены
for w in data["walls"]:
    me = build_mesh("Стены — " + w["name"], w["parts"], use_finish=True)
    ob = bpy.data.objects.new("Стены — " + w["name"], me)
    c_struct.objects.link(ob)
for s in data.get("solids", []):
    me = build_mesh(s["name"], s["parts"], use_finish=True)
    ob = bpy.data.objects.new(s["name"], me)
    c_struct.objects.link(ob)

# проёмы
for o in data["openings"]:
    me = build_mesh(o["name"], o["parts"])
    ob = bpy.data.objects.new(o["name"], me)
    c_open.objects.link(ob)

# предметы
for it in data["items"]:
    me = build_mesh(it["name"], it["parts"])
    ob = bpy.data.objects.new(it["name"], me)
    ob.location = (it["x"], it["y"], it.get("z") or 0.0)
    ob.rotation_euler = (0, 0, math.radians(it.get("rot") or 0))
    ob["item_id"] = it["id"]
    ob["kind"] = it["kind"]
    ob["category"] = data.get("cats", {}).get(it["cat"], it["cat"])
    target = room_coll(it.get("room"), it.get("roomName") or "Вне комнат", clutter=(it["cat"] == "clutter"))
    target.objects.link(ob)

# ---------- свет ----------
world = bpy.data.worlds.new("Мир")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs[0].default_value = (0.82, 0.84, 0.88, 1)
bg.inputs[1].default_value = 0.35

c_light = coll("Освещение (сцена)", root)
H = data.get("wallHeight", 2.7)
for f in data["floors"]:
    xs = [p[0] for p in f["poly"]]; ys = [p[1] for p in f["poly"]]
    w, d = max(xs) - min(xs), max(ys) - min(ys)
    ld = bpy.data.lights.new("Свет — " + f["name"], 'AREA')
    ld.shape = 'RECTANGLE'
    ld.size, ld.size_y = w * 0.8, d * 0.8
    ld.energy = 28 * w * d
    ld.color = (1.0, 0.95, 0.88)
    lo = bpy.data.objects.new("Свет — " + f["name"], ld)
    lo.location = ((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, H - 0.05)
    if hasattr(lo, "visible_camera"):
        lo.visible_camera = False
    c_light.objects.link(lo)
sun = bpy.data.lights.new("Солнце", 'SUN')
sun.energy = 2.0
so = bpy.data.objects.new("Солнце", sun)
so.rotation_euler = (math.radians(40), math.radians(10), math.radians(30))
c_light.objects.link(so)

# ---------- камеры ----------
allx = [p[0] for f in data["floors"] for p in f["poly"]]
ally = [p[1] for f in data["floors"] for p in f["poly"]]
cx, cy = (max(allx) + min(allx)) / 2, (max(ally) + min(ally)) / 2
span = max(max(allx) - min(allx), max(ally) - min(ally))

cam_top = bpy.data.cameras.new("Камера — план сверху")
cam_top.type = 'ORTHO'
cam_top.ortho_scale = span * 1.08
cto = bpy.data.objects.new("Камера — план сверху", cam_top)
cto.location = (cx, cy, 20)
c_light.objects.link(cto)

cam_p = bpy.data.cameras.new("Камера — вид 3/4")
cam_p.lens = 28
cpo = bpy.data.objects.new("Камера — вид 3/4", cam_p)
cpo.location = (cx - span * 0.1, cy - span * 0.55, span * 1.45)
direction = Vector((cx, cy, 0)) - cpo.location
cpo.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
c_light.objects.link(cpo)
scene.camera = cpo

os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT))
print("SAVED", os.path.abspath(OUT), "objects:", len(bpy.data.objects))

# ---------- превью-рендеры ----------
if RENDERS:
    os.makedirs(RENDERS, exist_ok=True)
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            scene.render.engine = eng
            break
        except TypeError:
            continue
    scene.view_settings.view_transform = 'AgX' if 'AgX' in [i.identifier for i in scene.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Filmic'
    scene.render.film_transparent = False
    scene.view_settings.exposure = -0.6
    for cam, fname, res in ((cto, "plan_top.png", (1800, int(1800 * (max(ally) - min(ally)) / (max(allx) - min(allx)) + 0.5))), (cpo, "view_34.png", (1800, 1100))):
        scene.camera = cam
        scene.render.resolution_x, scene.render.resolution_y = res
        scene.render.filepath = os.path.abspath(os.path.join(RENDERS, fname))
        bpy.ops.render.render(write_still=True)
        print("RENDERED", scene.render.filepath)
    scene.camera = cpo
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT))
