import math
import os
import bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ASSETS_DIR = os.path.join(ROOT, 'assets')
INPUT_GLB = os.path.join(ASSETS_DIR, 'chao_clean_apose.glb')
FACE_RAW_PNG = os.path.join(ASSETS_DIR, 'chao_face_normal_raw.png')
BLEND_OUT = os.path.join(ASSETS_DIR, 'chao_refined.blend')
PREVIEW_FRONT = os.path.join(ASSETS_DIR, 'chao_preview_front.png')
PREVIEW_3Q = os.path.join(ASSETS_DIR, 'chao_preview_3q.png')
HANDS_CLOSEUP = os.path.join(ASSETS_DIR, 'chao_hands_closeup.png')
GLB_OUT = os.path.join(ROOT, 'web', 'public', 'models', 'chaochao.glb')


def clamp01(v):
    return 0.0 if v < 0.0 else 1.0 if v > 1.0 else v


def ss(edge0, edge1, x):
    if edge1 == edge0:
        return 0.0 if x < edge0 else 1.0
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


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
        raise RuntimeError('Failed to locate Armature and main Mesh in chao_clean_apose.glb')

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

    # Rotate -90 deg Z (+X front -> -Y Blender front / +Z glTF), center Hip (X=0,Y=0), ground minZ=0, normalize height=1.14
    hip_pos = arm_obj.matrix_world @ arm_obj.data.bones['Hip'].head_local
    rot_m = Matrix.Rotation(-math.pi / 2.0, 4, 'Z')
    hip_rot = rot_m @ hip_pos

    zs_rot = [(rot_m @ (mesh_obj.matrix_world @ v.co)).z for v in mesh_obj.data.vertices]
    min_z = min(zs_rot)
    max_z = max(zs_rot)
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

    arm_obj.name = 'ChaoArmature'
    arm_obj.data.name = 'ChaoArmatureData'
    mesh_obj.name = 'ChaoMesh'
    mesh_obj.data.name = 'ChaoMeshData'

    mesh_obj.data.polygons.foreach_set('use_smooth', [True] * len(mesh_obj.data.polygons))
    mesh_obj.data.update()

    l_arm_co = arm_obj.data.bones['L_Upperarm'].head_local
    l_foot_co = arm_obj.data.bones['L_Foot'].head_local
    l_toe_co = arm_obj.data.bones['L_ToeBase'].head_local
    print('Normalized Chao bounds:', {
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


def bake_unlit_face_and_split_material(mesh_obj):
    scene = bpy.context.scene
    mat0 = mesh_obj.data.materials[0]
    mat0.name = 'ChaoBody'
    nt = mat0.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    out_node = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)

    base_tex_node = None
    if bsdf and bsdf.inputs['Base Color'].is_linked:
        src = bsdf.inputs['Base Color'].links[0].from_node
        if src.type == 'TEX_IMAGE':
            base_tex_node = src
    if base_tex_node is None:
        base_tex_node = next((n for n in nt.nodes if n.type == 'TEX_IMAGE'), None)
    if base_tex_node is None or out_node is None:
        raise RuntimeError('Missing Base Color texture node on ChaoBody')

    # Unlit orthographic face capture
    orig_links = [(l.from_socket, l.to_socket) for l in out_node.inputs['Surface'].links]
    for l in list(out_node.inputs['Surface'].links):
        nt.links.remove(l)
    emit_node = nt.nodes.new('ShaderNodeEmission')
    emit_node.inputs['Strength'].default_value = 1.0
    nt.links.new(base_tex_node.outputs['Color'], emit_node.inputs['Color'])
    nt.links.new(emit_node.outputs['Emission'], out_node.inputs['Surface'])

    cam_data = bpy.data.cameras.new('ChaoFaceCam')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = 0.44
    cam_data.clip_start = 0.05
    cam_data.clip_end = 5.0
    cam_obj = bpy.data.objects.new('ChaoFaceCam', cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_center_z = 0.78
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

    for l in list(out_node.inputs['Surface'].links):
        nt.links.remove(l)
    nt.nodes.remove(emit_node)
    for f_sock, t_sock in orig_links:
        nt.links.new(f_sock, t_sock)
    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data)

    if bsdf:
        spec = bsdf.inputs.get('Specular IOR Level') or bsdf.inputs.get('Specular')
        if spec:
            spec.default_value = 0.25

    face_mat = bpy.data.materials.new('ChaoFace')
    face_mat.use_nodes = True
    f_nt = face_mat.node_tree
    f_bsdf = next(n for n in f_nt.nodes if n.type == 'BSDF_PRINCIPLED')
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

    mesh = mesh_obj.data
    uv_layer = mesh.uv_layers.active.data
    half = 0.22
    face_poly_count = 0
    for poly in mesh.polygons:
        c = poly.center
        n = poly.normal
        # Capture entire eye sockets (including curved outer rims) & front face below bangs
        in_eye_band = (0.742 < c.z < 0.836) and (abs(c.x) < 0.155) and (c.y < -0.105) and (n.y < 0.05)
        in_face_core = (0.655 < c.z < 0.840) and (abs(c.x) < 0.145) and (c.y < -0.125) and (n.y < -0.18)
        if in_eye_band or in_face_core:
            poly.material_index = face_slot_idx
            face_poly_count += 1
            for loop_idx in poly.loop_indices:
                v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
                u = clamp01((v.x - (-half)) / (2.0 * half))
                vc = clamp01((v.z - (cam_center_z - half)) / (2.0 * half))
                uv_layer[loop_idx].uv = (u, vc)

    mesh.update()
    print(f'Assigned ChaoFace to {face_poly_count} polygons; baked {FACE_RAW_PNG}')


def flatten_eye_sockets(mesh_obj, clusters):
    mesh = mesh_obj.data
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

    targets = []
    for vi in range(n_verts):
        if canon[vi] != vi:
            continue
        co = mesh.vertices[vi].co
        if 0.745 < co.z < 0.835 and co.y < -0.115 and 0.028 < abs(co.x) < 0.145:
            targets.append(vi)

    for _ in range(12):
        new_pos = {}
        for vi in targets:
            nbrs = adj[vi]
            if not nbrs:
                continue
            avg_y = sum(mesh.vertices[ni].co.y for ni in nbrs) / len(nbrs)
            cur = mesh.vertices[vi].co
            # Lock X and Z so orthographic face UVs never distort during closed/happy eye swap
            new_pos[vi] = Vector((cur.x, cur.y * 0.35 + avg_y * 0.65, cur.z))
        for vi, p in new_pos.items():
            mesh.vertices[vi].co = p

    sync_coincident_positions(mesh_obj, clusters)
    print(f'Flattened sculpted eye-socket relief across {len(targets)} canonical vertices')


def sync_coincident_normals(mesh_obj):
    mesh = mesh_obj.data
    mesh.update()

    # Preserve crisp corner normals on hair/jersey/shorts; blend analytical ellipsoid only on front face
    ellip_center = Vector((0.0, -0.02, 0.78))
    rx2, ry2, rz2 = 0.20 * 0.20, 0.22 * 0.22, 0.20 * 0.20
    loop_norms = [Vector(cn.vector) for cn in mesh.corner_normals]
    transferred = 0
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index]
            x, y, z = v.co.x, v.co.y, v.co.z
            if y < -0.115 and 0.64 < z < 0.86 and abs(x) < 0.155:
                b = (1.0 - ss(-0.155, -0.115, y)) * ss(0.64, 0.69, z) * (1.0 - ss(0.81, 0.86, z)) * (1.0 - ss(0.115, 0.155, abs(x)))
                if b > 0.001:
                    n_ellip = Vector(((x - ellip_center.x) / rx2, (y - ellip_center.y) / ry2, (z - ellip_center.z) / rz2))
                    if n_ellip.length > 1e-6:
                        n_ellip.normalize()
                        loop_norms[li] = (loop_norms[li] * (1.0 - b) + n_ellip * b).normalized()
                        transferred += 1

    mesh.normals_split_custom_set([tuple(n) for n in loop_norms])
    mesh.update()
    print(f'Applied ellipsoid face loop normals ({transferred} face loops blended, spiky hair preserved)')


