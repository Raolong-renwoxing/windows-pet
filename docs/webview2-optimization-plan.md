# WebView2 架构优化方案（JingjingPet）

> 状态：评审稿 · Phase 1 已实施（见 PR #2） · 基于 `arena/d14101ad-windows-pet`（含 PR #2 全部改动） · 2026-11-30

---

## 1. 现状架构

```
WinForms OverlayWindow（WS_EX_NOREDIRECTIONBITMAP + TOOLWINDOW + TOPMOST，动态点击穿透）
 ├─ IDCompositionDevice / Target / Visual（DComp 可视树，根视觉)
 ├─ CoreWebView2CompositionController（视觉托管模式）
 │    └─ 完整 Chromium 进程树（browser / GPU / renderer / utility…约 5-7 个进程）
 │        └─ https://pet.local/index.html（SetVirtualHostNameToFolderMapping）
 │            ├─ three.js WebGL 场景（4 个 GLB 角色，动漫 shader / PBR 双管线）
 │            ├─ Canvas2D 特效层（独立 fx-canvas，每帧叠加合成）
 │            └─ DOM HUD（按键徽章 / 跑马灯 / 统计 / 剧情气泡）
 ├─ RawInput(WM_INPUT) + WH_KEYBOARD_LL 低级钩子 → InputEngine 队列
 ├─ WinForms Timer 16ms → OnTick：输入 drain / 光标采样 / hit-test / 防抖落盘
 └─ 消息通道：PostWebMessageAsJson（JavaScriptSerializer 反射序列化）⇄
              window.chrome.webview.postMessage
```

已落地的优化（PR #2）：hidden-pause（rAF 全停）、输入批处理、注册表防抖、HUD DOM 降频、粒子 sprite 化、tiered GPU quality（auto/high/medium/low，low 档关 IBL/outline/阴影、30fps 上限）。

## 2. 成本定性分析（按问题排序）

| # | 成本点 | 现状 | 量级评估 |
|---|--------|------|----------|
| 1 | **可见但空闲时仍 30fps 常驻渲染** | `recommendedFps()` 空闲档 30、深睡 15，rAF 持续运行 | 可见空闲场景的最大 CPU/GPU 项 |
| 2 | **Chromium 合成链路固定开销** | 透明 WebView + DComp 双层合成；`backdrop-filter: blur(8~12px)` ×3 处 | blur 是合成器高开销 op，低端机明显 |
| 3 | **UI 线程 JSON 序列化** | `JavaScriptSerializer`（反射式）每条消息双向序列化；`input:batch` 已合并但仍逐 tick | 打字高峰时每秒 ~10-30 次反射序列化 |
| 4 | **徽章 DOM 创建/销毁 GC** | `spawnBadge` 每次 `createElement` + `remove`（上限 14） | 高 KPM 下的 GC 压力 + reflow |
| 5 | **RawInput 鼠标洪泛** | 每条 WM_INPUT 都做 2× `GetRawInputData` + 完整 `PtrToStructure`；1kHz 游戏鼠标 = 每秒 1000 次中断级处理 | 固定但可观的 CPU |
| 6 | **隐藏时 host tick 仍 16ms** | PR #2 已跳过光标/穿透工作，但 Timer 频率不变、队列仍入队 | 隐藏 CPU 残留 |
| 7 | **UDF 无限增长** | `LocalAppData/JingjingPet/WebView2` 从不清理（GPUCache / Code Cache / Service Worker） | 数十~数百 MB 磁盘，冷启动变慢 |
| 8 | **无进程崩溃恢复** | 未订阅 `CoreWebView2.ProcessFailed`；GPU 进程被 TDR 重置后宠物白屏死掉 | 鲁棒性风险 |
| 9 | **环境默认参数** | `CreateAsync(null, userDataDir, null)`：SmartScreen、后台组件、Translate 等全开 | 每项几 MB 内存 + 后台 CPU |
| 10 | **内存常驻** | Chromium 进程树 ~80-150MB | 架构固有成本 |

## 3. 方案库

### 方向 A：渲染负载（Web 侧，不动架构）

