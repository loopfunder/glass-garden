import os
import json
import math
import subprocess
import bpy
import bmesh
from mathutils import Vector, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
SHOTS_DIR = os.path.join(REPO_ROOT, "shots")
os.makedirs(SHOTS_DIR, exist_ok=True)

# Real accepted Glass Garden L-system specimen g025 ("Blue Talus Cedar", maker ~sol-seed-d)
plant = json.load(open(os.path.join(REPO_ROOT, "plants", "g025.json")))


def expand_lsystem(axiom, rules, generations):
    cur = axiom
    for _ in range(generations):
        cur = "".join(rules.get(ch, ch) for ch in cur)
        if len(cur) > 20000:
            break
    return cur


# Expand to full generation 7 (or 6 if dense) and trace into 3D botanical sculpture!
# Preserve exact 2D L-system silhouette in (X, Z) while gently fanning side branches in Y for real 3D sculptural depth!
lstr = expand_lsystem(plant["axiom"], plant["rules"], min(plant["generations"], 6))
ang_deg = plant["angle"]

x, y, z = 0.0, 0.0, 0.0
heading = 0.0  # degrees from +Z toward +X
yaw_y = 0.0    # gentle 3D phyllotaxis depth twist
stack = []
segments = []  # (p1, p2, depth)
leaves = []    # (p, heading, yaw, depth)
blossoms = []  # (p, heading, yaw)
branch_idx = 0

for ch in lstr:
    if ch in ("F", "G"):
        rad_h = math.radians(heading)
        rad_y = math.radians(yaw_y)
        # Move 1 unit along heading in X-Z, tilted gently by yaw_y into 3D depth
        dx = math.sin(rad_h) * math.cos(rad_y)
        dy = math.sin(rad_h) * math.sin(rad_y) * 0.42
        dz = math.cos(rad_h)
        nx, ny, nz = x + dx, y + dy, z + dz
        segments.append(((x, y, z), (nx, ny, nz), len(stack)))
        x, y, z = nx, ny, nz
    elif ch == "+":
        heading += ang_deg
    elif ch == "-":
        heading -= ang_deg
    elif ch == "[":
        stack.append((x, y, z, heading, yaw_y))
        branch_idx += 1
        # Gentle alternating 3D spread so shelves fan naturally forward & back in space
        yaw_y += (38.0 if branch_idx % 2 == 0 else -38.0)
    elif ch == "]":
        if stack:
            x, y, z, heading, yaw_y = stack.pop()
    elif ch == "L":
        leaves.append(((x, y, z), heading, yaw_y, len(stack)))
    elif ch == "P":
        blossoms.append(((x, y, z), heading, yaw_y))

# Normalize plant scale so full cedar stands ~0.23m tall above the ceramic bonsai pot
all_pts = [p for seg in segments for p in (seg[0], seg[1])]
min_z = min(p[2] for p in all_pts)
max_z = max(p[2] for p in all_pts)
span_z = max(1e-3, max_z - min_z)
TARGET_H = 0.225
S = TARGET_H / span_z

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# Cycles Metal GPU
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    has_gpu = False
    for d in prefs.devices:
        if d.type == "METAL":
            d.use = True
            has_gpu = True
        else:
            d.use = False
    scene.cycles.device = "GPU" if has_gpu else "CPU"
except Exception:
    scene.cycles.device = "CPU"

scene.cycles.samples = 144
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
scene.cycles.transmission_bounces = 6

scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except Exception:
    scene.view_settings.look = "None"
scene.view_settings.exposure = -0.95

scene.render.resolution_x = 1600
scene.render.resolution_y = 1200
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "JPEG"
scene.render.image_settings.quality = 94


