# Blender 变形修复操作手册（Windows 本地）

> 目标读者：在 Windows 上有 `D:\Blender\blender.exe`（5.3.0）的操作者。
> 本手册配合 `scripts/blender_deform_fix.py` 与 `docs/deform-audit-report.md` 使用。
> **铁律（来自 AGENTS.md）**：先审计再修改，永远不要猜旋转符号；任何模型/骨骼/权重改动必须经过
> Front Idle / 3-4 Side / Typing / Keyboard-OFF 四视角视觉验证 + `dist\JingjingPet.exe` 冒烟测试。

## 为什么沙盒修不了、Blender 才能修的部分

| 问题 | 根因 | 修复位置 |
|------|------|----------|
| 手肘/手腕"糖果纸"卷曲 | 模型缺 twist 骨（jingjing 只有 23 骨，无 ForearmTwist） | Blender：加骨+重刷权重，或运行时钳制 |
| 头发/披风在动画中绷直、穿插 | 权重带太窄（HairL/R、CapeL/R/C 只影响一小条） | Blender：权重平滑（本工具包 `--smooth`） |
| 手掌/拇指朝向错误 | 手骨 roll / rest axis 与管线假设不一致 | Blender：按审计数值改 roll，不靠猜 |
| 大动作剪辑肩部变形崩坏 | 上臂+锁骨权重硬缝 | Blender：权重平滑 + （可选）微调 IK 钳制参数 |

## 步骤 0：备份

GLB 均已入库，`git checkout -- web/public/models/<file>.glb` 可随时回滚。仍建议先复制一份：

```powershell
Copy-Item "web\public\models\jingjing.glb" "$env:TEMP\jingjing.glb.bak"
```

## 步骤 1：审计（只读，不改动）

```powershell
& "D:\Blender\blender.exe" --background --python "scripts\blender_deform_fix.py" -- "web\public\models\jingjing.glb"
```

输出四个区块：
1. **BONE INFLUENCE AUDIT** — 每根骨影响了多少顶点、权重范围。`verts=0`（死骨）或 `w` 下限过高（硬缝）是嫌疑点。
2. **TWIST BONE CHECK** — `WARN ... NO twist bones` 表示该肢体在大旋转下会卷曲。jingjing 的 ForearmL/R、chao 系的 Calf 等要重点看。
3. **PALM ORIENTATION** — 手骨的 roll 和 rest 轴。**把这两个数值记下来**，在 Blender 前视图里对着模型看手心朝向，与 `web/src/scene/jingjingRig.ts` 里 `handPitch/handRoll`（ikCfg）的符号假设比对。不改代码前先确认假设错了再改。
4. **HAIR / CAPE COVERAGE** — 影响顶点数过少的发/披风骨 = 穿插风险；`UNUSED!` 表示这根骨没有权重（摆动代码对它无效）。

## 步骤 2：权重平滑（修复头发穿插 / 手肘崩坏）

```powershell
& "D:\Blender\blender.exe" --background --python "scripts\blender_deform_fix.py" -- "web\public\models\jingjing.glb" --smooth "HairL,HairR,CapeL,CapeR,CapeC" --passes 3 --strength 0.5 --out "web\public\models\jingjing_smoothed.glb"
```

- 先对**头发/披风**（穿插主诉）和**前臂/上臂**（糖果纸）各跑一轮，每次只列 3-5 根骨。
- `--passes 2-4`、`--strength 0.4-0.6` 是安全区间；数字越大越"糊"，过度平滑会让变形发软。
- 输出建议先用 `_smoothed.glb` 新文件名，验证通过再覆盖正式文件。

**验证**（每次导出后必做，AGENTS.md 双视角规则）：
```powershell
pnpm run build:web
pnpm run build:host
# 运行 dist\JingjingPet.exe，逐项检查：
# 1. Front Idle  2. 3/4 侧视角（零穿插、掌心拇指朝向、发/肩变形干净）
# 3. Typing      4. Keyboard-OFF 站立   5. 触发几个剧情动作（dance_01/box_01/cry）
```

## 步骤 3：手掌朝向修正（只在审计证明假设错误时做）

1. 打开 Blender GUI，导入 GLB，进入 **Front 视图**（Numpad 1）。
2. 选中手骨，看局部坐标轴（启用量叠加层 → Axes）。
3. 若手心朝向与 rig 的 `ikCfg.handPitch/handRoll` 假设相反：在**骨骼编辑模式**改 roll（`Ctrl+N` → View/Z 等），**不要**在姿态模式旋转手骨（那会破坏 rest pose 与运行时 IK 的配合）。
4. 重新跑步骤 1 审计，确认新 roll 值，然后走步骤 2 的验证流程。

## 步骤 4：加 twist 骨（jingjing 手肘卷曲的根治，进阶）

1. Blender 中对 `ForearmL/R` 各在中间加一根子骨（Extrude 到前臂中部），命名 `ForearmTwistL01` 等。
2. 用 Weight Paint 模式把前臂远端一半的权重按比例分给 twist 骨（或用 Weight Transfer）。
3. 给 twist 骨加 Copy Rotation 约束（目标 = 同侧 Forearm，Z 轴 0.5 权重）实现自动扭转分配。
4. 导出后必须重跑 `scripts/audit_deform.py`（新增骨不影响 clip 数据，因为 clip 按 41 骨名驱动）+ 全套视觉验证。
5. 运行时无需改代码：three.js 按节点名驱动，多出的骨静止即可。

## 已知限制（诚实说明）

- **Corrective Smooth 修改器无法导出到 glTF**——只能作为 Blender 内预览工具，判断"哪些骨需要平滑"。真正可导出的修复手段是权重平滑。
- 本工具包**不**处理重拓扑/减面（那是精度而非变形问题）；不做 AO 重烘（`bpy.ops.object.bake` 被项目规则禁用，现有的烘焙管线独立于此）。
- 权重平滑对**蒙皮顶点数**无影响，对退化面清理过的模型（本 PR 已清 jingjing 1104 个）无冲突。

## 与运行时的分工

| 层 | 谁负责 | 现状 |
|----|--------|------|
| 脚穿地 | 运行时（jingjingRig.ts 9.5 地面钳制） | 本 PR 已实施 |
| 退化面闪烁 | 沙盒（clean_degenerate_faces.py） | 本 PR 已实施 |
| 头发/披风/手肘权重 | Blender 工具包 | 本手册 |
| 手掌朝向 | Blender 审计 + rig ikCfg 参数 | 本手册 + 现有代码 |
| 剧情剪辑里手穿头/穿躯干 | 大多是有意动画（见审计报告"解读"节） | 无需修 |
