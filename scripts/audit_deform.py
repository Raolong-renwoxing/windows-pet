#!/usr/bin/env python3
"""
Skinning-level deform/penetration audit for the pet models.

Replays the packed pet_clips.bin mocap data through a numpy FK + linear-blend
skinning reconstruction (the same data the web runtime plays), then measures:

  1. ground penetration  — skinned foot/toe verts below y=0
  2. hand-in-head ball   — skinned hand verts inside the head+hair volume
  3. hand-in-torso       — skinned hand verts inside the torso capsule

Outputs docs/deform-audit-report.md with per-clip worst frames.

Read-only: does not modify any asset.
"""
import io
import json
import os
import sys

import numpy as np
from pygltflib import GLTF2

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIP_JSON = os.path.join(ROOT, "web/public/animations/pet_clips.json")
CLIP_BIN = os.path.join(ROOT, "web/public/animations/pet_clips.bin")
MODELS = {
    "chao_real": os.path.join(ROOT, "web/public/models/chao_real.glb"),
    "tripo_girl": os.path.join(ROOT, "web/public/models/tripo_girl.glb"),
    "chaochao": os.path.join(ROOT, "web/public/models/chaochao.glb"),
}

FOOT_BONES = {"L_Foot", "L_ToeBase", "R_Foot", "R_ToeBase"}
HAND_BONES = {"L_Hand", "L_HandTip", "R_Hand", "R_HandTip"}
HEAD_BONES = {"Head"}
TORSO_BONES = {"Waist", "Spine01", "Spine02", "Pelvis", "Hip", "Chest"}


# ---------------------------------------------------------------- glTF helpers
def read_accessor(g: GLTF2, idx: int) -> np.ndarray:
    acc = g.accessors[idx]
    bv = g.bufferViews[acc.bufferView]
    blob = g.binary_blob()
    comp = {5120: "i1", 5121: "u1", 5122: "i2", 5123: "u2", 5125: "u4", 5126: "f4"}[acc.componentType]
    ncomp = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc.type]
    base_off = (bv.byteOffset or 0) + (acc.byteOffset or 0)
    if not bv.byteStride:
        arr = np.frombuffer(blob, dtype=np.dtype(comp), count=acc.count * ncomp, offset=base_off)
        return arr.reshape(acc.count, ncomp).astype(np.float64)
    out = np.zeros((acc.count, ncomp), dtype=np.float64)
    dt = np.dtype(comp)
    stride = bv.byteStride
    for i in range(acc.count):
        o = (bv.byteOffset or 0) + i * stride + (acc.byteOffset or 0)
        out[i] = np.frombuffer(blob, dtype=dt, count=ncomp, offset=o)
    return out


def quat_to_mat(q: np.ndarray) -> np.ndarray:
    x, y, z, w = q
    n = x * x + y * y + z * z + w * w
    if n < 1e-12:
        return np.eye(4)[:3, :3]
    s = 2.0 / n
    return np.array(
        [
            [1 - s * (y * y + z * z), s * (x * y - z * w), s * (x * z + y * w)],
            [s * (x * y + z * w), 1 - s * (x * x + z * z), s * (y * z - x * w)],
            [s * (x * z - y * w), s * (y * z + x * w), 1 - s * (x * x + y * y)],
        ]
    )


def trs_to_mat(t, q, s) -> np.ndarray:
    m = np.eye(4)
    m[:3, :3] = quat_to_mat(q) * np.asarray(s).reshape(3, 1)
    m[:3, 3] = t
    return m


