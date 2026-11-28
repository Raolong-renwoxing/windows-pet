# Windows 3D Desktop Pet Workspace Rules

## 1. Environment & Toolchain Constraints
- **Shell (Windows PowerShell 5.1)**: Never chain commands with `&&` (syntax error). Use `; if ($LASTEXITCODE -eq 0) { ... }`. Invoke quoted executables with `&`, e.g. `& "D:\Blender\blender.exe"`.
- **C# Host Compiler (`csc.exe`, .NET Framework 4.x)**: All `host/src/*.cs` files MUST use **C# 5 syntax only** — no `$""` string interpolation, no `?.`, no `=>` expression-bodied members, no `out var`. Use `NativeMethods.POINT` for `GetCursorPos`. Kill any running `JingjingPet` process before compiling `dist\JingjingPet.exe`.
- **Blender 5.3.0 (`D:\Blender\blender.exe`)**: Ships with `BLENDER_EEVEE` only (**no Cycles**). Never call `bpy.ops.object.bake`; use `mathutils.bvhtree.BVHTree` + NumPy for AO baking and unlit `ShaderNodeEmission` (`Standard` view transform) for orthographic texture baking. Use `nt.interface.new_socket(...)` (not `nt.inputs.new`) for Blender 5.x `ShaderNodeTree` sockets.
- **pnpm v12**: Keep native build packages (`sharp`, `esbuild`) listed under `onlyBuiltDependencies` in `pnpm-workspace.yaml`.

## 2. Source Asset Protection
- Treat raw source assets (`20261127224916_22c24036.glb`, `女性3d模型人像.glb`, `jingjing-chaochao-multiview-v2/`) as **strictly read-only**. Write all intermediate and production artifacts only under `assets/` and `web/public/`.

## 3. 3D Editing & Verification Invariants
- **Inspect & Measure Before Editing**: Before writing rigging, pose, shader, or prop-placement code for any 3D character, first inspect its raw node hierarchy, skin weights, facing axis, Y-slice `maxZ` bounds, and a Blender front/face/hand close-up render. Never guess rotation signs or clearances.
- **Dual-Angle Visual Verification**: Any change to 3D models, shaders, lighting, IK, or keyboard layout MUST be visually verified in the browser across **Front Idle**, **3/4 Side View** (confirming zero clipping, accurate palm/thumb orientation, and clean hair/shoulder deformation), **Typing**, and **Keyboard-OFF Standing** — plus a live native `dist\JingjingPet.exe` smoke test (`Alive=True`, `Vis=True`, `ExStyle=0x8200088`, no `startup.log`).
