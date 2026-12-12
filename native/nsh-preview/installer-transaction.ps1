param(
    [Parameter(Mandatory)][string]$Install,
    [Parameter(Mandatory)][string]$Stage,
    [Parameter(Mandatory)][string]$Shortcut,
    [Parameter(Mandatory)][string]$Version,
    [string]$LegacyHash,
    [switch]$CheckProfile
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'installer-profile.ps1')
if ($CheckProfile) {
    try { [void](Get-RollbackProfile); exit 0 }
    catch { Write-Output $_.Exception.Message; exit 1 }
}
$entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\com.yoyofx.superpoe.nshpreview'
$exe = 'superpoe-nsh-preview.exe'
$inventory = 'install-files.txt'
$uninstaller = 'Uninstall.exe'
$incoming = Join-Path $Stage 'new'
$previous = Join-Path $Stage 'old'
$moves = New-Object 'System.Collections.Generic.List[object]'
$checkedDirectories = @{}
$registrationChanged = $false
$shortcutCreated = $false
$pendingProfile = $null
$keptProfile = $null

function Get-OwnedPaths([string]$file) {
    $paths = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    foreach ($path in [IO.File]::ReadAllLines($file)) {
        if ($path -notin @($exe, $inventory) -and !$path.StartsWith('resources\', [StringComparison]::Ordinal)) {
            throw 'Invalid installation inventory path.'
        }
        foreach ($part in $path.Split('\')) {
            if (!$part -or $part -match '[\x00-\x1f<>:"/|?*]|[. ]$' -or
                $part -match '^(CON|PRN|AUX|NUL|COM[1-9\u00B9\u00B2\u00B3]|LPT[1-9\u00B9\u00B2\u00B3])(?:\.|$)') {
                throw 'Invalid installation inventory component.'
            }
        }
        if (!$paths.Add($path)) { throw 'Duplicate installation inventory path.' }
    }
    if (!$paths.Contains($exe)) { throw 'Installation inventory omits the preview executable.' }
    [void]$paths.Add($uninstaller)
    return ,$paths
}

function Assert-Directory([string]$path) {
    if ($checkedDirectories.ContainsKey($path)) { return }
    if ($path -ne $Install) { Assert-Directory ([IO.Path]::GetDirectoryName($path)) }
    $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    if ($item -and (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
        throw "The install directory contains a link or unexpected file: $path"
    }
    $checkedDirectories[$path] = $true
}

function Get-InstalledFile([string]$relative) {
    $path = Join-Path $Install $relative
    Assert-Directory ([IO.Path]::GetDirectoryName($path))
    $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
        throw "An install file is a link or directory: $relative"
    }
    return $item
}

function Move-OwnedFile([string]$from, [string]$to) {
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to))
    [IO.File]::Move($from, $to)
    $moves.Add(@($from, $to))
}

function Move-ProfileDirectory([string]$from, [string]$to) {
    [IO.Directory]::Move($from, $to)
    $moves.Add(@($from, $to, $true))
}

function Copy-RollbackProfile($profile, [string]$destination) {
    [void][IO.Directory]::CreateDirectory($destination)
    foreach ($relative in $profile.Files) {
        $from = Join-Path $profile.Source $relative
        Assert-ProfileDirectories ([IO.Path]::GetDirectoryName($from))
        if (!(Get-ProfileItem $from)) { throw 'A file disappeared from the selected profile.' }
        $to = Join-Path $destination $relative
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to))
        [IO.File]::Copy($from, $to)
        [IO.File]::SetAttributes($to, [IO.File]::GetAttributes($to) -band (-bnot [IO.FileAttributes]::ReadOnly))
    }
    [void](Read-RollbackProfile $destination)
}

function Remove-EmptyParents($paths) {
    $parents = @{}
    foreach ($relative in $paths) {
        $parent = [IO.Path]::GetDirectoryName((Join-Path $Install $relative))
        while ($parent -ne $Install) {
            $parents[$parent] = $true
            $parent = [IO.Path]::GetDirectoryName($parent)
        }
    }
    foreach ($parent in ($parents.Keys | Sort-Object { $_.Length } -Descending)) {
        if ([IO.Directory]::Exists($parent)) {
            try { [IO.Directory]::Delete($parent) } catch [IO.IOException] { } catch [UnauthorizedAccessException] { }
        }
    }
}

