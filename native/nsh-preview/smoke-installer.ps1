param(
    [Parameter(Mandatory)][string]$Setup,
    [Parameter(Mandatory)][string]$ElectronExe,
    [string]$UpgradeSetup,
    [string]$RollbackSetup,
    [string]$UpgradeZip,
    [string]$RollbackZip,
    [string]$ElectronData = (Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'superpoe2')
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class InstallerSmokeWin32 {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string className, string title);
    [DllImport("user32.dll")]
    public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")]
    public static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr size, StringBuilder text, uint flags, uint timeout, out IntPtr result);
    public static string Caption(IntPtr hwnd) {
        var text = new StringBuilder(128);
        IntPtr ignored;
        SendMessageTimeout(hwnd, 0x000D, (IntPtr)text.Capacity, text, 2, 1000, out ignored);
        return text.ToString().Replace("&", "").Trim();
    }
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
}
'@
$a = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
$condition = [System.Windows.Automation.PropertyCondition]
$invoke = [System.Windows.Automation.InvokePattern]::Pattern
$setupPath = (Resolve-Path -LiteralPath $Setup).Path
$electronFolder = Split-Path -Parent (Resolve-Path -LiteralPath $ElectronExe).Path
$product = 'SuperPoE2 NSH Preview'
$install = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Programs/$product"
$exe = Join-Path $install 'superpoe-nsh-preview.exe'
$uninstall = Join-Path $install 'Uninstall.exe'
$entry = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\com.yoyofx.superpoe.nshpreview'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) "$product.lnk"
$key = "HKCU:/$entry"
$root = Join-Path ([IO.Path]::GetTempPath()) ('nsh-installer-smoke-' + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($root)
Write-Output "Installer evidence: $root"
if ($UpgradeSetup -and (!$RollbackSetup -or !$UpgradeZip -or !$RollbackZip)) { throw 'Upgrade audit also requires the rollback setup and both payload ZIPs.' }
if ((Test-Path -LiteralPath $install) -or (Test-Path -LiteralPath $shortcut) -or (Test-Path -LiteralPath $key)) {
    throw 'Smoke requires an unused NSH install slot; it does not remove an existing installation.'
}
if (Get-Process -Name 'SuperPoE2','superpoe-nsh-preview' -ErrorAction SilentlyContinue) { throw 'Close both products before this snapshot test.' }

function Wait-For([string]$description, [scriptblock]$check, [int]$seconds = 30) {
    $until = [DateTime]::UtcNow.AddSeconds($seconds)
    do {
        $value = & $check
        if ($value) { return $value }
        Start-Sleep -Milliseconds 150
    } while ([DateTime]::UtcNow -lt $until)
    throw "Timed out: $description"
}
function Top-Window([string]$title, [int]$processId = 0) {
    $match = [System.Windows.Automation.OrCondition]::new(
        $condition::new($a::NameProperty, $title), $condition::new($a::NameProperty, "$title ")
    )
    $a::RootElement.FindAll($scope::Children, $match) | Where-Object {
        !$_.Current.IsOffscreen -and (!$processId -or $_.Current.ProcessId -eq $processId)
    } | Select-Object -First 1
}
function Press($dialog, [string]$name) {
    $button = Wait-For "enabled $name" {
        $button = $dialog.FindFirst($scope::Descendants, $condition::new($a::NameProperty, $name))
        if ($button -and $button.Current.IsEnabled) { $button }
    } 90
    $button.GetCurrentPattern($invoke).Invoke()
}
function Wizard-Window([string]$title) {
    $handle = [InstallerSmokeWin32]::FindWindow('#32770', $title)
    if ($handle -eq [IntPtr]::Zero) { $handle = [InstallerSmokeWin32]::FindWindow('#32770', "$title ") }
    if ($handle -ne [IntPtr]::Zero) { $handle }
}
function Press-Wizard([string]$title, [string]$caption) {
    $button = Wait-For "$title / $caption" {
        $window = Wizard-Window $title
        if (!$window) { return }
        $handle = [InstallerSmokeWin32]::GetDlgItem($window, 1)
        if ($handle -ne [IntPtr]::Zero -and [InstallerSmokeWin32]::IsWindowEnabled($handle) -and [InstallerSmokeWin32]::Caption($handle) -eq $caption) {
            [pscustomobject]@{ Dialog = $window; Handle = $handle }
        } elseif ([InstallerSmokeWin32]::Caption($handle) -eq 'OK') {
            $dialog = $a::FromHandle($window)
            $detail = ($dialog.FindAll($scope::Descendants, [System.Windows.Automation.Condition]::TrueCondition) |
                ForEach-Object { $_.Current.Name } | Where-Object { $_ }) -join ' | '
            throw "Unexpected modal dialog: $title / $detail"
        }
    } 60
    if (![InstallerSmokeWin32]::PostMessage($button.Dialog, 0x0111, [IntPtr]1, $button.Handle)) {
        throw "Could not click $title / $caption"
    }
}
function Fingerprint([string]$directory) {
    $resolved = (Resolve-Path -LiteralPath $directory).Path
    $result = @{}
    Get-ChildItem -LiteralPath $resolved -Recurse -File -Force | ForEach-Object {
        $result[$_.FullName.Substring($resolved.Length + 1)] = (Get-FileHash -LiteralPath $_.FullName).Hash
    }
    return $result
}
function Assert-Same($before, $after, [string]$description) {
    if ($before.Count -ne $after.Count) { throw "$description file count changed" }
    foreach ($name in $before.Keys) {
        if ($before[$name] -ne $after[$name]) { throw "$description file content changed" }
    }
}
function Assert-Payload([string]$archive, [string]$version) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $archive).Path)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $expected = @{}
        foreach ($item in $zip.Entries) {
            if (!$item.Name -or $item.FullName -eq 'nsh-preview-package.txt') { continue }
            $stream = $item.Open()
            try { $expected[$item.FullName.Replace('/', '\')] = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
            finally { $stream.Dispose() }
        }
        $actual = Fingerprint $install
        foreach ($ownedBySetup in 'Uninstall.exe', 'install-files.txt', 'smoke-unowned.txt', 'resources\smoke-unowned.txt') { $actual.Remove($ownedBySetup) }
        Assert-Same $expected $actual "Installed $version payload"
        if ((Get-ItemProperty -LiteralPath $key).DisplayVersion -ne $version) { throw "Wrong registered version after setup: $version" }
        if ((New-Object -ComObject WScript.Shell).CreateShortcut($shortcut).TargetPath -ne $exe) { throw 'Upgrade changed the shortcut target' }
        Write-Output "PASS $version installed payload: $($expected.Count) source files match SHA-256"
    } finally { $sha.Dispose(); $zip.Dispose() }
}
function Start-VersionSetup([string]$path, [string]$rollbackAnswer) {
    $previousAppData = $env:APPDATA
    $env:APPDATA = Join-Path $root 'appdata'
    try { $process = Start-Process -FilePath (Resolve-Path -LiteralPath $path).Path -PassThru }
    finally { $env:APPDATA = $previousAppData }
    $null = $process.Handle
    if ($rollbackAnswer) {
        $prompt = Wait-For 'explicit downgrade confirmation' {
            $dialog = Top-Window "$product Setup" $process.Id
            if (!$dialog) { return }
            $text = $dialog.FindAll($scope::Descendants, [System.Windows.Automation.Condition]::TrueCondition) |
                Where-Object { $_.Current.Name -like 'Roll back SuperPoE2 NSH Preview from 0.1.1 to 0.1.0?*' } | Select-Object -First 1
            if ($text) { $dialog }
        }
        $handle = [IntPtr]$prompt.Current.NativeWindowHandle
        $answerId = if ($rollbackAnswer -eq 'Yes') { 6 } else { 7 }
        $button = [InstallerSmokeWin32]::GetDlgItem($handle, $answerId)
        if ($button -eq [IntPtr]::Zero -or ![InstallerSmokeWin32]::PostMessage($handle, 0x0111, [IntPtr]$answerId, $button)) {
            throw "Could not answer the downgrade prompt: $rollbackAnswer"
        }
        if ($rollbackAnswer -eq 'No') {
            if (!$process.WaitForExit(10000)) { throw 'Declining the rollback did not cancel setup' }
            return
        }
    }
    Start-InstallWizard $process
    Press-Wizard "$product Setup" 'Finish'
    if (!$process.WaitForExit(10000) -or $process.ExitCode -ne 0) { throw "Setup failed: $path" }
}
function Start-InstallWizard($process) {
    $caption = Wait-For 'setup welcome action' {
        $window = Top-Window "$product Setup" $process.Id
        if ($window) {
            $button = [InstallerSmokeWin32]::GetDlgItem($window.Current.NativeWindowHandle, 1)
            $value = [InstallerSmokeWin32]::Caption($button)
            if ($value -in @('Next >', 'Install')) { $value }
        }
    }
    Press-Wizard "$product Setup" $caption
    $nextCaption = Wait-For 'installation progress or rollback profile confirmation' {
        $window = Top-Window "$product Setup" $process.Id
        if ($window) {
            $button = [InstallerSmokeWin32]::GetDlgItem($window.Current.NativeWindowHandle, 1)
            if ($window.FindFirst($scope::Descendants, $condition::new($a::NameProperty, 'Rollback profile'))) {
                'Install'
            } elseif ([InstallerSmokeWin32]::Caption($button) -eq 'Finish') {
                'Finish'
            }
        }
    } 90
    if ($nextCaption -eq 'Install') { Press-Wizard "$product Setup" 'Install' }
}
function Audit-InstalledBuild([switch]$Seed, [string]$Version) {
    $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'smoke.ps1'),
        '-Packaged', '-Exe', $exe, '-InstallerBuildData', $root)
    if ($Seed) { $arguments += '-InstallerBuildSeed' }
    if ($Version) { $arguments += @('-InstallerVersion', $Version) }
    & powershell.exe @arguments
    if ($LASTEXITCODE) { throw 'Installed native build audit failed' }
}
function Electron-Registration {
    $rows = foreach ($base in @('HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall','HKLM:/Software/Microsoft/Windows/CurrentVersion/Uninstall','HKLM:/Software/WOW6432Node/Microsoft/Windows/CurrentVersion/Uninstall')) {
        Get-ChildItem $base -ErrorAction SilentlyContinue | Where-Object {
            $_.GetValue('DisplayName') -like '*SuperPoE2*' -and $_.Name -notlike '*com.yoyofx.superpoe.nshpreview'
        } | ForEach-Object { $_.Name + '|' + $_.GetValue('UninstallString') + '|' + $_.GetValue('InstallLocation') }
    }
    return ($rows -join "`n")
}
$beforeApp = Fingerprint $electronFolder
$beforeData = Fingerprint $ElectronData
$registrations = Electron-Registration
function Spoe-Association {
    $item = Get-Item 'Registry::HKEY_CLASSES_ROOT\.spoe' -ErrorAction SilentlyContinue
    if ($item) { $item.GetValue('') }
}
$fileAssociation = Spoe-Association

