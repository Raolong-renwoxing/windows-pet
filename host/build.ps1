$ErrorActionPreference = 'Stop'
$hostDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Split-Path -Parent $hostDir
$depsDir = Join-Path $hostDir 'deps'
$distDir = Join-Path $rootDir 'dist'
$webDist = Join-Path $rootDir 'web\dist'

$coreDll = Join-Path $depsDir 'Microsoft.Web.WebView2.Core.dll'
$loaderDll = Join-Path $depsDir 'WebView2Loader.dll'
if (-not ((Test-Path $coreDll) -and (Test-Path $loaderDll))) {
    & (Join-Path $hostDir 'fetch-webview2.ps1')
}

$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
    throw "csc.exe not found at $csc"
}

if (-not (Test-Path (Join-Path $webDist 'index.html'))) {
    throw "web/dist/index.html missing. Run 'pnpm run build:web' first."
}

New-Item -ItemType Directory -Force -Path $distDir | Out-Null
Get-Process -Name 'JingjingPet' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 200
$outExe = Join-Path $distDir 'JingjingPet.exe'
$iconPath = Join-Path $hostDir 'assets\jingjing.ico'
$manifestPath = Join-Path $hostDir 'app.manifest'
$csFiles = Get-ChildItem -Path (Join-Path $hostDir 'src') -Filter '*.cs' | ForEach-Object { $_.FullName }

$args = @(
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/utf8output',
    '/warn:4',
    "/win32icon:$iconPath",
    "/win32manifest:$manifestPath",
    "/out:$outExe",
    '/r:System.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Web.Extensions.dll',
    "/r:$coreDll"
) + $csFiles

Write-Host 'Compiling JingjingPet.exe with csc.exe...'
& $csc @args
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

Copy-Item -Force $coreDll $distDir
Copy-Item -Force $loaderDll $distDir
Copy-Item -Force $iconPath $distDir

$distWeb = Join-Path $distDir 'web'
if (Test-Path $distWeb) { Remove-Item -Recurse -Force $distWeb }
Copy-Item -Recurse -Force $webDist $distWeb

Write-Host '=== BUILD SUMMARY ==='
$allFiles = Get-ChildItem -Recurse -File $distDir
$totalBytes = ($allFiles | Measure-Object -Property Length -Sum).Sum
$noGlbBytes = (($allFiles | Where-Object { $_.Extension -ne '.glb' }) | Measure-Object -Property Length -Sum).Sum
$allFiles | Select-Object @{n='File';e={$_.FullName.Substring($distDir.Length + 1)}}, @{n='KB';e={[Math]::Round($_.Length / 1024, 1)}} | Format-Table -AutoSize
Write-Host ("Total bundle (excl. jingjing.glb): {0:N2} MB" -f ($noGlbBytes / 1048576))
Write-Host ("Total bundle (incl. jingjing.glb): {0:N2} MB" -f ($totalBytes / 1048576))
