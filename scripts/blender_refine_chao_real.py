import math
import os
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ASSETS_DIR = os.path.join(ROOT, 'assets')
INPUT_GLB = os.path.join(ASSETS_DIR, 'chao_real_clean.glb')
ALBEDO_OUT = os.path.join(ASSETS_DIR, 'chao_real_albedo_refined.jpg')
ORM_OUT = os.path.join(ASSETS_DIR, 'chao_real_orm.png')
NORM_OUT = os.path.join(ASSETS_DIR, 'chao_real_normal.png')
BLEND_OUT = os.path.join(ASSETS_DIR, 'chao_real_refined.blend')
PREVIEW_FRONT = os.path.join(ASSETS_DIR, 'chao_real_preview_front.png')
PREVIEW_3Q = os.path.join(ASSETS_DIR, 'chao_real_preview_3q.png')
PREVIEW_FACE = os.path.join(ASSETS_DIR, 'chao_real_preview_face.png')
GLB_OUT = os.path.join(ROOT, 'web', 'public', 'models', 'chao_real.glb')


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_coincident_clusters(mesh):
    buckets = {}
    for v in mesh.vertices:
        key = (round(v.co.x, 5), round(v.co.y, 5), round(v.co.z, 5))
        buckets.setdefault(key, []).append(v.index)
    return [idxs for idxs in buckets.values() if len(idxs) > 1]


def sync_coincident_positions(mesh_obj, clusters):
    verts = mesh_obj.data.vertices
    for idxs in clusters:
        avg = Vector((0.0, 0.0, 0.0))
        for vi in idxs:
            avg += verts[vi].co
        avg /= len(idxs)
        for vi in idxs:
            verts[vi].co = avg
    mesh_obj.data.update()


def build_canonical_graph(mesh, clusters):
    n_verts = len(mesh.vertices)
    canon = list(range(n_verts))
    for idxs in clusters:
        c0 = idxs[0]
        for vi in idxs:
            canon[vi] = c0
    adj = [set() for _ in range(n_verts)]
    for poly in mesh.polygons:
        vs = poly.vertices
        m = len(vs)
        for i in range(m):
            a = canon[vs[i]]
            b = canon[vs[(i + 1) % m]]
            if a != b:
                adj[a].add(b)
                adj[b].add(a)
    return canon, adj


def import_and_normalize():
    bpy.ops.import_scene.gltf(filepath=INPUT_GLB)

    arm_obj = None
    mesh_obj = None
    empties = []
    for obj in list(bpy.data.objects):
        if obj.type == 'ARMATURE':
            arm_obj = obj
        elif obj.type == 'MESH' and len(obj.data.vertices) > 1000:
            mesh_obj = obj
        elif obj.type == 'MESH':
            bpy.data.objects.remove(obj, do_unlink=True)
        elif obj.type == 'EMPTY':
            empties.append(obj)

    if arm_obj is None or mesh_obj is None:
        raise RuntimeError('Failed to locate Armature and main Mesh in chao_real_clean.glb')

    arm_obj.animation_data_clear()
    for mod in list(mesh_obj.modifiers):
        if mod.type == 'ARMATURE':
            mesh_obj.modifiers.remove(mod)

    arm_mw = arm_obj.matrix_world.copy()
    mesh_mw = mesh_obj.matrix_world.copy()
    arm_obj.parent = None
    arm_obj.matrix_world = arm_mw
    mesh_obj.parent = None
    mesh_obj.matrix_world = mesh_mw

    for emp in empties:
        bpy.data.objects.remove(emp, do_unlink=True)

    arm_obj.rotation_mode = 'XYZ'
    mesh_obj.rotation_mode = 'XYZ'
    bpy.context.view_layer.update()

    hip_pos = arm_obj.matrix_world @ arm_obj.data.bones['Hip'].head_local
    rot_m = Matrix.Rotation(-math.pi / 2.0, 4, 'Z')
    hip_rot = rot_m @ hip_pos

    zs = [(rot_m @ (mesh_obj.matrix_world @ v.co)).z for v in mesh_obj.data.vertices]
    min_z, max_z = min(zs), max(zs)
    scale_factor = 1.14 / max(1e-4, (max_z - min_z))

    full_m = Matrix.Scale(scale_factor, 4) @ Matrix.Translation((-hip_rot.x, -hip_rot.y, -min_z)) @ rot_m
    arm_obj.matrix_world = full_m @ arm_obj.matrix_world
    mesh_obj.matrix_world = full_m @ mesh_obj.matrix_world
    bpy.context.view_layer.update()

    for obj in (arm_obj, mesh_obj):
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    arm_obj.name = 'ChaoRealArmature'
    arm_obj.data.name = 'ChaoRealArmatureData'
    mesh_obj.name = 'ChaoRealMesh'
    mesh_obj.data.name = 'ChaoRealMeshData'

    mesh_obj.data.polygons.foreach_set('use_smooth', [True] * len(mesh_obj.data.polygons))
    mesh_obj.data.update()

    l_arm_co = arm_obj.data.bones['L_Upperarm'].head_local
    l_foot_co = arm_obj.data.bones['L_Foot'].head_local
    l_toe_co = arm_obj.data.bones['L_ToeBase'].head_local
    print('Normalized ChaoReal bounds:', {
        'verts': len(mesh_obj.data.vertices),
        'polys': len(mesh_obj.data.polygons),
        'scale': round(scale_factor, 4),
        'L_UpperarmX': round(l_arm_co.x, 4),
        'L_FootY': round(l_foot_co.y, 4),
        'L_ToeBaseY': round(l_toe_co.y, 4),
    })

    if l_arm_co.x <= 0:
        raise RuntimeError(f'Expected L_Upperarm at +X, got {l_arm_co.x}')
    if not (l_toe_co.y < l_foot_co.y):
        raise RuntimeError(f'Expected ToeBase.y < Foot.y (-Y front), got {l_toe_co.y} vs {l_foot_co.y}')

    return arm_obj, mesh_obj