$setupProcess = Start-Process -FilePath $setupPath -PassThru
Start-InstallWizard $setupProcess
Press-Wizard "$product Setup" 'Finish'
if (!$setupProcess.WaitForExit(10000) -or $setupProcess.ExitCode -ne 0) { throw 'Setup failed' }
$registration = Get-ItemProperty -LiteralPath $key
if ($registration.InstallLocation -ne $install -or $registration.UninstallString -ne ('"' + $uninstall + '"') -or !(Test-Path -LiteralPath $exe)) {
    throw 'The preview install and its HKCU registration do not match'
}
if (Test-Path -LiteralPath "HKLM:/$entry") { throw 'The preview registered system-wide' }
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if (!(Test-Path -LiteralPath $shortcut) -or $link.TargetPath -ne $exe) { throw 'The Start menu shortcut does not point to the installed preview' }
Write-Output "PASS setup wizard: installed $($registration.DisplayVersion), HKCU uninstall entry, Start menu target"

$originalData = $env:APPDATA
try {
    $env:APPDATA = $root
    $preview = Start-Process -FilePath $exe -WorkingDirectory $root -PassThru
} finally { $env:APPDATA = $originalData }
$previewWindow = Wait-For 'installed NSH main window' { Top-Window ('SuperPoE2 ' + [char]0x00B7 + ' NSH Preview') $preview.Id }
Press $previewWindow 'English'
$settings = Wait-For 'preview settings written' {
    $state = Join-Path $root "$product/build-library.v1.json"
    $legacy = Join-Path $root "$product/settings.v1.json"
    if ((Test-Path -LiteralPath $state) -and ((Get-Content -LiteralPath $state -Raw | ConvertFrom-Json).settings.language -eq 'en')) {
        $state
    } elseif ((Test-Path -LiteralPath $legacy) -and ((Get-Content -LiteralPath $legacy -Raw | ConvertFrom-Json).language -eq 'en')) {
        $legacy
    }
}
$settingsHash = (Get-FileHash -LiteralPath $settings).Hash
[void]$preview.CloseMainWindow()
if (!$preview.WaitForExit(10000)) { throw 'The installed preview did not close' }
Write-Output 'PASS installed native main window launched and saved isolated settings'