class ModelRig:
    def __init__(self, path: str):
        g = GLTF2().load(path)
        self.g = g
        self.nodes = g.nodes
        self.parent = {}
        self.children = {}
        for i, n in enumerate(self.nodes):
            for c in n.children or []:
                self.parent[c] = i
                self.children.setdefault(i, []).append(c)
        # rest TRS per node
        self.rest_t, self.rest_q, self.rest_s = {}, {}, {}
        for i, n in enumerate(self.nodes):
            self.rest_t[i] = np.array(n.translation or [0, 0, 0], dtype=np.float64)
            self.rest_q[i] = np.array(n.rotation or [0, 0, 0, 1], dtype=np.float64)
            self.rest_s[i] = np.array(n.scale or [1, 1, 1], dtype=np.float64)
        self.name_to_node = {n.name: i for i, n in enumerate(self.nodes) if n.name}
        self.order = self._topo_order()

        skin = g.skins[0]
        self.joint_nodes = list(skin.joints)
        ibm = read_accessor(g, skin.inverseBindMatrices).reshape(-1, 4, 4)
        # glTF MAT4 accessors are column-major — numpy reshape yields transposed matrices
        ibm = ibm.transpose(0, 2, 1)
        self.ibm = {jn: ibm[k] for k, jn in enumerate(self.joint_nodes)}

        # largest skinned primitive = main body
        best = None
        for mesh in g.meshes:
            for p in mesh.primitives:
                if p.attributes.WEIGHTS_0 is not None and p.attributes.POSITION is not None:
                    n = g.accessors[p.attributes.POSITION].count
                    if best is None or n > best[0]:
                        best = (n, p)
        if best is None:
            raise RuntimeError("no skinned primitive found")
        p = best[1]
        self.pos = read_accessor(g, p.attributes.POSITION)
        J = read_accessor(g, p.attributes.JOINTS_0).astype(np.int32)
        W = read_accessor(g, p.attributes.WEIGHTS_0).astype(np.float64)
        self.jidx = J
        self.jw = W

        # region vertex masks by dominant bone
        # NOTE: JOINTS_0 values index into skin.joints (the array), not node indices
        dom = self.jidx[np.arange(len(self.jidx)), np.argmax(self.jw, axis=1)]
        node_names = {i: self.nodes[jn].name for i, jn in enumerate(self.joint_nodes)}

        def mask_for(bones):
            ids = {k for k, v in node_names.items() if v in bones}
            return np.where(np.isin(dom, list(ids)))[0]

        self.foot_v = mask_for(FOOT_BONES)
        self.hand_v = mask_for(HAND_BONES)
        self.head_v = mask_for(HEAD_BONES)
        self.torso_v = mask_for(TORSO_BONES)

        # rest-pose radii
        world_rest = self.fk({n: self.rest_q[n] for n in self.joint_nodes}, hip_delta=(0, 0, 0))
        self.head_rest_pos = world_rest[self.name_to_node["Head"]][:3, 3]
        head_d = np.linalg.norm(self.pos[self.head_v] - self.head_rest_pos, axis=1) if len(self.head_v) else np.array([0.15])
        self.head_radius = float(np.quantile(head_d, 0.98)) * 0.95 + 0.01 if len(head_d) else 0.15
        self.torso_bones = [self.name_to_node[b] for b in ("Spine01", "Spine02") if b in self.name_to_node]
        torso_pts = self.pos[self.torso_v]
        spine01 = world_rest[self.torso_bones[0]][:3, 3] if self.torso_bones else np.zeros(3)
        torso_d = np.linalg.norm(torso_pts - spine01, axis=1) if len(torso_pts) else np.array([0.12])
        self.torso_radius = float(np.quantile(torso_d, 0.85)) + 0.01 if len(torso_d) else 0.12

    def _topo_order(self):
        """Parents strictly before children (DFS from parentless roots)."""
        roots = [i for i in range(len(self.nodes)) if i not in self.parent]
        order, seen = [], set()
        stack = list(roots)
        while stack:
            n = stack.pop()
            if n in seen:
                continue
            # defer until parent processed
            p = self.parent.get(n)
            if p is not None and p not in seen:
                continue
            seen.add(n)
            order.append(n)
            stack.extend(self.children.get(n, []))
            if len(order) > len(self.nodes):
                break
        if len(order) < len(self.nodes):
            # fall back: append remaining (should not happen in well-formed glTF)
            order.extend([i for i in range(len(self.nodes)) if i not in seen])
        return order

    def fk(self, local_quats: dict, hip_delta) -> dict:
        """Return node -> world matrix for skin joints."""
        hip_node = self.name_to_node.get("Hip")
        out = {}
        world = {}
        for n in self.order:
            t = self.rest_t[n]
            if n is not None and n == hip_node:
                rest_h = max(0.05, self.rest_t[n][2])
                t = np.array(
                    [
                        t[0] + hip_delta[0] * rest_h,
                        t[1] + hip_delta[1] * rest_h,
                        t[2] * (1.0 + hip_delta[2]),
                    ]
                )
            q = local_quats.get(n, self.rest_q[n])
            local = trs_to_mat(t, q, self.rest_s[n])
            p = self.parent.get(n)
            world[n] = local if p is None or p not in world else world[p] @ local
        out.update({n: world[n] for n in self.joint_nodes if n in world})
        return out

    def skin(self, world: dict, verts: np.ndarray) -> np.ndarray:
        mats = np.stack([world[jn] @ self.ibm[jn] for jn in self.joint_nodes])  # (J,4,4)
        J = self.jidx[verts]  # (N,4)
        W = self.jw[verts]  # (N,4)
        V = self.pos[verts]  # (N,3)
        Vh = np.concatenate([V, np.ones((len(V), 1))], axis=1)  # (N,4)
        acc = np.zeros((len(V), 4))
        for k in range(4):
            b = J[:, k]
            w = W[:, k : k + 1]
            acc += w * np.einsum("nij,nj->ni", mats[b], Vh)
        return acc[:, :3]