def bake_natural_relaxed_apose(arm_obj, mesh_obj, clusters):
    sh_vg = mesh_obj.vertex_groups.new(name='ShoulderSmooth')
    for v in mesh_obj.data.vertices:
        if 0.095 < abs(v.co.x) < 0.24 and 0.72 < v.co.z < 0.94:
            sh_vg.add([v.index], 1.0, 'REPLACE')

    mesh_obj.parent = arm_obj
    mesh_obj.matrix_parent_inverse.identity()
    arm_mod = mesh_obj.modifiers.new('Armature', 'ARMATURE')
    arm_mod.object = arm_obj
    arm_mod.use_deform_preserve_volume = True

    cs_mod = mesh_obj.modifiers.new('ShoulderCorrective', 'CORRECTIVE_SMOOTH')
    cs_mod.factor = 0.65
    cs_mod.iterations = 10
    cs_mod.smooth_type = 'LENGTH_WEIGHTED'
    cs_mod.vertex_group = 'ShoulderSmooth'

    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')

    def rotate_chain(bone_name, rot_mat3):
        pb = arm_obj.pose.bones[bone_name]
        pivot = pb.head.copy()
        m4 = Matrix.Translation(pivot) @ rot_mat3.to_4x4() @ Matrix.Translation(-pivot)
        pb.matrix = m4 @ pb.matrix
        bpy.context.view_layer.update()

    # Raw palms already face down (-Z) and thumbs point forward (-Y);
    # distribute clean clavicle + upperarm drop to avoid boxy cardigan shoulders
    rotate_chain('L_Clavicle', Matrix.Rotation(math.radians(10), 3, 'Y'))
    rotate_chain('L_Upperarm', Matrix.Rotation(math.radians(44), 3, 'Y') @ Matrix.Rotation(math.radians(-4), 3, 'Z'))
    rotate_chain('L_Forearm', Matrix.Rotation(math.radians(4), 3, 'Y') @ Matrix.Rotation(math.radians(-8), 3, 'Z'))
    rotate_chain('L_Hand', Matrix.Rotation(math.radians(4), 3, 'Y') @ Matrix.Rotation(math.radians(-6), 3, 'X'))

    rotate_chain('R_Clavicle', Matrix.Rotation(math.radians(-10), 3, 'Y'))
    rotate_chain('R_Upperarm', Matrix.Rotation(math.radians(-44), 3, 'Y') @ Matrix.Rotation(math.radians(4), 3, 'Z'))
    rotate_chain('R_Forearm', Matrix.Rotation(math.radians(-4), 3, 'Y') @ Matrix.Rotation(math.radians(8), 3, 'Z'))
    rotate_chain('R_Hand', Matrix.Rotation(math.radians(-4), 3, 'Y') @ Matrix.Rotation(math.radians(-6), 3, 'X'))

    bpy.ops.object.mode_set(mode='OBJECT')

    bpy.ops.object.select_all(action='DESELECT')
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_obj
    bpy.ops.object.modifier_apply(modifier='Armature')
    bpy.ops.object.modifier_apply(modifier='ShoulderCorrective')
    vg_rm = mesh_obj.vertex_groups.get('ShoulderSmooth')
    if vg_rm:
        mesh_obj.vertex_groups.remove(vg_rm)
    sync_coincident_positions(mesh_obj, clusters)
    mesh_obj.data.update()

    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode='OBJECT')


