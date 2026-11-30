# blender_deform_fix.py — deform/weight repair toolkit for the pet GLB models.
#
# Run from PowerShell 5.1 (no `&&` chaining!):
#   & "D:\Blender\blender.exe" --background --python "scripts\blender_deform_fix.py" -- "web\public\models\jingjing.glb"
# Audit only (default). Apply weight smoothing:
#   & "D:\Blender\blender.exe" --background --python "scripts\blender_deform_fix.py" -- "web\public\models\jingjing.glb" --smooth "ForearmL,ForearmR,HairL,HairR" --passes 3 --out "web\public\models\jingjing.glb"
#
# What it does
#   AUDIT (always):
#     - per-bone influence counts + weight ranges (dead bones / over-reach bones)
#     - twist-bone presence vs forearm/calf bones (candy-wrapper risk)
#     - palm bone roll + rest axis (palm/thumb orientation check — never guess, measure)
#     - hair/cape bone coverage (clipping risk when weights are too tight)
#   FIX (opt-in --smooth):
#     - smooths the listed bones' vertex weights across edge neighbors,
#       renormalizing each vertex to 1.0 — the classic fix for elbow/wrist
#       crumpling and hair-band clipping caused by hard weight seams.
#
# glTF note: Corrective Smooth modifiers CANNOT be exported to glTF — prefer
# weight smoothing (exportable). Use Corrective Smooth only as an in-Blender
# preview to decide which bones need smoothing.

import sys
import argparse

import bmesh
import bpy
import numpy as np
from mathutils import Vector


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    p = argparse.ArgumentParser()
    p.add_argument("input", help="input .glb path")
    p.add_argument("--smooth", default="", help="comma-separated bone names to smooth")
    p.add_argument("--passes", type=int, default=3, help="smoothing passes")
    p.add_argument("--out", default="", help="output .glb path (default: no export)")
    p.add_argument("--strength", type=float, default=0.5, help="0..1 blend toward neighbor average")
    return p.parse_args(argv)


def find_armature_and_meshes():
    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    skinned = [o for o in bpy.data.objects if o.type == "MESH" and o.parent == arm]
    return arm, skinned


def audit(arm, skinned):
    print("\n===== BONE INFLUENCE AUDIT =====")
    names = {b.name for b in arm.data.bones}
    for obj in skinned:
        counts = {}
        wmin, wmax = {}, {}
        for v in obj.data.vertices:
            for g in v.groups:
                gn = obj.vertex_groups[g.group].name
                if gn in names:
                    counts[gn] = counts.get(gn, 0) + 1
                    w = g.weight
                    wmin[gn] = min(wmin.get(gn, 1.0), w)
                    wmax[gn] = max(wmax.get(gn, 0.0), w)
        print(f"\n-- mesh '{obj.name}' ({len(obj.data.vertices)} verts)")
        for gn in sorted(counts):
            print(f"   {gn:22s} verts={counts[gn]:6d} w=[{wmin[gn]:.3f},{wmax[gn]:.3f}]")

    print("\n===== TWIST BONE CHECK =====")
    for side in ("L", "R", "Left", "Right"):
        for limb in ("Forearm", "Upperarm", "UpperArm", "Calf", "Thigh"):
            main = f"{side}_{limb}" if f"{side}_{limb}" in names else None
            if not main:
                main = f"{limb}{side}" if f"{limb}{side}" in names else None
            if main:
                twists = [n for n in names if n.startswith(main) and "Twist" in n]
                if twists:
                    print(f"   OK   {main}: twist bones {twists}")
                else:
                    print(f"   WARN {main}: NO twist bones -> candy-wrapper risk on large Y rotations")

    print("\n===== PALM ORIENTATION (measure, don't guess) =====")
    for n in ("L_Hand", "R_Hand", "HandL", "HandR"):
        if n in names:
            b = arm.data.bones[n]
            tip = arm.pose.bones[n].tail if n in arm.pose.bones else b.tail_local
            head = b.head_local
            axis = (Vector(tip) - Vector(head)).normalized()
            print(f"   {n}: roll={b.roll:.3f} rest_axis={tuple(round(c, 3) for c in axis)}")
            print(f"        -> palm faces the keyboard when its rest axis is mostly -Y"
                  f" (front-facing rig); verify in Front view before editing rotations")

    print("\n===== HAIR / CAPE COVERAGE =====")
    for n in ("HairL", "HairR", "CapeC", "CapeL", "CapeR"):
        if n in names:
            cnt = sum(1 for obj in skinned for v in obj.data.vertices for g in v.groups
                      if obj.vertex_groups[g.group].name == n and g.weight > 0.01)
            print(f"   {n}: verts influenced = {cnt}"
                  + ("  (thin band -> clipping risk; consider smoothing neighbors)" if cnt else "  (UNUSED!)"))


