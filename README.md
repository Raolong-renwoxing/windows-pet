# Windows 3D Desktop Pet (超超 & 静静)

Win32 + DirectComposition + WebView2 (C# 5) host rendering a Three.js scene: realistic/chibi single characters and dual mode, random autonomous speech-bubble interactions.

## Layout

| Path | Contents | Tracked |
| --- | --- | --- |
| `host/src/*.cs`, `host/build.ps1`, `host/app.manifest`, `host/assets/` | Native overlay host (C# 5, `csc.exe`) | yes |
| `host/deps/` | WebView2 DLLs (`host/fetch-webview2.ps1` restores) | no |
| `web/src/`, `web/public/`, `web/*.json/ts/html` | Three.js frontend + production models/animations/textures | yes |
| `scripts/` | Asset pipeline (Node + Blender 5.x) | yes |
| `assets/` | Blender/pipeline intermediates & previews | no (regenerated) |
| `.agents/skills/`, `AGENTS.md` | Agent skills & workspace rules | yes |
| `dist/`, `web/dist/`, `node_modules/` | Build outputs / deps | no |
| root `*.glb`, `*.zip`, `jingjing-chaochao-multiview-v2/` | Raw read-only source models (~200 MB) | no (keep locally) |

## Build

```powershell
pnpm install
pnpm run test; if ($LASTEXITCODE -eq 0) { pnpm run build:web }; if ($LASTEXITCODE -eq 0) { pnpm run build:host }
```

Output: `dist\JingjingPet.exe`. Rebuild models with `pnpm run build:tripo` etc. (requires the raw `.glb` sources and `D:\Blender\blender.exe`).