def smooth_porcelain_skin(mesh_obj, clusters, canon, adj):
    mesh = mesh_obj.data
    targets = []
    for vi in range(len(mesh.vertices)):
        if canon[vi] != vi:
            continue
        co = mesh.vertices[vi].co
        fx = abs(co.x + 0.012)
        in_eyes = (1.045 < co.z < 1.078) and (0.002 < fx < 0.048) and (co.y < -0.025)
        in_nose = (1.015 < co.z < 1.055) and (fx < 0.018) and (co.y < -0.045)
        in_mouth = (0.985 < co.z < 1.022) and (fx < 0.028) and (co.y < -0.035)
        in_ears = (fx > 0.048) and (co.z > 0.94)
        if in_eyes or in_nose or in_mouth or in_ears:
            continue

        if 0.91 < co.z < 1.08 and co.y < -0.02 and fx < 0.055:
            targets.append(vi)

    for _ in range(3):
        next_pos = {}
        for vi in targets:
            nbrs = adj[vi]
            if not nbrs:
                continue
            avg = Vector((0.0, 0.0, 0.0))
            for ni in nbrs:
                avg += mesh.vertices[ni].co
            avg /= len(nbrs)
            cur = mesh.vertices[vi].co
            next_pos[vi] = cur * 0.65 + avg * 0.35
        for vi, p in next_pos.items():
            mesh.vertices[vi].co = p

    sync_coincident_positions(mesh_obj, clusters)
    mesh.update()
    print(f'Selective skin micro-smoothing applied to {len(targets)} canonical vertices')


def extract_imported_textures(mesh_obj):
    mat0 = mesh_obj.data.materials[0]
    nt = mat0.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')

    def find_tex_image(sock_name):
        sock = bsdf.inputs.get(sock_name)
        if not sock or not sock.is_linked:
            return None
        node = sock.links[0].from_node
        visited = set()
        stack = [node]
        while stack:
            cur = stack.pop()
            if cur in visited:
                continue
            visited.add(cur)
            if cur.type == 'TEX_IMAGE' and cur.image:
                return cur.image
            for inp in cur.inputs:
                for l in inp.links:
                    stack.append(l.from_node)
        return None

    base_img = find_tex_image('Base Color')
    mr_img = find_tex_image('Roughness') or find_tex_image('Metallic')
    norm_img = find_tex_image('Normal')
    if base_img is None or norm_img is None:
        raise RuntimeError(f'Missing base/normal textures: base={base_img}, norm={norm_img}')
    return base_img, mr_img, norm_img


