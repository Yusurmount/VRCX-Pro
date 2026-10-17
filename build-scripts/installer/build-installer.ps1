#Requires -Version 5.1
param(
    [switch]$SkipUi,
    [switch]$Preview
)

$ErrorActionPreference = 'Stop'
if (-not $env:ProgramFiles) { $env:ProgramFiles = 'C:\Program Files' }
if (-not ${env:ProgramFiles(x86)}) { ${env:ProgramFiles(x86)} = 'C:\Program Files (x86)' }

$InstallerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $InstallerRoot '..\..')
$UiDir = Join-Path $InstallerRoot 'ui'

function Write-Step {
    param([string]$Message)
    Write-Host "[installer] $Message" -ForegroundColor Cyan
}

Push-Location $RepoRoot
try {
    if ($Preview) {
        Write-Step "Starting installer UI preview ($UiDir)..."
        Push-Location $UiDir
        try {
            if (-not (Test-Path (Join-Path $UiDir 'node_modules'))) {
                New-Item -ItemType Junction -Path (Join-Path $UiDir 'node_modules') -Target (Join-Path $RepoRoot 'node_modules') | Out-Null
            }
            & npm run dev
            if ($LASTEXITCODE -ne 0) { throw "npm run dev failed with exit code $LASTEXITCODE" }
        }
        finally {
            Pop-Location
        }
        return
    }

    if ($SkipUi) {
        Write-Step 'SkipUi set; nothing to do (UI-only installer).'
        return
    }

    Write-Step 'Building installer UI (Vite + component library)...'
    Push-Location $UiDir
    try {
        if (-not (Test-Path (Join-Path $UiDir 'node_modules'))) {
            New-Item -ItemType Junction -Path (Join-Path $UiDir 'node_modules') -Target (Join-Path $RepoRoot 'node_modules') | Out-Null
        }
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "UI build failed with exit code $LASTEXITCODE" }
    }
    finally {
        Pop-Location
    }

    $index = Join-Path $UiDir 'dist\index.html'
    if (-not (Test-Path $index)) {
        throw "UI build output missing: $index"
    }

    Write-Step "UI ready: $index"
    Write-Step 'Install execution is not wired yet (no NSIS). Use npm run dev in ui/ to preview.'
}
finally {
    Pop-Location
}
