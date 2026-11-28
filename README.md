# Windows 3D Desktop Pet (Chaochao & Jingjing)

**English** | [简体中文](README.zh-CN.md)

A lightweight Windows desktop pet: a Win32 + DirectComposition + WebView2 host (C# 5) rendering a Three.js scene. Realistic and chibi characters, a dual-character mode, a 3D mini keyboard that follows your typing, and autonomous random interactions shown as floating speech bubbles.

## Download & Run

1. Download `JingjingPet-vX.Y.Z-win-x64.zip` from the [Releases](../../releases) page.
2. **Extract the whole zip** to a normal folder (do not run the exe from inside the zip, and keep all files together).
3. Run `JingjingPet.exe`. Use the tray icon / right-click menu for settings.

Requirements: Windows 10/11 x64 with the **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11 and most up-to-date Windows 10; otherwise install the [Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)). .NET Framework 4.x ships with Windows.

> The exe is unsigned, so Windows SmartScreen may show a warning on first run: choose "More info" → "Run anyway".

## Features

- Characters: Chaochao / Jingjing, realistic or chibi; dual mode on one screen
- Random autonomous events with adjustable frequency (lively / normal / quiet), shown as click-through speech bubbles; typing instantly returns the characters to the keyboard
- Head petting, fast-mouse excitement, idle sleep, drag physics
- Tray menu: model, scale, flip, click-through, always-on-top, language (中文 / English)

## Layout

| Path | Contents | Tracked |
| --- | --- | --- |
| `host/src/*.cs`, `host/build.ps1`, `host/app.manifest`, `host/assets/` | Native overlay host (C# 5, `csc.exe`) | yes |
| `host/deps/` | WebView2 DLLs (restored by `host/fetch-webview2.ps1`) | no |
| `web/src/`, `web/public/` | Three.js frontend, production models/animations/textures | yes |
| `scripts/` | Asset pipeline (Node + Blender 5.x) | yes |
| `assets/source-models/` | Raw read-only source models & build inputs (`*.glb`, multiview zip/dir; ~240 MB) | no (local only) |
| `assets/` | Pipeline intermediates & previews | no (regenerated) |
| `.agents/skills/`, `AGENTS.md` | Agent skills & workspace rules | yes |
| `.github/workflows/` | CI / release automation | yes |
| `dist/`, `web/dist/`, `node_modules/` | Build outputs / deps | no |

## Build from source

```powershell
pnpm install
pnpm run test; if ($LASTEXITCODE -eq 0) { pnpm run build:web }; if ($LASTEXITCODE -eq 0) { pnpm run build:host }
```

Output goes to `dist\` (`JingjingPet.exe` + `web\` + WebView2 DLLs + icon); distribute that whole folder. Rebuilding the models (`pnpm run build:tripo`, etc.) additionally needs the raw sources in `assets/source-models/` and `D:\Blender\blender.exe`.

## Releasing

Pushing a tag builds and publishes automatically (see `.github/workflows/release.yml`):

```powershell
git tag v1.0.0
git push origin v1.0.0
```