def classify_polygons(mesh_obj, base_img):
    """Classify into TripoEyes(0), TripoLips(1), TripoSkin(2), TripoHair(3), TripoOutfit(4)."""
    mesh = mesh_obj.data
    w, h = base_img.size
    px = np.array(base_img.pixels[:], dtype=np.float32).reshape((h, w, 4))
    uv_layer = mesh.uv_layers.active.data

    hand_gids = set()
    for gname in ('L_Hand', 'R_Hand'):
        vg = mesh_obj.vertex_groups.get(gname)
        if vg is not None:
            hand_gids.add(vg.index)
    hand_verts = set()
    for v in mesh.vertices:
        for g in v.groups:
            if g.group in hand_gids and g.weight > 0.35:
                hand_verts.add(v.index)

    labels = [4] * len(mesh.polygons)
    counts = [0, 0, 0, 0, 0]

    for p in mesh.polygons:
        c = p.center
        n = p.normal
        u = sum(uv_layer[li].uv[0] for li in p.loop_indices) / len(p.loop_indices)
        v = sum(uv_layer[li].uv[1] for li in p.loop_indices) / len(p.loop_indices)
        ix = min(w - 1, max(0, int(u * w)))
        iy = min(h - 1, max(0, int(v * h)))
        r, g, b = float(px[iy, ix, 0]), float(px[iy, ix, 1]), float(px[iy, ix, 2])
        lum = 0.299 * r + 0.587 * g + 0.114 * b

        slot = 4  # TripoOutfit default

        # 1. Eyes (precise dual ovals excluding dark brows above)
        if n.y < -0.25 and c.y < -0.036 and lum < 0.72:
            dl = ((c.x - 0.012) / 0.0115) ** 2 + ((c.z - 1.060) / 0.0055) ** 2
            dr = ((c.x + 0.037) / 0.0115) ** 2 + ((c.z - 1.060) / 0.0055) ** 2
            if dl <= 1.0 or dr <= 1.0:
                slot = 0

        # 2. Lips
        if slot == 4 and n.y < -0.25 and c.y < -0.048:
            if -0.032 <= c.x <= 0.008 and 0.996 <= c.z <= 1.016 and (r - g) > 0.16 and r < 0.76 and g < 0.54:
                slot = 1

        # 3. Silver-ash Hair (cool neutral grey above collar; excludes eyebrows on front forehead)
        is_brow = (c.z < 1.080 and c.y < -0.035 and r < 0.22)
        if slot == 4 and not is_brow and abs(r - b) < 0.095:
            if c.z > 0.995 or (c.z > 0.955 and c.y > 0.005):
                slot = 3

        # 4. Warm Skin (head/neck z>0.910 or hands)
        if slot == 4:
            is_skin_tone = (r > 0.45 and (r - b) > 0.12 and r > g >= b)
            in_head_neck = (c.z > 0.910)
            in_hands = any(vi in hand_verts for vi in p.vertices)
            if is_skin_tone and (in_head_neck or in_hands):
                slot = 2

        labels[p.index] = slot
        counts[slot] += 1

    print('Polygon semantic classification:', {
        'TripoEyes': counts[0],
        'TripoLips': counts[1],
        'TripoSkin': counts[2],
        'TripoHair': counts[3],
        'TripoOutfit': counts[4],
    })
    return labels


