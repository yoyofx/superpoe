#Requires -Version 5.1
<#
.SYNOPSIS
  One-click local setup and Electron package build for SuperPoE2 (Windows).

.DESCRIPTION
  - Initialize pinned PoB2/PoeCharm2 submodules and clone or update Xiletrade
  - npm install
  - Optionally regenerate the full resource pipeline
  - Generate the PoB and SuperPoE Lua bundles as part of packaging
  - Build and test the pinned native LuaJIT sidecar
  - npm run dist:electron  (local installer / package)

.PARAMETER SkipUpstreams
  Do not initialize or update upstreams/; packaging still needs the pinned PoB checkout.

.PARAMETER SkipInstall
  Skip npm install.

.PARAMETER SkipPackage
  Stop after deps (and optional pipeline); do not run electron-builder.

.PARAMETER WithPipeline
  After updating upstreams, run npm run pipeline:all -- <TreeVersion>.

.PARAMETER TreeVersion
  Tree version for WithPipeline. Defaults to the version in pob-runtime.lock.json.

.EXAMPLE
  .\scripts\build-local.ps1

.EXAMPLE
  .\scripts\build-local.ps1 -SkipUpstreams

.EXAMPLE
  .\scripts\build-local.ps1 -WithPipeline -TreeVersion 1_0
#>
[CmdletBinding()]
param(
  [switch]$SkipUpstreams,
  [switch]$SkipInstall,
  [switch]$SkipPackage,
  [switch]$WithPipeline,
  [string]$TreeVersion = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

function Write-Step {
  param([string]$Message)
  Write-Host ""
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Clear-BuildArtifacts {
  # electron-builder writes installers to release/; old layouts left win-unpacked* under dist/.
  $targets = @(
    (Join-Path $Root "release"),
    (Join-Path $Root "dist\win-unpacked"),
    (Join-Path $Root "dist\win-unpacked.tmp")
  )
  foreach ($path in $targets) {
    if (-not (Test-Path -LiteralPath $path)) { continue }
    try {
      Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
      Write-Host "Removed $path"
    } catch {
      Write-Host "Warning: could not remove $path ($($_.Exception.Message)). Close SuperPoE2/Electron if it is running, or reboot and delete it manually." -ForegroundColor Yellow
    }
  }
}


function Assert-Command {
  param([string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command not found in PATH: $Name"
  }
}

function Ensure-UpstreamRepo {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$Path
  )

  $gitDir = Join-Path $Path ".git"
  if (Test-Path $gitDir) {
    Write-Host "Updating $Path ..."
    git -C $Path pull --ff-only
    if ($LASTEXITCODE -ne 0) {
      throw "git pull --ff-only failed for $Path (local commits or dirty state?). Resolve manually, then re-run."
    }
    return
  }

  if (Test-Path $Path) {
    throw "Directory exists but is not a git repository: $Path. Remove it or init manually."
  }

  $parent = Split-Path -Parent $Path
  if ($parent -and -not (Test-Path $parent)) {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
  }

  Write-Host "Cloning $Url -> $Path ..."
  git clone $Url $Path
  if ($LASTEXITCODE -ne 0) {
    throw "git clone failed: $Url"
  }
}

Write-Step "SuperPoE2 local build (Windows)"
Write-Host "Repo root: $Root"

Assert-Command git
Assert-Command npm
Assert-Command node

if (-not $SkipUpstreams) {
  Write-Step "Initialize pinned PoB2 / PoeCharm2 submodules"
  npm.cmd run upstream:init
  if ($LASTEXITCODE -ne 0) { throw "upstream:init failed" }
  Write-Step "Clone / update Xiletrade (read-only, gitignored)"
  Ensure-UpstreamRepo `
    -Url "https://github.com/maxensas/xiletrade.git" `
    -Path (Join-Path $Root "upstreams\Xiletrade")
} else {
  Write-Step "Skipping upstreams (-SkipUpstreams)"
}

if (-not $SkipInstall) {
  Write-Step "npm install"
  npm.cmd install
  if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
} else {
  Write-Step "Skipping npm install (-SkipInstall)"
}

if ($WithPipeline) {
  if ($SkipUpstreams) {
    throw "-WithPipeline requires upstreams. Remove -SkipUpstreams."
  }
  Write-Step "Resource pipeline: npm run pipeline:all $(if ($TreeVersion) { "-- $TreeVersion" } else { '(locked tree version)' })"
  # pipeline:check is recommended but not hard-required here; surface failures clearly.
  if ($TreeVersion) {
    npm.cmd run pipeline:all -- $TreeVersion
  } else {
    npm.cmd run pipeline:all
  }
  if ($LASTEXITCODE -ne 0) { throw "pipeline:all failed" }
}

if (-not $SkipPackage) {
  Write-Step "Clear previous package artifacts"
  Clear-BuildArtifacts
  Write-Step "Build local Electron package (npm run dist:electron)"
  npm.cmd run dist:electron
  if ($LASTEXITCODE -ne 0) { throw "dist:electron failed" }
  Write-Host ""
  Write-Host "Done. Installer artifacts under release/ (or directories.output / electron-builder --config). Renderer dist/, main dist-electron/." -ForegroundColor Green
} else {
  Write-Step "Skipping package (-SkipPackage)"
  Write-Host "Done (setup only)." -ForegroundColor Green
}