try {
    if (Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($exe)) -ErrorAction SilentlyContinue) {
        throw 'Close all NSH Preview windows before running setup.'
    }
    Assert-Directory $Install
    $entryExists = Test-Path -LiteralPath $entry
    $oldVersion = $null
    $newPaths = Get-OwnedPaths (Join-Path $incoming $inventory)
    $oldPaths = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    $shell = New-Object -ComObject WScript.Shell
    if ($entryExists) {
        $registration = Get-ItemProperty -LiteralPath $entry
        $oldVersion = $registration.DisplayVersion
        if ($registration.InstallLocation -ne $Install -or $registration.UninstallString -ne ('"' + (Join-Path $Install $uninstaller) + '"') -or
            !(Get-InstalledFile $uninstaller) -or !(Get-InstalledFile $exe) -or
            !(Test-Path -LiteralPath $Shortcut) -or $shell.CreateShortcut($Shortcut).TargetPath -ne (Join-Path $Install $exe)) {
            throw 'Existing NSH installation does not match its registration or shortcut.'
        }
        $oldInventory = Get-InstalledFile $inventory
        if ($oldInventory) {
            $oldPaths = Get-OwnedPaths $oldInventory.FullName
            if (!$oldPaths.Contains($inventory)) { throw 'Existing inventory does not own itself.' }
        } else {
            $legacyMatches = $false
            if ($oldVersion -eq '0.1.0' -and $LegacyHash) {
                # Windows PowerShell can inherit a PowerShell 7 module path from setup.
                $stream = [IO.File]::OpenRead((Join-Path $Install $exe))
                try {
                    $sha256 = [Security.Cryptography.SHA256]::Create()
                    try {
                        $digest = [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-', '')
                        $legacyMatches = $digest -eq $LegacyHash
                    } finally { $sha256.Dispose() }
                } finally { $stream.Dispose() }
            }
            if (!$legacyMatches) {
                throw 'This installer cannot identify the old NSH payload. Use an installer built with its original 0.1.0 ZIP.'
            }
            $oldPaths = Get-OwnedPaths (Join-Path $Stage 'legacy-files.txt')
        }
    } elseif ((Test-Path -LiteralPath $Shortcut) -or (Test-Path -LiteralPath $Install)) {
        throw 'The NSH install path or shortcut is already in use without registration.'
    }

    $profile = $null
    if ($entryExists -and ([version]$Version -lt [version]$oldVersion)) {
        # Repeat the read-only check at commit time, in case files changed after the wizard page.
        $profile = Get-RollbackProfile
        if ($profile.Source) {
            $stamp = [guid]::NewGuid().ToString('N')
            $pendingProfile = $profile.Active + '.pending-' + $stamp
            Copy-RollbackProfile $profile $pendingProfile
        }
    }

    foreach ($path in $newPaths) {
        if ((Get-InstalledFile $path) -and !$oldPaths.Contains($path)) {
            throw "An unowned file would be overwritten: $path"
        }
    }
    foreach ($path in $oldPaths) {
        $existing = Get-InstalledFile $path
        if ($existing) { Move-OwnedFile $existing.FullName (Join-Path $previous $path) }
    }
    if ($pendingProfile) {
        # The old program files are out of the way. Journal the profile renames with the program moves.
        Assert-ProfileDirectories $profile.Active
        if (Get-ProfileItem $profile.Active -Directory) {
            $keptProfile = $profile.Active + '.kept-' + $stamp
            Move-ProfileDirectory $profile.Active $keptProfile
        }
        Move-ProfileDirectory $pendingProfile $profile.Active
    }
    foreach ($path in $newPaths) { Move-OwnedFile (Join-Path $incoming $path) (Join-Path $Install $path) }

    $registrationChanged = $true
    if (!$entryExists) {
        [void](New-Item -Path $entry)
        foreach ($property in @{
            DisplayName = 'SuperPoE2 NSH Preview'; InstallLocation = $Install; DisplayIcon = (Join-Path $Install $exe)
            UninstallString = ('"' + (Join-Path $Install $uninstaller) + '"')
        }.GetEnumerator()) {
            [void](New-ItemProperty -LiteralPath $entry -Name $property.Key -Value $property.Value -PropertyType String)
        }
        foreach ($name in 'NoModify', 'NoRepair') {
            [void](New-ItemProperty -LiteralPath $entry -Name $name -Value 1 -PropertyType DWord)
        }
        $link = $shell.CreateShortcut($Shortcut)
        $link.TargetPath = Join-Path $Install $exe
        $shortcutCreated = $true
        $link.Save()
    }
    [void](New-ItemProperty -LiteralPath $entry -Name DisplayVersion -Value $Version -PropertyType String -Force)
} catch {
    Write-Output $_.Exception.Message
    try {
        for ($index = $moves.Count - 1; $index -ge 0; $index--) {
            $from, $to, $directory = $moves[$index]
            if ($directory) { [IO.Directory]::Move($to, $from) }
            else { [IO.File]::Move($to, $from) }
        }
        if ($shortcutCreated) { [IO.File]::Delete($Shortcut) }
        if ($registrationChanged) {
            if ($entryExists) { Set-ItemProperty -LiteralPath $entry -Name DisplayVersion -Value $oldVersion }
            elseif (Test-Path -LiteralPath $entry) { Remove-Item -LiteralPath $entry }
        }
        if ($moves.Count) {
            Remove-EmptyParents $newPaths
            if (!$entryExists) { try { [IO.Directory]::Delete($Install) } catch [IO.IOException] { } }
        }
        if ($pendingProfile -and [IO.Directory]::Exists($pendingProfile)) { [IO.Directory]::Delete($pendingProfile, $true) }
    } catch {
        Write-Output ('Setup recovery needs attention: ' + $_.Exception.Message)
        if ($keptProfile -and [IO.Directory]::Exists($keptProfile)) { Write-Output "Previous profile kept at $keptProfile" }
        if ($pendingProfile -and [IO.Directory]::Exists($pendingProfile)) { Write-Output "Profile copy staged at $pendingProfile" }
        exit 2
    }
    exit 1
}
Remove-EmptyParents $oldPaths
if ($keptProfile) { Write-Output "Previous NSH profile kept at $keptProfile" }
exit 0