def srgb_to_linear(hex_str):
    h = hex_str.lstrip("#")
    r, g, b = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    def conv(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (conv(r), conv(g), conv(b), 1.0)


def make_mat(name, hex_color, rough=0.5, metal=0.0, coat=0.0, sss=0.0, bump_s=0.0, bump_str=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb_to_linear(hex_color)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.14
    if sss > 0 and "Subsurface Weight" in bsdf.inputs:
        bsdf.inputs["Subsurface Weight"].default_value = sss
        if "Subsurface Scale" in bsdf.inputs:
            bsdf.inputs["Subsurface Scale"].default_value = 0.004
    if bump_s > 0 and bump_str > 0:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        n = nt.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = bump_s
        n.inputs["Detail"].default_value = 6.0
        nt.links.new(tc.outputs["Object"], n.inputs["Vector"])
        b = nt.nodes.new("ShaderNodeBump")
        b.inputs["Strength"].default_value = bump_str
        b.inputs["Distance"].default_value = 0.0004
        nt.links.new(n.outputs["Fac"], b.inputs["Height"])
        nt.links.new(b.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


# Authentic botanical conservatory materials matching g025 colours: stem=cedar, leaf=cypress, blossom=sky
mat_bench = make_mat("PottingBench", "#705136", rough=0.52, bump_s=35.0, bump_str=0.06)
mat_pot = make_mat("StonewarePot", "#2A3236", rough=0.42, coat=0.35, bump_s=160.0, bump_str=0.06)
mat_soil = make_mat("MossSoil", "#3A462B", rough=0.88, bump_s=180.0, bump_str=0.14)
mat_brass = make_mat("ConservatoryBrass", "#C99A44", rough=0.24, metal=1.0)
mat_cedar = make_mat("CedarBark", "#6E4026", rough=0.72, bump_s=140.0, bump_str=0.12)
mat_cypress = make_mat("CypressNeedles", "#1D5645", rough=0.48, coat=0.18, sss=0.28, bump_s=180.0, bump_str=0.05)
mat_sky_petal = make_mat("SkyBlossom", "#4FA6D8", rough=0.22, coat=0.55, sss=0.45)
mat_stamen = make_mat("GoldStamen", "#E6B43C", rough=0.35)
mat_wall = make_mat("GlasshouseBackdrop", "#CBD8CF", rough=0.85)
mat_mullion = make_mat("IronMullion", "#283530", rough=0.42, metal=0.75)

# Sunlit conservatory potting bench & distant Victorian glasshouse wall mullions
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.015))
bench = bpy.context.active_object
bench.scale = (1.1, 0.8, 0.03)
bpy.ops.object.transform_apply(scale=True)
bench.data.materials.append(mat_bench)

# Soft sunlit glasshouse background wall + architectural wrought-iron window frames in soft bokeh!
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.58, 0.35))
bgwall = bpy.context.active_object
bgwall.scale = (1.6, 0.02, 1.0)
bpy.ops.object.transform_apply(scale=True)
bgwall.data.materials.append(mat_wall)
for mx in (-0.36, -0.12, 0.12, 0.36):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(mx, 0.54, 0.35))
    m = bpy.context.active_object
    m.scale = (0.012, 0.016, 0.9)
    bpy.ops.object.transform_apply(scale=True)
    m.data.materials.append(mat_mullion)
for mz in (0.14, 0.36):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.54, mz))
    m = bpy.context.active_object
    m.scale = (1.4, 0.016, 0.012)
    bpy.ops.object.transform_apply(scale=True)
    m.data.materials.append(mat_mullion)

# Sculpted glazed stoneware bonsai planter pot with mossy soil mound & subtle brass rim band
POT_H = 0.064
bpy.ops.mesh.primitive_cone_add(vertices=48, radius1=0.056, radius2=0.072, depth=POT_H, location=(0, 0, POT_H / 2))
pot = bpy.context.active_object
bpy.ops.object.shade_smooth()
pot.data.materials.append(mat_pot)
bpy.ops.mesh.primitive_torus_add(major_segments=48, minor_segments=14, major_radius=0.072, minor_radius=0.0042, location=(0, 0, POT_H - 0.002))
pot_lip = bpy.context.active_object
bpy.ops.object.shade_smooth()
pot_lip.data.materials.append(mat_pot)
bpy.ops.mesh.primitive_torus_add(major_segments=48, minor_segments=12, major_radius=0.068, minor_radius=0.0014, location=(0, 0, POT_H - 0.014))
pot_band = bpy.context.active_object
bpy.ops.object.shade_smooth()
pot_band.data.materials.append(mat_brass)

# Mossy soil mound inside pot
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.068, location=(0, 0, POT_H - 0.014))
soil = bpy.context.active_object
soil.scale = (1.0, 1.0, 0.32)
bpy.ops.object.shade_smooth()
soil.data.materials.append(mat_soil)

PLANT_Z0 = POT_H + 0.002

