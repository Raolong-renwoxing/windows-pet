# 03｜实施手册

## A. 只读诊断（所有 3D 修改前）

遵循 `AGENTS.md` 和 3D skill：先检查 raw node hierarchy、skin weights、facing axis、Y-slice `maxZ`、Blender 正面/脸/手特写。必须分清坐标空间（GLB 的 Y-up 与 Blender 导入后变换），通过节点 world matrix/逆绑定矩阵和 toe/foot 测方向，不根据左右命名猜测。没有原始模型时，记录“源资产不可用”，对现有正式 GLB 的诊断不能冒充原始资产诊断。

对于 Blender MCP：先确认能读取、截图、导入/导出的实际能力。对原始资产只读，在 `assets/` 建工作副本；不要直接改源文件。Blender 5.3 不用 Cycles、不用 `bpy.ops.object.bake`。截图需包含模型、姿态、视角；Blender 图只能辅助，最终渲染还须浏览器/宿主核验。

记录：GLB hash、材质分组、目标骨骼 world 位置、顶点权重、面部 UV 与法线、颈/躯干切片包围盒、手掌方向、键盘及顶点间距。同步权重/位置时关注重合 UV 接缝顶点；切勿全局平滑或无差别重算导致五官、头发、硬边损坏。

## B. Q 静静脸部与领口（W1）

1. 复现 `QJ-FACE-01/02`：分别截 normal、blink、happy、hunt；固定相机、光照和模型姿态。
2. 先用隔离实验比较：显示原材质 / Q 版 shader；切换面部贴图；仅关闭描边；显示法线；观察面部与身体接缝。确认灰弧与眼圈来自哪一层。实验开关应本地临时或设计成有测试覆盖的调试能力，勿泄露到正式体验。
3. 找到来源后选择最小修复：贴图覆盖和 UV 不准则修生成脚本；法线异常则局部处理；几何错误才修模型。避免直接把阴影涂白、扩大衣领或全局减小描边。
4. 额头细线和粉色领口同理。对照源资产与当前成品，检查两者是否共存；截图的特效、压缩和色彩管理不能当作网格瑕疵。
5. 导出后同时看 Q 静静的所有表情与 Q 超超，避免共享 shader 回归；侧面也要检查脸部区域是否露出原眼窝或接缝。

相关：`scripts/blender_refine.py`、`scripts/generate-expressions.mjs`、`web/src/scene/animeShader.ts`、`web/src/scene/jingjingRig.ts`。

## C. 打字、键盘、IK（W2）

1. 阅读 `miniKeyboard3d.ts`、`jingjingRig.ts`、`ikSolver.ts`、`modelProfiles.ts` 和 `petScene.ts` 的调用顺序。**现状**：`MiniKeyboard3D.update()` 末尾已 `this.group.updateMatrixWorld(true)`，`petScene` 也是先 `keyboard3d.update(dt)` 再 `rig.update(...)`，所以当帧坐标当前有效。先用一个纯 Three.js 回归测试把这个顺序锁住（构造旋转/平移/缩放的祖先 + 键帽下压，断言 `getKeySurfaceWorldPos` 返回真实 world matrix 推导值），而不是先去"修"一个已经不存在的刷新缺失。
2. 一旦要动刷新时机：确保祖先、键盘、键帽世界矩阵都是当前值，不要只更新某个子节点而遗留过期祖先，也不要依赖上一帧 renderer 更新。构造纯 Three.js 测试可避免依赖 WebGL。证明回归测试在错误顺序下失败、在正确顺序下通过。
3. 区分 IK 的数学目标、手腕、手指骨及最终可见表面。当前辅助放大计算长度不等于骨骼真实伸长；评估远键并记录无法到达的情况。先研究真实手掌和拇指的局部轴，再调整极向量及腕姿态；不要声称绝对零穿模。
4. 分别为 `jingjing`、`chaochao`、`tripo`、`chao_real` 调键盘和 IK，覆盖正面及两侧。双人模式角色本身存在 yaw，测世界/局部 pole 的转换与空格偏移方向。
5. 检查手追踪过渡、键帽动画下压、松键回位、键盘隐藏、拖拽与 clip 混合。拖拽时 IK 已退出（`wantKb` 含 `isDragging`）但键盘仍可见（可见条件只看 `showKeyboard3d` 与 `isPlayingFullBodyClip`），这处不一致需要用户先定产品意图再改。
6. 真正逐指动画需要新骨架/权重/控制链，列为独立变更并征得同意，基础 IK 修复不假装五指存在。

## D. 写实头颈（W3）

对 `tripo_girl` 和 `chao_real` 分开执行：正面、两侧 3/4、侧面和背面；姿态包括 rest、左右转头、低头、抬头、侧倾、打字及 clip。检查颈/头/衣领轮廓、颈部切片、骨骼轴、NeckTwist01/02/Head 权重、下颌阴影、领口间隙、法线/材质色差。先比较中性材质和原材质，识别真实造型与渲染造成的视觉差异。

选择最小修复：网格形状确实异常才局部改；变形集中才调整权重及日常姿态分配；材质异常则修分类/贴图/法线。修改骨骼 rest pose 或层级前评估现有 41 骨 clip 的局部四元数播放、动画采样、逆绑定矩阵，证明所有动作不倒退。颈旋转和躯干 lean 分层不可叠加失控。不要机械拉长/缩细脖子或用静态正面替代动态验证。

相关：`scripts/blender_refine_tripo.py`、`scripts/blender_refine_chao_real.py`、`web/src/scene/jingjingRig.ts`、`web/src/scene/clipPlayer.ts`、`web/src/scene/animeShader.ts`。

## E. 可重建资产和兼容性（W1/W3/W4/W5）

- 优先修改仓库已有管线，让源资产 + 脚本可重新生成正式 GLB/贴图。中间过程保存在忽略目录；不要将 Blender UI 手工改动作为唯一来源。如果仅能手工修改，应明确标记不可重现，交付可编辑工程/步骤并请求认可。
- 保留/验证节点名、皮肤、层级、bind matrix、材质、UV、动画兼容；不要一味套用另一人物的坐标阈值。`scripts/verify-asset.mjs` 对大小、面数、骨骼名称、贴图等有既有限制；必要的规则变更须解释并补测试。
- 给写实模型新增 morph 前先核对导入/export、Three.js morph dictionary 和运行时驱动；当前眨眼时钟依赖 Q 脸材质，不能仅增加 shape key 就宣称写实自动眨眼。按需测试睡眠、摸头、打断以及 clip 与 morph 的混合。
- 不将 GLB 里嵌入的引用贴图被运行时替换后未用的副本误认为已清理；处理共享贴图及材质资源时注意释放与复用，避免引入内存泄漏。
