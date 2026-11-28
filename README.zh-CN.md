# Windows 3D 桌面宠物（超超 & 静静）

[English](README.md) | **简体中文**

轻量级 Windows 桌面宠物：Win32 + DirectComposition + WebView2 宿主（C# 5）渲染 Three.js 场景。支持写实 / Q 版角色、双角色同屏、跟随你打字的 3D 迷你键盘，以及以头顶气泡呈现的自主随机互动。

## 下载与运行

1. 在 [Releases](../../releases) 页面下载 `JingjingPet-vX.Y.Z-win-x64.zip`。
2. **完整解压**到普通文件夹（不要在压缩包里直接运行，所有文件需放在一起）。
3. 运行 `JingjingPet.exe`，通过托盘图标 / 右键菜单进行设置。

运行要求：Windows 10/11 x64，需安装 **Microsoft Edge WebView2 Runtime**（Windows 11 及大多数已更新的 Windows 10 已自带；否则请安装 [Evergreen 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)）。.NET Framework 4.x 为系统自带。

> exe 未做代码签名，首次运行时 SmartScreen 可能提示风险：点击“更多信息” → “仍要运行”。

## 功能

- 角色：超超 / 静静，写实或 Q 版；支持双人同屏
- 自主随机事件，频率可调（活跃 / 标准 / 安静），以鼠标穿透的头顶气泡呈现；一敲键盘角色立即回到打字状态
- 摸头、快速晃鼠标激动、闲置打瞌睡、拖拽物理
- 托盘菜单：模型、缩放、镜像、鼠标穿透、置顶、语言（中文 / English）

## 目录结构

| 路径 | 内容 | 是否入库 |
| --- | --- | --- |
| `host/src/*.cs`、`host/build.ps1`、`host/app.manifest`、`host/assets/` | 原生悬浮窗宿主（C# 5，`csc.exe`） | 是 |
| `host/deps/` | WebView2 DLL（由 `host/fetch-webview2.ps1` 还原） | 否 |
| `web/src/`、`web/public/` | Three.js 前端、正式模型 / 动画 / 贴图 | 是 |
| `scripts/` | 资产管线（Node + Blender 5.x） | 是 |
| `assets/source-models/` | 只读原始源模型与构建输入（`*.glb`、多视图压缩包 / 目录，约 240 MB） | 否（仅本地保留） |
| `assets/` | 管线中间产物与预览图 | 否（可重新生成） |
| `.agents/skills/`、`AGENTS.md` | Agent 技能与工作区规则 | 是 |
| `.github/workflows/` | CI / 发布自动化 | 是 |
| `dist/`、`web/dist/`、`node_modules/` | 构建产物 / 依赖 | 否 |

## 从源码构建

```powershell
pnpm install
pnpm run test; if ($LASTEXITCODE -eq 0) { pnpm run build:web }; if ($LASTEXITCODE -eq 0) { pnpm run build:host }
```

产物在 `dist\`（`JingjingPet.exe` + `web\` + WebView2 DLL + 图标），分发时需整个文件夹一起给出。重新生成模型（`pnpm run build:tripo` 等）还需要 `assets/source-models/` 下的原始源文件和 `D:\Blender\blender.exe`。

## 发布

推送 tag 即自动构建并发布（见 `.github/workflows/release.yml`）：

```powershell
git tag v1.0.0
git push origin v1.0.0
```