# 1. Batch all real L-system cedar stems into one smooth tapered 3D mesh!
bm_stem = bmesh.new()
for (p1, p2, depth) in segments:
    v1 = Vector((p1[0] * S, p1[1] * S, (p1[2] - min_z) * S + PLANT_Z0))
    v2 = Vector((p2[0] * S, p2[1] * S, (p2[2] - min_z) * S + PLANT_Z0))
    diff = v2 - v1
    L = diff.length
    if L < 1e-6:
        continue
    # Natural botanical tapering by branch depth and height (smoothly overlapping continuous taper -> zero ring seams!)
    h1 = min(1.0, max(0.0, (p1[2] - min_z) / span_z))
    h2 = min(1.0, max(0.0, (p2[2] - min_z) / span_z))
    r1 = max(0.00085, 0.0054 * (0.64 ** depth) * (1.0 - 0.50 * h1))
    r2 = max(0.00080, 0.0054 * (0.64 ** depth) * (1.0 - 0.50 * h2))
    v1_ext = v1 - diff.normalized() * (L * 0.08)
    v2_ext = v2 + diff.normalized() * (L * 0.08)
    q = diff.normalized().to_track_quat("Z", "Y")
    segs_c = 10
    ring1, ring2 = [], []
    for k in range(segs_c):
        a = 2.0 * math.pi * k / segs_c
        o1 = q @ Vector((r1 * math.cos(a), r1 * math.sin(a), 0))
        o2 = q @ Vector((r2 * math.cos(a), r2 * math.sin(a), 0))
        ring1.append(bm_stem.verts.new(v1_ext + o1))
        ring2.append(bm_stem.verts.new(v2_ext + o2))
    for k in range(segs_c):
        kn = (k + 1) % segs_c
        bm_stem.faces.new((ring1[k], ring1[kn], ring2[kn], ring2[k]))

bmesh.ops.recalc_face_normals(bm_stem, faces=bm_stem.faces)
stem_mesh = bpy.data.meshes.new("CedarStems")
bm_stem.to_mesh(stem_mesh)
bm_stem.free()
stem_obj = bpy.data.objects.new("CedarStems", stem_mesh)
bpy.context.collection.objects.link(stem_obj)
for p in stem_obj.data.polygons:
    p.use_smooth = True
stem_obj.data.materials.append(mat_cedar)

# 2. Batch all real L-system cypress leaves into sculptural 3D botanical needle fans!
bm_leaf = bmesh.new()
for (pos, hdeg, ydeg, depth) in leaves:
    base = Vector((pos[0] * S, pos[1] * S, (pos[2] - min_z) * S + PLANT_Z0))
    rh = math.radians(hdeg)
    ry = math.radians(ydeg)
    fwd = Vector((math.sin(rh) * math.cos(ry), math.sin(rh) * math.sin(ry) * 0.42, math.cos(rh))).normalized()
    # Build a crisp 3-blade cypress needle tuft at each L-system 'L' accent
    for tilt in (-0.42, 0.0, 0.42):
        side = fwd.cross(Vector((0, 1, 0)))
        if side.length < 1e-4:
            side = Vector((1, 0, 0))
        side.normalize()
        up_n = side.cross(fwd).normalized()
        dir_v = (fwd + side * tilt + up_n * (0.18 if tilt == 0 else -0.10)).normalized()
        ll = 0.0105
        lw = 0.0028
        p0 = base
        p1 = base + dir_v * (ll * 0.45) + side * lw + up_n * 0.0008
        p2 = base + dir_v * ll
        p3 = base + dir_v * (ll * 0.45) - side * lw + up_n * 0.0008
        v0 = bm_leaf.verts.new(p0)
        v1 = bm_leaf.verts.new(p1)
        v2 = bm_leaf.verts.new(p2)
        v3 = bm_leaf.verts.new(p3)
        bm_leaf.faces.new((v0, v1, v2, v3))

bmesh.ops.recalc_face_normals(bm_leaf, faces=bm_leaf.faces)
leaf_mesh = bpy.data.meshes.new("CypressFoliage")
bm_leaf.to_mesh(leaf_mesh)
bm_leaf.free()
leaf_obj = bpy.data.objects.new("CypressFoliage", leaf_mesh)
bpy.context.collection.objects.link(leaf_obj)
for p in leaf_obj.data.polygons:
    p.use_smooth = True
leaf_obj.data.materials.append(mat_cypress)