# The uninstaller must preserve files it did not install, even inside the program directory.
$sentinel = Join-Path $install 'smoke-unowned.txt'
[IO.File]::WriteAllText($sentinel, 'Unowned file must survive uninstall.')
if ($UpgradeSetup) {
    $resourceSentinel = Join-Path $install 'resources/smoke-unowned.txt'
    [IO.File]::WriteAllText($resourceSentinel, 'Unowned resource must survive both version changes and uninstall.')
    $userData = Join-Path $root 'appdata'
    [void][IO.Directory]::CreateDirectory($userData)
    Audit-InstalledBuild -Seed
    $seeded = Fingerprint $userData
    Assert-Payload $RollbackZip '0.1.0'
    Start-VersionSetup $UpgradeSetup
    Assert-Payload $UpgradeZip '0.1.1'
    Audit-InstalledBuild -Version '0.1.1'
    Assert-Same $seeded (Fingerprint $userData) 'NSH user data after upgrade'
    Start-VersionSetup $RollbackSetup 'No'
    Assert-Payload $UpgradeZip '0.1.1'
    Start-VersionSetup $RollbackSetup 'Yes'
    Assert-Payload $RollbackZip '0.1.0'
    Audit-InstalledBuild
    Assert-Same $seeded (Fingerprint $userData) 'NSH user data after rollback'
    Write-Output 'PASS active rollback: declined once, then explicitly approved; the original binary reopened its saved build'
}
Start-Process -FilePath $uninstall
Press-Wizard "$product Uninstall" 'Uninstall'
Press-Wizard "$product Uninstall" 'Close'
[void](Wait-For 'uninstaller removed its files and registrations' {
    !(Test-Path -LiteralPath $uninstall) -and !(Test-Path -LiteralPath $key) -and !(Test-Path -LiteralPath $shortcut)
} 90)
$left = @(Get-ChildItem -LiteralPath $install -Recurse -File -Force | Select-Object -ExpandProperty FullName)
$expectedLeft = @($sentinel)
if ($UpgradeSetup) { $expectedLeft += $resourceSentinel }
if (($left.Count -ne $expectedLeft.Count) -or (Compare-Object $left $expectedLeft) -or (Get-FileHash -LiteralPath $settings).Hash -ne $settingsHash) {
    throw 'Uninstall left program files or removed unrelated files or preview settings'
}
Remove-Item -LiteralPath $sentinel
if ($UpgradeSetup) {
    Assert-Same $seeded (Fingerprint $userData) 'NSH user data after uninstall'
    Remove-Item -LiteralPath $resourceSentinel
    [IO.Directory]::Delete((Join-Path $install 'resources'))
}
[IO.Directory]::Delete($install)
Write-Output 'PASS uninstall wizard: removed program, shortcut and HKCU entry; preserved settings and unowned file'

Assert-Same $beforeApp (Fingerprint $electronFolder) 'Electron program'
Assert-Same $beforeData (Fingerprint $ElectronData) 'Electron user data'
if ((Electron-Registration) -ne $registrations -or (Spoe-Association) -ne $fileAssociation) {
    throw 'Electron registration or .spoe association changed'
}
$evidence = "PASS Electron unchanged: $($beforeApp.Count) program files and $($beforeData.Count) data files (SHA-256), existing registration and .spoe association. Evidence: $root"
$evidence | Tee-Object -FilePath (Join-Path $root 'installer-evidence.txt')
if ($UpgradeSetup) {
    @('PASS existing 0.1.0 setup installed; 0.1.1 upgrade and confirmed 0.1.0 rollback matched their ZIPs by SHA-256.',
      'PASS declining rollback preserved 0.1.1; both versions reopened the same saved build.',
      "PASS upgrade, rollback and uninstall preserved $($seeded.Count) isolated NSH data files by SHA-256; unowned files in both program and resources directories survived.") |
        Add-Content -LiteralPath (Join-Path $root 'installer-evidence.txt')
}