def load_clips():
    manifest = json.load(open(CLIP_JSON))
    raw = open(CLIP_BIN, "rb").read()
    return manifest, raw


def sample_clip(manifest, raw, clip_id):
    entry = manifest["clips"][clip_id]
    buf = np.frombuffer(raw, dtype="<i2", count=entry["byteLength"] // 2, offset=entry["byteOffset"]).astype(np.float64)
    stride = manifest["strideShorts"]
    nb = len(manifest["bones"])
    frames = entry["frameCount"]
    quats = np.zeros((frames, nb, 4))
    hip = np.zeros((frames, 3))
    for f in range(frames):
        base = f * stride
        hip[f] = buf[base : base + 3] / 10000.0
        q = buf[base + 3 : base + 3 + nb * 4].reshape(nb, 4) / 32767.0
        quats[f] = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-9)
    return quats, hip, entry


def audit_model(model_id: str, path: str, manifest, raw) -> list:
    rig = ModelRig(path)
    rows = []
    name_to_joint = {rig.nodes[jn].name: jn for jn in rig.joint_nodes}
    manifest_to_joint = {}
    for i, bname in enumerate(manifest["bones"]):
        jn = name_to_joint.get(bname)
        if jn is not None:
            manifest_to_joint[i] = jn

    for clip_id, entry in manifest["clips"].items():
        src = entry.get("source")
        quats, hip, _ = sample_clip(manifest, raw, clip_id)
        worst = {"ground": (0, 0.0, 0), "head": (0, 1e9, 0), "torso": (0, 1e9, 0)}
        for f in range(quats.shape[0]):
            local_q = {jn: quats[f, i] for i, jn in manifest_to_joint.items()}
            world = rig.fk(local_q, tuple(hip[f]))
            # 1. ground penetration on foot verts
            if len(rig.foot_v):
                fv = rig.skin(world, rig.foot_v)
                below = fv[:, 1] < -0.004
                n_below = int(below.sum())
                min_y = float(fv[:, 1].min())
                if n_below > worst["ground"][0] or (n_below == worst["ground"][0] and min_y < worst["ground"][1]):
                    worst["ground"] = (n_below, min_y, f)
            # 2. hands inside head ball
            if len(rig.hand_v) and len(rig.head_v):
                hv = rig.skin(world, rig.hand_v)
                head_pos = world[name_to_joint["Head"]][:3, 3]
                d = np.linalg.norm(hv - head_pos, axis=1)
                inside = d < rig.head_radius
                n_in = int(inside.sum())
                if n_in > worst["head"][0]:
                    worst["head"] = (n_in, float(d.min()), f)
            # 3. hands inside torso capsule (segment Spine01..Spine02)
            if len(rig.hand_v) and rig.torso_bones:
                hv = rig.skin(world, rig.hand_v)
                a = world[rig.torso_bones[0]][:3, 3]
                b = world[rig.torso_bones[1]][:3, 3] if len(rig.torso_bones) > 1 else a
                ab = b - a
                abn2 = max(1e-9, float(ab @ ab))
                t = np.clip(((hv - a) @ ab) / abn2, 0.0, 1.0)
                proj = a + t[:, None] * ab
                dmin = np.linalg.norm(hv - proj, axis=1)
                inside = dmin < rig.torso_radius
                n_in = int(inside.sum())
                if n_in > worst["torso"][0]:
                    worst["torso"] = (n_in, float(dmin.min()), f)
        rows.append((model_id, clip_id, src, worst, entry["frameCount"]))
    return rows


