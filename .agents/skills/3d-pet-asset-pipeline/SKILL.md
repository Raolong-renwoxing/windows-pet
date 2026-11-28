---
name: 3d-pet-asset-pipeline
description: >-
  End-to-end pipeline for inspecting, decimating, rigging, posing, refining in
  Blender 5.3.0, and rendering 3D anime or realistic Tripo characters in
  Three.js for the Windows desktop pet app. Use whenever adding a new .glb
  character, fixing hand/arm/shoulder/face rigging, baking AO or expressions,
  tuning anime cel or studio PBR shaders, or adjusting 3D keyboard IK clearances.
---

# 3D Desktop Pet Asset & Refinement Pipeline

Follow these stages strictly in order. Do not skip Stage 1 inspection.

## Stage 1: Read-Only Model Inspection (Mandatory First Step)
Before modifying scripts or scene code, inspect the source `.glb`:
1. Parse GLB JSON/BIN with Node to check:
   - Vertex/triangle counts, existing `skins` & `JOINTS_0`/`WEIGHTS_0`, and non-weighted control parent bones (e.g. Tripo `L_Upperarm -> {L_UpperarmTwist01/02, L_Forearm}`).
   - Joint world positions from inverse of `inverseBindMatrices` to identify **exact facing axis** (`L_ToeBase` vs `L_Foot`) and **Left/Right axis** (`L_Hand` vs `R_Hand`).
   - Torso front `maxZ` per Y-slice (after normalizing to face `+Z`) and texture dimensions.
2. Render quick Blender diagnostic close-ups (Front full-body, Face, and **raw Hand close-up** showing exact palm & thumb orientation) to decide between **Anime Cel** vs **Realistic Studio PBR** and measure exact wrist/cuff/knuckle coordinates.
   - **Pitfall**: Imported glTF objects default to `rotation_mode = 'QUATERNION'`; set `obj.rotation_mode = 'XYZ'` or transform via `Matrix` directly.

## Stage 2: UV- & Skin-Preserving Simplification (`meshoptimizer`)
Never use `gltf-transform` `weld() + simplify()` (it breaks UV seams and causes texture splotches).
1. Pack `NORMAL(3) + TEXCOORD_0(2)` into a `Float32Array` and run `MeshoptSimplifier.simplifyWithAttributes` with `['LockBorder']`:
   - Anime chibi target: `60,000` tris, weights `[0.6, 0.6, 0.6, 8.0, 8.0]`.
   - Realistic portrait target: `82,000` tris, weights `[1.2, 1.2, 1.2, 10.0, 10.0]` (preserves eyelids/lips/fingers).
2. Run `MeshoptSimplifier.compactMesh(newIdx32)` and remap `POSITION`, `NORMAL`, `TEXCOORD_0`.
   - If the source is **pre-rigged** (Tripo), also remap `JOINTS_0` (pack as `Uint8Array` when joints `< 256`) and re-normalize `WEIGHTS_0` to sum `1.0`. Dispose only replaced old accessors — **do NOT call `prune()`** on pre-rigged Tripo skeletons so non-weighted control parent nodes stay intact.
3. Resize textures with `sharp` (`<= 2048px` baseColor JPEG; `1024px` lossless PNG for normal maps to avoid tangent-space block artifacts).

## Stage 3: Blender 5.3.0 Normalization, Watertight Seams & Arm/Hand Math
Coordinate convention after normalization: **Blender `-Y` = Front (`+Z` glTF), `+X` = Character Left, `+Z` = Up (`+Y` glTF)**, Hip centered `(X=0, Y=0)`, feet grounded `Z = 0`, height `~1.14`.

1. **Zero-Bug World Transform**: Remove `Armature` modifier, unparent `arm_obj` & `mesh_obj` preserving world matrix, delete wrapper empties/Icosphere, apply the exact same `M = Scale @ Translation @ Rotation` to both objects, and call `transform_apply(location=True, rotation=True, scale=True)` on each individually before re-parenting (`matrix_parent_inverse.identity()`).
2. **Watertight UV Seams**: Compute `get_coincident_clusters(mesh)` (vertices sharing rounded 5-decimal `(x,y,z)`) and call `sync_coincident_weights` / `sync_coincident_positions` after every weight smooth, `CorrectiveSmooth`, or `modifier_apply`.
3. **Blender Arm & Hand Right-Hand-Rule Sign Table** (facing `-Y`, Left `+X`, Up `+Z`):
   - **Drop arms down (`-Z`)**: Left `Ry(+θ)`, Right `Ry(-θ)`. Distribute across `Clavicle/Shoulder` + `UpperArm` + masked `CORRECTIVE_SMOOTH` (`LENGTH_WEIGHTED`) to prevent boxy shoulders or armpit pinch.
   - **Swing arms FORWARD (`-Y`)**: Left **`Rz(-φ)`**, Right **`Rz(+φ)`** (opposite of naive guess!).
   - **Pronate forward-facing palms (`-Y`) & upward thumbs (`+Z`) to palms-down (`-Z`) & thumbs-forward (`-Y`)**: rotate **`+angle` around `+X`** on **BOTH** sides (i.e. `+angle` around Left bone axis, `-angle` around Right bone axis), distributed across `UpperArm + Forearm + Hand` so cuffs never twist.
   - **Hand/Finger Weight Boundaries**: Keep sleeve cuff strictly in `Forearm`; start `Fingers` strictly past the knuckles and exclude thumb Z-band so thumb stays cleanly on `Hand`. Curl fingers along `d_finger.cross(posed_palm_normal)` (never arbitrary world axis).
   - **Baking Pre-Rigged Pose**: Apply `Armature` + `CorrectiveSmooth` (`use_deform_preserve_volume=True`), sync seam positions, then run `bpy.ops.pose.armature_apply(selected=False)`. Add non-deforming `L_HandTip`/`R_HandTip` bones at the weighted palm/knuckle centroid for IK targeting.