| 项 | 方案 | 预期收益 | 工作量 | 风险 |
|----|------|----------|--------|------|
| A1 | **按需渲染（render-on-demand）**：frame loop 改为"脏才渲"。脏条件 = 相机变化 ∥ 物理弹簧能量 > ε ∥ 活动剪辑 ∥ 粒子 ∥ HUD 显隐。深睡（sleepIntensity > 0.85）直接冻结到 ~2fps 定拍 | 可见空闲 CPU/GPU **-60~90%**；观感几乎无差（深睡本来近乎静止） | 中（重构 `PetScene` frame loop，~1 天 + 视觉回归） | 呼吸/眨眼若被冻结会显"假死"→ 保留 2fps 定拍即可 |
| A2 | WebGL 上下文参数：`powerPreference: 'low-power'`（混合 GPU 本子强制集显）；low 档加 `antialias:false`（已有）+ 可选 `desynchronized:true` 降合成延迟 | 混合 GPU 机型 GPU 占用下降；延迟小改善 | 小 | low-power 在台式机上无效果；desynchronized 偶发撕裂 |
| A3 | fx Canvas2D 层并入 three.js（粒子改 `THREE.Points`/Sprite） | 少一层 canvas、少一次每帧 clear 与合成 | 中 | 粒子外观需重调，与现有效果有差异 |
| A4 | **badge 元素池化**：预分配 14 个元素循环复用（textContent 覆写），消灭 createElement/remove GC | 打字高峰 GC 卡顿消失 | 小 | 无 |
| A5 | **backdrop-filter 降级**：`.mini-hud-dock`/剧情卡/工具条的 `blur(8~12px)` → 预烘焙半透明底色；或 low 档用 `@media`/类名切换关闭 blur | 低端机合成器开销显著下降 | 小 | 玻璃拟态观感受损（分级：high/medium 保留，low 关闭） |
| A6 | GLB 加载缓存：virtual host 响应带 `Cache-Control`（Service Worker 或 host 侧本地 HTTP 缓存头）；或启动时只加载当前模型 | 冷启动变快、IO 减少 | 中 | SW 增加复杂度，收益有限 |

### 方向 B：Host ⇄ Web IPC（不动架构）

| 项 | 方案 | 预期收益 | 工作量 | 风险 |
|----|------|----------|--------|------|
| B1 | **JSON 序列化替换**：固定 schema 消息（`input:batch` / `input:cursor` / `host:settings`）手写 StringBuilder writer；入站解析换 `DataContractJsonSerializer` 或手写 reader。C# 5 语法内可行 | 序列化 CPU **降一个数量级**（反射 → 直写） | 中 | 消息 schema 变更时两处要同步 |
| B2 | **tick 消息合一**：`input:batch` 与 `input:cursor` 合并为单条 `input:tick`（现在最多 2 次 post/tick） | IPC 次数减半 | 小 | web 侧 handler 需兼容旧消息（加个 case 即可） |
| B3 | cursor 降频：80ms 节流已有；非拖拽时可视情况放宽到 ~50Hz | 小幅 | 小 | 摸头跟随手感变钝，需视觉验证 |
| B4 | ~~WebSocket / NamedPipe 自建二进制通道~~ | — | — | **不做**：收益低、复杂度高、多一个 socket 生命周期要管 |

### 方向 C：Host 侧节流（不动架构）

| 项 | 方案 | 预期收益 | 工作量 | 风险 |
|----|------|----------|--------|------|
| C1 | **隐藏时 Timer 降频**：`OnVisibleChanged` 里 `_tickTimer.Interval = Visible ? 16 : 200`；击键计数（TodayKeys）在隐藏期间仍准确（队列照常 drain，只是慢拍） | 隐藏时 host CPU → 接近 0 | 极小（3 行） | 无——隐藏时唯一需要 tick 的就是计数与防抖落盘 |
| C2 | RawInput 鼠标聚合：`dwType == MOUSE` 且无按钮 flags 的消息，只读 header 里的 `lLastX/lLastY`（跳过完整结构体 Marshal 与按钮位检测） | 1kHz 鼠标场景 CPU 明显下降 | 小 | 需要确认 RAWINPUT 头部布局偏移正确（用 Marshal.StructureToPtr 已有定义即可） |
| C3 | hook 队列上限：`_keyQueue` 超 512 条时丢弃最旧（防极端 NKRO/卡顿尖峰积压） | 防御性 | 极小 | 无 |

### 方向 D：WebView2 环境与生命周期（架构微调）

| 项 | 方案 | 预期收益 | 工作量 | 风险 |
|----|------|----------|--------|------|
| D1 | **Environment 参数收紧**：`CoreWebView2EnvironmentOptions.AdditionalBrowserArguments = "--disable-background-networking --disable-sync --disable-features=TranslateUI"` + `Language = "zh-CN"` | 后台 CPU/网络下降、内存小幅下降 | 小 | 参数随 Runtime 版本演化，需在冒烟测试覆盖；`--disable-component-update` 会导致当前 Runtime 透明渲染失效，已移除 |
| D2 | `IsReputationCheckingRequired = false`（关 SmartScreen，桌面宠物无导航场景）+ `AreBrowserAcceleratorKeysEnabled=false`（已有） | 少一个后台组件 | 极小 | 无 |
| D3 | **UDF 治理**：启动时清理 `WebView2/GPUCache`、`Code Cache`、`Service Worker/CacheStorage`（保留 Local Storage 里的状态，若改用宿主注册表持久化则可全清）；限 UDF 总配额 | 磁盘可控、冷启动稳定 | 小 | 清理前确认 web 侧无 IndexedDB/LocalStorage 依赖（story 状态已存注册表 ✓） |
| D4 | **进程崩溃恢复**：订阅 `CoreWebView2.ProcessFailed`：`BrowserProcessExited` → 重启窗体；`RenderProcessUnresponsive/-Terminated` → `Reload()` + 重新 `pet:ready` 握手（现有 `_webReady` 状态机复用） | GPU TDR / 渲染崩溃后自愈 | 中 | 恢复路径要重放 settings/visibility，注意 `_webReady` 复位 |
| D5 | **托盘常驻 + 按需创建/销毁 WebView2**（架构级推荐项）：宿主进程轻量常驻（输入监听/托盘/统计只需 WinForms），宠物隐藏超过 N 分钟 → `Dispose` 整个 CompositionController 释放 Chromium 进程树；显示 → 重建（预热 ~300-500ms，已有 `pet:ready`→`PushSettingsToWeb` 状态重放机制） | 隐藏时**内存归零**（比 rAF 停转彻底一个数量级） | 大（生命周期状态机 + 重建时序） | 显示延迟；重建失败需兜底回旧窗体 |
| D6 | 离屏烘焙"超低配模式"：Blender 烘焙 8 方向 × 关键帧 sprite 序列，host 侧 D2D/DComp 播放，完全绕开 WebView2 | 内存/CPU 极低，适配老旧机 | 很大（资产管线） | 失去交互物理/IK/双人舞 → 只能作为可选模式，与现有 low tier 并列 |