def smooth_weights(obj, bone_names, passes, strength):
    arm = obj.parent
    bone_set = {n for n in bone_names if n in {b.name for b in arm.data.bones}}
    missing = set(bone_names) - bone_set
    if missing:
        print(f"   WARN unknown bones skipped: {sorted(missing)}")
    if not bone_set:
        return

    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    nverts = len(bm.verts)

    # edge adjacency
    nbr = [[] for _ in range(nverts)]
    for e in bm.edges:
        a, b = e.verts[0].index, e.verts[1].index
        nbr[a].append(b)
        nbr[b].append(a)

    # target-bone weights per vertex (0 when not influenced)
    vg_map = {}
    for gn in bone_set:
        vg = obj.vertex_groups.get(gn)
        if vg:
            vg_map[gn] = {vi: g.weight for vi in [v.index for v in bm.verts] for g in []}  # placeholder
    # read directly from mesh verts (group order stable)
    W = {gn: np.zeros(nverts, dtype=np.float64) for gn in bone_set}
    for v in mesh.vertices:
        for g in v.groups:
            gn = obj.vertex_groups[g.group].name
            if gn in W:
                W[gn][v.index] = g.weight

    # total weight per vertex (all groups) for renormalization
    total = np.zeros(nverts, dtype=np.float64)
    for v in mesh.vertices:
        total[v.index] = sum(g.weight for g in v.groups)

    influenced = np.zeros(nverts, dtype=bool)
    for gn in bone_set:
        influenced |= W[gn] > 0.0

    for it in range(passes):
        changed = 0.0
        for gn in sorted(bone_set):
            w = W[gn]
            new = w.copy()
            for vi in np.where(influenced)[0]:
                ns = nbr[vi]
                if not ns:
                    continue
                avg = float(np.mean(w[ns]))
                new[vi] = w[vi] + strength * (avg - w[vi])
            changed += float(np.abs(new - w).sum())
            W[gn] = new
        # renormalize so each vertex keeps its original total weight
        s = np.zeros(nverts)
        for gn in bone_set:
            s += W[gn]
        scale = np.where(s > 1e-9, total / np.maximum(s, 1e-9), 1.0)
        for gn in bone_set:
            W[gn] *= scale
        print(f"   pass {it + 1}/{passes}: |deltaW| = {changed:.4f}")

    # write back
    for gn in bone_set:
        vg = obj.vertex_groups.get(gn) or obj.vertex_groups.new(name=gn)
        w = W[gn]
        for vi in np.where(influenced)[0]:
            vg.add([int(vi)], float(w[vi]), "REPLACE")
    bm.free()
    print(f"   smoothed {bone_set} over {passes} passes (strength {strength})")


def export(out_path):
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_skins=True,
        export_animations=False,
        export_morph=True,
        export_apply=False,
    )
    print(f"   exported {out_path}")


def main():
    args = parse_args()

    # wipe the default scene, then import the GLB
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=args.input)

    arm, skinned = find_armature_and_meshes()
    if arm is None or not skinned:
        raise SystemExit("no armature/skinned mesh found in " + args.input)
    print(f"imported {args.input}: armature='{arm.name}' skinned meshes={[o.name for o in skinned]}")

    audit(arm, skinned)

    if args.smooth:
        body = max(skinned, key=lambda o: len(o.data.vertices))
        print(f"\n===== WEIGHT SMOOTHING on '{body.name}' =====")
        bpy.context.view_layer.objects.active = body
        smooth_weights(body, [s.strip() for s in args.smooth.split(",") if s.strip()], args.passes, args.strength)

    if args.out:
        export(args.out)


main()
