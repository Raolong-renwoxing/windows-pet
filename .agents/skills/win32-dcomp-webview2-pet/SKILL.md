---
name: win32-dcomp-webview2-pet
description: >-
  Workflow for maintaining, adding persisted settings/menu items, compiling,
  and smoke-testing the lightweight Win32 + DirectComposition + WebView2 C# 5
  desktop pet host (host/src/*.cs) and its WebView2 JSON bridge. Use when
  modifying tray menus, registry settings, window click-through/overlay styles,
  global Raw Input, or building dist/JingjingPet.exe.
---

# Win32 + DirectComposition + WebView2 Host Workflow

## Architecture Touchpoints (Adding a Persisted Setting)
When adding any user-configurable setting (e.g., `ActiveModel`), update all 5 synchronized files:
1. `host/src/SettingsStore.cs`: Add field + default, load/validate from `HKCU\Software\JingjingPet`, and persist in `Save()`.
2. `host/src/TrayAndMenu.cs`: Add localized (ZH/EN) menu item(s) calling `_owner.SaveAndSync()`.
3. `host/src/OverlayWindow.cs`: Include the camelCase property inside `PushSettingsToWeb()`'s `settings` anonymous object.
4. `web/src/core/types.ts`: Add the matching field to `PetSettings` and `DEFAULT_SETTINGS`.
5. `web/src/main.ts` & `web/src/scene/petScene.ts`: Apply live updates in `applySettings()` and add a browser debug toolbar control when helpful.

## Strict C# 5 Compiler Rules (`csc.exe` .NET 4.x)
- Allowed: `string.Format(...)`, `delegate { ... }`, explicit null checks, `out` pre-declared variables.
- Forbidden: `$""` interpolation, `?.` null-conditional, `=>` expression members, `out var`, `nameof`.
- P/Invoke `GetCursorPos` takes `NativeMethods.POINT` (never `System.Drawing.Point`).
- Preserve `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_NOREDIRECTIONBITMAP` (plus `WS_EX_TOPMOST` when enabled) so DirectComposition WebView2 transparency stays hardware-accelerated and never steals focus.

## Build & Native Smoke Test
Run from `e:\windows-pet` in PowerShell 5.1:
```powershell
pnpm run test; if ($LASTEXITCODE -eq 0) { pnpm run build:web }; if ($LASTEXITCODE -eq 0) { pnpm run build:host }
```
`host/build.ps1` automatically kills any running `JingjingPet` process (avoiding `CS0016` file-lock errors) and outputs `dist\JingjingPet.exe`.

Verify the live overlay window using an inline C# `Add-Type -TypeDefinition` `EnumWindows` helper (do NOT use PowerShell `FindWindowW($null, ...)` or mutate outer array variables inside PS callback scriptblocks):
- Confirm `Alive=True` after 3s sleep
- Confirm `dist\startup.log` does NOT exist
- Confirm `Title='JingjingPetOverlay' Vis=True ExStyle=0x8200088`
- Terminate the test process cleanly afterwards.
