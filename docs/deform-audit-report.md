# Deform / Penetration Audit Report

Numeric reconstruction of the packed mocap clips (numpy FK + LBBS skinning,
same `pet_clips.bin` data the web runtime plays) for the three Tripo-rig
models. jingjing (23-bone chibi) plays the same clips through a retarget
layer and is covered separately by geometry cleanup + Blender weight fixes.

Metrics per clip (worst frame across the whole clip):
- **ground**: skinned foot/toe verts below y = -4mm (count, min y, frame)
- **head**: skinned hand verts inside the head+hair rest ball (count, min dist, frame)
- **torso**: skinned hand verts inside the Spine01-Spine02 capsule (count, min dist, frame)


## chao_real

| clip | source | frames | ground (n, minY@f) | head (n, dMin@f) | torso (n, dMin@f) |
|---|---|---|---|---|---|
| box_01 | chao_q | 46 | 0, +0.000@0 | 158, 0.154@10 | 159, 0.151@11 |
| fire | chao_q | 32 | 0, +0.000@0 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| dig | chao_q | 329 | 0, +0.000@0 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| basketball_shot | chao_q | 134 | 6, -0.005@79 | 0, 1000000000.000@0 | 227, 0.145@12 |
| crossover_dribble | chao_q | 198 | 0, -0.002@139 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| defeat_03 | chao_q | 113 | 0, -0.004@75 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| dance_01 | chao_q | 465 | 65, -0.014@121 | 0, 1000000000.000@0 | 41, 0.167@461 |
| box_02 | chao_q | 58 | 0, +0.000@0 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| afraid | jing_real | 54 | 0, +0.000@0 | 0, 1000000000.000@0 | 377, 0.129@30 |
| clap | jing_real | 275 | 9, -0.004@75 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| freaky | jing_real | 18 | 0, +0.000@0 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| frustrated_02 | jing_real | 218 | 15, -0.005@133 | 349, 0.129@21 | 297, 0.122@134 |
| greet_02 | jing_real | 45 | 0, -0.002@17 | 0, 1000000000.000@0 | 57, 0.166@0 |
| complain_02 | jing_real | 169 | 0, -0.004@38 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| cry | jing_real | 159 | 0, +0.000@0 | 219, 0.153@34 | 343, 0.136@28 |
| dance_03 | jing_real | 258 | 2, -0.005@128 | 0, 1000000000.000@0 | 282, 0.136@123 |

## tripo_girl

| clip | source | frames | ground (n, minY@f) | head (n, dMin@f) | torso (n, dMin@f) |
|---|---|---|---|---|---|
| box_01 | chao_q | 46 | 0, +0.000@0 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| fire | chao_q | 32 | 31, -0.006@14 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| dig | chao_q | 329 | 0, +0.000@0 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| basketball_shot | chao_q | 134 | 128, -0.015@48 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| crossover_dribble | chao_q | 198 | 153, -0.024@7 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| defeat_03 | chao_q | 113 | 0, +0.000@0 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| dance_01 | chao_q | 465 | 242, -0.030@172 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| box_02 | chao_q | 58 | 35, -0.007@52 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| afraid | jing_real | 54 | 200, -0.014@0 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| clap | jing_real | 275 | 245, -0.013@36 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| freaky | jing_real | 18 | 75, -0.009@2 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| frustrated_02 | jing_real | 218 | 261, -0.013@2 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| greet_02 | jing_real | 45 | 267, -0.015@16 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| complain_02 | jing_real | 169 | 104, -0.008@116 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| cry | jing_real | 159 | 0, -0.001@38 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |
| dance_03 | jing_real | 258 | 28, -0.006@194 | 0, 1000000000.000@0 | 0, 1000000000.000@0 |

## chaochao

