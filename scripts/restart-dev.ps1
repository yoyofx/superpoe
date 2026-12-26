#Requires -Version 5.1
<#
.SYNOPSIS
  Stop the current SuperPoE2 dev process tree and start it again.

.DESCRIPTION
  The dev entrypoint starts Vite and Electron through concurrently. This
  script finds that tree through the Vite port and known dev command markers,
  so unrelated Electron applications are left running.
#>
[CmdletBinding()]
param(
  [int]$Port = 3000,
  [int]$WaitSeconds = 10
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $Root

function Write-Step {
  param([string]$Message)
  Write-Host ([Environment]::NewLine + "==> $Message") -ForegroundColor Cyan
}

function Get-ProcessSnapshot {
  @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
      Where-Object { $_.ProcessId -gt 0 })
}

function Get-ListeningProcessIds {
  param([Parameter(Mandatory = $true)][int]$ListenPort)

  $owners = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($connection in @(Get-NetTCPConnection -ErrorAction SilentlyContinue)) {
    $isListener = [int]$connection.RemotePort -eq 0 -or $connection.State -eq 'Listen'
    if (([int]$connection.LocalPort -eq $ListenPort) -and ([int]$connection.OwningProcess -gt 0) -and $isListener) {
      [void]$owners.Add([int]$connection.OwningProcess)
    }
  }
  try {
    foreach ($line in @(& netstat.exe -ano -p tcp 2>$null)) {
      $parts = $line.Trim() -split '\s+'
      if ($parts.Count -lt 5) { continue }
      if ($parts[1] -notmatch "[:.]$ListenPort$") { continue }
      if ($parts[2] -notmatch '[:.]0$' -and $parts[3] -ne 'LISTENING') { continue }
      $owner = 0
      if ([int]::TryParse($parts[4], [ref]$owner) -and $owner -gt 0) {
        [void]$owners.Add($owner)
      }
    }
  } catch {
    Write-Host "Could not query netstat: $($_.Exception.Message)" -ForegroundColor Yellow
  }
  @($owners)
}

function Test-DevCommand {
  param([string]$CommandLine)

  @(
    'vite',
    'dev:renderer',
    'dev:electron',
    'concurrently',
    'ELECTRON_RENDERER_URL'
  ) | Where-Object {
    $CommandLine.IndexOf($_, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
  } | Select-Object -First 1
}

function Test-GameProcess {
  param([object]$Process)

  return ([string]$Process.Name -match '^PathOfExile(?:_x64)?(?:Steam|EGS)?\\.exe$')
}

function Get-DevProcessIds {
  param(
    [Parameter(Mandatory = $true)][object[]]$Snapshot,
    [Parameter(Mandatory = $false)][int[]]$PortOwners = @(),
    [Parameter(Mandatory = $true)][string]$RootPath
  )

  $roots = New-Object 'System.Collections.Generic.HashSet[int]'

  foreach ($ownerId in $PortOwners) {
    $owner = $Snapshot | Where-Object { $_.ProcessId -eq $ownerId } | Select-Object -First 1
    if (-not $owner) { continue }

    $commandLine = [string]$owner.CommandLine
    $isNodeOrElectron = $owner.Name -match '^(node|electron)(\.exe)?$'
    if (-not ($isNodeOrElectron -and (Test-DevCommand -CommandLine $commandLine))) {
      continue
    }

    $current = $owner
    while ($current) {
      $currentId = [int]$current.ProcessId
      if ($currentId -eq $PID) { break }
      [void]$roots.Add($currentId)

      $parentId = [int]$current.ParentProcessId
      $parent = $Snapshot | Where-Object { $_.ProcessId -eq $parentId } | Select-Object -First 1
      if (-not $parent -or -not (Test-DevCommand -CommandLine ([string]$parent.CommandLine))) {
        break
      }
      $current = $parent
    }
  }

  # Electron is launched separately from Vite, so it is not always reachable
  # through the port-owner process tree. Include the dev main process directly.
  $rootPattern = [regex]::Escape($RootPath)
  foreach ($process in $Snapshot) {
    $commandLine = [string]$process.CommandLine
    $isElectron = $process.Name -match '^(electron)(\.exe)?$'
    $isMainProcess = $commandLine -notmatch '--type='
    $isVite = ($process.Name -match '^(node)(\.exe)?$') -and ($commandLine -match $rootPattern) -and ($commandLine -match 'vite[\\/]bin[\\/]vite\.js')
    if (($isElectron -and $isMainProcess -and $commandLine -match $rootPattern) -or $isVite) {
      [void]$roots.Add([int]$process.ProcessId)
    }
  }

  $targets = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($rootId in $roots) {
    if ($rootId -ne $PID) { [void]$targets.Add($rootId) }
  }

  $changed = $true
  while ($changed) {
    $changed = $false
    foreach ($process in $Snapshot) {
      if (Test-GameProcess -Process $process) { continue }
      $processId = [int]$process.ProcessId
      $parentId = [int]$process.ParentProcessId
      if ($targets.Contains($parentId) -and $processId -ne $PID -and $targets.Add($processId)) {
        $changed = $true
      }
    }
  }

  @($targets | ForEach-Object { [int]$_ })
}

function Get-ProcessDepth {
  param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    [Parameter(Mandatory = $true)][object[]]$Snapshot,
    [Parameter(Mandatory = $true)][System.Collections.Generic.HashSet[int]]$TargetIds
  )

  $depth = 0
  $currentId = $ProcessId
  while ($true) {
    $process = $Snapshot | Where-Object { $_.ProcessId -eq $currentId } | Select-Object -First 1
    if (-not $process -or -not $TargetIds.Contains([int]$process.ParentProcessId)) {
      return $depth
    }
    $depth++
    $currentId = [int]$process.ParentProcessId
  }
}

