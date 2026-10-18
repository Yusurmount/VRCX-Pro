#Requires -Version 5.1
param(
    [switch]$SkipUi,
    [switch]$Preview,
    [string]$PayloadDir = '',
    [switch]$Check
)

$ErrorActionPreference = 'Stop'
if (-not $env:ProgramFiles) { $env:ProgramFiles = 'C:\Program Files' }
if (-not ${env:ProgramFiles(x86)}) { ${env:ProgramFiles(x86)} = 'C:\Program Files (x86)' }

# MSVC toolchain used by the rest of the repo (same as build-portable-package.cmd)
if (Test-Path 'G:\rust\.cargo\bin\cargo.exe') {
    $env:RUSTUP_HOME = 'G:\rust\.rustup'
    $env:CARGO_HOME = 'G:\rust\.cargo'
    $env:PATH = "G:\rust\.cargo\bin;G:\VS2022BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64;G:\VS2022BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;G:\rust\bin;$env:PATH"
}

$InstallerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $InstallerRoot '..\..')
$UiDir = Join-Path $InstallerRoot 'ui'
$TauriDir = Join-Path $InstallerRoot 'src-tauri'
$StageDir = Join-Path $InstallerRoot 'stage'

function Write-Step {
    param([string]$Message)
    Write-Host "[installer] $Message" -ForegroundColor Cyan
}

function Ensure-UiModules {
    if (-not (Test-Path (Join-Path $UiDir 'node_modules'))) {
        New-Item -ItemType Junction -Path (Join-Path $UiDir 'node_modules') -Target (Join-Path $RepoRoot 'node_modules') | Out-Null
    }
}

Push-Location $RepoRoot
try {
    if ($Preview) {
        Write-Step "Starting installer UI preview ($UiDir)..."
        Push-Location $UiDir
        try {
            Ensure-UiModules
            & npm run dev
            if ($LASTEXITCODE -ne 0) { throw "npm run dev failed with exit code $LASTEXITCODE" }
        }
        finally { Pop-Location }
        return
    }

    # Version (channel-aware, same pipeline as the app)
    $displayVersion = (& node (Join-Path $RepoRoot 'build-scripts\sync-version.js')).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $displayVersion) { throw 'sync-version.js failed.' }
    Write-Step "Version=$displayVersion"

    $confPath = Join-Path $TauriDir 'tauri.conf.json'
    $confRaw = [System.IO.File]::ReadAllText($confPath)
    $confRaw = [regex]::Replace($confRaw, '"version"\s*:\s*"[^"]*"', "`"version`": `"$displayVersion`"", 1)
    # JSON config must not include a UTF-8 BOM (tauri-build rejects it).
    [System.IO.File]::WriteAllText($confPath, $confRaw, [System.Text.UTF8Encoding]::new($false))

    # UI
    if (-not $SkipUi) {
        Write-Step 'Building installer UI...'
        Push-Location $UiDir
        try {
            Ensure-UiModules
            & npm run build
            if ($LASTEXITCODE -ne 0) { throw "UI build failed with exit code $LASTEXITCODE" }
        }
        finally { Pop-Location }
    }
    if (-not (Test-Path (Join-Path $UiDir 'dist\index.html'))) {
        throw 'UI dist missing index.html'
    }

    # Payload zip (offline install, NSIS File payload equivalent)
    if (-not $PayloadDir) {
        $defaultPayload = Join-Path $RepoRoot 'src-tauri\target\release'
        if (Test-Path (Join-Path $defaultPayload 'vrcx-pro.exe')) {
            $PayloadDir = $defaultPayload
        }
    }

    New-Item -ItemType Directory -Force -Path $StageDir | Out-Null
    $payloadStage = Join-Path $StageDir 'payload'
    if (Test-Path $payloadStage) { Remove-Item -Recurse -Force $payloadStage }
    New-Item -ItemType Directory -Force -Path $payloadStage | Out-Null

    if ($PayloadDir) {
        Write-Step "Staging payload from $PayloadDir"
        Copy-Item (Join-Path $PayloadDir 'vrcx-pro.exe') (Join-Path $payloadStage 'vrcx-pro.exe') -Force
        $dotnet = Join-Path $PayloadDir 'dotnet-runtime'
        if (Test-Path $dotnet) {
            Copy-Item -Recurse $dotnet (Join-Path $payloadStage 'dotnet-runtime')
        }
        else {
            Write-Warning 'dotnet-runtime missing; portable payload will lack sidecar.'
            New-Item -ItemType Directory -Force -Path (Join-Path $payloadStage 'dotnet-runtime') | Out-Null
        }
    }
    else {
        Write-Warning 'No app payload - creating placeholder zip (build shell only).'
        Set-Content (Join-Path $payloadStage 'vrcx-pro.exe') 'placeholder' -Encoding Ascii
        New-Item -ItemType Directory -Force -Path (Join-Path $payloadStage 'dotnet-runtime') | Out-Null
    }

    $payloadZip = Join-Path $TauriDir 'payload.zip'
    if (Test-Path $payloadZip) { Remove-Item -Force $payloadZip }
    Write-Step 'Creating payload.zip...'
    Compress-Archive -Path (Join-Path $payloadStage '*') -DestinationPath $payloadZip -Force

    # Host app
    if ($Check) {
        Write-Step 'cargo check (installer host)...'
        Push-Location $TauriDir
        try {
            & cargo check
            if ($LASTEXITCODE -ne 0) { throw "cargo check failed with exit code $LASTEXITCODE" }
        }
        finally { Pop-Location }
        Write-Step 'cargo check OK'
        return
    }

    Write-Step 'Building setuply installer (tauri build)...'
    $tauriCli = Join-Path $RepoRoot 'node_modules\.bin\tauri.cmd'
    if (-not (Test-Path $tauriCli)) {
        $tauriCli = Join-Path $UiDir 'node_modules\.bin\tauri.cmd'
    }
    if (-not (Test-Path $tauriCli)) {
        throw 'tauri CLI not found (run npm install in repo root).'
    }
    # Tauri resolves the project from CWD; must run inside src-tauri/.
    Push-Location $TauriDir
    try {
        & $tauriCli build --ignore-version-mismatches
        if ($LASTEXITCODE -ne 0) { throw "tauri build failed with exit code $LASTEXITCODE" }
    }
    finally { Pop-Location }

    Write-Step 'Done. Look under src-tauri/target/release for the installer exe.'
}
finally {
    Pop-Location
}