# 3. Batch all real L-system 'P' sky-blue blossoms as delicate 5-petal botanical flowers with golden centers!
bm_blos = bmesh.new()
bm_stam = bmesh.new()
for (pos, hdeg, ydeg) in blossoms:
    center = Vector((pos[0] * S, pos[1] * S, (pos[2] - min_z) * S + PLANT_Z0))
    # Orient blossom gently toward camera (-Y) and upward (+Z)
    face_n = Vector((0.0, -0.55, 0.85)).normalized()
    u_ax = face_n.cross(Vector((1, 0, 0))).normalized()
    v_ax = face_n.cross(u_ax).normalized()
    pet_r = 0.0058
    for k in range(5):
        a = 2.0 * math.pi * k / 5.0
        d = u_ax * math.cos(a) + v_ax * math.sin(a)
        perp = -u_ax * math.sin(a) + v_ax * math.cos(a)
        p0 = center
        p1 = center + d * (pet_r * 0.55) + perp * (pet_r * 0.38) + face_n * 0.0012
        p2 = center + d * pet_r + face_n * 0.0020
        p3 = center + d * (pet_r * 0.55) - perp * (pet_r * 0.38) + face_n * 0.0012
        bm_blos.faces.new((
            bm_blos.verts.new(p0),
            bm_blos.verts.new(p1),
            bm_blos.verts.new(p2),
            bm_blos.verts.new(p3),
        ))
    # Tiny golden stamen bead at flower center
    bmesh.ops.create_icosphere(bm_stam, subdivisions=1, radius=0.0015, matrix=Matrix.Translation(center + face_n * 0.0014))

bmesh.ops.recalc_face_normals(bm_blos, faces=bm_blos.faces)
blos_mesh = bpy.data.meshes.new("SkyBlossoms")
bm_blos.to_mesh(blos_mesh)
bm_blos.free()
blos_obj = bpy.data.objects.new("SkyBlossoms", blos_mesh)
bpy.context.collection.objects.link(blos_obj)
for p in blos_obj.data.polygons:
    p.use_smooth = True
blos_obj.data.materials.append(mat_sky_petal)

stam_mesh = bpy.data.meshes.new("GoldStamens")
bm_stam.to_mesh(stam_mesh)
bm_stam.free()
stam_obj = bpy.data.objects.new("GoldStamens", stam_mesh)
bpy.context.collection.objects.link(stam_obj)
stam_obj.data.materials.append(mat_stamen)

# Delicate brass conservatory cloche base ring resting around the ceramic planter
bpy.ops.mesh.primitive_torus_add(major_segments=64, minor_segments=12, major_radius=0.108, minor_radius=0.0025, location=(0, 0, 0.0025))
cloche_ring = bpy.context.active_object
bpy.ops.object.shade_smooth()
cloche_ring.data.materials.append(mat_brass)

# Warm morning sunlight streaming through a glasshouse conservatory
world = bpy.data.worlds.new("GlasshouseWorld")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = srgb_to_linear("#DCE6DE")
bg.inputs["Strength"].default_value = 0.55


def add_area_light(name, loc, target, energy, sx, sy, color):
    ld = bpy.data.lights.new(name, type="AREA")
    ld.energy = energy
    ld.shape = "RECTANGLE"
    ld.size = sx
    ld.size_y = sy
    ld.color = color
    lo = bpy.data.objects.new(name, ld)
    bpy.context.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return lo


# Warm golden morning sunbeam from upper-left glasshouse roof
add_area_light("SunbeamKey", (-0.38, -0.22, 0.42), (0.0, 0.0, 0.14), 28.0, 0.35, 0.28, (1.0, 0.94, 0.82))
# Soft cool sky fill from right
add_area_light("SkyFill", (0.42, -0.15, 0.32), (0.0, 0.0, 0.14), 8.0, 0.40, 0.35, (0.82, 0.92, 1.0))
# Luminous backlight through conservatory glass to make cypress needles & sky-blue petals glow with subsurface translucency!
add_area_light("ConservatoryBack", (0.06, 0.42, 0.28), (0.0, 0.0, 0.15), 22.0, 0.50, 0.32, (0.98, 1.0, 0.94))

cam_data = bpy.data.cameras.new("GardenCam")
cam_data.lens = 58.0
cam_data.dof.use_dof = True
cam_data.dof.aperture_fstop = 5.6
cam_obj = bpy.data.objects.new("GardenCam", cam_data)
bpy.context.collection.objects.link(cam_obj)
scene.camera = cam_obj

cam_pos = Vector((0.065, -0.585, 0.225))
cam_target = Vector((0.0, 0.0, 0.145))
cam_obj.location = cam_pos
cam_obj.rotation_euler = (cam_target - cam_pos).to_track_quat("-Z", "Y").to_euler()
cam_data.dof.focus_distance = (cam_target - cam_pos).length

blend_path = os.path.join(SCRIPT_DIR, "cover.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)

cover_path = os.path.join(SHOTS_DIR, "cover.jpg")
scene.render.filepath = cover_path
bpy.ops.render.render(write_still=True)

small_path = os.path.join(SHOTS_DIR, "cover-small.jpg")
subprocess.run(["sips", "-z", "600", "800", "-s", "format", "jpeg", "-s", "formatOptions", "90", cover_path, "--out", small_path], check=True)
print(f"Rendered {cover_path} and {small_path}")
