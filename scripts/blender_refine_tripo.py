import math
import os
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ASSETS_DIR = os.path.join(ROOT, 'assets')
INPUT_GLB = os.path.join(ASSETS_DIR, 'tripo_girl_clean.glb')
ALBEDO_OUT = os.path.join(ASSETS_DIR, 'tripo_albedo_refined.jpg')
ORM_OUT = os.path.join(ASSETS_DIR, 'tripo_orm.png')
NORM_OUT = os.path.join(ASSETS_DIR, 'tripo_normal.png')
BLEND_OUT = os.path.join(ASSETS_DIR, 'tripo_girl_refined.blend')
PREVIEW_FRONT = os.path.join(ASSETS_DIR, 'tripo_preview_front.png')
PREVIEW_3Q = os.path.join(ASSETS_DIR, 'tripo_preview_3q.png')
PREVIEW_FACE = os.path.join(ASSETS_DIR, 'tripo_preview_face.png')
PREVIEW_LEGS_FRONT = os.path.join(ASSETS_DIR, 'tripo_preview_legs_front.png')
PREVIEW_LEGS_BACK = os.path.join(ASSETS_DIR, 'tripo_preview_legs_back.png')
GLB_OUT = os.path.join(ROOT, 'web', 'public', 'models', 'tripo_girl.glb')


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_coincident_clusters(mesh):
    buckets = {}
    for v in mesh.vertices:
        key = (round(v.co.x, 5), round(v.co.y, 5), round(v.co.z, 5))
        buckets.setdefault(key, []).append(v.index)
    return [idxs for idxs in buckets.values() if len(idxs) > 1]