function Stop-DevProcesses {
  param([int]$ListenPort)

  $portOwners = @(Get-ListeningProcessIds -ListenPort $ListenPort)
  $snapshot = Get-ProcessSnapshot
  $processIds = @(Get-DevProcessIds -Snapshot $snapshot -PortOwners $portOwners -RootPath $Root)

  if ($processIds.Count -eq 0) {
    Write-Host "No SuperPoE2 dev process found."
    if ($portOwners.Count -gt 0) {
      Write-Host "Port $ListenPort is owned by an unrelated process; it was not stopped." -ForegroundColor Yellow
    }
    return
  }

  $targetSet = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($processId in $processIds) { [void]$targetSet.Add([int]$processId) }

  $orderedIds = @($processIds | Sort-Object {
      Get-ProcessDepth -ProcessId ([int]$_) -Snapshot $snapshot -TargetIds $targetSet
    } -Descending)

  foreach ($processId in $orderedIds) {
    if (-not (Get-Process -Id ([int]$processId) -ErrorAction SilentlyContinue)) { continue }
    try {
      Stop-Process -Id ([int]$processId) -Force -ErrorAction Stop
      Write-Host "Stopped process $processId"
    } catch {
      Write-Host ("Could not stop process {0}: {1}" -f $processId, $_.Exception.Message) -ForegroundColor Yellow
    }
  }
}

Write-Step "Restart SuperPoE2 dev environment"
Write-Host "Repo root: $Root"
Stop-DevProcesses -ListenPort $Port

$deadline = (Get-Date).AddSeconds($WaitSeconds)
do {
  $stillListening = @(Get-ListeningProcessIds -ListenPort $Port)
  if ($stillListening.Count -eq 0) { break }
  Start-Sleep -Milliseconds 250
} while ((Get-Date) -lt $deadline)

if ($stillListening.Count -gt 0) {
  throw "Port $Port is still in use. Close the process using it and run this script again."
}

Write-Step "Start npm run dev"
$env:ELECTRON_RENDERER_URL = "http://127.0.0.1:$Port"
$renderer = $null
try {
  $renderer = Start-Process -FilePath 'npm.cmd' -ArgumentList @('run', 'dev:renderer', '--', '--port', "$Port") -WorkingDirectory $Root -NoNewWindow -PassThru
  npm.cmd run build:electron:main
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & (Join-Path $Root 'node_modules\.bin\wait-on.cmd') "http://127.0.0.1:$Port"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & (Join-Path $Root 'node_modules\.bin\electron.cmd') $Root
  exit $LASTEXITCODE
} finally {
  if ($renderer -and -not $renderer.HasExited) {
    Stop-Process -Id $renderer.Id -Force -ErrorAction SilentlyContinue
  }
}