def main():
    manifest, raw = load_clips()
    all_rows = []
    for mid, path in MODELS.items():
        print(f"auditing {mid} ...", file=sys.stderr)
        all_rows.extend(audit_model(mid, path, manifest, raw))

    lines = [
        "# Deform / Penetration Audit Report",
        "",
        "Numeric reconstruction of the packed mocap clips (numpy FK + LBBS skinning,",
        "same `pet_clips.bin` data the web runtime plays) for the three Tripo-rig",
        "models. jingjing (23-bone chibi) plays the same clips through a retarget",
        "layer and is covered separately by geometry cleanup + Blender weight fixes.",
        "",
        "Metrics per clip (worst frame across the whole clip):",
        "- **ground**: skinned foot/toe verts below y = -4mm (count, min y, frame)",
        "- **head**: skinned hand verts inside the head+hair rest ball (count, min dist, frame)",
        "- **torso**: skinned hand verts inside the Spine01-Spine02 capsule (count, min dist, frame)",
        "",
    ]
    cur = None
    for mid, clip, src, w, frames in all_rows:
        if mid != cur:
            lines.append(f"\n## {mid}\n")
            lines.append("| clip | source | frames | ground (n, minY@f) | head (n, dMin@f) | torso (n, dMin@f) |")
            lines.append("|---|---|---|---|---|---|")
            cur = mid
        g = f"{w['ground'][0]}, {w['ground'][1]:+.3f}@{w['ground'][2]}"
        h = f"{w['head'][0]}, {w['head'][1]:.3f}@{w['head'][2]}"
        t = f"{w['torso'][0]}, {w['torso'][1]:.3f}@{w['torso'][2]}"
        lines.append(f"| {clip} | {src} | {frames} | {g} | {h} | {t} |")

    # summary of offenders
    lines.append("\n## Actionable findings\n")
    bad_ground = [r for r in all_rows if r[3]["ground"][0] > 0]
    bad_head = [r for r in all_rows if r[3]["head"][0] > 0]
    bad_torso = [r for r in all_rows if r[3]["torso"][0] > 0]
    lines.append(f"- clips with ground penetration: {len(bad_ground)} of {len(all_rows)}")
    lines.append(f"- clips with hand-in-head events: {len(bad_head)} of {len(all_rows)}")
    lines.append(f"- clips with hand-in-torso events: {len(bad_torso)} of {len(all_rows)}")
    if bad_ground:
        lines.append("\nGround-penetrating clips (engine fix candidate: toe-Y ground clamp on root lift):")
        for mid, clip, src, w, _f in bad_ground[:8]:
            lines.append(f"  - {mid}/{clip}: {w['ground'][0]} verts, min y {w['ground'][1]:+.3f} @ frame {w['ground'][2]}")
    if bad_head:
        lines.append("\nHand-through-head clips (fix candidate: tighten alignArmBone clearance clamps / Blender weight review):")
        for mid, clip, src, w, _f in bad_head[:8]:
            lines.append(f"  - {mid}/{clip}: {w['head'][0]} verts, min dist {w['head'][1]:.3f} @ frame {w['head'][2]}")
    if bad_torso:
        lines.append("\nHand-through-torso clips:")
        for mid, clip, src, w, _f in bad_torso[:8]:
            lines.append(f"  - {mid}/{clip}: {w['torso'][0]} verts, min dist {w['torso'][1]:.3f} @ frame {w['torso'][2]}")

    lines.append(
        """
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
"""
    )

    out = os.path.join(ROOT, "docs", "deform-audit-report.md")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    print(f"wrote {out}", file=sys.stderr)


if __name__ == "__main__":
    main()