def compute_bvh_ao_and_bake_maps(mesh_obj, canon, adj, labels, base_img, mr_img, norm_img):
    mesh = mesh_obj.data
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(mesh_obj, depsgraph)

    n_rays = 32
    golden = math.pi * (3.0 - math.sqrt(5.0))
    local_dirs = []
    for k in range(n_rays):
        cz = 0.14 + 0.86 * (k + 0.5) / n_rays
        sz = math.sqrt(max(0.0, 1.0 - cz * cz))
        phi = golden * k
        local_dirs.append((sz * math.cos(phi), sz * math.sin(phi), cz))

    n_verts = len(mesh.vertices)
    ao_canon = {}
    max_dist = 0.18
    for vi in range(n_verts):
        if canon[vi] != vi:
            continue
        v = mesh.vertices[vi]
        n = v.normal.normalized()
        up = Vector((0.0, 0.0, 1.0)) if abs(n.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        t = n.cross(up).normalized()
        b = n.cross(t).normalized()
        origin = v.co + n * 0.0018

        occ = 0.0
        for dx, dy, dz in local_dirs:
            wdir = t * dx + b * dy + n * dz
            loc, _hn, _fidx, dist = bvh.ray_cast(origin, wdir, max_dist)
            if loc is not None and dist < max_dist:
                occ += 1.0 - (dist / max_dist)
        ao_canon[vi] = max(0.0, min(1.0, 1.0 - (occ / n_rays) * 1.25))

    ao_smooth = {}
    for vi, val in ao_canon.items():
        nbrs = adj[vi]
        if nbrs:
            avg = sum(ao_canon[ni] for ni in nbrs) / len(nbrs)
            ao_smooth[vi] = val * 0.55 + avg * 0.45
        else:
            ao_smooth[vi] = val

    ao_vert = np.array([ao_smooth[canon[i]] for i in range(n_verts)], dtype=np.float32)

    W, H = 1024, 1024
    ao_accum = np.zeros((H, W), dtype=np.float32)
    skin_accum = np.zeros((H, W), dtype=np.float32)
    hair_accum = np.zeros((H, W), dtype=np.float32)
    w_accum = np.zeros((H, W), dtype=np.float32)

    uv_layer = mesh.uv_layers.active.data
    for p in mesh.polygons:
        if len(p.loop_indices) != 3:
            continue
        l0, l1, l2 = p.loop_indices
        u0, v0 = uv_layer[l0].uv
        u1, v1 = uv_layer[l1].uv
        u2, v2 = uv_layer[l2].uv

        px0, py0 = u0 * W - 0.5, v0 * H - 0.5
        px1, py1 = u1 * W - 0.5, v1 * H - 0.5
        px2, py2 = u2 * W - 0.5, v2 * H - 0.5

        x_min = max(0, int(math.floor(min(px0, px1, px2))))
        x_max = min(W - 1, int(math.ceil(max(px0, px1, px2))))
        y_min = max(0, int(math.floor(min(py0, py1, py2))))
        y_max = min(H - 1, int(math.ceil(max(py0, py1, py2))))
        if x_min > x_max or y_min > y_max:
            continue

        area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0)
        if abs(area) < 1e-5:
            continue
        inv_area = 1.0 / area

        xs = np.arange(x_min, x_max + 1, dtype=np.float32)[None, :]
        ys = np.arange(y_min, y_max + 1, dtype=np.float32)[:, None]

        w0 = ((px1 - xs) * (py2 - ys) - (px2 - xs) * (py1 - ys)) * inv_area
        w1 = ((px2 - xs) * (py0 - ys) - (px0 - xs) * (py2 - ys)) * inv_area
        w2 = 1.0 - w0 - w1

        mask = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if not np.any(mask):
            continue

        vi0, vi1, vi2 = p.vertices[0], p.vertices[1], p.vertices[2]
        ao_vals = np.clip(w0 * ao_vert[vi0] + w1 * ao_vert[vi1] + w2 * ao_vert[vi2], 0.0, 1.0)
        lbl = labels[p.index]
        is_skin = 1.0 if lbl in (0, 1, 2) else 0.0
        is_hair = 1.0 if lbl == 3 else 0.0

        ao_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += ao_vals[mask]
        skin_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += is_skin
        hair_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += is_hair
        w_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += 1.0

    valid = w_accum > 0
    ao_map = np.ones((H, W), dtype=np.float32)
    skin_map = np.zeros((H, W), dtype=np.float32)
    hair_map = np.zeros((H, W), dtype=np.float32)
    ao_map[valid] = ao_accum[valid] / w_accum[valid]
    skin_map[valid] = skin_accum[valid] / w_accum[valid]
    hair_map[valid] = hair_accum[valid] / w_accum[valid]

    filled = valid.copy()
    for _ in range(6):
        border = (~filled)
        if not np.any(border):
            break
        acc = np.zeros((H, W), dtype=np.float32)
        sk = np.zeros((H, W), dtype=np.float32)
        hr = np.zeros((H, W), dtype=np.float32)
        cnt = np.zeros((H, W), dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            y_src = slice(max(0, -dy), H - max(0, dy))
            y_dst = slice(max(0, dy), H - max(0, -dy))
            x_src = slice(max(0, -dx), W - max(0, dx))
            x_dst = slice(max(0, dx), W - max(0, -dx))
            f_nb = filled[y_src, x_src]
            acc[y_dst, x_dst] += np.where(f_nb, ao_map[y_src, x_src], 0.0)
            sk[y_dst, x_dst] += np.where(f_nb, skin_map[y_src, x_src], 0.0)
            hr[y_dst, x_dst] += np.where(f_nb, hair_map[y_src, x_src], 0.0)
            cnt[y_dst, x_dst] += f_nb.astype(np.float32)
        upd = border & (cnt > 0)
        ao_map[upd] = acc[upd] / cnt[upd]
        skin_map[upd] = sk[upd] / cnt[upd]
        hair_map[upd] = hr[upd] / cnt[upd]
        filled[upd] = True

    if mr_img is not None:
        mw, mh = mr_img.size
        rm_px = np.array(mr_img.pixels[:], dtype=np.float32).reshape((mh, mw, 4))
        rm_g = rm_px[:, :, 1] if (mh, mw) == (H, W) else np.full((H, W), 0.72, dtype=np.float32)
    else:
        rm_g = np.full((H, W), 0.72, dtype=np.float32)

    # Calibrated semantic matte roughness + lossless PNG ORM (zero JPEG metallic bleed)
    outfit_w = np.clip(1.0 - skin_map - hair_map, 0.0, 1.0)
    r_skin = np.clip(0.66 + 0.14 * rm_g, 0.66, 0.80)
    r_hair = np.clip(0.60 + 0.14 * rm_g, 0.60, 0.74)
    r_outfit = np.clip(0.90 + 0.09 * rm_g, 0.90, 0.99)

    orm_px = np.ones((H, W, 4), dtype=np.float32)
    orm_px[:, :, 0] = ao_map
    orm_px[:, :, 1] = skin_map * r_skin + hair_map * r_hair + outfit_w * r_outfit
    orm_px[:, :, 2] = 0.0

    orm_bl = bpy.data.images.new('chao_real_orm_img', width=W, height=H, alpha=False)
    orm_bl.colorspace_settings.name = 'Non-Color'
    orm_bl.pixels.foreach_set(orm_px.ravel())
    orm_bl.filepath_raw = ORM_OUT
    orm_bl.file_format = 'PNG'
    bpy.context.scene.render.image_settings.file_format = 'PNG'
    orm_bl.save()

    bw, bh = base_img.size
    base_px = np.array(base_img.pixels[:], dtype=np.float32).reshape((bh, bw, 4))
    ao_2k = np.repeat(np.repeat(ao_map, max(1, bh // H), axis=0), max(1, bw // W), axis=1)[:bh, :bw]
    sk_2k = np.repeat(np.repeat(skin_map, max(1, bh // H), axis=0), max(1, bw // W), axis=1)[:bh, :bw]

    rgb = base_px[:, :, :3].copy()
    max_c = rgb.max(axis=2)
    min_c = rgb.min(axis=2)
    is_white = (min_c > 0.82) & ((max_c - min_c) < 0.08)
    rgb[is_white] *= 0.93

    garment_ao = (0.80 + 0.20 * ao_2k)[:, :, None]
    skin_ao = np.stack([
        0.95 + 0.05 * ao_2k,
        0.92 + 0.08 * ao_2k,
        0.90 + 0.10 * ao_2k,
    ], axis=2)
    factor = sk_2k[:, :, None] * skin_ao + (1.0 - sk_2k[:, :, None]) * garment_ao
    base_px[:, :, :3] = np.clip(rgb * factor, 0.0, 1.0)

    alb_bl = bpy.data.images.new('chao_real_albedo_img', width=bw, height=bh, alpha=False)
    alb_bl.colorspace_settings.name = 'sRGB'
    alb_bl.pixels.foreach_set(base_px.ravel())
    alb_bl.filepath_raw = ALBEDO_OUT
    alb_bl.file_format = 'JPEG'
    alb_bl.save()

    nw, nh = norm_img.size
    nrm_px = np.array(norm_img.pixels[:], dtype=np.float32).reshape((nh, nw, 4))
    nrm_bl = bpy.data.images.new('chao_real_norm_img', width=nw, height=nh, alpha=False)
    nrm_bl.colorspace_settings.name = 'Non-Color'
    nrm_bl.pixels.foreach_set(nrm_px.ravel())
    nrm_bl.filepath_raw = NORM_OUT
    nrm_bl.file_format = 'PNG'
    bpy.context.scene.render.image_settings.file_format = 'PNG'
    nrm_bl.save()

    alb_loaded = bpy.data.images.load(ALBEDO_OUT)
    alb_loaded.colorspace_settings.name = 'sRGB'
    orm_loaded = bpy.data.images.load(ORM_OUT)
    orm_loaded.colorspace_settings.name = 'Non-Color'
    nrm_loaded = bpy.data.images.load(NORM_OUT)
    nrm_loaded.colorspace_settings.name = 'Non-Color'

    print(f'Baked BVHTree raytraced AO (avg={ao_map.mean():.3f}) & semantic ORM maps')
    return alb_loaded, orm_loaded, nrm_loaded


def build_semantic_materials(mesh_obj, labels, alb_img, orm_img, nrm_img):
    gltf_ng = bpy.data.node_groups.get('glTF Material Output')
    if gltf_ng is None:
        gltf_ng = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        gltf_ng.interface.new_socket(name='Occlusion', in_out='INPUT', socket_type='NodeSocketColor')

    specs = [
        ('TripoEyes',   {'rough': 0.12, 'coat': 0.85, 'coat_r': 0.05, 'sheen': 0.0,  'sheen_t': (1.0, 1.0, 1.0)}),
        ('TripoLips',   {'rough': 0.54, 'coat': 0.12, 'coat_r': 0.38, 'sheen': 0.0,  'sheen_t': (1.0, 1.0, 1.0)}),
        ('TripoSkin',   {'rough': 0.72, 'coat': 0.0,  'coat_r': 0.50, 'sheen': 0.16, 'sheen_t': (1.0, 0.81, 0.76)}),
        ('TripoHair',   {'rough': 0.66, 'coat': 0.0,  'coat_r': 0.50, 'sheen': 0.26, 'sheen_t': (0.89, 0.91, 0.96)}),
        ('TripoOutfit', {'rough': 0.94, 'coat': 0.0,  'coat_r': 0.50, 'sheen': 0.08, 'sheen_t': (0.61, 0.60, 0.58)}),
    ]

    mesh_obj.data.materials.clear()
    for name, cfg in specs:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        mat.use_backface_culling = False
        nt = mat.node_tree
        nodes = nt.nodes
        links = nt.links
        nodes.clear()

        out = nodes.new('ShaderNodeOutputMaterial')
        bsdf = nodes.new('ShaderNodeBsdfPrincipled')
        bsdf.inputs['Metallic'].default_value = 0.0
        bsdf.inputs['Roughness'].default_value = cfg['rough']
        if 'Coat Weight' in bsdf.inputs:
            bsdf.inputs['Coat Weight'].default_value = cfg['coat']
            bsdf.inputs['Coat Roughness'].default_value = cfg['coat_r']
        if 'Sheen Weight' in bsdf.inputs:
            bsdf.inputs['Sheen Weight'].default_value = cfg['sheen']
            bsdf.inputs['Sheen Tint'].default_value = (*cfg['sheen_t'], 1.0)
        links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

        tex_alb = nodes.new('ShaderNodeTexImage')
        tex_alb.image = alb_img
        links.new(tex_alb.outputs['Color'], bsdf.inputs['Base Color'])

        tex_orm = nodes.new('ShaderNodeTexImage')
        tex_orm.image = orm_img
        sep = nodes.new('ShaderNodeSeparateColor')
        links.new(tex_orm.outputs['Color'], sep.inputs['Color'])
        if name not in ('TripoEyes', 'TripoLips'):
            links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])

        tex_nrm = nodes.new('ShaderNodeTexImage')
        tex_nrm.image = nrm_img
        nrm_map = nodes.new('ShaderNodeNormalMap')
        nrm_map.inputs['Strength'].default_value = 0.25 if name == 'TripoEyes' else (0.35 if name == 'TripoSkin' else 0.85)
        links.new(tex_nrm.outputs['Color'], nrm_map.inputs['Color'])
        links.new(nrm_map.outputs['Normal'], bsdf.inputs['Normal'])

        gltf_out = nodes.new('ShaderNodeGroup')
        gltf_out.node_tree = gltf_ng
        links.new(sep.outputs['Red'], gltf_out.inputs['Occlusion'])

        mesh_obj.data.materials.append(mat)

    for p in mesh_obj.data.polygons:
        p.material_index = labels[p.index]
    mesh_obj.data.update()


def add_hand_tip_helpers(arm_obj, mesh_obj):
    tips = {}
    for hand_name, tip_name in (('L_Hand', 'L_HandTip'), ('R_Hand', 'R_HandTip')):
        vg = mesh_obj.vertex_groups.get(hand_name)
        if vg is None:
            raise RuntimeError(f'Missing vertex group {hand_name}')
        gid = vg.index
        acc = Vector((0.0, 0.0, 0.0))
        wsum = 0.0
        for v in mesh_obj.data.vertices:
            for g in v.groups:
                if g.group == gid and g.weight > 0.55:
                    acc += v.co * g.weight
                    wsum += g.weight
        centroid = (acc / wsum) if wsum > 0 else arm_obj.data.bones[hand_name].tail_local.copy()
        wrist_head = arm_obj.data.bones[hand_name].head_local.copy()
        hand_dir = centroid - wrist_head
        if hand_dir.length < 1e-4:
            hand_dir = Vector((0.0, -0.05, -0.05))
        hand_dir.normalize()
        knuckle = centroid + hand_dir * 0.015
        tips[tip_name] = (hand_name, knuckle, knuckle + hand_dir * 0.03)

    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')

    for tip_name, (parent_name, head, tail) in tips.items():
        eb = arm_obj.data.edit_bones.new(tip_name)
        eb.parent = arm_obj.data.edit_bones[parent_name]
        eb.head = head
        eb.tail = tail
        eb.roll = 0.0
        eb.use_deform = False

    bpy.ops.object.mode_set(mode='OBJECT')
    mod = mesh_obj.modifiers.new('Armature', 'ARMATURE')
    mod.object = arm_obj
    mod.use_deform_preserve_volume = True


def render_previews():
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 640
    scene.render.resolution_y = 760
    scene.render.film_transparent = False
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.exposure = 0.0

    world = bpy.data.worlds.new('PreviewWorld')
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs['Color'].default_value = (0.86, 0.88, 0.92, 1.0)
        bg.inputs['Strength'].default_value = 0.55
    scene.world = world

    key_data = bpy.data.lights.new('KeySun', type='SUN')
    key_data.energy = 2.6
    key_obj = bpy.data.objects.new('KeySun', key_data)
    bpy.context.collection.objects.link(key_obj)
    key_obj.rotation_euler = (math.radians(48), math.radians(18), math.radians(-24))

    rim_data = bpy.data.lights.new('RimSun', type='SUN')
    rim_data.energy = 1.4
    rim_obj = bpy.data.objects.new('RimSun', rim_data)
    bpy.context.collection.objects.link(rim_obj)
    rim_obj.rotation_euler = (math.radians(-42), math.radians(-10), math.radians(155))

    cam_data = bpy.data.cameras.new('PreviewCam')
    cam_data.lens = 50
    cam_obj = bpy.data.objects.new('PreviewCam', cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_obj.location = (0.0, -2.55, 0.62)
    cam_obj.rotation_euler = (math.radians(90), 0.0, 0.0)
    scene.render.filepath = PREVIEW_FRONT
    bpy.ops.render.render(write_still=True)

    cam_obj.location = (1.30, -2.15, 0.74)
    direction = Vector((0.0, 0.0, 0.56)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = PREVIEW_3Q
    bpy.ops.render.render(write_still=True)

    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    cam_obj.location = (0.0, -0.36, 1.04)
    cam_obj.rotation_euler = (math.radians(90), 0.0, 0.0)
    scene.render.filepath = PREVIEW_FACE
    bpy.ops.render.render(write_still=True)

    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data)
    bpy.data.objects.remove(key_obj, do_unlink=True)
    bpy.data.lights.remove(key_data)
    bpy.data.objects.remove(rim_obj, do_unlink=True)
    bpy.data.lights.remove(rim_data)


def main():
    os.makedirs(ASSETS_DIR, exist_ok=True)
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)

    reset_scene()
    arm_obj, mesh_obj = import_and_normalize()
    clusters = get_coincident_clusters(mesh_obj.data)
    canon, adj = build_canonical_graph(mesh_obj.data, clusters)
    print(f'Tracked {len(clusters)} coincident UV-seam vertex clusters')

    bake_natural_relaxed_apose(arm_obj, mesh_obj, clusters)
    smooth_porcelain_skin(mesh_obj, clusters, canon, adj)

    base_img, mr_img, norm_img = extract_imported_textures(mesh_obj)
    labels = classify_polygons(mesh_obj, base_img)
    alb_img, orm_img, nrm_img = compute_bvh_ao_and_bake_maps(
        mesh_obj, canon, adj, labels, base_img, mr_img, norm_img
    )
    build_semantic_materials(mesh_obj, labels, alb_img, orm_img, nrm_img)
    add_hand_tip_helpers(arm_obj, mesh_obj)

    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f'Saved editable ChaoReal Blender project: {BLEND_OUT}')

    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        use_selection=True,
        export_format='GLB',
        export_yup=True,
        export_skins=True,
        export_def_bones=False,
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_animations=False,
    )
    print(f'Exported refined ChaoReal GLB: {GLB_OUT} ({os.path.getsize(GLB_OUT) / 1048576:.2f} MB)')

    render_previews()
    print('Rendered ChaoReal portrait verification previews')


if __name__ == '__main__':
    main()
