import math
import os
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ASSETS_DIR = os.path.join(ROOT, 'assets')
INPUT_GLB = os.path.join(ASSETS_DIR, 'jingjing_clean_tpose.glb')
FACE_RAW_PNG = os.path.join(ASSETS_DIR, 'face_normal_raw.png')
BLEND_OUT = os.path.join(ASSETS_DIR, 'jingjing_refined.blend')
PREVIEW_FRONT = os.path.join(ASSETS_DIR, 'blender_preview_front.png')
PREVIEW_3Q = os.path.join(ASSETS_DIR, 'blender_preview_3q.png')
GLB_OUT = os.path.join(ROOT, 'web', 'public', 'models', 'jingjing.glb')


def clamp01(v):
    return 0.0 if v < 0.0 else 1.0 if v > 1.0 else v


def ss(edge0, edge1, x):
    if edge1 == edge0:
        return 0.0 if x < edge0 else 1.0
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_clean_mesh():
    bpy.ops.import_scene.gltf(filepath=INPUT_GLB)
    mesh_obj = None
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH' and len(obj.data.vertices) > 1000:
            mesh_obj = obj
        elif obj.type in ('MESH', 'EMPTY', 'ARMATURE'):
            bpy.data.objects.remove(obj, do_unlink=True)

    if mesh_obj is None:
        raise RuntimeError('Failed to locate JingjingMesh after importing clean GLB')

    bpy.context.view_layer.objects.active = mesh_obj
    mesh_obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    mesh_obj.name = 'JingjingMesh'
    mesh_obj.data.name = 'JingjingMeshData'

    # Smooth shading across mesh
    mesh_obj.data.polygons.foreach_set('use_smooth', [True] * len(mesh_obj.data.polygons))
    mesh_obj.data.update()
    return mesh_obj