## Stage 4: Visual Refinement by Character Style

### Track A — Anime / Chibi (`scripts/blender_refine.py`, `scripts/generate-expressions.mjs`)
- Bake unlit orthographic front face with `BLENDER_EEVEE` + `ShaderNodeEmission` + `view_transform = 'Standard'`; split `JingjingFace` material and project orthographic UVs.
- Flatten sculpted eye sockets **locking `(X, Z)` and smoothing depth `Y` only** (prevents V-kinks on closed/happy eyes).
- Preserve `mesh.corner_normals` on hair/clothes and blend Genshin-style analytical ellipsoid normals ONLY on front-face loops via `normals_split_custom_set`.
- Render with custom skinned GLSL cel shader (`upgradeJingjingToAnimeStyle`, `NoToneMapping`) + inverted-hull outline skipped on front face.

### Track B — Realistic Human / Tripo (`scripts/blender_refine_tripo.py`)
- Never apply anime outlines or cel shading.
- Apply 3 gentle watertight Laplacian micro-smoothing passes to smooth skin zones (cheeks/forehead/neck/legs) **strictly excluding** eyes, brows, nose tip/nostrils, lips, and ears.
- **Raytraced 3D AO without Cycles**: Build `mathutils.bvhtree.BVHTree.FromObject(mesh_obj, depsgraph)`, cast 32 golden-spiral hemisphere rays/vertex (`cos θ ∈ [0.14, 1.0]`, `max_dist = 0.18`), neighbor-smooth 1 pass, rasterize in NumPy to `1024×1024` with 6px gutter dilation, pack into **ORM (`R=AO, G=Roughness, B=0`)**, and link `ORM.R` to a Blender 5.3 `glTF Material Output` node group (`nt.interface.new_socket(name='Occlusion', in_out='INPUT', socket_type='NodeSocketColor')`). Slightly tame neutral white highlights (`* 0.92`) and mix warm skin AO vs crisp garment AO into `2048px` albedo.
- **Semantic 5-Material Split (Zero Texture Bloat)**: Classify polygons by 3D anatomical zone + albedo RGB into `TripoEyes`, `TripoLips`, `TripoSkin`, `TripoHair`, `TripoOutfit` all referencing the **exact same 3 disk-loaded `bpy.data.images`**, and export with `export_image_format='AUTO'` and `export_def_bones=False`.
- Render in Three.js (`upgradeTripoToStudioPbr`) with per-slot `THREE.MeshPhysicalMaterial` (`clearcoat=1.0` wet eyes, `clearcoat=0.65` lips, peachy `sheen` skin, chestnut `sheen` hair, matte fabric) + Rembrandt 3-point lighting + `PCFSoftShadowMap` (including `receiveShadow=true` on `MiniKeyboard3D`) + `ACESFilmicToneMapping`.

## Stage 5: Ergonomic Keyboard Clearance & Post-IK Hand Control
1. Register model presets in `web/src/core/modelProfiles.ts` (`keyboard.z - halfBoardDepth > torsoMaxZ + 0.02`).
2. In `web/src/scene/jingjingRig.ts`, map bone aliases cleanly (put `'Hip'` before `'Pelvis'` so Tripo's `Hip` moves both upper body and legs; map `L_HandTip`/`R_HandTip` to `fingersL`/`fingersR`).
3. Reset `handL/R` and `fingersL/R` to rest BEFORE `solveTwoBoneArmIK`, then apply wrist leveling and downward key-strike curl **AFTER IK** via `applyWorldDelta` (using current parent world quaternion) so arm swings never invert palms or fingers.

## Stage 6: Verification Checklist
1. Run `pnpm run test` (`petPhysics.test.ts` + `scripts/verify-asset.mjs` verifying size `< 6.5 MB`, tris, normalized weights, joints/nodes, materials, Y bounds, textures `<= 2048px`).
2. Read Blender close-up preview PNGs (`assets/*_preview_*.png`, `assets/jj_fixed_hands_closeup.png`) before browser launch.
3. Start `pnpm run dev -- --port 5173` and verify via `browser` subagent (`Model: "flash"`): Front Idle, **3/4 Side View**, Typing, Keyboard-OFF Standing, and model toggle with 0 console/network errors.