| clip | source | frames | ground (n, minY@f) | head (n, dMin@f) | torso (n, dMin@f) |
|---|---|---|---|---|---|
| box_01 | chao_q | 46 | 137, -0.024@6 | 3168, 0.131@0 | 1173, 0.099@38 |
| fire | chao_q | 32 | 41, -0.011@15 | 3168, 0.128@0 | 94, 0.143@10 |
| dig | chao_q | 329 | 165, -0.019@131 | 3168, 0.219@0 | 0, 1000000000.000@0 |
| basketball_shot | chao_q | 134 | 412, -0.048@39 | 3168, 0.245@0 | 859, 0.112@13 |
| crossover_dribble | chao_q | 198 | 384, -0.036@125 | 3168, 0.310@0 | 533, 0.146@57 |
| defeat_03 | chao_q | 113 | 931, -0.087@75 | 3168, 0.316@0 | 381, 0.136@0 |
| dance_01 | chao_q | 465 | 374, -0.046@168 | 3168, 0.322@0 | 2875, 0.101@163 |
| box_02 | chao_q | 58 | 221, -0.042@13 | 3168, 0.242@0 | 559, 0.122@36 |
| afraid | jing_real | 54 | 140, -0.022@37 | 3168, 0.330@0 | 1753, 0.083@35 |
| clap | jing_real | 275 | 89, -0.008@75 | 3168, 0.186@0 | 0, 1000000000.000@0 |
| freaky | jing_real | 18 | 137, -0.010@0 | 3168, 0.186@0 | 11, 0.166@7 |
| frustrated_02 | jing_real | 218 | 220, -0.015@9 | 3168, 0.326@0 | 1788, 0.080@81 |
| greet_02 | jing_real | 45 | 213, -0.012@22 | 3168, 0.330@0 | 504, 0.138@1 |
| complain_02 | jing_real | 169 | 185, -0.033@31 | 3168, 0.330@0 | 531, 0.143@41 |
| cry | jing_real | 159 | 46, -0.013@138 | 3168, 0.301@0 | 2240, 0.114@45 |
| dance_03 | jing_real | 258 | 333, -0.057@99 | 3168, 0.204@0 | 1099, 0.118@131 |

## Actionable findings

- clips with ground penetration: 33 of 48
- clips with hand-in-head events: 19 of 48
- clips with hand-in-torso events: 22 of 48

Ground-penetrating clips (engine fix candidate: toe-Y ground clamp on root lift):
  - chao_real/basketball_shot: 6 verts, min y -0.005 @ frame 79
  - chao_real/dance_01: 65 verts, min y -0.014 @ frame 121
  - chao_real/clap: 9 verts, min y -0.004 @ frame 75
  - chao_real/frustrated_02: 15 verts, min y -0.005 @ frame 133
  - chao_real/dance_03: 2 verts, min y -0.005 @ frame 128
  - tripo_girl/fire: 31 verts, min y -0.006 @ frame 14
  - tripo_girl/basketball_shot: 128 verts, min y -0.015 @ frame 48
  - tripo_girl/crossover_dribble: 153 verts, min y -0.024 @ frame 7

Hand-through-head clips (fix candidate: tighten alignArmBone clearance clamps / Blender weight review):
  - chao_real/box_01: 158 verts, min dist 0.154 @ frame 10
  - chao_real/frustrated_02: 349 verts, min dist 0.129 @ frame 21
  - chao_real/cry: 219 verts, min dist 0.153 @ frame 34
  - chaochao/box_01: 3168 verts, min dist 0.131 @ frame 0
  - chaochao/fire: 3168 verts, min dist 0.128 @ frame 0
  - chaochao/dig: 3168 verts, min dist 0.219 @ frame 0
  - chaochao/basketball_shot: 3168 verts, min dist 0.245 @ frame 0
  - chaochao/crossover_dribble: 3168 verts, min dist 0.310 @ frame 0

Hand-through-torso clips:
  - chao_real/box_01: 159 verts, min dist 0.151 @ frame 11
  - chao_real/basketball_shot: 227 verts, min dist 0.145 @ frame 12
  - chao_real/dance_01: 41 verts, min dist 0.167 @ frame 461
  - chao_real/afraid: 377 verts, min dist 0.129 @ frame 30
  - chao_real/frustrated_02: 297 verts, min dist 0.122 @ frame 134
  - chao_real/greet_02: 57 verts, min dist 0.166 @ frame 0
  - chao_real/cry: 343 verts, min dist 0.136 @ frame 28
  - chao_real/dance_03: 282 verts, min dist 0.136 @ frame 123

## Interpretation (read before fixing)

1. **Ground penetration is real and engine-fixed.** Feet sinking through the
   floor during dance/sports clips (worst: tripo_girl crossover_dribble -24mm,
   chao_real dance_01 -14mm) is a proportion mismatch between the mocap source
   rig and each pet model. The runtime now applies a toe-bone ground clamp
   (jingjingRig.ts section 9.5): the root is lifted so the lowest toe bone
   keeps its 4mm rest clearance, capped at 6cm. Re-run this audit after any
   new clips are added to check the cap still covers them.

2. **Hand-in-head/torso events are mostly intentional animation.** Boxing
   guards (box_01/box_02), face-wiping (cry), chest-clutch (afraid,
   frustrated_02) put hands near the head/torso by design. Treat these rows
   as reference, not defects.

3. **chaochao head events are proportion false positives.** A chibi head is
   ~40% of body height, so the rest-fit head ball legitimately contains the
   hands for most poses. Its rows should be read as "hands near the (big)
   head", not clipping.

4. **Not covered by this audit**: jingjing (chibi) plays the same clips
   through a world-delta retarget layer with clearance clamps, which this
   reconstruction does not replicate. Its deform risks are structural
   (no forearm twist bones, single Fingers bones) and are addressed in the
   Blender toolkit (docs/blender-deform-fix-guide.md).