def bake_unlit_face_and_split_material(mesh_obj):
    scene = bpy.context.scene
    mat0 = mesh_obj.data.materials[0]
    mat0.name = 'JingjingBody'
    nt = mat0.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    out_node = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)

    # Locate Base Color image texture node
    base_tex_node = None
    if bsdf and bsdf.inputs['Base Color'].is_linked:
        src = bsdf.inputs['Base Color'].links[0].from_node
        if src.type == 'TEX_IMAGE':
            base_tex_node = src
    if base_tex_node is None:
        base_tex_node = next((n for n in nt.nodes if n.type == 'TEX_IMAGE'), None)

    if base_tex_node is None or out_node is None:
        raise RuntimeError('Could not find Base Color texture node on imported material')

    # Temporarily wire unlit Emission(strength=1.0) for exact color capture
    orig_surface_links = [(l.from_socket, l.to_socket) for l in out_node.inputs['Surface'].links]
    for l in list(out_node.inputs['Surface'].links):
        nt.links.remove(l)
    emit_node = nt.nodes.new('ShaderNodeEmission')
    emit_node.inputs['Strength'].default_value = 1.0
    nt.links.new(base_tex_node.outputs['Color'], emit_node.inputs['Color'])
    nt.links.new(emit_node.outputs['Emission'], out_node.inputs['Surface'])

    # Ortho camera facing +Y (from -Y looking toward +Y) centered on Jingjing's face
    cam_data = bpy.data.cameras.new('FaceBakeCam')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = 0.40
    cam_data.clip_start = 0.05
    cam_data.clip_end = 5.0
    cam_obj = bpy.data.objects.new('FaceBakeCam', cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_center_z = 0.825
    cam_obj.location = (0.0, -1.2, cam_center_z)
    cam_obj.rotation_euler = (math.pi / 2.0, 0.0, 0.0)

    scene.camera = cam_obj
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    scene.render.filepath = FACE_RAW_PNG
    bpy.ops.render.render(write_still=True)

    # Restore original material tree and remove temp camera
    for l in list(out_node.inputs['Surface'].links):
        nt.links.remove(l)
    nt.nodes.remove(emit_node)
    for f_sock, t_sock in orig_surface_links:
        nt.links.new(f_sock, t_sock)
    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data)

    # Match soft matte chibi skin feel on Body material
    if bsdf:
        spec = bsdf.inputs.get('Specular IOR Level') or bsdf.inputs.get('Specular')
        if spec:
            spec.default_value = 0.25

    # Create JingjingFace material with orthographic UV mapping on front face inner region
    face_mat = bpy.data.materials.new('JingjingFace')
    face_mat.use_nodes = True
    f_nt = face_mat.node_tree
    f_bsdf = next((n for n in f_nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    f_bsdf.inputs['Roughness'].default_value = 0.85
    f_bsdf.inputs['Metallic'].default_value = 0.0
    f_spec = f_bsdf.inputs.get('Specular IOR Level') or f_bsdf.inputs.get('Specular')
    if f_spec:
        f_spec.default_value = 0.25

    face_img = bpy.data.images.load(FACE_RAW_PNG)
    face_img.colorspace_settings.name = 'sRGB'
    f_tex = f_nt.nodes.new('ShaderNodeTexImage')
    f_tex.image = face_img
    f_tex.extension = 'EXTEND'
    f_nt.links.new(f_tex.outputs['Color'], f_bsdf.inputs['Base Color'])

    mesh_obj.data.materials.append(face_mat)
    face_slot_idx = len(mesh_obj.data.materials) - 1

    # Assign inner front face polygons to JingjingFace & project orthographic UV (including outer eyelash wings)
    mesh = mesh_obj.data
    uv_layer = mesh.uv_layers.active.data
    half = 0.20
    face_poly_count = 0
    for poly in mesh.polygons:
        c = poly.center
        n = poly.normal
        # Capture entire front face & far outer eyelash corners (staying inside hairline)
        in_eye_band = (0.74 < c.z < 0.895) and (abs(c.x) < 0.196) and (c.y < -0.135) and (n.y < -0.15)
        in_face_core = (c.y < -0.145) and (n.y < -0.22) and (0.690 < c.z < 0.965) and (abs(c.x) < 0.185)
        if in_eye_band or in_face_core:
            poly.material_index = face_slot_idx
            face_poly_count += 1
            for loop_idx in poly.loop_indices:
                v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
                u = clamp01((v.x - (-half)) / (2.0 * half))
                vc = clamp01((v.z - (cam_center_z - half)) / (2.0 * half))
                uv_layer[loop_idx].uv = (u, vc)

    mesh.update()
    print(f'Assigned JingjingFace to {face_poly_count} polygons; baked {FACE_RAW_PNG}')


def probe_arm_bounds(mesh):
    xs, ys, zs = [], [], []
    for v in mesh.vertices:
        co = v.co
        if abs(co.x) > 0.34 and co.y < 0.06 and 0.43 < co.z < 0.61:
            xs.append(co.x)
            ys.append(co.y)
            zs.append(co.z)
    if not zs:
        return 0.517, -0.034, 0.452, 0.598, 0.072
    arm_center_z = sum(zs) / len(zs)
    arm_center_y = sum(ys) / len(ys)
    arm_min_z = min(zs)
    arm_max_z = max(zs)
    arm_back_y = min(0.036, max(ys) + 0.005)  # +Y is rear in Blender; keep wavy hair behind sleeves strictly excluded!
    print('Probed Blender arm bounds:', {
        'samples': len(zs),
        'centerZ': round(arm_center_z, 4),
        'centerY': round(arm_center_y, 4),
        'zRange': [round(arm_min_z, 4), round(arm_max_z, 4)],
        'armBackY': round(arm_back_y, 4),
    })
    return arm_center_z, arm_center_y, arm_min_z, arm_max_z, arm_back_y


def create_armature_from_specs(name, specs):
    arm_data = bpy.data.armatures.new(name + 'Data')
    arm_obj = bpy.data.objects.new(name, arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')

    edit_bones = {}
    for bname, parent_name, head, tail in specs:
        eb = arm_data.edit_bones.new(bname)
        eb.head = Vector(head)
        eb.tail = Vector(tail)
        eb.roll = 0.0
        if parent_name:
            eb.parent = edit_bones[parent_name]
        edit_bones[bname] = eb

    bpy.ops.object.mode_set(mode='OBJECT')
    return arm_obj


def get_coincident_clusters(mesh):
    buckets = {}
    for v in mesh.vertices:
        key = (round(v.co.x, 5), round(v.co.y, 5), round(v.co.z, 5))
        buckets.setdefault(key, []).append(v.index)
    return [idxs for idxs in buckets.values() if len(idxs) > 1]


def sync_coincident_weights(mesh_obj, clusters):
    vgs = list(mesh_obj.vertex_groups)
    for idxs in clusters:
        # Average weights across coincident seam vertices, then apply identically to all
        acc = {}
        for vi in idxs:
            v = mesh_obj.data.vertices[vi]
            for g in v.groups:
                acc[g.group] = acc.get(g.group, 0.0) + g.weight
        total = sum(acc.values())
        if total <= 1e-6:
            continue
        # Keep top 4 normalized
        top = sorted(((gid, w / total) for gid, w in acc.items()), key=lambda x: -x[1])[:4]
        top_sum = sum(w for _, w in top)
        for vg in vgs:
            vg.remove(idxs)
        for gid, w in top:
            vgs[gid].add(idxs, w / top_sum, 'REPLACE')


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


def flatten_eye_sockets(mesh_obj, clusters):
    """Smooth sculpted 3D eye-socket depressions & lash ridges after baking face_normal_raw.png
    so closed/happy anime eyes have zero geometric cracks or shadow rings."""
    mesh = mesh_obj.data
    n_verts = len(mesh.vertices)

    # Map each vertex to its coincident cluster canonical id for watertight Laplacian smoothing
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

    # Select eye socket / lash-ridge vertices (avoiding nose bridge |x|<=0.032 and mouth z<=0.745)
    targets = []
    for vi in range(n_verts):
        if canon[vi] != vi:
            continue
        co = mesh.vertices[vi].co
        if 0.745 < co.z < 0.895 and co.y < -0.145 and 0.032 < abs(co.x) < 0.195:
            targets.append(vi)

    for _ in range(14):
        new_pos = {}
        for vi in targets:
            nbrs = adj[vi]
            if not nbrs:
                continue
            avg = Vector((0.0, 0.0, 0.0))
            for ni in nbrs:
                avg += mesh.vertices[ni].co
            avg /= len(nbrs)
            cur = mesh.vertices[vi].co
            # Lock X and Z so orthographic face UVs stay 100% undistorted (no V-kink on closed eyes);
            # smooth only depth Y to flatten sunken eye sockets & protruding lash ridges
            new_pos[vi] = Vector((
                cur.x,
                cur.y * 0.32 + avg.y * 0.68,
                cur.z,
            ))
        for vi, p in new_pos.items():
            mesh.vertices[vi].co = p

    sync_coincident_positions(mesh_obj, clusters)
    print(f'Flattened sculpted eye-socket relief across {len(targets)} canonical vertices')


def sync_coincident_normals(mesh_obj, clusters):
    mesh = mesh_obj.data
    mesh.update()

    # Preserve crisp loop corner normals on hair/jacket/cape; only blend Genshin ellipsoid normals on front face
    ellip_center = Vector((0.0, 0.04, 0.825))
    rx2, ry2, rz2 = 0.22 * 0.22, 0.26 * 0.26, 0.22 * 0.22
    loop_norms = [Vector(cn.vector) for cn in mesh.corner_normals]
    transferred = 0
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index]
            x, y, z = v.co.x, v.co.y, v.co.z
            if y < -0.12 and 0.67 < z < 0.98 and abs(x) < 0.205:
                b = (1.0 - ss(-0.17, -0.12, y)) * ss(0.67, 0.72, z) * (1.0 - ss(0.93, 0.98, z)) * (1.0 - ss(0.16, 0.205, abs(x)))
                if b > 0.001:
                    n_ellip = Vector(((x - ellip_center.x) / rx2, (y - ellip_center.y) / ry2, (z - ellip_center.z) / rz2))
                    if n_ellip.length > 1e-6:
                        n_ellip.normalize()
                        loop_norms[li] = (loop_norms[li] * (1.0 - b) + n_ellip * b).normalized()
                        transferred += 1

    mesh.normals_split_custom_set([tuple(n) for n in loop_norms])
    mesh.update()
    print(f'Applied ellipsoid face loop normals ({transferred} face loops blended, hair normals preserved)')


def detect_brown_hair_mask(mesh_obj):
    n_verts = len(mesh_obj.data.vertices)
    mask = [False] * n_verts
    uv_layer = mesh_obj.data.uv_layers.active
    if not uv_layer or not mesh_obj.data.materials:
        return mask

    img = None
    body_mat = next((m for m in mesh_obj.data.materials if m and m.name == 'JingjingBody'), mesh_obj.data.materials[0])
    if body_mat and body_mat.use_nodes and body_mat.node_tree:
        tex_node = next((n for n in body_mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image), None)
        if tex_node:
            img = tex_node.image
    if img is None:
        return mask

    w, h = img.size
    if w <= 0 or h <= 0:
        return mask
    pixels = np.array(img.pixels[:], dtype=np.float32).reshape((h, w, 4))

    vert_uv = {}
    uv_data = uv_layer.data
    for poly in mesh_obj.data.polygons:
        if poly.material_index != 0 and body_mat == mesh_obj.data.materials[0]:
            pass
        for li in poly.loop_indices:
            vi = mesh_obj.data.loops[li].vertex_index
            if vi not in vert_uv:
                uv = uv_data[li].uv
                vert_uv[vi] = (uv.x, uv.y)

    for v in mesh_obj.data.vertices:
        if v.co.z <= 0.36:
            continue
        uv = vert_uv.get(v.index)
        if uv is None:
            continue
        px = min(w - 1, max(0, int((uv[0] % 1.0) * w)))
        py = min(h - 1, max(0, int((uv[1] % 1.0) * h)))
        r, g, b = float(pixels[py, px, 0]), float(pixels[py, px, 1]), float(pixels[py, px, 2])
        is_brown = (
            0.10 < r < 0.70
            and 0.05 < g < 0.48
            and 0.02 < b < 0.36
            and (r - g) > 0.03
            and (g - b) > 0.015
            and not (r > 0.55 and g < 0.26)
        )
        if is_brown:
            mask[v.index] = True

    return mask


def assign_vertex_groups(mesh_obj, clusters, arm_z, arm_y, arm_min_z, arm_max_z, arm_back_y):
    mesh_obj.vertex_groups.clear()
    bone_names = [
        'Root', 'Pelvis', 'Spine', 'Chest', 'Neck', 'Head',
        'ShoulderL', 'UpperArmL', 'ForearmL', 'HandL', 'FingersL',
        'ShoulderR', 'UpperArmR', 'ForearmR', 'HandR', 'FingersR',
        'CapeC', 'CapeL', 'CapeR', 'HairL', 'HairR', 'LegL', 'LegR',
        'ArmpitSmooth',
    ]
    vgs = {name: mesh_obj.vertex_groups.new(name=name) for name in bone_names}
    is_brown_hair = detect_brown_hair_mask(mesh_obj)

    # Keep entire head & chin (z >= 0.63) 100% rigid on Head so turning never creases the jaw
    head_start = 0.56
    head_full = 0.63

    for v in mesh_obj.data.vertices:
        x, y, z = v.co.x, v.co.y, v.co.z
        ax = abs(x)
        weights = {}

        if is_brown_hair[v.index] and z < head_full:
            hair_follow = ss(0.36, 0.54, z)
            if x >= 0.02:
                weights['HairL'] = max(0.15, hair_follow * 0.45 * ss(0.02, 0.10, x))
            elif x <= -0.02:
                weights['HairR'] = max(0.15, hair_follow * 0.45 * ss(-0.02, -0.10, x))
            weights['Head'] = 0.35 + ss(head_start, head_full, z) * 0.55
            weights['Chest'] = 0.22 + ss(0.46, 0.57, z) * 0.25
        else:
            # Strict rear protection: in Blender +Y is back! Tighter barrier near shoulder collar
            collar_back_y = 0.028 if ax < 0.23 else arm_back_y
            is_rear_lower = (y > collar_back_y) and (z < max(0.58, arm_max_z + 0.02))
            if is_rear_lower:
                # Back wavy hair vs red cape
                is_hair = ss(0.38, 0.56, z)
                cape_w = (1.0 - is_hair) * 0.85 + 0.15 * (1.0 - ss(0.50, 0.60, z))
                if cape_w > 0.01:
                    wL = ss(0.03, 0.16, x)
                    wR = ss(-0.03, -0.16, x)
                    wC = max(0.0, 1.0 - wL - wR)
                    if wC > 0.005: weights['CapeC'] = cape_w * wC
                    if wL > 0.005: weights['CapeL'] = cape_w * wL
                    if wR > 0.005: weights['CapeR'] = cape_w * wR

                hair_follow = ss(0.36, 0.54, z)
                if hair_follow > 0.01:
                    # Split wavy back hair softly to HairL / HairR + Head anchor
                    if x >= 0.02:
                        weights['HairL'] = hair_follow * 0.45 * ss(0.02, 0.10, x)
                    elif x <= -0.02:
                        weights['HairR'] = hair_follow * 0.45 * ss(-0.02, -0.10, x)
                    weights['Head'] = hair_follow * 0.35

                weights['Chest'] = 0.22 + ss(0.46, 0.57, z) * 0.35
            else:
                # 1. Arm chain (front slab, outside torso, strictly below red shoulder collar & in front of wavy hair)
                arm_mask = 0.0
                collar_top = arm_max_z - 0.025 if ax < 0.21 else arm_max_z + 0.025
                if y <= collar_back_y and ax > 0.135:
                    z_env = ss(arm_min_z + 0.002, arm_min_z + 0.030, z) * (1.0 - ss(collar_top - 0.02, collar_top + 0.015, z))
                    y_env = 1.0 - ss(collar_back_y - 0.022, collar_back_y, y)
                    arm_mask = ss(0.135, 0.205, ax) * z_env * y_env

                if arm_mask > 0.001:
                    sfx = 'L' if x >= 0 else 'R'
                    # Cuff ends at ax=0.365, thumb sits at z>0.548; keep fingers strictly past knuckles
                    w_fing = ss(0.392, 0.406, ax) * (1.0 - ss(0.545, 0.558, z))
                    w_hand = ss(0.356, 0.372, ax) * (1.0 - w_fing)
                    w_fore = ss(0.262, 0.294, ax) * (1.0 - w_hand - w_fing)
                    w_upper = ss(0.165, 0.205, ax) * (1.0 - w_fore - w_hand - w_fing)
                    w_shldr = max(0.0, 1.0 - w_upper - w_fore - w_hand - w_fing)

                    if w_shldr > 0.001: weights['Shoulder' + sfx] = arm_mask * w_shldr
                    if w_upper > 0.001: weights['UpperArm' + sfx] = arm_mask * w_upper
                    if w_fore > 0.001:  weights['Forearm' + sfx] = arm_mask * w_fore
                    if w_hand > 0.001:  weights['Hand' + sfx] = arm_mask * w_hand
                    if w_fing > 0.001:  weights['Fingers' + sfx] = arm_mask * w_fing

                    if 0.115 < ax < 0.265:
                        vgs['ArmpitSmooth'].add([v.index], 1.0, 'REPLACE')

                rem = max(0.0, 1.0 - arm_mask)
                if rem > 0.001:
                    head_mask = ss(head_start, head_full, z)
                    neck_bell = math.exp(-((z - 0.565) / 0.045) ** 2) * 0.45
                    head_neck = min(1.0, head_mask + neck_bell * (1.0 - head_mask))
                    if head_mask > 0.001:
                        weights['Head'] = rem * head_mask
                    if head_neck - head_mask > 0.001:
                        weights['Neck'] = rem * (head_neck - head_mask)

                    body_rem = rem * (1.0 - head_neck)
                    if body_rem > 0.001:
                        leg_mask = (1.0 - ss(0.19, 0.265, z)) if y < 0.08 else 0.0
                        if leg_mask > 0.001:
                            lf = ss(-0.025, 0.025, x)
                            if lf > 0.001: weights['LegL'] = body_rem * leg_mask * lf
                            if 1.0 - lf > 0.001: weights['LegR'] = body_rem * leg_mask * (1.0 - lf)

                        torso_rem = body_rem * (1.0 - leg_mask)
                        if torso_rem > 0.001:
                            chest_b = ss(0.36, 0.46, z)
                            spine_b = ss(0.25, 0.34, z) * (1.0 - chest_b)
                            pelvis_b = max(0.0, 1.0 - chest_b - spine_b)
                            if chest_b > 0.001: weights['Chest'] = torso_rem * chest_b
                            if spine_b > 0.001: weights['Spine'] = torso_rem * spine_b
                            if pelvis_b > 0.001: weights['Pelvis'] = torso_rem * pelvis_b

        total = sum(weights.values())
        if total <= 1e-6:
            vgs['Spine'].add([v.index], 1.0, 'REPLACE')
        else:
            for gname, w in weights.items():
                vgs[gname].add([v.index], w / total, 'REPLACE')

    # Smooth weights in Blender (preserve ArmpitSmooth mask, keep cuff/finger separation crisp)
    bpy.context.view_layer.objects.active = mesh_obj
    bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
    for bname in ['ShoulderL', 'UpperArmL', 'ForearmL',
                  'ShoulderR', 'UpperArmR', 'ForearmR',
                  'Chest', 'Neck', 'CapeC', 'CapeL', 'CapeR']:
        mesh_obj.vertex_groups.active = vgs[bname]
        bpy.ops.object.vertex_group_smooth(group_select_mode='ACTIVE', factor=0.45, repeat=4)
    for bname in ['HandL', 'FingersL', 'HandR', 'FingersR']:
        mesh_obj.vertex_groups.active = vgs[bname]
        bpy.ops.object.vertex_group_smooth(group_select_mode='ACTIVE', factor=0.25, repeat=2)
    bpy.ops.object.mode_set(mode='OBJECT')

    # Strict post-smooth guard: ensure zero brown hair vertices retain arm/shoulder weights
    hair_indices = [vi for vi, flag in enumerate(is_brown_hair) if flag]
    arm_vg_names = [
        'ShoulderL', 'UpperArmL', 'ForearmL', 'HandL', 'FingersL',
        'ShoulderR', 'UpperArmR', 'ForearmR', 'HandR', 'FingersR',
    ]
    if hair_indices:
        for bname in arm_vg_names:
            vgs[bname].remove(hair_indices)
        for vi in hair_indices:
            v = mesh_obj.data.vertices[vi]
            if v.co.z >= head_full:
                vgs['Head'].add([vi], 1.0, 'REPLACE')
            else:
                hair_follow = ss(0.36, 0.54, v.co.z)
                if v.co.x >= 0.02:
                    vgs['HairL'].add([vi], max(0.15, hair_follow * 0.45 * ss(0.02, 0.10, v.co.x)), 'REPLACE')
                elif v.co.x <= -0.02:
                    vgs['HairR'].add([vi], max(0.15, hair_follow * 0.45 * ss(-0.02, -0.10, v.co.x)), 'REPLACE')
                vgs['Head'].add([vi], 0.35 + ss(head_start, head_full, v.co.z) * 0.55, 'REPLACE')
                vgs['Chest'].add([vi], 0.22 + ss(0.46, 0.57, v.co.z) * 0.25, 'REPLACE')
    print(f'Protected {len(hair_indices)} brown hair vertices from arm/shoulder weights')

    # Clean normalize deform groups (exclude helper ArmpitSmooth from limit/normalize)
    mesh_obj.vertex_groups.remove(vgs['ArmpitSmooth'])
    bpy.ops.object.vertex_group_limit_total(limit=4)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    sync_coincident_weights(mesh_obj, clusters)

    # Re-create ArmpitSmooth purely for CorrectiveSmooth modifier (underarm crease only, below top shoulder collar)
    ap_vg = mesh_obj.vertex_groups.new(name='ArmpitSmooth')
    for v in mesh_obj.data.vertices:
        ax = abs(v.co.x)
        if 0.175 < ax < 0.285 and v.co.y <= arm_back_y and 0.38 < v.co.z < 0.505:
            ap_vg.add([v.index], 1.0, 'REPLACE')


def pose_armature_natural_relax(arm_obj):
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')

    def rotate_chain(bone_name, rot_mat3):
        pb = arm_obj.pose.bones[bone_name]
        pivot = pb.head.copy()
        m4 = Matrix.Translation(pivot) @ rot_mat3.to_4x4() @ Matrix.Translation(-pivot)
        pb.matrix = m4 @ pb.matrix
        bpy.context.view_layer.update()

    def twist_bone_axial(bone_name, angle_rad):
        pb = arm_obj.pose.bones[bone_name]
        axis = (pb.tail - pb.head).normalized()
        rotate_chain(bone_name, Matrix.Rotation(angle_rad, 3, axis))

    # Raw T-pose palms face -Y (front) and thumbs point +Z (up).
    # Rotate +X axis (+angle around bone axis on Left, -angle around bone axis on Right) to pronate palms DOWN (-Z) and thumbs FORWARD (-Y).
    # Facing -Y: -Z swings forward on Left (+X), +Z swings forward on Right (-X).
    palm_L = Vector((0.0, -1.0, 0.0))
    palm_R = Vector((0.0, -1.0, 0.0))

    # Left side (+X)
    rotate_chain('ShoulderL', Matrix.Rotation(math.radians(14), 3, 'Y') @ Matrix.Rotation(math.radians(-4), 3, 'Z'))
    m_ua_L = Matrix.Rotation(math.radians(42), 3, 'Y') @ Matrix.Rotation(math.radians(-10), 3, 'Z') @ Matrix.Rotation(math.radians(20), 3, 'X')
    rotate_chain('UpperArmL', m_ua_L)
    palm_L = m_ua_L @ palm_L

    twist_bone_axial('ForearmL', math.radians(40))
    m_fa_L = Matrix.Rotation(math.radians(6), 3, 'Y') @ Matrix.Rotation(math.radians(-14), 3, 'Z')
    rotate_chain('ForearmL', m_fa_L)
    ax_fa_L = (arm_obj.pose.bones['ForearmL'].tail - arm_obj.pose.bones['ForearmL'].head).normalized()
    palm_L = (m_fa_L @ Matrix.Rotation(math.radians(40), 3, ax_fa_L) @ palm_L).normalized()

    ax_h_L = (arm_obj.pose.bones['HandL'].tail - arm_obj.pose.bones['HandL'].head).normalized()
    m_h_L = Matrix.Rotation(math.radians(4), 3, 'Y') @ Matrix.Rotation(math.radians(25), 3, ax_h_L)
    rotate_chain('HandL', m_h_L)
    palm_L = (m_h_L @ palm_L).normalized()

    pb_f_L = arm_obj.pose.bones['FingersL']
    d_f_L = (pb_f_L.tail - pb_f_L.head).normalized()
    curl_axis_L = d_f_L.cross(palm_L).normalized()
    rotate_chain('FingersL', Matrix.Rotation(math.radians(18), 3, curl_axis_L))

    # Right side (-X): negative axial angle around -X-pointing bone axis equals +X pronation (palm DOWN, thumb FORWARD)
    rotate_chain('ShoulderR', Matrix.Rotation(math.radians(-14), 3, 'Y') @ Matrix.Rotation(math.radians(4), 3, 'Z'))
    m_ua_R = Matrix.Rotation(math.radians(-42), 3, 'Y') @ Matrix.Rotation(math.radians(10), 3, 'Z') @ Matrix.Rotation(math.radians(20), 3, 'X')
    rotate_chain('UpperArmR', m_ua_R)
    palm_R = m_ua_R @ palm_R

    twist_bone_axial('ForearmR', math.radians(-40))
    m_fa_R = Matrix.Rotation(math.radians(-6), 3, 'Y') @ Matrix.Rotation(math.radians(14), 3, 'Z')
    rotate_chain('ForearmR', m_fa_R)
    ax_fa_R = (arm_obj.pose.bones['ForearmR'].tail - arm_obj.pose.bones['ForearmR'].head).normalized()
    palm_R = (m_fa_R @ Matrix.Rotation(math.radians(-40), 3, ax_fa_R) @ palm_R).normalized()

    ax_h_R = (arm_obj.pose.bones['HandR'].tail - arm_obj.pose.bones['HandR'].head).normalized()
    m_h_R = Matrix.Rotation(math.radians(-4), 3, 'Y') @ Matrix.Rotation(math.radians(-25), 3, ax_h_R)
    rotate_chain('HandR', m_h_R)
    palm_R = (m_h_R @ palm_R).normalized()

    pb_f_R = arm_obj.pose.bones['FingersR']
    d_f_R = (pb_f_R.tail - pb_f_R.head).normalized()
    curl_axis_R = d_f_R.cross(palm_R).normalized()
    rotate_chain('FingersR', Matrix.Rotation(math.radians(18), 3, curl_axis_R))

    # Snapshot posed bone heads & tails in world coordinates
    posed_coords = {}
    for pb in arm_obj.pose.bones:
        parent_name = pb.parent.name if pb.parent else None
        posed_coords[pb.name] = (parent_name, tuple(pb.head), tuple(pb.tail))

    bpy.ops.object.mode_set(mode='OBJECT')
    return posed_coords


def render_previews(mesh_obj):
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 640
    scene.render.resolution_y = 760
    scene.render.film_transparent = False
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.exposure = 0.25

    world = bpy.data.worlds.new('PreviewWorld')
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs['Color'].default_value = (0.95, 0.94, 0.96, 1.0)
        bg.inputs['Strength'].default_value = 0.85
    scene.world = world

    light_data = bpy.data.lights.new('KeySun', type='SUN')
    light_data.energy = 2.6
    light_obj = bpy.data.objects.new('KeySun', light_data)
    bpy.context.collection.objects.link(light_obj)
    light_obj.rotation_euler = (math.radians(48), math.radians(18), math.radians(-22))

    cam_data = bpy.data.cameras.new('PreviewCam')
    cam_data.lens = 45
    cam_obj = bpy.data.objects.new('PreviewCam', cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    # Front view
    cam_obj.location = (0.0, -2.55, 0.60)
    cam_obj.rotation_euler = (math.radians(90), 0.0, 0.0)
    scene.render.filepath = PREVIEW_FRONT
    bpy.ops.render.render(write_still=True)

    # 3/4 view (shows arm drop, finger curl, cape, and side hair)
    cam_obj.location = (1.35, -2.15, 0.72)
    direction = Vector((0.0, 0.0, 0.56)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = PREVIEW_3Q
    bpy.ops.render.render(write_still=True)

    # Hands close-up from front-elevated view to verify thumbs forward/in & palms down
    cam_obj.location = (0.0, -0.85, 0.62)
    direction = Vector((0.0, -0.10, 0.34)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = os.path.join(ASSETS_DIR, 'jj_fixed_hands_closeup.png')
    bpy.ops.render.render(write_still=True)

    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data)
    bpy.data.objects.remove(light_obj, do_unlink=True)
    bpy.data.lights.remove(light_data)


def main():
    os.makedirs(ASSETS_DIR, exist_ok=True)
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)

    reset_scene()
    mesh_obj = import_clean_mesh()
    bake_unlit_face_and_split_material(mesh_obj)

    clusters = get_coincident_clusters(mesh_obj.data)
    print(f'Tracked {len(clusters)} coincident UV-seam vertex clusters for watertight welding')

    flatten_eye_sockets(mesh_obj, clusters)

    arm_z, arm_y, arm_min_z, arm_max_z, arm_back_y = probe_arm_bounds(mesh_obj.data)
    assign_vertex_groups(mesh_obj, clusters, arm_z, arm_y, arm_min_z, arm_max_z, arm_back_y)

    tpose_specs = [
        ('Root', None, (0, 0, 0), (0, 0, 0.12)),
        ('Pelvis', 'Root', (0, 0.01, 0.25), (0, 0.01, 0.34)),
        ('Spine', 'Pelvis', (0, 0.01, 0.34), (0, 0.01, 0.44)),
        ('Chest', 'Spine', (0, 0.01, 0.44), (0, 0.01, 0.56)),
        ('Neck', 'Chest', (0, 0.0, 0.56), (0, -0.01, 0.64)),
        ('Head', 'Neck', (0, -0.01, 0.64), (0, -0.02, 0.96)),
        ('ShoulderL', 'Chest', (0.12, arm_y, arm_z), (0.18, arm_y, arm_z)),
        ('UpperArmL', 'ShoulderL', (0.18, arm_y, arm_z), (0.275, arm_y, arm_z)),
        ('ForearmL', 'UpperArmL', (0.275, arm_y, arm_z), (0.362, arm_y, arm_z)),
        ('HandL', 'ForearmL', (0.362, arm_y, arm_z), (0.398, arm_y, arm_z)),
        ('FingersL', 'HandL', (0.398, arm_y, arm_z), (0.432, arm_y, arm_z)),
        ('ShoulderR', 'Chest', (-0.12, arm_y, arm_z), (-0.18, arm_y, arm_z)),
        ('UpperArmR', 'ShoulderR', (-0.18, arm_y, arm_z), (-0.275, arm_y, arm_z)),
        ('ForearmR', 'UpperArmR', (-0.275, arm_y, arm_z), (-0.362, arm_y, arm_z)),
        ('HandR', 'ForearmR', (-0.362, arm_y, arm_z), (-0.398, arm_y, arm_z)),
        ('FingersR', 'HandR', (-0.398, arm_y, arm_z), (-0.432, arm_y, arm_z)),
        ('CapeC', 'Chest', (0.0, 0.14, 0.52), (0.0, 0.24, 0.24)),
        ('CapeL', 'Chest', (0.11, 0.14, 0.50), (0.20, 0.24, 0.22)),
        ('CapeR', 'Chest', (-0.11, 0.14, 0.50), (-0.20, 0.24, 0.22)),
        ('HairL', 'Head', (0.14, 0.10, 0.66), (0.20, 0.16, 0.44)),
        ('HairR', 'Head', (-0.14, 0.10, 0.66), (-0.20, 0.16, 0.44)),
        ('LegL', 'Pelvis', (0.075, 0.0, 0.24), (0.075, -0.02, 0.03)),
        ('LegR', 'Pelvis', (-0.075, 0.0, 0.24), (-0.075, -0.02, 0.03)),
    ]

    bake_arm = create_armature_from_specs('BakeArmature', tpose_specs)
    arm_mod = mesh_obj.modifiers.new('BakeArmatureMod', 'ARMATURE')
    arm_mod.object = bake_arm
    arm_mod.use_deform_preserve_volume = True

    cs_mod = mesh_obj.modifiers.new('ArmpitCorrective', 'CORRECTIVE_SMOOTH')
    cs_mod.factor = 0.55
    cs_mod.iterations = 8
    cs_mod.smooth_type = 'LENGTH_WEIGHTED'
    cs_mod.vertex_group = 'ArmpitSmooth'

    posed_coords = pose_armature_natural_relax(bake_arm)

    # Bake relaxed arm & curled finger rest pose permanently into mesh geometry
    bpy.context.view_layer.objects.active = mesh_obj
    bpy.ops.object.modifier_apply(modifier='BakeArmatureMod')
    bpy.ops.object.modifier_apply(modifier='ArmpitCorrective')
    sync_coincident_positions(mesh_obj, clusters)
    sync_coincident_normals(mesh_obj, clusters)

    # Clean up temp helper vertex group & bake armature
    ap = mesh_obj.vertex_groups.get('ArmpitSmooth')
    if ap:
        mesh_obj.vertex_groups.remove(ap)
    bpy.data.objects.remove(bake_arm, do_unlink=True)

    # Create final production 23-bone armature matching relaxed Rest Pose
    final_specs = [(bname, posed_coords[bname][0], posed_coords[bname][1], posed_coords[bname][2])
                   for bname, _, _, _ in tpose_specs]
    final_arm = create_armature_from_specs('JingjingArmature', final_specs)

    mesh_obj.parent = final_arm
    final_mod = mesh_obj.modifiers.new('Armature', 'ARMATURE')
    final_mod.object = final_arm
    final_mod.use_deform_preserve_volume = True

    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f'Saved editable Blender project: {BLEND_OUT}')

    bpy.ops.object.select_all(action='DESELECT')
    final_arm.select_set(True)
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = final_arm
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        use_selection=True,
        export_format='GLB',
        export_yup=True,
        export_skins=True,
        export_materials='EXPORT',
        export_image_format='JPEG',
        export_image_quality=88,
        export_animations=False,
    )
    print(f'Exported refined GLB: {GLB_OUT} ({os.path.getsize(GLB_OUT) / 1048576:.2f} MB)')

    render_previews(mesh_obj)
    print('Rendered Blender verification previews')


if __name__ == '__main__':
    main()
