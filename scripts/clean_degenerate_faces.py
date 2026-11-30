#!/usr/bin/env python3
"""
Remove degenerate triangles (zero-area slivers / repeated-vertex faces) from
the production GLB models, in place.

- Only the index buffer is rewritten: vertex attributes (positions, normals,
  UVs, JOINTS_0/WEIGHTS_0) are untouched, so skinning and materials are safe.
- Faces are kept in original order; only degenerate ones are dropped.
- The new index buffer is appended to the binary blob with proper alignment;
  the old accessor/bufferView stay (orphaned, spec-valid, negligible size).

Verify afterwards: `node scripts/verify-asset.mjs` + `python3 /tmp/model_diag2.py`.
"""
import os
import sys

import numpy as np
from pygltflib import Accessor, BufferView, GLTF2

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = [
    os.path.join(ROOT, "web/public/models/chao_real.glb"),
    os.path.join(ROOT, "web/public/models/chaochao.glb"),
    os.path.join(ROOT, "web/public/models/jingjing.glb"),
    os.path.join(ROOT, "web/public/models/tripo_girl.glb"),
]

AREA_EPS = 1e-14
EDGE_EPS = 1e-9
COMP = {5121: "u1", 5123: "u2", 5125: "u4"}
COMP_NP_LE = {5121: "|u1", 5123: "<u2", 5125: "<u4"}


def read_indices(g: GLTF2, acc_idx: int) -> np.ndarray:
    acc = g.accessors[acc_idx]
    bv = g.bufferViews[acc.bufferView]
    blob = g.binary_blob()
    off = (bv.byteOffset or 0) + (acc.byteOffset or 0)
    dt = np.dtype(COMP[acc.componentType]).newbyteorder("<")
    return np.frombuffer(blob, dtype=dt, count=acc.count, offset=off).copy()


def read_positions(g: GLTF2, acc_idx: int) -> np.ndarray:
    acc = g.accessors[acc_idx]
    bv = g.bufferViews[acc.bufferView]
    blob = g.binary_blob()
    off = (bv.byteOffset or 0) + (acc.byteOffset or 0)
    arr = np.frombuffer(blob, dtype="<f4", count=acc.count * 3, offset=off)
    return arr.reshape(-1, 3).astype(np.float64)


def tri_areas(v: np.ndarray, tri: np.ndarray) -> tuple:
    a = np.linalg.norm(v[tri[:, 1]] - v[tri[:, 0]], axis=1)
    b = np.linalg.norm(v[tri[:, 2]] - v[tri[:, 1]], axis=1)
    c = np.linalg.norm(v[tri[:, 0]] - v[tri[:, 2]], axis=1)
    s = (a + b + c) / 2.0
    area2 = np.maximum(s * (s - a) * (s - b) * (s - c), 0.0)
    dup = np.any(np.stack([a, b, c], 1) <= EDGE_EPS, axis=1)
    return area2, dup


def clean_glb(path: str) -> None:
    name = os.path.basename(path)
    g = GLTF2().load(path)
    exts_before = list(g.extensionsUsed or [])
    print(f"\n== {name} extensionsUsed={exts_before}")

    blob = bytearray(g.binary_blob())
    removed_total = 0
    for mi, mesh in enumerate(g.meshes):
        for pi, prim in enumerate(mesh.primitives):
            if prim.indices is None or prim.attributes.POSITION is None:
                continue
            idx = read_indices(g, prim.indices)
            if len(idx) == 0 or len(idx) % 3 != 0:
                continue
            pos = read_positions(g, prim.attributes.POSITION)
            tri = idx.reshape(-1, 3)
            area2, dup = tri_areas(pos, tri)
            bad = (area2 <= AREA_EPS) | dup
            n_bad = int(bad.sum())
            if n_bad == 0:
                continue
            keep = tri[~bad].reshape(-1)

            comp_type = g.accessors[prim.indices].componentType
            max_idx = int(keep.max()) if len(keep) else 0
            if comp_type == 5121 and max_idx > 255:
                comp_type = 5123
            if comp_type == 5123 and max_idx > 65535:
                comp_type = 5125

            # append aligned new bufferView
            pad = (-len(blob)) % 4
            blob.extend(b"\x00" * pad)
            bv_off = len(blob)
            data = np.asarray(keep, dtype=COMP_NP_LE[comp_type]).tobytes()
            blob.extend(data)
            while len(blob) % 4:
                blob.extend(b"\x00")

            bv = BufferView()
            bv.buffer = 0
            bv.byteOffset = bv_off
            bv.byteLength = len(data)
            g.bufferViews.append(bv)

            acc = Accessor()
            acc.bufferView = len(g.bufferViews) - 1
            acc.byteOffset = 0
            acc.componentType = comp_type
            acc.count = len(keep)
            acc.type = "SCALAR"
            acc.min = [int(keep.min())]
            acc.max = [int(keep.max())]
            g.accessors.append(acc)
            prim.indices = len(g.accessors) - 1

            removed_total += n_bad
            print(f"  mesh[{mi}].prim[{pi}]: faces {len(tri)} -> {len(tri) - n_bad} (-{n_bad})")

    if removed_total == 0:
        print("  nothing to remove")
        return

    # rebuild binary chunk
    g.set_binary_blob(bytes(blob))
    buf = g.buffers[0]
    buf.byteLength = len(blob)
    # pygltflib recomputes the GLB container on save()
    out = os.path.join(ROOT, "web/public/models", name[:-4] + ".clean.glb")  # must keep .glb ext: pygltflib infers format from it
    g.save(out)
    os.replace(out, path)
    print(f"  total removed: {removed_total}; wrote {path}")


def verify(path: str) -> None:
    g = GLTF2().load(path)
    print(f"  [verify] {os.path.basename(path)}: buffers={len(g.buffers)} meshes={len(g.meshes)} skins={len(g.skins or [])} exts={list(g.extensionsUsed or [])}")


if __name__ == "__main__":
    for p in MODELS:
        clean_glb(p)
        verify(p)
    print("\ndone")