def bake_pronated_relaxed_apose(arm_obj, mesh_obj, clusters):
    sh_vg = mesh_obj.vertex_groups.new(name='ShoulderSmooth')
    for v in mesh_obj.data.vertices:
        if 0.085 < abs(v.co.x) < 0.21 and 0.42 < v.co.z < 0.61:
            sh_vg.add([v.index], 1.0, 'REPLACE')

    mesh_obj.parent = arm_obj
    mesh_obj.matrix_parent_inverse.identity()
    arm_mod = mesh_obj.modifiers.new('Armature', 'ARMATURE')
    arm_mod.object = arm_obj
    arm_mod.use_deform_preserve_volume = True

    cs_mod = mesh_obj.modifiers.new('ShoulderCorrective', 'CORRECTIVE_SMOOTH')
    cs_mod.factor = 0.55
    cs_mod.iterations = 8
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

    def twist_bone_axial(bone_name, angle_rad):
        pb = arm_obj.pose.bones[bone_name]
        axis = (pb.tail - pb.head).normalized()
        rotate_chain(bone_name, Matrix.Rotation(angle_rad, 3, axis))

    # Raw palms face -Y (front) & thumbs +Z (up): pronate +85 deg around +X (+axis on L, -axis on R)
    # Facing -Y: -Z swings forward on Left (+X), +Z swings forward on Right (-X)
    rotate_chain('L_Clavicle', Matrix.Rotation(math.radians(6), 3, 'Y') @ Matrix.Rotation(math.radians(-3), 3, 'Z'))
    twist_bone_axial('L_Upperarm', math.radians(20))
    rotate_chain('L_Upperarm', Matrix.Rotation(math.radians(18), 3, 'Y') @ Matrix.Rotation(math.radians(-8), 3, 'Z'))
    twist_bone_axial('L_Forearm', math.radians(40))
    rotate_chain('L_Forearm', Matrix.Rotation(math.radians(4), 3, 'Y') @ Matrix.Rotation(math.radians(-12), 3, 'Z'))
    twist_bone_axial('L_Hand', math.radians(25))
    rotate_chain('L_Hand', Matrix.Rotation(math.radians(4), 3, 'Y'))

    rotate_chain('R_Clavicle', Matrix.Rotation(math.radians(-6), 3, 'Y') @ Matrix.Rotation(math.radians(3), 3, 'Z'))
    twist_bone_axial('R_Upperarm', math.radians(-20))
    rotate_chain('R_Upperarm', Matrix.Rotation(math.radians(-18), 3, 'Y') @ Matrix.Rotation(math.radians(8), 3, 'Z'))
    twist_bone_axial('R_Forearm', math.radians(-40))
    rotate_chain('R_Forearm', Matrix.Rotation(math.radians(-4), 3, 'Y') @ Matrix.Rotation(math.radians(12), 3, 'Z'))
    twist_bone_axial('R_Hand', math.radians(-25))
    rotate_chain('R_Hand', Matrix.Rotation(math.radians(-4), 3, 'Y'))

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
    sync_coincident_normals(mesh_obj)

    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode='OBJECT')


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
    print('Added Chao IK palm helper bones:', {k: [round(x, 4) for x in v[1]] for k, v in tips.items()})


