$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$depsDir = Join-Path $scriptDir 'deps'
$coreDll = Join-Path $depsDir 'Microsoft.Web.WebView2.Core.dll'
$loaderDll = Join-Path $depsDir 'WebView2Loader.dll'

if ((Test-Path $coreDll) -and (Test-Path $loaderDll)) {
    Write-Host "WebView2 deps already cached in $depsDir"
    exit 0
}

New-Item -ItemType Directory -Force -Path $depsDir | Out-Null
$nupkgPath = Join-Path $depsDir 'webview2.nupkg'
$url = 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4370.26/microsoft.web.webview2.1.0.4370.26.nupkg'

Write-Host "Downloading Microsoft.Web.WebView2 1.0.4370.26..."
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest -Uri $url -OutFile $nupkgPath -UseBasicParsing

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($nupkgPath)
try {
    $coreEntry = $zip.GetEntry('lib/net462/Microsoft.Web.WebView2.Core.dll')
    if (-not $coreEntry) { throw 'lib/net462/Microsoft.Web.WebView2.Core.dll not found in nupkg' }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($coreEntry, $coreDll, $true)

    $loaderEntry = $zip.GetEntry('runtimes/win-x64/native/WebView2Loader.dll')
    if (-not $loaderEntry) { throw 'runtimes/win-x64/native/WebView2Loader.dll not found in nupkg' }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($loaderEntry, $loaderDll, $true)
}
finally {
    $zip.Dispose()
}

Remove-Item -Force $nupkgPath -ErrorAction SilentlyContinue
Write-Host "Extracted WebView2 SDK files to $depsDir"