### 方向 E：配套与验证

| 项 | 方案 |
|----|------|
| E1 | **性能埋点**：host 每 60s `LogDebug` 记录 `Process.TotalProcessorTime` / `WorkingSet64`（仅 `--debug`）；web 侧 rAF 实际帧间隔统计（p50/p95）经 `pet:statsSync` 上报 |
| E2 | 冒烟清单扩充：任务管理器分进程对比（`JingjingPet.exe` vs 每个 `msedgewebview2.exe`）；隐藏/显示/深睡/打字四态各测 60s |
| E3 | Runtime 缺失兜底：检测 WebView2 Runtime 不存在 → 提示 + 打开 evergreen 下载页（现在是直接报错弹窗） |

## 4. 分阶段路线（按 收益/成本 排序）

### Phase 1 —— 快速收益（已实施 ✅）
- [x] PR #2 已含：hidden-pause、输入批处理、防抖落盘
- [x] **C1** 隐藏时 Timer 16ms → 200ms
- [x] **D1 + D2** Environment 参数收紧 + SmartScreen 关闭（含 tracking prevention off）
- [x] **A4** badge 元素池化
- [x] **A5** blur 分级降级（low 档关）
- [x] **B2** tick 消息合一（`input:tick` = batch + cursor 单信封；保留 `input:batch`/`input:cursor` 兼容 case）

预期：隐藏态 host CPU ≈ 0；可见空闲下降 ~15%；低端机合成开销下降。

### Phase 2 —— 渲染与 IPC 深化（1-2 个提交，2-3 天）
- [ ] **A1** 按需渲染（含深睡冻结）—— 最大单项收益
- [ ] **B1** JSON writer 替换 JavaScriptSerializer
- [ ] **D3** UDF 治理
- [ ] **D4** ProcessFailed 崩溃自愈
- [ ] **E1/E2** 埋点 + 四态冒烟基线（先建基线再谈优化效果）

预期：可见空闲 CPU/GPU 再降 50%+；打字高峰 UI 线程压力降一个量级；崩溃可自愈。

### Phase 3 —— 架构级决策（需要产品决策，1 周+）
- [ ] **D5** 托盘常驻 + 按需销毁 WebView2（推荐：解决内存常驻这一架构固有成本；PR #2 的 visibility 生命周期钩子是现成的接入点）
- [ ] **D6** 离屏 sprite 超低配模式（仅当确有老旧机用户需求）
- [ ] 完全去 WebView2（托管 3D 引擎重写）—— 仅当 D5/D6 后仍有不可接受的开销才立项

### 决策依据（Phase 3 前必须先做）
Phase 2 的 E1 埋点跑一周真实数据，回答两个问题：
1. 用户实际"隐藏"占比 → 决定 D5 的收益是否值得工程量；
2. 可见空闲 CPU 绝对值 → 决定是否还需要 D6。

## 5. 明确不做的事

- ❌ 自建 WebSocket/NamedPipe 消息通道 —— WebMessage 通道在批处理后不是瓶颈
- ❌ `--js-flags=--jitless`、`--single-process` 类伤性能/稳定性的浏览器参数
- ❌ 把 three.js 场景迁出 web（除非 Phase 3 立项）
- ❌ Service Worker 预缓存管线（模型只有 ~20MB，收益配不上复杂度）

## 6. 验证方法

1. **四态基线**（E2）：可见-活跃 / 可见-空闲 / 可见-深睡 / 隐藏，各 60s，记录 host 与每个 webview2 进程的 CPU 时间增量与工作集
2. **打字压力**：TypePerf 或按键脚本 300 KPM × 60s，对比 `input:batch` 前后 UI 线程 CPU
3. **视觉回归**：AGENTS.md 规定的双角度验证（Front Idle / 3-4 Side / Typing / Keyboard-OFF）+ 深睡冻结观感确认
4. **崩溃演练**：任务管理器杀 GPU 进程（`msedgewebview2.exe` GPU 标记那个）→ 宠物应自动恢复
