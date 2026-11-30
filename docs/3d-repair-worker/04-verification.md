# 04｜验证操作与完成标准

## 1. 自动检查

在仓库根目录安装依赖后，PowerShell 5.1（不使用 `&&`）：

```powershell
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw 'install failed' }
node docs/3d-repair-worker/inventory.mjs
if ($LASTEXITCODE -ne 0) { throw 'inventory failed' }
node --test docs/3d-repair-worker/inventory.test.mjs
if ($LASTEXITCODE -ne 0) { throw 'inventory tests failed' }
pnpm run test
if ($LASTEXITCODE -ne 0) { throw 'tests failed' }
pnpm run build:web
if ($LASTEXITCODE -ne 0) { throw 'web build failed' }
```

`pnpm run test` 包含物理、剧情单测和 `verify-asset.mjs`，不包含所有视觉/IK 场景。新增功能要添加针对性自动测试并在报告列命令和结果；不要靠已有测试通过代替新功能的测试。各资产构建命令会输出/覆盖正式模型，仅在确认原始输入、Blender、备份和权限后调用；不可修改源文件。

`inventory.test.mjs` 不属于 `pnpm run test`，必须在第 1 步单独执行，否则清单脚本的重构不会被 CI 覆盖。`verify-asset.mjs` 成功时仍会在 stderr 打印 `Missing optional extension: KHR_materials_specular / clearcoat / sheen`，退出码为 0；这是 `@gltf-transform` 的读取提示，不是模型渲染失败，报告里按已知噪音记录，不要当成新问题。

预览：`pnpm run test` / `build:web` 之外的 `pnpm run build:asset|build:chao|build:tripo|build:chao-real` 会覆盖 `web/public/models/` 下的正式 GLB。**本仓库当前没有原始素材**（`assets/source-models/` 被 `.gitignore` 忽略，`inventory.mjs` 的 `sourceStatus.rebuildable` 会是 `false`），因此在无源环境执行这些命令会失败或部分破坏资产；先跑清单确认 `sourceInputs` 再决定，绝不能用它们"顺便重生成"。

## 2. 浏览器测试入口

- 本地运行 `pnpm run dev`。浏览器测试必须实际有 WebGL；查看控制台、网络失败、shader 错误。项目调试工具仅在非 WebView 浏览器入口启用。
- 浏览器底部调试栏可以切换四种单人模型（`jingjing`、`chaochao`、`tripo`、`chao_real`）与两种双人模式（`duo_real`、`duo_chibi`），共六个 `CharacterModelId`；以及待机/打字/摸头/瞌睡/拖拽、3D 键盘和正面/3/4。`window.__PET_DEBUG__` 暴露 `setModel`（异步）、`setPose`、`playClip`、`stopClip` 等，具体以 `web/src/main.ts` 为准；`setPose('typing')` 是演示触发，不代表全部键位与双人状态都已测过。实际输入额外测试，勿把 debug 状态与宿主行为混为一谈。
- `girl_casual` 不在 `CharacterModelId` 里，调试栏与 `setModel` 都选不到它；用它对标定或验收前，必须先把它接入 `modelProfiles.ts` 与类型，再在这个 PR 之外的变更里决定是否进生产。
- 有代理预览时服务器绑定 `0.0.0.0`，且 Vite 必须显式允许实际预览 host；当前配置只默认允许 localhost，可用 `VITE_ALLOWED_HOSTS` 环境变量设置**真实**预览主机名后重启。浏览器端勿连接 localhost 服务。没有可用浏览器则标 BLOCKED。
- 固定分辨率、设备像素比、质量、模型、姿态、键位、相机、时间和特效状态；截全身、脸/颈、手/键盘近景。证据存 `browser_evidence/`（被忽略），交付路径或用户允许的脱敏图，不将用户桌面截图入库。

## 3. 最低场景矩阵

对 `jingjing`, `chaochao`, `tripo`, `chao_real` 分别验证：

| 场景 | 至少检查 |
|---|---|
| Front Idle，键盘开 | 脸/眼/下巴/头颈、左右手区、袖口、接触 |
| 左右 3/4 或可用侧视 | 手心/拇指、手腕、肘、键盘间距、下颌/领口、发肩；记录实际可用的视角 |
| Typing | 家排及左右远端、空格、连续键、组合键、按下/松开、快速切换 |
| Keyboard-OFF Standing | 站姿、肩袖、双手自然、脚部与服装 |
| Pet / sleep / drag | 头颈/表情、头发/衣领、键盘状态、回到输入 |
| 多个 full-body clips | 抬手、弯腰、转身、淡入/中断/淡出、脚/颈/袖/头发 |

对 `duo_real`、`duo_chibi` 追加上述主要场景，检查两个 actor 间距、相互遮挡、键盘、yaw、镜像和命中；至少测两种画质、模型切换及窗口比例变化。当前 UI 自带的是一个 3/4 preset；另一侧/纯侧面如需临时诊断要通过安全的调试方式设置并记录，不能把镜像当作真正改变观察视角。

脸部专项：Q 静静四张表情单独对比灰弧、眼圈、额头线和领口；写实二人用中性材质/实际材质对照，测试左/右转头、俯仰及低头打字。手专项：记录接触点与键帽表面关系（必要时在诊断模式测量），不得只靠正面图宣称零穿模。

## 4. Windows 原生构建与 smoke

需 Windows、WebView2 Runtime、依赖及 `csc.exe`，在 web 构建成功后运行：

```powershell
pnpm run build:host
if ($LASTEXITCODE -ne 0) { throw 'host build failed' }
```

按 `.agents/skills/win32-dcomp-webview2-pet/SKILL.md` 做原生 smoke：确认进程 Alive=True，overlay `Title='JingjingPetOverlay'`、`Vis=True`、`ExStyle=0x8200088`，检查 `dist/startup.log`；然后正常结束测试进程。记录运行前是否已有旧日志，不能把旧日志误认成本次结果；不要擅自删除用户日志。`host/build.ps1` 会停止正在运行的 JingjingPet 并重建 dist，执行前先确认允许。

同时实际检查透明、置顶、鼠标穿透/头部命中、双人及模型切换；浏览器 debug 不能替代 native。`ExStyle` 基准需在默认条件核对，若环境设置改变导致不同则如实记录。

验证脚本里**不要**用 `-ErrorAction Stop` 包住 `pnpm`/`node` 调用：这些 CLI 的进度文本走 stderr，在 PowerShell 5.1 下会变成 `NativeCommandError` 而中断脚本。用 `if ($LASTEXITCODE -ne 0) { throw ... }` 判断结果（本文件第 1 节即此写法）。

## 5. 通过、阻塞、回归

- 通过：现象已复现并改善；相关自动测试通过；四种必需视图、动作及 native 均有证据；其他角色没有明显回归。
- 阻塞：缺原始资产、Blender、真实浏览器/WebGL、Windows 或用户决策等。写明影响、可复现命令和可完成的下一步；未执行不叫通过。
- 报告包括改前后 hash、文件列表、具体测试与结果、各场景证据、剩余瑕疵、性能测量方法。严禁报告“零穿模”，除非已定义范围并逐项核验。