def render_previews():
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 640
    scene.render.resolution_y = 760
    scene.render.film_transparent = False
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.exposure = 0.25

    world = bpy.data.worlds.new('ChaoPreviewWorld')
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

    cam_obj.location = (0.0, -2.55, 0.60)
    cam_obj.rotation_euler = (math.radians(90), 0.0, 0.0)
    scene.render.filepath = PREVIEW_FRONT
    bpy.ops.render.render(write_still=True)

    cam_obj.location = (1.35, -2.15, 0.72)
    direction = Vector((0.0, 0.0, 0.56)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = PREVIEW_3Q
    bpy.ops.render.render(write_still=True)

    # Hands close-up from front-elevated view to verify thumbs forward/in & palms down
    cam_obj.location = (0.0, -0.82, 0.58)
    direction = Vector((0.0, -0.06, 0.30)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = HANDS_CLOSEUP
    bpy.ops.render.render(write_still=True)

    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data)
    bpy.data.objects.remove(light_obj, do_unlink=True)
    bpy.data.lights.remove(light_data)


def main():
    os.makedirs(ASSETS_DIR, exist_ok=True)
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)

    reset_scene()
    arm_obj, mesh_obj = import_and_normalize()
    bake_unlit_face_and_split_material(mesh_obj)

    clusters = get_coincident_clusters(mesh_obj.data)
    print(f'Tracked {len(clusters)} coincident UV-seam vertex clusters')

    flatten_eye_sockets(mesh_obj, clusters)
    bake_pronated_relaxed_apose(arm_obj, mesh_obj, clusters)
    add_hand_tip_helpers(arm_obj, mesh_obj)

    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f'Saved editable Chao Blender project: {BLEND_OUT}')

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
        export_image_format='JPEG',
        export_image_quality=88,
        export_animations=False,
    )
    print(f'Exported refined Chao GLB: {GLB_OUT} ({os.path.getsize(GLB_OUT) / 1048576:.2f} MB)')

    render_previews()
    print('Rendered Chao verification previews')


if __name__ == '__main__':
    main()