def sync_coincident_positions(mesh_obj, clusters):
    if not clusters:
        return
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
        raise RuntimeError('Failed to locate Armature and main Mesh in tripo_girl_clean.glb')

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

    # Orient +X front -> -Y (Blender front / +Z glTF), center Hip at X=0,Y=0, ground minZ=0, height=1.14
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

    arm_obj.name = 'JingRealArmature'
    arm_obj.data.name = 'JingRealArmatureData'
    mesh_obj.name = 'JingRealMesh'
    mesh_obj.data.name = 'JingRealMeshData'

    mesh_obj.data.polygons.foreach_set('use_smooth', [True] * len(mesh_obj.data.polygons))
    mesh_obj.data.update()

    l_arm_co = arm_obj.data.bones['L_Upperarm'].head_local
    l_foot_co = arm_obj.data.bones['L_Foot'].head_local
    l_toe_co = arm_obj.data.bones['L_ToeBase'].head_local
    print('Normalized JingReal bounds:', {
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


def normalize_and_purge_leg_weights(mesh_obj, x_mid=-0.0044, z_max=0.468):
    l_leg_names = ('L_Thigh', 'L_ThighTwist01', 'L_ThighTwist02', 'L_Calf', 'L_CalfTwist01', 'L_CalfTwist02', 'L_Foot', 'L_ToeBase')
    r_leg_names = ('R_Thigh', 'R_ThighTwist01', 'R_ThighTwist02', 'R_Calf', 'R_CalfTwist01', 'R_CalfTwist02', 'R_Foot', 'R_ToeBase')
    l_leg_gids = {mesh_obj.vertex_groups[g].index for g in l_leg_names if g in mesh_obj.vertex_groups}
    r_leg_gids = {mesh_obj.vertex_groups[g].index for g in r_leg_names if g in mesh_obj.vertex_groups}

    purged = 0
    for v in mesh_obj.data.vertices:
        pairs = [(g.group, g.weight) for g in v.groups if g.weight > 1e-6]
        if v.co.z < z_max:
            is_left = v.co.x >= x_mid
            forbid = r_leg_gids if is_left else l_leg_gids
            filtered = [(gid, w) for gid, w in pairs if gid not in forbid]
            if len(filtered) != len(pairs):
                purged += 1
            pairs = filtered
            if not pairs:
                z = v.co.z
                if z < 0.08:
                    fb = 'L_Foot' if is_left else 'R_Foot'
                elif z < 0.31:
                    fb = 'L_Calf' if is_left else 'R_Calf'
                else:
                    fb = 'L_Thigh' if is_left else 'R_Thigh'
                pairs = [(mesh_obj.vertex_groups[fb].index, 1.0)]

        pairs.sort(key=lambda item: item[1], reverse=True)
        pairs = pairs[:4]
        wsum = sum(w for _, w in pairs)
        if wsum <= 1e-6:
            fb_gid = mesh_obj.vertex_groups['Hip'].index
            pairs = [(fb_gid, 1.0)]
            wsum = 1.0

        # Clear existing vertex group entries cleanly and assign top-4 normalized weights
        for gid, _ in [(g.group, g.weight) for g in v.groups]:
            mesh_obj.vertex_groups[gid].remove([v.index])
        for gid, w in pairs:
            mesh_obj.vertex_groups[gid].add([v.index], w / wsum, 'REPLACE')

    mesh_obj.data.update()
    return purged


def trace_boundary_loops(boundary_edges):
    edge_set = set(boundary_edges)
    vert_edges = {}
    for e in edge_set:
        vert_edges.setdefault(e.verts[0], []).append(e)
        vert_edges.setdefault(e.verts[1], []).append(e)

    visited = set()
    loops = []
    for e0 in boundary_edges:
        if e0 in visited:
            continue
        start_v = e0.verts[0]
        cur_e = e0
        cur_v = start_v
        loop = []
        guard = 0
        while cur_e is not None and cur_e not in visited and guard < 2000:
            guard += 1
            visited.add(cur_e)
            nxt_v = cur_e.other_vert(cur_v)
            loop.append((cur_v, nxt_v, cur_e))
            cur_v = nxt_v
            if cur_v == start_v:
                break
            cands = [cand for cand in vert_edges.get(cur_v, []) if cand not in visited]
            if not cands:
                cur_e = None
                break
            if len(cands) == 1:
                cur_e = cands[0]
            else:
                # Choose most aligned continuation tangent
                prev_dir = (cur_v.co - loop[-1][0].co)
                if prev_dir.length > 1e-8:
                    prev_dir.normalize()
                cur_e = max(
                    cands,
                    key=lambda c: prev_dir.dot((c.other_vert(cur_v).co - cur_v.co).normalized())
                    if (c.other_vert(cur_v).co - cur_v.co).length > 1e-8 else 0.0,
                )
        if len(loop) >= 3:
            loops.append(loop)
    return loops


def separate_fused_legs(arm_obj, mesh_obj):
    x_mid = -0.0044
    z_max = 0.468
    corridor = 0.0018

    l_leg_names = {'L_Thigh', 'L_ThighTwist01', 'L_ThighTwist02', 'L_Calf', 'L_CalfTwist01', 'L_CalfTwist02', 'L_Foot', 'L_ToeBase'}
    r_leg_names = {'R_Thigh', 'R_ThighTwist01', 'R_ThighTwist02', 'R_Calf', 'R_CalfTwist01', 'R_CalfTwist02', 'R_Foot', 'R_ToeBase'}
    l_leg_gids = {mesh_obj.vertex_groups[g].index for g in l_leg_names if g in mesh_obj.vertex_groups}
    r_leg_gids = {mesh_obj.vertex_groups[g].index for g in r_leg_names if g in mesh_obj.vertex_groups}

    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Merge coincident UV-seam vertices into a watertight manifold while keeping loop UVs intact
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Bisect along both walls of the midline corridor strictly below skirt hem
    for plane_x in (x_mid - corridor, x_mid + corridor):
        local_faces = [
            f for f in bm.faces
            if all(v.co.z < z_max for v in f.verts)
            and any(abs(v.co.x - x_mid) < 0.045 for v in f.verts)
        ]
        if not local_faces:
            continue
        local_verts = list({v for f in local_faces for v in f.verts})
        local_edges = list({e for f in local_faces for e in f.edges})
        bmesh.ops.bisect_plane(
            bm,
            geom=local_verts + local_edges + local_faces,
            dist=1e-6,
            plane_co=(plane_x, 0.0, 0.0),
            plane_no=(1.0, 0.0, 0.0),
            use_snap_center=False,
            clear_outer=False,
            clear_inner=False,
        )
        bm.verts.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

    # Delete all corridor/straddling faces below skirt hem
    del_faces = []
    for f in bm.faces:
        if all(v.co.z < z_max + 1e-4 for v in f.verts):
            xs = [v.co.x for v in f.verts]
            cx = sum(xs) / len(xs)
            if abs(cx - x_mid) <= corridor + 1e-4 or (min(xs) < x_mid - 1e-5 and max(xs) > x_mid + 1e-5):
                del_faces.append(f)

    if del_faces:
        bmesh.ops.delete(bm, geom=del_faces, context='FACES')
        bm.verts.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

    orphan_edges = [e for e in bm.edges if not e.link_faces]
    if orphan_edges:
        bmesh.ops.delete(bm, geom=orphan_edges, context='EDGES')
    orphan_verts = [v for v in bm.verts if not v.link_faces]
    if orphan_verts:
        bmesh.ops.delete(bm, geom=orphan_verts, context='VERTS')
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Cap open boundary loops on the inner leg/clog walls with local-UV fan & single-leg weights
    uv_layer = bm.loops.layers.uv.active
    dform_layer = bm.verts.layers.deform.active
    boundary_edges = [
        e for e in bm.edges
        if e.is_boundary
        and all(v.co.z < z_max + 0.002 and abs(v.co.x - x_mid) < 0.032 for v in e.verts)
    ]
    loops = trace_boundary_loops(boundary_edges)
    capped_loops = 0
    cap_faces = []

    for loop in loops:
        loop_verts = [seg[0] for seg in loop]
        centroid = sum((v.co for v in loop_verts), Vector((0.0, 0.0, 0.0))) / len(loop_verts)
        is_left = centroid.x >= x_mid

        # Collect winding & adjacent UVs BEFORE inserting cap faces
        edge_specs = []
        for va, vb, edge in loop:
            if len(edge.link_faces) != 1:
                continue
            f_adj = edge.link_faces[0]
            loops_f = list(f_adj.loops)
            n_l = len(loops_f)
            uv_a = Vector((0.0, 0.0))
            uv_b = Vector((0.0, 0.0))
            adj_va_to_vb = False
            for idx_l, lp in enumerate(loops_f):
                if lp.vert == va:
                    uv_a = Vector(lp[uv_layer].uv) if uv_layer else uv_a
                    if loops_f[(idx_l + 1) % n_l].vert == vb:
                        adj_va_to_vb = True
                elif lp.vert == vb:
                    uv_b = Vector(lp[uv_layer].uv) if uv_layer else uv_b
            edge_specs.append((va, vb, adj_va_to_vb, uv_a, uv_b))

        if len(edge_specs) < 3:
            continue

        cap_co = centroid.copy()
        cap_co.x += 0.0010 if is_left else -0.0010
        v_cap = bm.verts.new(cap_co)

        if dform_layer is not None:
            w_acc = {}
            forful_forbid = r_leg_gids if is_left else l_leg_gids
            for bv in loop_verts:
                for gid, w in bv[dform_layer].items():
                    if gid not in forful_forbid:
                        w_acc[gid] = w_acc.get(gid, 0.0) + w
            w_sum = sum(w_acc.values())
            if w_sum > 1e-6:
                for gid, w in w_acc.items():
                    v_cap[dform_layer][gid] = w / w_sum

        for va, vb, adj_va_to_vb, uv_a, uv_b in edge_specs:
            tri_verts = (vb, va, v_cap) if adj_va_to_vb else (va, vb, v_cap)
            try:
                f_new = bm.faces.new(tri_verts)
            except ValueError:
                continue
            f_new.smooth = True
            if uv_layer is not None:
                uv_mid = (uv_a + uv_b) * 0.5
                for lp in f_new.loops:
                    if lp.vert == va:
                        lp[uv_layer].uv = uv_a
                    elif lp.vert == vb:
                        lp[uv_layer].uv = uv_b
                    else:
                        lp[uv_layer].uv = uv_mid
            f_new.normal_update()
            # Left inner cap must face -X (toward Right leg); Right inner cap must face +X
            if (is_left and f_new.normal.x > 0.0) or (not is_left and f_new.normal.x < 0.0):
                f_new.normal_flip()
            cap_faces.append(f_new)
        capped_loops += 1

    # Clean quad join for high-quality Catmull-Clark subdivision
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    bmesh.ops.join_triangles(
        bm,
        faces=bm.faces[:],
        cmp_seam=True,
        cmp_uvs=True,
        angle_face_threshold=math.radians(40),
        angle_shape_threshold=math.radians(40),
    )

    # Verify lower body z < 0.455 has cleanly separated Left and Right components
    leg_faces = [f for f in bm.faces if f.calc_center_median().z < 0.455]
    leg_face_set = set(leg_faces)
    seen = set()
    leg_comps = []
    for f0 in leg_faces:
        if f0 in seen:
            continue
        stack = [f0]
        seen.add(f0)
        xs = []
        fcnt = 0
        while stack:
            cf = stack.pop()
            fcnt += 1
            for v in cf.verts:
                xs.append(v.co.x)
            for e in cf.edges:
                for nf in e.link_faces:
                    if nf in leg_face_set and nf not in seen:
                        seen.add(nf)
                        stack.append(nf)
        leg_comps.append((fcnt, round(min(xs), 4), round(max(xs), 4)))
    leg_comps.sort(reverse=True)
    print(f'Surgical leg split: deleted={len(del_faces)} polys, capped={capped_loops} loops ({len(cap_faces)} cap tris), comps={leg_comps}')

    if len(leg_comps) < 2:
        raise RuntimeError(f'Leg separation failed: expected >= 2 components, got {leg_comps}')
    for cnt, x0, x1 in leg_comps[:2]:
        if x0 < x_mid and x1 > x_mid:
            raise RuntimeError(f'Component still spans x_mid={x_mid}: {(cnt, x0, x1)}')

    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()

    # Apply Catmull-Clark Subdivision Level 1 for organic facial/knee/clog curvature
    bpy.ops.object.select_all(action='DESELECT')
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_obj
    sub = mesh_obj.modifiers.new('SmoothSubdiv', 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    sub.uv_smooth = 'PRESERVE_BOUNDARIES'
    sub.boundary_smooth = 'ALL'
    bpy.ops.object.modifier_apply(modifier='SmoothSubdiv')

    # Triangulate cleanly so BVHTree AO + polygon semantic checks handle 100% triangles
    bm_tri = bmesh.new()
    bm_tri.from_mesh(mesh_obj.data)
    bmesh.ops.triangulate(bm_tri, faces=bm_tri.faces[:], quad_method='BEAUTY', ngon_method='BEAUTY')
    bm_tri.to_mesh(mesh_obj.data)
    bm_tri.free()
    mesh_obj.data.polygons.foreach_set('use_smooth', [True] * len(mesh_obj.data.polygons))
    mesh_obj.data.update()

    purged = normalize_and_purge_leg_weights(mesh_obj, x_mid=x_mid, z_max=z_max)
    print(f'Post-subdiv mesh: verts={len(mesh_obj.data.vertices)}, tris={len(mesh_obj.data.polygons)}, purged_cross_leg_verts={purged}')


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

    # Palms already face -Z and thumbs face -Y: slope arms cleanly into relaxed A-pose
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

    # Re-ground minZ to 0.0 after slight thigh stance angle shift
    new_min_z = min(v.co.z for v in mesh_obj.data.vertices)
    if abs(new_min_z) > 1e-5:
        shift = Matrix.Translation((0.0, 0.0, -new_min_z))
        for v in mesh_obj.data.vertices:
            v.co.z -= new_min_z
        mesh_obj.data.update()
        arm_obj.matrix_world = shift @ arm_obj.matrix_world
        bpy.ops.object.select_all(action='DESELECT')
        arm_obj.select_set(True)
        bpy.context.view_layer.objects.active = arm_obj
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode='OBJECT')

    # Report inner leg gap at key heights
    x_mid = -0.0044
    for z0 in (0.02, 0.16, 0.34, 0.44):
        ls = [v.co.x for v in mesh_obj.data.vertices if z0 <= v.co.z < z0 + 0.04 and v.co.x > x_mid]
        rs = [v.co.x for v in mesh_obj.data.vertices if z0 <= v.co.z < z0 + 0.04 and v.co.x < x_mid]
        if ls and rs:
            print(f'  Leg clearance z={z0:.2f}: R_max={max(rs):+.4f}, L_min={min(ls):+.4f}, gap={(min(ls) - max(rs))*100:.2f}cm')


MOUTH_XC = -0.014


def mouth_seam_z(x):
    ux = (x - MOUTH_XC) / 0.016
    return 1.0058 + 0.0036 * (ux * ux)


def refine_closed_smile_mouth(mesh_obj, canon, adj, clusters):
    """Softly close exposed teeth gap into a gentle smile while keeping UV seams watertight."""
    mesh = mesh_obj.data
    inner_targets = []

    for vi in range(len(mesh.vertices)):
        if canon[vi] != vi:
            continue
        co = mesh.vertices[vi].co
        if co.y >= -0.050:
            continue
        u_x = (co.x - MOUTH_XC) / 0.0185
        dz = co.z - mouth_seam_z(co.x)
        u_z = dz / 0.0055
        r2 = u_x * u_x + u_z * u_z
        if r2 < 1.0:
            w = (1.0 - r2) ** 2
            co.z -= dz * 0.44 * w
            if abs(dz) < 0.0030:
                co.y -= 0.0015 * w * (1.0 - abs(dz) / 0.0030)
            if r2 < 0.85:
                inner_targets.append(vi)

    for _ in range(2):
        next_pos = {}
        for vi in inner_targets:
            nbrs = adj[vi]
            if not nbrs:
                continue
            avg = Vector((0.0, 0.0, 0.0))
            for ni in nbrs:
                avg += mesh.vertices[ni].co
            avg /= len(nbrs)
            cur = mesh.vertices[vi].co
            next_pos[vi] = cur * 0.72 + avg * 0.28
        for vi, p in next_pos.items():
            mesh.vertices[vi].co = p

    sync_coincident_positions(mesh_obj, clusters)
    mesh.update()
    print(f'Refined closed-smile mouth geometry across {len(inner_targets)} canonical vertices')


def smooth_porcelain_skin(mesh_obj, canon, adj, clusters):
    mesh = mesh_obj.data
    targets = []
    for vi in range(len(mesh.vertices)):
        if canon[vi] != vi:
            continue
        co = mesh.vertices[vi].co
        fx = abs(co.x + 0.014)
        in_eyes = (1.036 < co.z < 1.066) and (fx < 0.048) and (co.y < -0.030)
        in_nose = (1.010 < co.z < 1.046) and (abs(co.x + 0.006) < 0.018) and (co.y < -0.048)
        in_mouth = (0.985 < co.z < 1.028) and (abs(co.x + 0.001) < 0.032) and (co.y < -0.040)
        in_ears = (abs(co.x) > 0.048) and (co.z > 0.94)
        if in_eyes or in_nose or in_mouth or in_ears:
            continue

        if 0.91 < co.z < 1.09 and co.y < -0.02 and abs(co.x + 0.014) < 0.056:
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
            next_pos[vi] = cur * 0.68 + avg * 0.32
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

        # 1. Eyes (dark iris/pupil ONLY, strictly excludes sclera & eyelid rims)
        if n.y < -0.30 and c.y < -0.045 and lum < 0.36:
            dl = ((c.x - 0.0122) / 0.010) ** 2 + ((c.z - 1.0497) / 0.0046) ** 2
            dr = ((c.x + 0.0402) / 0.010) ** 2 + ((c.z - 1.0506) / 0.0046) ** 2
            if dl <= 1.0 or dr <= 1.0:
                slot = 0

        # 2. Lips (include entire closed-smile inner slit so roughness & coat stay uniform)
        if slot == 4 and c.y < -0.050:
            in_lip_tone = (
                n.y < -0.25
                and -0.030 <= c.x <= 0.028
                and 0.990 <= c.z <= 1.028
                and (r - g) > 0.10
                and r < 0.84
                and g < 0.62
            )
            in_closed_slit = (
                n.y < -0.15
                and c.y < -0.052
                and -0.031 <= c.x <= 0.004
                and abs(c.z - mouth_seam_z(c.x)) < 0.0042
            )
            if in_lip_tone or in_closed_slit:
                slot = 1

        # 3. Chestnut-Brown Hair (captures back/side hair down to z=0.78 without leaking onto skin or sweater)
        is_brow = (c.z < 1.074 and c.y < -0.045 and lum < 0.36)
        is_headband = (c.z > 1.080 and lum > 0.42)
        is_collar = (c.z < 0.945 and abs(c.x) < 0.06 and abs(r - b) < 0.04)
        is_sleeve_stripe = (c.z < 0.945 and abs(c.x + 0.007) > 0.125)
        is_head_skin = (c.z > 0.905 and r > 0.54 and (r - b) > 0.06)
        if slot == 4 and not is_brow and not is_headband and not is_collar and not is_sleeve_stripe and not is_head_skin:
            if c.z > 0.78 and (r - b) > 0.030 and r > g > b and r < 0.56 and lum < 0.52:
                slot = 3

        # 4. Warm Skin (head/neck z>0.905, bare legs 0.125<z<0.495, or hands)
        if slot == 4:
            is_skin_tone = (r > 0.40 and (r - b) > 0.025 and r >= g - 0.01 and g >= b - 0.02)
            in_front_face = (0.935 < c.z < 1.086 and c.y < -0.020 and abs(c.x + 0.008) < 0.058 and lum > 0.36)
            in_head_neck = (c.z > 0.905 and not is_headband)
            in_bare_legs = (0.125 < c.z < 0.495)
            in_hands = any(vi in hand_verts for vi in p.vertices)
            if (is_skin_tone and (in_head_neck or in_bare_legs or in_hands)) or in_front_face:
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
    face_nrm_accum = np.zeros((H, W), dtype=np.float32)
    mouth_slit_accum = np.zeros((H, W), dtype=np.float32)
    mouth_dz_accum = np.zeros((H, W), dtype=np.float32)
    mouth_ux_accum = np.zeros((H, W), dtype=np.float32)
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
        c = p.center
        is_front_face = 1.0 if (0.980 < c.z < 1.088 and abs(c.x + 0.008) < 0.052 and p.normal.y < -0.25) else 0.0
        is_mouth = (
            abs(c.x - MOUTH_XC) < 0.0195
            and 0.998 <= c.z <= 1.014
            and c.y < -0.050
            and p.normal.y < -0.15
        )

        ao_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += ao_vals[mask]
        skin_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += is_skin
        hair_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += is_hair
        face_nrm_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += is_front_face
        if is_mouth:
            v0_co, v1_co, v2_co = mesh.vertices[vi0].co, mesh.vertices[vi1].co, mesh.vertices[vi2].co
            dz0 = v0_co.z - mouth_seam_z(v0_co.x)
            dz1 = v1_co.z - mouth_seam_z(v1_co.x)
            dz2 = v2_co.z - mouth_seam_z(v2_co.x)
            ux0 = (v0_co.x - MOUTH_XC) / 0.0170
            ux1 = (v1_co.x - MOUTH_XC) / 0.0170
            ux2 = (v2_co.x - MOUTH_XC) / 0.0170
            dz_vals = w0 * dz0 + w1 * dz1 + w2 * dz2
            ux_vals = w0 * ux0 + w1 * ux1 + w2 * ux2
            mouth_slit_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += 1.0
            mouth_dz_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += dz_vals[mask]
            mouth_ux_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += ux_vals[mask]
        w_accum[y_min:y_max + 1, x_min:x_max + 1][mask] += 1.0

    valid = w_accum > 0
    ao_map = np.ones((H, W), dtype=np.float32)
    skin_map = np.zeros((H, W), dtype=np.float32)
    hair_map = np.zeros((H, W), dtype=np.float32)
    face_nrm_map = np.zeros((H, W), dtype=np.float32)
    mouth_slit_map = np.zeros((H, W), dtype=np.float32)
    mouth_dz_map = np.zeros((H, W), dtype=np.float32)
    mouth_ux_map = np.zeros((H, W), dtype=np.float32)
    ao_map[valid] = ao_accum[valid] / w_accum[valid]
    skin_map[valid] = skin_accum[valid] / w_accum[valid]
    hair_map[valid] = hair_accum[valid] / w_accum[valid]
    face_nrm_map[valid] = face_nrm_accum[valid] / w_accum[valid]
    mouth_slit_map[valid] = mouth_slit_accum[valid] / w_accum[valid]
    mouth_valid = mouth_slit_accum > 0
    mouth_dz_map[mouth_valid] = mouth_dz_accum[mouth_valid] / mouth_slit_accum[mouth_valid]
    mouth_ux_map[mouth_valid] = mouth_ux_accum[mouth_valid] / mouth_slit_accum[mouth_valid]

    filled = valid.copy()
    mouth_filled = mouth_valid.copy()
    for _ in range(6):
        border = (~filled)
        mouth_border = (~mouth_filled)
        if not np.any(border) and not np.any(mouth_border):
            break
        acc = np.zeros((H, W), dtype=np.float32)
        sk = np.zeros((H, W), dtype=np.float32)
        hr = np.zeros((H, W), dtype=np.float32)
        ms = np.zeros((H, W), dtype=np.float32)
        cnt = np.zeros((H, W), dtype=np.float32)
        mdz = np.zeros((H, W), dtype=np.float32)
        mux = np.zeros((H, W), dtype=np.float32)
        mcnt = np.zeros((H, W), dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            y_src = slice(max(0, -dy), H - max(0, dy))
            y_dst = slice(max(0, dy), H - max(0, -dy))
            x_src = slice(max(0, -dx), W - max(0, dx))
            x_dst = slice(max(0, dx), W - max(0, -dx))
            f_nb = filled[y_src, x_src]
            acc[y_dst, x_dst] += np.where(f_nb, ao_map[y_src, x_src], 0.0)
            sk[y_dst, x_dst] += np.where(f_nb, skin_map[y_src, x_src], 0.0)
            hr[y_dst, x_dst] += np.where(f_nb, hair_map[y_src, x_src], 0.0)
            ms[y_dst, x_dst] += np.where(f_nb, mouth_slit_map[y_src, x_src], 0.0)
            cnt[y_dst, x_dst] += f_nb.astype(np.float32)

            m_nb = mouth_filled[y_src, x_src]
            mdz[y_dst, x_dst] += np.where(m_nb, mouth_dz_map[y_src, x_src], 0.0)
            mux[y_dst, x_dst] += np.where(m_nb, mouth_ux_map[y_src, x_src], 0.0)
            mcnt[y_dst, x_dst] += m_nb.astype(np.float32)
        upd = border & (cnt > 0)
        ao_map[upd] = acc[upd] / cnt[upd]
        skin_map[upd] = sk[upd] / cnt[upd]
        hair_map[upd] = hr[upd] / cnt[upd]
        mouth_slit_map[upd] = ms[upd] / cnt[upd]
        filled[upd] = True

        mupd = mouth_border & (mcnt > 0)
        mouth_dz_map[mupd] = mdz[mupd] / mcnt[mupd]
        mouth_ux_map[mupd] = mux[mupd] / mcnt[mupd]
        mouth_filled[mupd] = True

    if mr_img is not None:
        mw, mh = mr_img.size
        rm_px = np.array(mr_img.pixels[:], dtype=np.float32).reshape((mh, mw, 4))
        rm_g = rm_px[:, :, 1] if (mh, mw) == (H, W) else np.full((H, W), 0.72, dtype=np.float32)
    else:
        rm_g = np.full((H, W), 0.72, dtype=np.float32)

    # Calibrated matte roughness + lossless PNG ORM (strict zero metallic bleed)
    outfit_w = np.clip(1.0 - skin_map - hair_map, 0.0, 1.0)
    r_skin = np.clip(0.68 + 0.14 * rm_g, 0.68, 0.82)
    r_hair = np.clip(0.64 + 0.14 * rm_g, 0.64, 0.78)
    r_outfit = np.clip(0.90 + 0.09 * rm_g, 0.90, 0.99)

    orm_px = np.ones((H, W, 4), dtype=np.float32)
    orm_px[:, :, 0] = ao_map
    orm_px[:, :, 1] = skin_map * r_skin + hair_map * r_hair + outfit_w * r_outfit
    orm_px[:, :, 2] = 0.0

    orm_bl = bpy.data.images.new('tripo_orm_img', width=W, height=H, alpha=False)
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
    ms_2k = np.repeat(np.repeat(mouth_slit_map, max(1, bh // H), axis=0), max(1, bw // W), axis=1)[:bh, :bw]
    mdz_2k = np.repeat(np.repeat(mouth_dz_map, max(1, bh // H), axis=0), max(1, bw // W), axis=1)[:bh, :bw]
    mux_2k = np.repeat(np.repeat(mouth_ux_map, max(1, bh // H), axis=0), max(1, bw // W), axis=1)[:bh, :bw]

    rgb = base_px[:, :, :3].copy()

    # Replace exposed pale/white teeth strip with natural rosy closed-smile lips & delicate parting seam
    rg = rgb[:, :, 0] - rgb[:, :, 1]
    lip_sample_mask = (ms_2k > 0.5) & (rg > 0.17) & (rgb[:, :, 0] < 0.82) & (rgb[:, :, 1] < 0.56) & (np.abs(mdz_2k) > 0.0020)
    if np.count_nonzero(lip_sample_mask) >= 50:
        lip_rgb = np.median(rgb[lip_sample_mask], axis=0).astype(np.float32)
    else:
        lip_rgb = np.array([0.71, 0.47, 0.47], dtype=np.float32)
    print(f'Sampled lip median RGB: ({lip_rgb[0]:.3f}, {lip_rgb[1]:.3f}, {lip_rgb[2]:.3f}) from {int(np.count_nonzero(lip_sample_mask))} px')

    teeth_color_w = np.clip((0.185 - rg) / 0.09, 0.0, 1.0)
    horiz_env = np.clip(1.0 - (np.abs(mux_2k) / 1.02) ** 4, 0.0, 1.0)
    slit_band_w = np.clip(1.0 - np.abs(mdz_2k) / 0.0048, 0.0, 1.0) * horiz_env
    inner_core_w = np.clip(1.0 - np.abs(mdz_2k) / 0.0022, 0.0, 1.0) * np.clip(1.0 - (np.abs(mux_2k) / 0.94) ** 3, 0.0, 1.0)
    mouth_gate = np.clip((ms_2k - 0.15) / 0.35, 0.0, 1.0)
    replace_w = np.clip(np.maximum(teeth_color_w * slit_band_w * 1.20, inner_core_w * 0.94), 0.0, 1.0) * mouth_gate

    vert_shade = np.clip(mdz_2k / 0.0018, -1.0, 1.0)
    lip_vol = np.where(vert_shade >= 0.0, 1.0 - 0.04 * vert_shade, 1.0 - 0.03 * vert_shade)
    target_lip = lip_rgb[None, None, :] * lip_vol[:, :, None]
    seam_line = np.exp(-((mdz_2k / 0.00072) ** 2)) * np.clip(1.0 - (np.abs(mux_2k) / 0.96) ** 4, 0.0, 1.0)
    seam_color = lip_rgb[None, None, :] * np.array([0.66, 0.56, 0.58], dtype=np.float32)[None, None, :]
    target_lip = target_lip * (1.0 - seam_line[:, :, None] * 0.65) + seam_color * (seam_line[:, :, None] * 0.65)
    rgb = rgb * (1.0 - replace_w[:, :, None]) + target_lip * replace_w[:, :, None]

    # Soften overly dark mouth-corner crevice pixels so scaled-down view stays sweet
    lum_2k = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    dark_corner = (mouth_gate > 0.3) & (lum_2k < 0.28)
    if np.any(dark_corner):
        soft_corner = lip_rgb * np.array([0.64, 0.52, 0.54], dtype=np.float32)
        rgb[dark_corner] = rgb[dark_corner] * 0.60 + soft_corner * 0.40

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

    alb_bl = bpy.data.images.new('tripo_albedo_img', width=bw, height=bh, alpha=False)
    alb_bl.colorspace_settings.name = 'sRGB'
    alb_bl.pixels.foreach_set(base_px.ravel())
    alb_bl.filepath_raw = ALBEDO_OUT
    alb_bl.file_format = 'JPEG'
    bpy.context.scene.render.image_settings.file_format = 'JPEG'
    bpy.context.scene.render.image_settings.quality = 92
    alb_bl.save()

    nw, nh = norm_img.size
    nrm_px = np.array(norm_img.pixels[:], dtype=np.float32).reshape((nh, nw, 4))
    sk_norm = np.repeat(np.repeat(skin_map, max(1, nh // H), axis=0), max(1, nw // W), axis=1)[:nh, :nw]
    ff_norm = np.repeat(np.repeat(face_nrm_map, max(1, nh // H), axis=0), max(1, nw // W), axis=1)[:nh, :nw]
    ms_norm = np.repeat(np.repeat(mouth_slit_map, max(1, nh // H), axis=0), max(1, nw // W), axis=1)[:nh, :nw]
    # Flatten 92% on front face, 97% in mouth slit & 72% on remaining skin so raw mouth/nose normal speckles vanish
    flat_norm = np.array([0.5, 0.5, 1.0], dtype=np.float32)[None, None, :]
    flatten_skin = np.clip((sk_norm - 0.35) / 0.45, 0.0, 1.0) * 0.72
    flatten_proj = np.where(ff_norm > 0.25, 0.92, 0.0)
    flatten_mouth = np.where(ms_norm > 0.15, 0.97, 0.0)
    flatten_w = np.maximum(np.maximum(flatten_skin, flatten_proj), flatten_mouth)[:, :, None]
    nrm_px[:, :, :3] = nrm_px[:, :, :3] * (1.0 - flatten_w) + flat_norm * flatten_w
    nrm_bl = bpy.data.images.new('tripo_norm_img', width=nw, height=nh, alpha=False)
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
        ('TripoEyes',   {'rough': 0.34, 'coat': 0.18, 'coat_r': 0.25, 'sheen': 0.0,  'sheen_t': (1.0, 1.0, 1.0)}),
        ('TripoLips',   {'rough': 0.54, 'coat': 0.12, 'coat_r': 0.38, 'sheen': 0.0,  'sheen_t': (1.0, 1.0, 1.0)}),
        ('TripoSkin',   {'rough': 0.72, 'coat': 0.0,  'coat_r': 0.50, 'sheen': 0.16, 'sheen_t': (1.0, 0.81, 0.76)}),
        ('TripoHair',   {'rough': 0.68, 'coat': 0.0,  'coat_r': 0.50, 'sheen': 0.26, 'sheen_t': (0.85, 0.66, 0.51)}),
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
        nrm_map.inputs['Strength'].default_value = 0.10 if name == 'TripoEyes' else (0.20 if name == 'TripoSkin' else 0.85)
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

    def shoot(loc, target, out_path, rx=640, ry=760):
        scene.render.resolution_x = rx
        scene.render.resolution_y = ry
        cam_obj.location = loc
        cam_obj.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)

    shoot((0.0, -2.55, 0.62), (0.0, 0.0, 0.58), PREVIEW_FRONT, 640, 760)
    shoot((1.30, -2.15, 0.74), (0.0, 0.0, 0.56), PREVIEW_3Q, 640, 760)
    shoot((0.0, -0.36, 1.04), (0.0, 0.0, 1.03), PREVIEW_FACE, 512, 512)
    shoot((0.0, -1.05, 0.28), (0.0, 0.0, 0.26), PREVIEW_LEGS_FRONT, 600, 680)
    shoot((0.0, 1.05, 0.28), (0.0, 0.0, 0.26), PREVIEW_LEGS_BACK, 600, 680)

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
    # jing-real-new.glb legs are already naturally separated (4.3-14.3cm); no leg split needed

    clusters = get_coincident_clusters(mesh_obj.data)
    canon, adj = build_canonical_graph(mesh_obj.data, clusters)
    print(f'Tracked {len(clusters)} coincident UV-seam vertex clusters after subdivision')

    bake_natural_relaxed_apose(arm_obj, mesh_obj, clusters)
    smooth_porcelain_skin(mesh_obj, canon, adj, clusters)
    refine_closed_smile_mouth(mesh_obj, canon, adj, clusters)

    base_img, mr_img, norm_img = extract_imported_textures(mesh_obj)
    labels = classify_polygons(mesh_obj, base_img)
    alb_img, orm_img, nrm_img = compute_bvh_ao_and_bake_maps(
        mesh_obj, canon, adj, labels, base_img, mr_img, norm_img
    )
    build_semantic_materials(mesh_obj, labels, alb_img, orm_img, nrm_img)
    add_hand_tip_helpers(arm_obj, mesh_obj)

    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f'Saved editable JingReal Blender project: {BLEND_OUT}')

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
    print(f'Exported refined JingReal GLB: {GLB_OUT} ({os.path.getsize(GLB_OUT) / 1048576:.2f} MB)')

    render_previews()
    print('Rendered JingReal portrait & leg separation verification previews')


if __name__ == '__main__':
    main()
