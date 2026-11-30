# 3D 模型修复：Worker Agent 交接包

本目录是对四个正式角色、双人场景和 3D 键盘的**工作说明**，不是已完成的修复。它把用户提供的两张画面、代码检查和后续验收要求转换成可执行任务。遵守仓库根目录 `AGENTS.md`；发生冲突时以其规则为准，并先阅读 `.agents/skills/3d-pet-asset-pipeline/SKILL.md`。涉及原生宿主时再读 `.agents/skills/win32-dcomp-webview2-pet/SKILL.md`。

## 阅读顺序

0. [WORKER-PROMPT.md](WORKER-PROMPT.md)：可直接交给 worker 的任务指令。
1. [01-observations.md](01-observations.md)：用户图中的现象、确定事实和待验证假设。
2. [02-work-orders.md](02-work-orders.md)：按依赖排序的任务单、文件责任区和交接规则。
3. [03-implementation.md](03-implementation.md)：脸、颈、手、资产与运行时的实施方法。
4. [04-verification.md](04-verification.md)：命令、截图矩阵、测试、Windows 原生验收及阻塞报告。
5. [05-progress-template.md](05-progress-template.md)：每个任务的记录模板。
6. `inventory.mjs`：只读 GLB/动画清单；无第三方依赖，不改资产。`inventory.test.mjs` 检验清单脚本基本行为。

## 先做什么

- 阅读仓库状态和用户要求，别覆盖其他未提交更改。**只在当前会话分支上工作**；是否提交/推送遵循当前用户指令。
- 从仓库根目录运行 `node docs/3d-repair-worker/inventory.mjs` 和 `node --test docs/3d-repair-worker/inventory.test.mjs`，记录输出与执行环境。
- 先取得实际视觉基线：四个单人及两种双人模式的正面、3/4、打字与关闭键盘站立；如有 Blender MCP，也先做只读检查与近景，禁止猜骨骼方向。不能执行就记录阻塞，**不要声称通过**。
- 原始源资产严格只读。没有源文件时可检查 `web/public/models/`，不要假装拥有可重建模型的源文件。必要时请求源文件/具备 Blender 和 Windows 的环境；可做的独立代码修复与被阻塞的资产工作分开报告。
- 当前生产角色是 `jingjing`（Q 静静）、`chaochao`（Q 超超）、`tripo`（写实静静）、`chao_real`（写实超超）四个槽位。`web/public/models/girl_casual.glb` 是本地新增的可选角色，尚未进入生产槽位；任何涉及它的工单、`modelProfiles` 标定和验证都必须单独确认，不能因为文件存在就算作已接入。

## 参考画面与隐私

对话里用户提供了写实双人和 Q 版双人截图；本包根据当时截图写了观察，并未将包含用户桌面背景的截图复制入 Git。附件的临时路径**不保证跨会话存在**。需要对照时向用户请求重新提供，或经同意后将脱敏截图放在被忽略的 `browser_evidence/`；不要将个人桌面截图默认提交。

## 依赖与工具限制

- 当前项目的素材重建脚本固定使用 `D:\Blender\blender.exe`，源文件位于被忽略的 `assets/source-models/`；`CHAO_REAL_GLB` 可覆盖写实超超源路径，仍须视为只读。
- Blender MCP 可用与否取决于具体 worker 环境。没有 MCP 不代表 Blender 一定不存在；先检查。Blender 不可用时不得伪造渲染或资产验收。
- Blender 5.3 工作区规则：EEVEE、Standard/Emission；不得依赖 Cycles 或 `bpy.ops.object.bake`。中间产物放 `assets/` 或忽略的证据目录，正式资产遵循既有 `web/public/` 管线。
- 3D 变更必须有浏览器四视图及 Windows 原生 smoke 证据；若缺环境，只能标记 **BLOCKED / 未验收**，不能把单测通过写成视觉通过。

## 清单脚本

```powershell
node docs/3d-repair-worker/inventory.mjs
node --test docs/3d-repair-worker/inventory.test.mjs
```

`inventory.mjs` 是只读清单，`inventory.test.mjs` 覆盖三类行为：生产角色槽位固定为 `jingjing / chaochao / tripo / chao_real`；可选角色（当前是 `girl_casual`）只报告存在性与自身错误，绝不作为生产槽位断言；`readGlb` 对畸形容器（错误 total、未对齐 JSON chunk、越界 BIN chunk、非 GLB 魔数）抛错而不是信任文件头。

若要保留报告，自己选择忽略目录，例如 `New-Item -ItemType Directory -Force browser_evidence` 后：

```powershell
node docs/3d-repair-worker/inventory.mjs > browser_evidence/inventory.txt
if ($LASTEXITCODE -ne 0) { throw 'inventory failed' }
```

PowerShell 5.1 的 `>` 写 UTF-16，直接当 JSON 解析会失败；需要重定向时用 `.txt` 后缀或 `Out-File -Encoding utf8`，或直接用 Node 读取 `execFileSync` 的 stdout。

`sourceStatus.rebuildable=false`（`sourceStatus.missing` 非空）表示本机没有全部原始素材，**整条资产管线无法从此环境重放**；这只说明重建受限，不改变 `web/public/models/` 中已提交 GLB 作为运行时权威的事实。仓库虽无源文件，`build:*` 仍会覆盖正式资产，见实施手册 E 节。

清单仅检查 GLB 容器元数据、动画分段与源文件是否存在；**不**检查权重正确性、截图、动作穿模、贴图真实性或 native 行为。完整权重/尺寸检测仍须运行 `pnpm run test`。不要根据清单通过宣称模型已验收。
