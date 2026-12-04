param(
    [string]$Exe = "$PSScriptRoot/target/debug/superpoe-nsh-preview.exe",
    [switch]$Packaged,
    [string]$InstallerBuildData,
    [switch]$InstallerBuildSeed,
    [string]$InstallerVersion,
    [ValidateSet('seed', 'bad-signature', 'bad-download', 'locked', 'install', 'cold')][string]$UpdateTest,
    [string]$UpdateTestData,
    [switch]$BackupTest,
    [switch]$CustomEquipmentBackupTest,
    [switch]$BuildEquipmentBackupTest,
    [switch]$BuildEquipmentMoveTest,
    [switch]$BuildEquipmentFolderMoveTest,
    [switch]$BuildEquipmentFolderOrderTest,
    [switch]$BuildEquipmentFolderCreateTest,
    [switch]$BuildEquipmentFolderRenameTest,
    [switch]$BuildEquipmentFolderDeleteTest,
    [switch]$BuildEquipmentSearchTest,
    [switch]$BuildEquipmentTagsTest,
    [switch]$BuildEquipmentNoteTest,
    [switch]$BuildEquipmentArchiveTest,
    [switch]$BuildEquipmentDeleteTest,
    [switch]$BuildEquipmentRemoveSourceTest,
    [switch]$BuildEquipmentFavoriteSlotTest,
    [switch]$LibraryTryOnTest,
    [switch]$LibraryEquipmentApplyTest,
    [switch]$AgentTest,
    [switch]$AgentSkillTest,
    [switch]$AgentEquipmentTest,
    [switch]$AgentModelTest,
    [switch]$AgentConnectionTest,
    [switch]$AgentKnowledgeTest,
    [switch]$AgentTradeTest,
    [switch]$AgentHistoryTest,
    [switch]$AgentQuickTest,
    [string]$FromElectron,
    [string]$TreeFixture,
    [switch]$ClockTest,
    [switch]$MapTimerTest,
    [switch]$CampaignTimerTest,
    [switch]$ReferencesTest,
    [ValidateSet('AllDPS', 'FullDPS')][string]$ProbeTest,
    [switch]$ReportImageTest,
    [switch]$JewelTest,
    [switch]$AscendancyTest,
    [switch]$RadiusTest,
    [switch]$TreeDpiTest,
    [switch]$TreeDpiWebViewInput,
    [int]$MarketTestPort,
    [int]$CurrencyTestPort,
    [string]$CurrencyTestData,
    [int]$PoeNinjaTestPort,
    [string]$PoeNinjaTestData,
    [int]$WeGameTestPort,
    [string]$WeGameTestData,
    [ValidateSet('seed', 'restart', 'live', 'live-fetch-recovery', 'live-rate-status', 'clear', 'after-clear', 'favorites-search', 'favorites-folders', 'favorites-move', 'favorites-folder-backup', 'favorites-folder-rename', 'favorites-folder-delete', 'favorites-folder-move', 'favorites-folder-order', 'favorites-tags', 'favorites-tags-backup', 'favorites-note', 'favorites-note-backup', 'favorites-archive', 'favorites-archive-backup', 'favorites-delete', 'equipment-export', 'equipment-restore', 'electron-search-restore', 'nsh-search-backup')][string]$MarketTestPhase,
    [string]$MarketTestData,
    [switch]$RequireOffline
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class PreviewSmokeWin32 {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr wparam, string lparam);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")]
    public static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")]
    public static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    [DllImport("user32.dll")]
    private static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extraInfo);
    public static void PressQuickQuestionShortcut() {
        byte[] keys = { 0x11, 0x10, 0x77 }; // Ctrl+Shift+F8 via the Windows keyboard input queue.
        foreach (byte key in keys) keybd_event(key, 0, 0, UIntPtr.Zero);
        for (int i = keys.Length - 1; i >= 0; i--) keybd_event(keys[i], 0, 2, UIntPtr.Zero);
    }
    public static bool IsTopmost(IntPtr hwnd) { return (GetWindowLong(hwnd, -20) & 8) != 0; }
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hwnd);
    public static int VisibleWebViewCount(IntPtr hwnd) {
        int count = 0;
        EnumChildWindows(hwnd, (child, data) => {
            var name = new StringBuilder(80);
            GetClassName(child, name, name.Capacity);
            if (name.ToString() == "Chrome_RenderWidgetHostHWND" && IsWindowVisible(child)) count++;
            return true;
        }, IntPtr.Zero);
        return count;
    }
    private delegate bool EnumWindow(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr hwnd, EnumWindow callback, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
    public static bool HasWebView(IntPtr hwnd) {
        bool found = false;
        EnumChildWindows(hwnd, (child, data) => {
            var name = new StringBuilder(80);
            GetClassName(child, name, name.Capacity);
            found = name.ToString().StartsWith("Chrome_WidgetWin") || name.ToString() == "Chrome_RenderWidgetHostHWND";
            return !found;
        }, IntPtr.Zero);
        return found;
    }
}
'@
$exePath = (Resolve-Path $Exe).Path
if ($Packaged) {
    $packagedResources = Join-Path (Split-Path -Parent $exePath) 'resources'
    if (!(Test-Path -LiteralPath $packagedResources -PathType Container)) { throw 'Packaged smoke requires resources beside the executable' }
}
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('superpoe-nsh-smoke-' + [Guid]::NewGuid())
if ($InstallerBuildData) {
    $tmp = (Resolve-Path $InstallerBuildData).Path
} elseif ($UpdateTest) {
    $tmp = (Resolve-Path $UpdateTestData).Path
} elseif ($MarketTestPort) {
    if (!$MarketTestPhase -or !$MarketTestData) { throw 'Use smoke-market.py to start the marketplace fixtures' }
    $tmp = (Resolve-Path $MarketTestData).Path
} elseif ($WeGameTestPort) {
    $tmp = (Resolve-Path $WeGameTestData).Path
} elseif ($PoeNinjaTestPort) {
    $tmp = (Resolve-Path $PoeNinjaTestData).Path
} elseif ($CurrencyTestPort) {
    if (!$CurrencyTestData) { throw 'Use smoke-currency.py to start the currency fixtures' }
    $tmp = (Resolve-Path $CurrencyTestData).Path
} else {
    New-Item -ItemType Directory $tmp | Out-Null
}
$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$descendants = [System.Windows.Automation.TreeScope]::Descendants
$children = [System.Windows.Automation.TreeScope]::Children
$all = [System.Windows.Automation.Condition]::TrueCondition
$nameProperty = [System.Windows.Automation.AutomationElement]::NameProperty
$idProperty = [System.Windows.Automation.AutomationElement]::AutomationIdProperty
$pidProperty = [System.Windows.Automation.AutomationElement]::ProcessIdProperty
$classProperty = [System.Windows.Automation.AutomationElement]::ClassNameProperty
$typeProperty = [System.Windows.Automation.AutomationElement]::ControlTypeProperty
$invokePattern = [System.Windows.Automation.InvokePattern]::Pattern
$valuePattern = [System.Windows.Automation.ValuePattern]::Pattern

function Assert-Offline {
    if (!$RequireOffline) { return }
    $connected = Get-NetAdapter | Where-Object Status -eq 'Up'
    if ($connected) { throw ('Offline smoke requires disconnected network adapters: ' + ($connected.Name -join ', ')) }
    Write-Output 'Offline smoke: no active Windows network adapter.'
}

function Wait-For($Description, [scriptblock]$Poll, [int]$Seconds = 20) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        $found = $null
        try { $found = & $Poll }
        catch [System.Windows.Automation.ElementNotAvailableException] { }
        if ($found) { return $found }
        Start-Sleep -Milliseconds 150
    } while ($clock.Elapsed.TotalSeconds -lt $Seconds)
    throw "Timed out waiting for $Description"
}

function Find-Name($Name) {
    $window.FindFirst($descendants, (New-Object System.Windows.Automation.PropertyCondition($nameProperty, $Name)))
}

function Press($Name) {
    $element = Wait-For "enabled button '$Name'" {
        $item = Find-Name $Name
        if ($item -and $item.Current.IsEnabled) { $item }
    }
    $element.GetCurrentPattern($invokePattern).Invoke()
}

function Enter-Text($Name, $Text) {
    $condition = New-Object System.Windows.Automation.AndCondition(
        (New-Object System.Windows.Automation.PropertyCondition($nameProperty, $Name)),
        (New-Object System.Windows.Automation.PropertyCondition($typeProperty, [System.Windows.Automation.ControlType]::Edit)))
    $element = Wait-For "editable '$Name'" { $window.FindFirst($descendants, $condition) }
    $element.GetCurrentPattern($valuePattern).SetValue($Text)
}

function Expect-Text($Text) {
    [void](Wait-For "text '$Text'" { Find-Name $Text } 60)
}

function Dialog-Path($Path) {
    $condition = New-Object System.Windows.Automation.AndCondition(
        (New-Object System.Windows.Automation.PropertyCondition($classProperty, '#32770')),
        (New-Object System.Windows.Automation.PropertyCondition($pidProperty, $app.Id)))
    $dialog = Wait-For 'native file dialog' {
        $desktop.FindAll($children, $condition) | Where-Object { !$_.Current.IsOffscreen } | Select-Object -First 1
    }
    $field = Wait-For 'file name input' {
        $dialog.FindAll($descendants, $all) | Where-Object {
            $_.Current.NativeWindowHandle -and ($_.Current.AutomationId -eq '1148' -or
                ($_.Current.AutomationId -eq '1001' -and $_.Current.Name -notlike 'Address:*'))
        } | Select-Object -First 1
    }
    if (!$field -or !$field.Current.NativeWindowHandle) { throw 'File chooser has no editable file name HWND' }
    if ([PreviewSmokeWin32]::SendMessage($field.Current.NativeWindowHandle, 0x000C, [IntPtr]::Zero, $Path) -eq [IntPtr]::Zero) {
        throw 'Could not set the file chooser path'
    }
    # Trigger the standard IFileDialog IDOK command without changing system focus or the clipboard.
    if (![PreviewSmokeWin32]::PostMessage($dialog.Current.NativeWindowHandle, 0x0111, [IntPtr]1, [IntPtr]::Zero)) {
        throw 'Could not submit the file chooser'
    }
}

function Start-Preview($Log, $DataRoot = $tmp) {
    $original = $env:APPDATA
    $env:APPDATA = $DataRoot
    try {
        $options = @{ PassThru = $true; RedirectStandardError = (Join-Path $tmp $Log) }
        if ($Packaged) { $options.WorkingDirectory = $tmp }
        if ($MarketTestPort) { $options.ArgumentList = @('--market-smoke', $MarketTestPort) }
        if ($CurrencyTestPort) { $options.ArgumentList = @('--currency-smoke', $CurrencyTestPort) }
        if ($PoeNinjaTestPort) { $options.ArgumentList = @('--poe-ninja-smoke', $PoeNinjaTestPort) }
        if ($WeGameTestPort) { $options.ArgumentList = @('--wegame-smoke', $WeGameTestPort) }
        if ($ReferencesTest) { $options.ArgumentList = @('--references-smoke') }
        if ($AgentKnowledgeTest) { $options.ArgumentList = @('--agent-knowledge-smoke', $knowledgePort) }
        if ($AgentTradeTest) { $options.ArgumentList = @('--market-smoke', $tradePort) }
        Start-Process $exePath @options
    }
    finally { $env:APPDATA = $original }
}

function Find-Window($AppProcess) {
    $condition = New-Object System.Windows.Automation.PropertyCondition($pidProperty, $AppProcess.Id)
    Wait-For 'NSH preview window' { $desktop.FindFirst($children, $condition) }
}

function Open-SpoeFile($Path) {
    $button = Wait-For 'Open button' { $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -like 'Open .spoe*' } | Select-Object -First 1 }
    Press $button.Current.Name
    Dialog-Path $Path
    Expect-Text 'Unsaved'
}

function Export-SpoeFile($Path) {
    $button = Wait-For 'Export button' { $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -like 'Export .spoe*' } | Select-Object -First 1 }
    Press $button.Current.Name
    Dialog-Path $Path
    [void](Wait-For "exported .spoe file at $Path" { Test-Path -LiteralPath $Path })
    Expect-Text 'Exported .spoe copy.'
}

Push-Location (Join-Path $PSScriptRoot '../..')
try {
    Assert-Offline
    if ($LibraryEquipmentApplyTest) {
        function Open-TryOnReplacement {
            Press 'Build equipment library'
            Press 'Open folder: Try-on rings'
            Press 'Library Fixture Tide'
            Press 'Try on current build'
            Press 'Try-on slot: Ring 2'
            Expect-Text 'Comparison slot: Ring 2'
            Press ('Replace selected slot' + [char]0x2026)
            Expect-Text ('Replace in current build only: Active Stormweaver ' + [char]0x00b7 + ' Ring 2')
            Expect-Text 'Save the build separately to keep this change.'
        }
        function Assert-ApplyNotSaved {
            if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
                throw 'Slot replacement touched the saved profile before explicit save'
            }
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-library-apply $tmp
        if ($LASTEXITCODE) { throw 'Could not create the build equipment replacement fixture' }
        $app = Start-Preview 'library-apply.log'
        $window = Find-Window $app
        Press 'English'
        Press ('Restore backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'library-tryon.spoe-backup')
        Press 'Confirm backup restore'
        Expect-Text 'Restored 2 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 1; kept 0; skipped 0.'
        Press 'Active Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-apply-before.spoe')
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'library-apply-before-profile.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        Open-TryOnReplacement
        Press 'Cancel slot replacement'
        Expect-Text 'Comparison slot: Ring 2'
        if (Find-Name 'Confirm slot replacement') { throw 'Cancelling left the replacement confirmation visible' }
        Press 'Build workspace'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-apply-cancel.spoe')
        Assert-ApplyNotSaved
        Open-TryOnReplacement
        Press 'Confirm slot replacement'
        Expect-Text 'Slot replaced. Save the build to keep the change.'
        Expect-Text 'Unsaved'
        Export-SpoeFile (Join-Path $tmp 'library-apply-applied.spoe')
        Assert-ApplyNotSaved
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Replacing a slot created a WebView' }
        Press 'Save build'
        Expect-Text 'Saved to the preview library.'
        Expect-Text 'Saved'
        if ((Get-FileHash -LiteralPath $profile).Hash -eq $hash) { throw 'Explicit save did not persist the slot replacement' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Replacement preview did not close' }
        $app = Start-Preview 'library-apply-cold.log'
        $window = Find-Window $app
        Press 'Active Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-apply-cold.spoe')
        & node --import tsx native/nsh-preview/smoke-fixtures.ts verify-library-apply $tmp
        if ($LASTEXITCODE) { throw 'Slot replacement changed unrelated data or did not survive restart' }
        @{ runtime = 'Windows native UI'; candidate = 'Library Fixture Tide'; buildId = 'tryon-active-build'; slot = 'Ring 2';
            cancelLeftXmlUnchanged = $true; onlySelectedSlotChanged = $true; otherEquipmentSetBuildAndLibraryUnchanged = $true;
            staleRevisionSessionAndWrongSetRejected = $true; writtenOnlyAfterExplicitSave = $true; coldRestoreMatched = $true; webViewCreated = $false } |
            ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $tmp 'library-equipment-apply-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows trial replacement: cancel unchanged, only Ring 2 replaced, explicitly saved and cold-restored. Evidence: ' + $tmp)
        return
    }
    if ($LibraryTryOnTest) {
        function Open-TryOnCandidate {
            Press 'Build equipment library'
            Press 'Open folder: Try-on rings'
            Press 'Library Fixture Tide'
            Expect-Text 'Source build: not in this library (different-build)'
        }
        function Assert-ProfileUnchanged {
            if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
                throw 'Try-on wrote the saved build or the equipment library'
            }
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-library-tryon $tmp
        if ($LASTEXITCODE) { throw 'Could not create the build equipment try-on fixture' }
        $app = Start-Preview 'library-tryon.log'
        $window = Find-Window $app
        Press 'English'
        Press ('Restore backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'library-tryon.spoe-backup')
        Press 'Confirm backup restore'
        Expect-Text 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 1; kept 0; skipped 0.'
        Open-TryOnCandidate
        Expect-Text 'Open a build to try on this item.'
        if ((Find-Name 'Try on current build').Current.IsEnabled) { throw 'Try-on enabled with no active build' }
        Press 'Build workspace'
        Press 'Active Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-tryon-before.spoe')
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        & node --import tsx native/nsh-preview/smoke-fixtures.ts reference-library-tryon $tmp
        if ($LASTEXITCODE) { throw 'Independent PoB2 comparisons failed' }
        $reference = Get-Content (Join-Path $tmp 'library-tryon-reference.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        Open-TryOnCandidate
        Press 'Try on current build'
        Press 'Cancel try-on'
        Expect-Text 'Try on current build'
        if ((Find-Name 'Choose a target slot') -or (Find-Name 'Try-on slot: Ring 1')) { throw 'Cancelled trial left slot results visible' }
        Press 'Build workspace'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-tryon-cancel.spoe')
        Assert-ProfileUnchanged
        Open-TryOnCandidate
        Press 'Try on current build'
        Expect-Text ('Try-on snapshot: Active Stormweaver ' + [char]0x00b7 + ' r0')
        Expect-Text 'Choose a target slot'
        $slotButtons = @($window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -like 'Try-on slot: *' } | ForEach-Object { $_.Current.Name })
        if (Compare-Object $slotButtons @($reference | ForEach-Object { 'Try-on slot: ' + $_.label })) { throw 'UI offered unexpected legal slots' }
        foreach ($expected in $reference) {
            Press ('Try-on slot: ' + $expected.label)
            Expect-Text ('Comparison slot: ' + $expected.slot)
            Expect-Text ('Replaces: ' + $expected.replaces)
            foreach ($text in $expected.rows) { Expect-Text $text }
        }
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Try-on created a WebView' }
        Press 'Build workspace'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-tryon-exit.spoe')
        Assert-ProfileUnchanged
        Open-TryOnCandidate
        Expect-Text 'Try on current build'
        if (Find-Name 'Comparison slot: Ring 2') { throw 'Leaving the equipment page kept a stale report' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Try-on preview did not close' }
        $app = Start-Preview 'library-tryon-cold.log'
        $window = Find-Window $app
        Press 'Active Stormweaver'
        Export-SpoeFile (Join-Path $tmp 'library-tryon-cold.spoe')
        Assert-ProfileUnchanged
        & node --import tsx native/nsh-preview/smoke-fixtures.ts verify-library-tryon $tmp
        if ($LASTEXITCODE) { throw 'Comparing equipment changed the original build' }
        @{ runtime = 'Windows native UI'; candidate = 'Library Fixture Tide'; snapshot = 'Active Stormweaver r0';
            slots = @($reference); sourceBuildNotRestored = $true; cancelClearedResults = $true; exitClearedResults = $true;
            xmlUnchangedAfterCancelExitAndColdStart = $true; profileHashAndTimestampUnchanged = $true; webViewCreated = $false } |
            ConvertTo-Json -Depth 7 | Set-Content -LiteralPath (Join-Path $tmp 'library-tryon-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows restored build equipment try-on: two PoB2 slots, exact metrics, cancel and exit left XML and profile unchanged. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentFavoriteSlotTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-slot-favorite $tmp
        if ($LASTEXITCODE) { throw 'Could not create the slot favorite fixture' }
        $app = Start-Preview 'build-equipment-favorite-slot.log'
        $window = Find-Window $app
        Press 'English'
        Press ('Restore backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'slot-favorite.spoe-backup')
        Press 'Confirm backup restore'
        Expect-Text 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 1; kept 0; skipped 0. Custom equipment: restored 1; kept 0.'
        Press 'Favorite source Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'slot-favorite-before.spoe')
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'slot-favorite-before-profile.json')
        $initialHash = (Get-FileHash -LiteralPath $profile).Hash
        $initialTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc

        Press 'Equipment'
        Press 'Ring 3'
        $favorite = 'Favorite slot equipment'
        Expect-Text $favorite
        if ((Find-Name $favorite).Current.IsEnabled -or (Get-FileHash -LiteralPath $profile).Hash -ne $initialHash -or
            (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $initialTime) {
            throw 'An empty slot was favoritable or selecting it wrote to the profile'
        }
        Press 'Ring 1'
        Press $favorite
        Expect-Text 'Slot equipment saved to the build library.'
        $firstHash = (Get-FileHash -LiteralPath $profile).Hash
        $firstTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        if ($firstHash -eq $initialHash) { throw 'Favoriting a slot did not write to the profile' }
        Press $favorite
        Expect-Text 'This slot equipment is already favorited.'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $firstHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $firstTime) {
            throw 'Retrying a favorite rewrote the profile'
        }
        Press 'Ring 2'
        Press $favorite
        Expect-Text 'Slot source added to the existing equipment entry.'
        Press 'Amulet'
        Press $favorite
        Expect-Text 'Slot source added to the existing equipment entry. The entry is archived.'
        Expect-Text 'Saved'
        $savedHash = (Get-FileHash -LiteralPath $profile).Hash
        $savedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        Export-SpoeFile (Join-Path $tmp 'slot-favorite-after.spoe')
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-favorite-slot-cold.log'
        $window = Find-Window $app
        Press 'Build equipment library'
        Press 'Native fixture ring'
        Expect-Text 'Source build: Favorite source Stormweaver (fixture-slot-favorite-build)'
        Expect-Text 'Equipment set / item / slot: 2 / 9998 / Ring 1'
        Expect-Text 'Equipment set / item / slot: 2 / 9998 / Ring 2'
        Press 'Show archived equipment'
        Press 'Open folder: Imported favorites'
        Press 'Imported fixture amulet (archived)'
        Expect-Text 'Tags: Keep tag'
        Expect-Text 'Keep note'
        Expect-Text 'PoB item ID: 9999'
        Expect-Text 'Equipment set / item / slot: 2 / 9999 / Amulet'
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Favoriting a slot opened a WebView' }
        Press 'Open source build: Favorite source Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'slot-favorite-cold.spoe')
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'slot-favorite-after.spoe-backup')
        Expect-Text 'Backup saved.'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $savedHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $savedTime) {
            throw 'Cold start, reading or export changed the saved profile'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts verify-slot-favorite $tmp
        if ($LASTEXITCODE) { throw 'The slot favorite result did not match the original equipment, build and profile' }
        @{ runtime = 'Windows native UI'; buildId = 'fixture-slot-favorite-build'; itemSetId = '2'; ringItemId = '9998';
            emptySlotDisabled = $true; retryDidNotWrite = $true; sameItemSlotsShareEntry = $true;
            sourcesVisibleAfterColdStart = $true; existingImportAndMetadataKept = $true; customRootUnchanged = $true;
            exactFixturePobRaw = $true; originalXmlUnchangedWarmAndCold = $true; backupMatches = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-favorite-slot-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows slot favorites: no duplicate writes or entries; source references and original XML verified after restart. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentRemoveSourceTest) {
        function Restore-SourceRemovalFixture($File, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $File)
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Open-SourceRemovalItem {
            Press 'Build equipment library'
            Press 'Show archived equipment'
            Press 'Open folder: Local build collection'
            Press 'Open folder: Original loadout'
            Press 'Local build ring (archived)'
            Expect-Text 'Tags: Imported tag'
            Expect-Text 'Imported note'
        }
        function Assert-RemainingSource {
            Expect-Text 'Local build ring (archived)'
            Expect-Text 'PoB item ID: 9997'
            Expect-Text 'Keep at least one source.'
            if ((Find-Name 'PoB item ID: 9998') -or (Find-Name 'Remove source: PoB item ID: 9997')) {
                throw 'The removed source remains visible or the final source can still be removed'
            }
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-source-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the source removal fixtures' }
        $app = Start-Preview 'build-equipment-remove-source.log'
        $window = Find-Window $app
        Press 'English'
        Restore-SourceRemovalFixture 'build-equipment-local.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom equipment: restored 1; kept 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-SourceRemovalFixture 'build-equipment-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        Open-SourceRemovalItem
        Press 'Open source build: Equipment source Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-remove-source-before.spoe')
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-source-removal.json')
        $beforeHash = (Get-FileHash -LiteralPath $profile).Hash
        $beforeTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc

        Open-SourceRemovalItem
        Press 'Remove source: PoB item ID: 9998'
        Expect-Text 'Remove source from: Local build ring'
        Expect-Text ('Source build: Equipment source Stormweaver (build-equipment-fixture) ' + [char]0x00b7 + ' PoB item ID: 9998')
        Expect-Text 'Only this source is removed. The equipment and original build are kept.'
        Press 'Cancel source removal'
        Expect-Text 'PoB item ID: 9998'
        Expect-Text 'PoB item ID: 9997'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $beforeHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $beforeTime) {
            throw 'Cancelling source removal wrote to the profile'
        }
        Press 'Remove source: PoB item ID: 9998'
        Press 'Confirm source removal'
        Assert-RemainingSource
        $savedHash = (Get-FileHash -LiteralPath $profile).Hash
        $savedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        if ($savedHash -eq $beforeHash) { throw 'Confirming source removal did not write to the profile' }
        Press 'Build workspace'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-remove-source-after.spoe')
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-remove-source-cold.log'
        $window = Find-Window $app
        Open-SourceRemovalItem
        Assert-RemainingSource
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Removing a source opened a WebView' }
        Press 'Open source build: Equipment source Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-remove-source-cold.spoe')
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'library-remove-source-after.spoe-backup')
        Expect-Text 'Backup saved.'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $savedHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $savedTime) {
            throw 'Cold start, reading or export changed the saved profile'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-source-verify $tmp
        if ($LASTEXITCODE) { throw 'Source removal changed equipment or the original build' }
        @{ runtime = 'Windows native UI'; itemId = 'build-equipment-local'; removedPobItemId = '9998'; keptPobItemId = '9997';
            sameSourceBuildId = 'build-equipment-fixture'; cancelDidNotWrite = $true; onlySelectedSourceRemoved = $true;
            finalSourceProtected = $true; originalBuildUnchangedWarmAndCold = $true; equipmentAndMetadataUnchanged = $true;
            coldAndBackupMatch = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-remove-source-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows build source removal: cancelled without writes, preserved equipment and original build, and removed only the chosen source. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentDeleteTest) {
        function Restore-ItemDeleteFixture($File, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $File)
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Open-DeleteFolder {
            Press 'Build equipment library'
            Press 'Show archived equipment'
            Press 'Open folder: Local build collection'
            Press 'Open folder: Original loadout'
            Expect-Text 'Local build collection / Original loadout'
        }
        function Assert-NoDeletedItem {
            Expect-Text 'This folder is empty.'
            if ((Find-Name 'Local build ring (archived)') -or (Find-Name 'Delete from equipment library: Local build ring') -or (Find-Name 'PoB item ID: 9998')) {
                throw 'The deleted build item or its stale detail is still visible'
            }
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-delete-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the equipment deletion fixtures' }
        $app = Start-Preview 'build-equipment-delete.log'
        $window = Find-Window $app
        Press 'English'
        Restore-ItemDeleteFixture 'build-equipment-local.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom equipment: restored 1; kept 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-ItemDeleteFixture 'build-equipment-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        Open-DeleteFolder
        Press 'Local build ring (archived)'
        Press 'Open source build: Equipment source Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-delete-before.spoe')
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-item-delete.json')
        $beforeHash = (Get-FileHash -LiteralPath $profile).Hash
        $beforeTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc

        Open-DeleteFolder
        Press 'Local build ring (archived)'
        Expect-Text 'Tags: Imported tag'
        Expect-Text 'Imported note'
        $delete = 'Delete equipment' + [char]0x2026
        Press $delete
        Expect-Text 'Delete from equipment library: Local build ring'
        Expect-Text 'This removes the library entry and its metadata. The original build is unchanged. This cannot be undone.'
        Press 'Cancel equipment deletion'
        Expect-Text 'Tags: Imported tag'
        Expect-Text 'PoB item ID: 9998'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $beforeHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $beforeTime) {
            throw 'Cancelling equipment deletion wrote to the profile'
        }
        Press $delete
        Press 'Confirm equipment deletion'
        Assert-NoDeletedItem
        Expect-Text 'Local build collection / Original loadout'
        $afterHash = (Get-FileHash -LiteralPath $profile).Hash
        $afterTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        if ($afterHash -eq $beforeHash) { throw 'Confirming equipment deletion did not write to the profile' }
        Press 'Build workspace'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-delete-after.spoe')
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-delete-cold.log'
        $window = Find-Window $app
        Open-DeleteFolder
        Assert-NoDeletedItem
        Press 'Up one folder'
        Press 'Open folder: Imported loadout'
        Press 'Open folder: Rings'
        Press 'Imported build ring (archived)'
        Expect-Text 'Tags: Peer tag'
        Expect-Text 'Peer note'
        Expect-Text 'PoB item ID: 9999'
        Press 'Custom equipment'
        Press 'Open folder: Separate custom collection'
        Press 'Local build ring'
        Expect-Text 'PoB item text'
        if (Find-Name $delete) { throw 'Constructed deletion action appeared in the custom equipment library' }
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Deleting equipment opened a WebView' }
        Press 'Build workspace'
        Press 'Equipment source Stormweaver'
        Expect-Text 'Saved'
        Export-SpoeFile (Join-Path $tmp 'library-delete-cold.spoe')
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'library-delete-after.spoe-backup')
        Expect-Text 'Backup saved.'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $afterHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $afterTime) {
            throw 'Cold start, reading or export changed the saved profile'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-delete-verify $tmp
        if ($LASTEXITCODE) { throw 'Equipment deletion changed unrelated data or source build' }
        @{ runtime = 'Windows native UI'; deletedId = 'build-equipment-local'; cancelDidNotWrite = $true;
            onlySelectedEntryAndMetadataRemoved = $true; sameIdAndFingerprintCustomItemKept = $true;
            otherEquipmentAndMetadataUnchanged = $true; originalPobXmlUnchangedWarmAndCold = $true;
            coldStateMatches = $true; backupHasNoDeletedMetadata = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-delete-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows build equipment deletion: cancelled without writes, removed one entry and its metadata, source build unchanged. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentArchiveTest) {
        function Restore-ArchiveFixture($File, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $File)
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Open-ArchiveFolder {
            Press 'Build equipment library'
            Press 'Open folder: Local build collection'
            Press 'Open folder: Original loadout'
            Expect-Text 'Local build collection / Original loadout'
        }
        function Show-ArchivedRing {
            Press 'Show archived equipment'
            Press 'Local build ring (archived)'
            Expect-Text 'Unarchive equipment'
            Expect-Text 'Tags: Imported tag'
            Expect-Text 'Imported note'
            if (Find-Name 'Try on current build') { throw 'Archived equipment was available for try-on' }
        }
        function Assert-ArchiveReadOnly($Hash, $Time) {
            if ((Get-FileHash -LiteralPath $profile).Hash -ne $Hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $Time) {
                throw 'Viewing archived equipment wrote to the profile'
            }
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-archive-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the equipment archive fixtures' }
        $app = Start-Preview 'build-equipment-archive.log'
        $window = Find-Window $app
        Press 'English'
        Restore-ArchiveFixture 'build-equipment-local.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-ArchiveFixture 'build-equipment-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-archive.json')
        Open-ArchiveFolder
        Press 'Local build ring'
        Expect-Text 'Tags: Imported tag'
        Expect-Text 'Imported note'
        Press 'Archive equipment'
        Expect-Text 'No unarchived equipment in this folder.'
        $archivedHash = (Get-FileHash -LiteralPath $profile).Hash
        $archivedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        Enter-Text 'Search this folder by name or base type' 'local build'
        Expect-Text 'No matching equipment in this folder.'
        if ((Find-Name 'Local build ring') -or (Find-Name 'Local build ring (archived)')) { throw 'Archived equipment was visible without enabling it' }
        Show-ArchivedRing
        Press 'Hide archived equipment'
        Expect-Text 'No matching equipment in this folder.'
        if (Find-Name 'Unarchive equipment') { throw 'Hiding archived items left stale archive details' }
        Assert-ArchiveReadOnly $archivedHash $archivedTime
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-archived-cold.log'
        $window = Find-Window $app
        Open-ArchiveFolder
        Expect-Text 'No unarchived equipment in this folder.'
        Show-ArchivedRing
        Assert-ArchiveReadOnly $archivedHash $archivedTime
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-archived.json')
        Press 'Build workspace'
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'build-equipment-archive.spoe-backup')
        Expect-Text 'Backup saved.'
        Open-ArchiveFolder
        Show-ArchivedRing
        Press 'Unarchive equipment'
        Expect-Text 'Local build ring'
        Expect-Text 'Archive equipment'
        if (Find-Name 'Local build ring (archived)') { throw 'Unarchived equipment still carries the archive label' }
        $activeHash = (Get-FileHash -LiteralPath $profile).Hash
        $activeTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close after unarchiving' }

        $app = Start-Preview 'build-equipment-unarchived-cold.log'
        $window = Find-Window $app
        Open-ArchiveFolder
        Expect-Text 'Show archived equipment'
        Press 'Local build ring'
        Expect-Text 'Archive equipment'
        Expect-Text 'Tags: Imported tag'
        Expect-Text 'Imported note'
        Assert-ArchiveReadOnly $activeHash $activeTime
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-unarchived.json')
        Press 'Build workspace'
        Restore-ArchiveFixture 'build-equipment-archive.spoe-backup' 'Restored 0 builds; kept 1 existing. Build equipment: restored 0; kept 3. Build folders: restored 0; kept 5; skipped 0. Custom folders: restored 0; kept 2; skipped 0.'
        Open-ArchiveFolder
        Press 'Local build ring'
        Expect-Text 'Archive equipment'
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Archiving equipment opened a WebView' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close after conflict restore' }

        $recovery = Join-Path $tmp 'archive-restore'
        [void][IO.Directory]::CreateDirectory($recovery)
        $app = Start-Preview 'build-equipment-archive-restore.log' $recovery
        $window = Find-Window $app
        Press 'English'
        Restore-ArchiveFixture 'build-equipment-archive.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 3; kept 0. Build folders: restored 5; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Open-ArchiveFolder
        Expect-Text 'No unarchived equipment in this folder.'
        Show-ArchivedRing
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-archive-verify $tmp
        if ($LASTEXITCODE) { throw 'Archiving changed original equipment data or failed backup round trip' }
        @{ runtime = 'Windows native UI'; itemId = 'build-equipment-local'; folderId = 'build-original'; sourceReferences = 2;
            hiddenFromDefaultListAndSearch = $true; showArchivedRevealedDetails = $true; viewingDidNotWrite = $true;
            archiveAndUnarchivePersistAfterColdStart = $true; onlyArchiveStateChanged = $true;
            electronArchivedEntryRestored = $true; nativeBackupVersion = 7; backupRoundTripKeptArchive = $true;
            restoreConflictKeptLocalState = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-archive-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows build equipment archive: default hidden, both cold states verified, equipment metadata unchanged. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentNoteTest) {
        function Restore-NoteFixture($File, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $File)
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Open-NotedRing {
            Press 'Build equipment library'
            Press 'Open folder: Local build collection'
            Press 'Open folder: Original loadout'
            Press 'Local build ring'
            Expect-Text 'Tags: Imported tag'
        }
        function Assert-SavedNote {
            Expect-Text 'Equipment note'
            Press $edit
            $field = Wait-For 'note editor' {
                $control = Find-Name 'Equipment note'
                if ($control -and $control.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit) { $control }
            }
            $text = $field.GetCurrentPattern($valuePattern).Current.Value
            if (($text -replace '[\r\n]+', '|') -cne 'Use for Spark.|Keep the mana roll.') { throw 'The note editor did not reopen with the saved multiline note' }
            Press 'Cancel note editing'
            Expect-Text 'Tags: Imported tag'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-note-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the equipment note fixtures' }
        $app = Start-Preview 'build-equipment-note.log'
        $window = Find-Window $app
        Press 'English'
        $restored = 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-NoteFixture 'build-equipment-local.spoe-backup' $restored
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-note.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $edit = 'Edit equipment note' + [char]0x2026
        Open-NotedRing
        Expect-Text 'Imported note'
        Press $edit
        Enter-Text 'Equipment note' 'Cancelled note'
        Press 'Cancel note editing'
        Expect-Text 'Imported note'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Cancelling note editing wrote to the profile'
        }
        Press $edit
        Enter-Text 'Equipment note' ('  Use for Spark.', 'Keep the mana roll.  ' -join [Environment]::NewLine)
        Press 'Save equipment note'
        Assert-SavedNote
        $savedHash = (Get-FileHash -LiteralPath $profile).Hash
        $savedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        if ($savedHash -eq $hash) { throw 'Saving the note did not write to the profile' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-note-cold.log'
        $window = Find-Window $app
        Open-NotedRing
        Assert-SavedNote
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Editing the note opened a WebView' }
        Press 'Build workspace'
        Restore-NoteFixture 'build-equipment-local.spoe-backup' 'Restored 0 builds; kept 1 existing. Build equipment: restored 0; kept 1. Build folders: restored 0; kept 2; skipped 0. Custom folders: restored 0; kept 2; skipped 0.'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $savedHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $savedTime) {
            throw 'Cold start or importing the original backup changed the saved note'
        }
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'build-equipment-note.spoe-backup')
        Expect-Text 'Backup saved.'
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close after export' }

        $recovery = Join-Path $tmp 'note-restore'
        [void][IO.Directory]::CreateDirectory($recovery)
        $app = Start-Preview 'build-equipment-note-restore.log' $recovery
        $window = Find-Window $app
        Press 'English'
        Restore-NoteFixture 'build-equipment-note.spoe-backup' $restored
        Open-NotedRing
        Assert-SavedNote
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-note-verify $tmp
        if ($LASTEXITCODE) { throw 'Editing the note changed original equipment data or failed backup round trip' }
        @{ runtime = 'Windows native UI'; itemId = 'build-equipment-local'; originalTag = 'Imported tag'; importedNote = 'Imported note';
            savedNoteLines = @('Use for Spark.', 'Keep the mana roll.'); cancelDidNotWrite = $true; coldStartKeptNote = $true;
            tagsPobTextAndSourcesUnchanged = $true; restoreConflictKeptLocalNote = $true; nativeBackupVersion = 6;
            backupRoundTripKeptNote = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-note-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows build equipment note: cancel unchanged; multiline note kept after restart and backup restore. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentTagsTest) {
        function Restore-TagFixture($File, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $File)
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Open-TaggedRing {
            Press 'Build equipment library'
            Press 'Open folder: Local build collection'
            Press 'Open folder: Original loadout'
            Press 'Local build ring'
            Expect-Text 'PoB item ID: 9998'
        }
        function Assert-TagProfileUnchanged($Hash, $Time) {
            if ((Get-FileHash -LiteralPath $profile).Hash -ne $Hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $Time) {
                throw 'A cancelled, rejected or unchanged tag edit wrote to the profile'
            }
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-tag-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the tag editing fixtures' }
        $app = Start-Preview 'build-equipment-tags.log'
        $window = Find-Window $app
        Press 'English'
        $restored = 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-TagFixture 'build-equipment-local.spoe-backup' $restored
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-tags.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $edit = 'Edit equipment tags' + [char]0x2026
        $field = 'Equipment tags, one per line'
        $tagSummary = 'Tags: Mana, budget ' + [char]0x00b7 + ' Spark'
        Open-TaggedRing
        Expect-Text 'Tags: Imported tag'
        Press $edit
        Enter-Text $field 'Cancelled tag'
        Press 'Cancel tag editing'
        Expect-Text 'Tags: Imported tag'
        Assert-TagProfileUnchanged $hash $mtime
        Press $edit
        Enter-Text $field ('x' * 65)
        Press 'Save equipment tags'
        Expect-Text 'Could not save equipment tags.'
        Assert-TagProfileUnchanged $hash $mtime
        Enter-Text $field ('  Mana, budget  ', 'Spark', '', 'Spark' -join [Environment]::NewLine)
        Press 'Save equipment tags'
        Expect-Text $tagSummary
        $savedHash = (Get-FileHash -LiteralPath $profile).Hash
        $savedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        if ($savedHash -eq $hash) { throw 'Saving equipment tags did not write to the profile' }
        Press $edit
        Press 'Save equipment tags'
        Expect-Text $tagSummary
        Assert-TagProfileUnchanged $savedHash $savedTime

        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }
        $app = Start-Preview 'build-equipment-tags-cold.log'
        $window = Find-Window $app
        Open-TaggedRing
        Expect-Text $tagSummary
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Editing equipment tags opened a WebView' }
        Press 'Build workspace'
        Restore-TagFixture 'build-equipment-local.spoe-backup' 'Restored 0 builds; kept 1 existing. Build equipment: restored 0; kept 1. Build folders: restored 0; kept 2; skipped 0. Custom folders: restored 0; kept 2; skipped 0.'
        Open-TaggedRing
        Expect-Text $tagSummary
        Assert-TagProfileUnchanged $savedHash $savedTime
        Press 'Build workspace'
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'build-equipment-tags.spoe-backup')
        Expect-Text 'Backup saved.'
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close after export' }

        $recovery = Join-Path $tmp 'tag-restore'
        [void][IO.Directory]::CreateDirectory($recovery)
        $app = Start-Preview 'build-equipment-tags-restore.log' $recovery
        $window = Find-Window $app
        Press 'English'
        Restore-TagFixture 'build-equipment-tags.spoe-backup' $restored
        Open-TaggedRing
        Expect-Text $tagSummary
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-tag-verify $tmp
        if ($LASTEXITCODE) { throw 'Editing tags changed original equipment data or failed backup round trip' }
        @{ runtime = 'Windows native UI'; itemId = 'build-equipment-local'; importedElectronTags = @('Imported tag');
            savedTags = @('Mana, budget', 'Spark'); excessiveTagRejected = $true; cancelAndNoOpDidNotWrite = $true;
            coldStartKeptTags = $true; originalEquipmentUnchanged = $true; restoreConflictKeptLocalTags = $true;
            nativeBackupVersion = 5; backupRoundTripKeptTags = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-tags-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows build equipment tags: cancel unchanged; normalized tags kept after restart and backup restore. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentSearchTest) {
        function Restore-SearchFixture($File, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $File)
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the build equipment search fixtures' }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts custom-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the custom equipment search fixtures' }
        $app = Start-Preview 'build-equipment-search.log'
        $window = Find-Window $app
        Press 'English'
        Restore-SearchFixture 'build-equipment-local.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-SearchFixture 'build-equipment-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        Restore-SearchFixture 'custom-local.spoe-backup' 'Restored 0 builds; kept 0 existing. Custom equipment: restored 1; kept 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-SearchFixture 'custom-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Custom equipment: restored 2; kept 2. Custom folders: restored 3; kept 1; skipped 3. Restored 1 items at the root because their folders were unavailable. Skipped 1 unsupported equipment entries.'
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $search = 'Search this folder by name or base type'
        $noResults = 'No matching equipment in this folder.'
        $detail = 'Amethyst Ring ' + [char]0x00b7 + ' RARE'
        Press 'Custom equipment'
        Press 'Fallback custom ring'
        Expect-Text $detail
        if (Find-Name $search) { throw 'Build search is present in the custom equipment library' }
        Press 'Build equipment library'
        Expect-Text 'Fallback build ring'
        Enter-Text $search '  imPORted build  '
        Expect-Text $noResults
        if ((Find-Name 'Fallback build ring') -or (Find-Name 'Imported build ring')) { throw 'Search did not filter root items' }
        Expect-Text 'Open folder: Local build collection'
        Enter-Text $search '  aMeThYsT  '
        Press 'Fallback build ring'
        Expect-Text $detail
        if ((Find-Name 'Fallback custom ring') -or (Find-Name 'Imported build ring') -or (Find-Name 'Local build ring')) {
            throw 'A base-type match appeared from another source root or directory'
        }

        Enter-Text $search '  imPORted build  '
        Expect-Text $noResults
        if (Find-Name 'PoB item text') { throw 'A filtered-out item retained its detail' }
        Press 'Open folder: Local build collection'
        Expect-Text 'Local build collection'
        Expect-Text $noResults
        Press 'Open folder: Original loadout'
        Expect-Text 'Local build collection / Original loadout'
        Expect-Text $noResults
        if ((Find-Name 'Local build ring') -or (Find-Name 'Imported build ring')) { throw 'The active query leaked into a sibling folder or was reset' }
        Press 'Up one folder'
        Press 'Open folder: Imported loadout'
        Expect-Text 'Local build collection / Imported loadout'
        Expect-Text $noResults
        Press 'Open folder: Rings'
        Expect-Text 'Local build collection / Imported loadout / Rings'
        Press 'Imported build ring'
        Expect-Text 'PoB item ID: 9999'
        Enter-Text $search 'maximum Mana'
        Expect-Text $noResults
        if ((Find-Name 'Imported build ring') -or (Find-Name 'PoB item ID: 9999')) { throw 'Search matched item modifiers or retained hidden detail' }
        Press 'Clear equipment search'
        Expect-Text 'Imported build ring'
        if (Find-Name $noResults) { throw 'Clearing the search left an empty-results message' }
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Searching equipment wrote to the profile'
        }
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Searching equipment opened a WebView' }
        @{ runtime = 'Windows native UI'; nameQuery = '  imPORted build  '; baseTypeQuery = '  aMeThYsT  ';
            baseTypeRootResult = 'Fallback build ring'; excludedSameBaseInCustomRoot = 'Fallback custom ring';
            nameResult = 'Imported build ring'; resultPath = 'Local build collection / Imported loadout / Rings';
            rootAncestorAndSiblingExcluded = $true; directoryNavigationPreserved = $true; staleDetailCleared = $true;
            modifiersExcluded = $true; clearRestoredItems = $true; profileHashAndTimeUnchanged = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-search-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows build equipment search: name and base type limited to current directory and build root; no profile writes. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentFolderDeleteTest) {
        function Restore-DeleteFixture($Name, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp ('build-equipment-' + $Name + '.spoe-backup'))
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Assert-RootAfterFolderDeletion {
            Expect-Text 'Open folder: Original loadout'
            Expect-Text 'Open folder: Other build collection'
            Expect-Text 'Open folder: Rings'
            if ((Find-Name 'Open folder: Local build collection') -or (Find-Name 'Open folder: Imported loadout') -or (Find-Name $delete)) {
                throw 'Deleted folder or fixed-root delete action is still visible'
            }
            Press 'Local build ring'
            Expect-Text 'PoB item ID: 9998'
            Press 'Open folder: Rings'
            Expect-Text 'Rings'
            Press 'Imported build ring'
            Expect-Text 'PoB item ID: 9999'
            Expect-Text 'Equipment set / item / slot: 2 / 17 / Ring 2'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the folder deletion fixtures' }
        $app = Start-Preview 'build-equipment-folder-delete.log'
        $window = Find-Window $app
        Press 'English'
        Restore-DeleteFixture 'local' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-DeleteFixture 'incoming' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        $delete = 'Delete folder' + [char]0x2026
        Press 'Build equipment library'
        Expect-Text 'Open folder: Local build collection'
        if (Find-Name $delete) { throw 'The fixed build root can be deleted' }
        Press 'Open folder: Local build collection'
        Press 'Open folder: Original loadout'
        Press 'Local build ring'
        Press ('Move equipment' + [char]0x2026)
        Press 'Up one folder'
        Press 'Open folder: Imported loadout'
        Press 'Move here'
        Expect-Text 'Equipment moved.'
        Expect-Text 'Local build collection / Imported loadout'

        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-delete.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        Press $delete
        Expect-Text 'Delete folder: Imported loadout'
        Expect-Text 'Direct subfolders and equipment assigned to this folder will move up one level.'
        Press 'Cancel folder deletion'
        Expect-Text 'Local build collection / Imported loadout'
        Expect-Text 'Open folder: Rings'
        Expect-Text 'Local build ring'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Cancelling folder deletion wrote to the profile'
        }
        Press $delete
        Press 'Confirm folder deletion'
        Expect-Text 'Local build collection'
        Expect-Text 'Open folder: Rings'
        Expect-Text 'Local build ring'
        if (Find-Name 'Open folder: Imported loadout') { throw 'Deleted folder is still listed' }
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-after-nested-delete.json')
        Press 'Open folder: Rings'
        Expect-Text 'Local build collection / Rings'
        Expect-Text 'Imported build ring'
        Press 'Up one folder'

        Press $delete
        Expect-Text 'Delete folder: Local build collection'
        Press 'Confirm folder deletion'
        Assert-RootAfterFolderDeletion
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-folder-delete-cold.log'
        $window = Find-Window $app
        Press 'Custom equipment'
        Expect-Text 'Open folder: Separate custom collection'
        Press 'Build equipment library'
        Assert-RootAfterFolderDeletion
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Deleting a folder opened a WebView' }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-folder-delete-verify $tmp
        if ($LASTEXITCODE) { throw 'Folder deletion changed unrelated data' }
        @{ runtime = 'Windows native UI'; deletedFolders = @('build-imported', 'shared-root'); promotedFolder = 'build-deep';
            directEquipmentPromotedToParentThenRoot = $true; descendantEquipmentStayedInFolder = $true;
            cancelDidNotWrite = $true; fixedRootHasNoDelete = $true; coldMatches = $true;
            customFolderWithSameIdUnchanged = $true; unrelatedProfileDataUnchanged = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-folder-delete-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows folder deletion: cancel did not write; nested and top-level promotion survived restart; no equipment deleted. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentFolderRenameTest) {
        function Restore-RenameFixture($Name, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp ('build-equipment-' + $Name + '.spoe-backup'))
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Assert-RenamedDescendants {
            Press 'Open folder: Original loadout'
            Press 'Local build ring'
            Expect-Text 'PoB item ID: 9998'
            Press 'Up one folder'
            Press 'Open folder: Imported loadout'
            Press 'Open folder: Rings'
            Expect-Text 'Renamed build collection / Imported loadout / Rings'
            Press 'Imported build ring'
            Expect-Text 'PoB item ID: 9999'
            Expect-Text 'Equipment set / item / slot: 2 / 17 / Ring 2'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the folder rename fixtures' }
        $app = Start-Preview 'build-equipment-folder-rename.log'
        $window = Find-Window $app
        Press 'English'
        Restore-RenameFixture 'local' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-RenameFixture 'incoming' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-rename.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $rename = 'Rename folder' + [char]0x2026
        Press 'Build equipment library'
        Expect-Text 'Open folder: Local build collection'
        if (Find-Name $rename) { throw 'The fixed build root can be renamed' }
        Press 'Open folder: Local build collection'
        Press $rename
        Expect-Text 'Folder name'
        if ((Find-Name 'Folder name').GetCurrentPattern($valuePattern).Current.Value -ne 'Local build collection') {
            throw 'Rename input did not show the current folder name'
        }
        Enter-Text 'Folder name' 'Cancelled name'
        Press 'Cancel folder rename'
        Expect-Text 'Local build collection'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Cancelling folder rename wrote to the profile'
        }
        Press $rename
        Enter-Text 'Folder name' '  Renamed build collection  '
        Press 'Save folder name'
        Expect-Text 'Renamed build collection'
        Assert-RenamedDescendants
        Press 'Build equipment root'
        Expect-Text 'Open folder: Renamed build collection'
        if (Find-Name 'Open folder: Local build collection') { throw 'The old label remains in the list after rename' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-folder-rename-cold.log'
        $window = Find-Window $app
        Press 'Custom equipment'
        Expect-Text 'Open folder: Separate custom collection'
        if (Find-Name 'Open folder: Renamed build collection') { throw 'The custom root folder with the same ID was renamed' }
        Press 'Build equipment library'
        Press 'Open folder: Renamed build collection'
        Assert-RenamedDescendants
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Renaming a folder opened a WebView' }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-folder-rename-verify $tmp
        if ($LASTEXITCODE) { throw 'Folder rename changed unrelated data' }
        @{ runtime = 'Windows native UI'; folderId = 'shared-root'; previousName = 'Local build collection';
            coldPath = 'Renamed build collection / Imported loadout / Rings'; equipmentFolderId = 'build-deep';
            cancelDidNotWrite = $true; fixedRootHasNoRename = $true; onlyFolderNameChanged = $true;
            customFolderWithSameIdUnchanged = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-folder-rename-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows folder rename: new name, unchanged folder IDs and membership after cold reopen. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentFolderCreateTest) {
        function Create-EquipmentFolder($Name) {
            Press ('New folder' + [char]0x2026)
            Enter-Text 'Folder name' $Name
            Press 'Create folder'
            Expect-Text ('Open folder: ' + $Name.Trim())
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the folder creation fixtures' }
        $app = Start-Preview 'build-equipment-folder-create.log'
        $window = Find-Window $app
        Press 'English'
        Press ('Restore backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'build-equipment-local.spoe-backup')
        Press 'Confirm backup restore'
        Expect-Text 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-create.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        Press 'Build equipment library'
        Press ('New folder' + [char]0x2026)
        Expect-Text 'Create folder'
        if ((Find-Name 'Create folder').Current.IsEnabled) { throw 'Blank folder name was accepted' }
        Enter-Text 'Folder name' 'Cancelled folder'
        Press 'Cancel folder creation'
        if (Find-Name 'Open folder: Cancelled folder') { throw 'Cancelled folder appeared in the library' }
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Cancelling folder creation wrote to the profile'
        }
        Create-EquipmentFolder '  Workshop  '
        Press 'Open folder: Workshop'
        Create-EquipmentFolder 'Trial rings'
        Press 'Open folder: Trial rings'
        Expect-Text 'Workshop / Trial rings'
        Expect-Text 'This folder is empty.'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-after-create.json')
        Press 'Build equipment root'
        Press 'Open folder: Local build collection'
        Press 'Open folder: Original loadout'
        Press 'Local build ring'
        Expect-Text 'PoB item ID: 9998'
        Press ('Move equipment' + [char]0x2026)
        Press 'Build equipment root'
        Press 'Open folder: Workshop'
        Press 'Open folder: Trial rings'
        Press 'Move here'
        Expect-Text 'Equipment moved.'
        Expect-Text 'Workshop / Trial rings'
        Expect-Text 'Local build ring'
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-folder-create-cold.log'
        $window = Find-Window $app
        Press 'Custom equipment'
        Expect-Text 'Open folder: Separate custom collection'
        if ((Find-Name 'Open folder: Workshop') -or (Find-Name ('New folder' + [char]0x2026))) { throw 'Build folder creation leaked into custom equipment' }
        Press 'Build equipment library'
        Press 'Open folder: Local build collection'
        Press 'Open folder: Original loadout'
        Expect-Text 'This folder is empty.'
        Press 'Build equipment root'
        Press 'Open folder: Workshop'
        if (Find-Name 'Local build ring') { throw 'Equipment appeared in the parent directory' }
        Press 'Open folder: Trial rings'
        Expect-Text 'Workshop / Trial rings'
        Press 'Local build ring'
        Expect-Text 'PoB item ID: 9998'
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Creating equipment folders opened a WebView' }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-folder-create-verify $tmp
        if ($LASTEXITCODE) { throw 'Folder creation changed unrelated data' }
        $state = Get-Content -LiteralPath $profile -Raw -Encoding UTF8 | ConvertFrom-Json
        $parent = $state.buildFolders | Where-Object name -eq 'Workshop'
        $child = $state.buildFolders | Where-Object name -eq 'Trial rings'
        @{ runtime = 'Windows native UI'; path = 'Workshop / Trial rings'; item = 'build-equipment-local';
            parentFolderId = $parent.id; childFolderId = $child.id; coldMembership = $child.id;
            cancelDidNotWrite = $true; blankNameDisabled = $true; customRootUnchanged = $true;
            unrelatedProfileDataUnchanged = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-folder-create-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows folder creation: new root and child available for moves, cold hierarchy and item membership matched. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentFolderOrderTest) {
        function Restore-FolderOrderFixture($File, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $File)
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Assert-FolderAbove($First, $Second) {
            [void](Wait-For "'$First' above '$Second'" {
                $firstRow = Find-Name $First
                $secondRow = Find-Name $Second
                if ($firstRow -and $secondRow -and $firstRow.Current.BoundingRectangle.Top -lt $secondRow.Current.BoundingRectangle.Top) { $true }
            })
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the folder order fixtures' }
        $app = Start-Preview 'build-equipment-folder-order.log'
        $window = Find-Window $app
        Press 'English'
        Restore-FolderOrderFixture 'build-equipment-local.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-FolderOrderFixture 'build-equipment-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-folder-order.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $reorder = 'Reorder folders' + [char]0x2026
        Press 'Build equipment library'
        Assert-FolderAbove 'Open folder: Local build collection' 'Open folder: Other build collection'
        Press 'Open folder: Local build collection'
        Assert-FolderAbove 'Open folder: Original loadout' 'Open folder: Imported loadout'
        Press $reorder
        Expect-Text 'Save folder order'
        Expect-Text 'Move up: Original loadout'
        Expect-Text 'Move down: Imported loadout'
        if ((Find-Name 'Save folder order').Current.IsEnabled -or (Find-Name 'Move up: Original loadout').Current.IsEnabled -or
            (Find-Name 'Move down: Imported loadout').Current.IsEnabled -or (Find-Name 'Move up: Rings')) {
            throw 'Folder ordering offered an unchanged order, a move beyond the boundary or a descendant'
        }
        Press 'Move up: Imported loadout'
        Assert-FolderAbove 'Move up: Imported loadout' 'Move up: Original loadout'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Editing a folder order draft wrote to the profile'
        }
        Press 'Cancel folder order'
        Assert-FolderAbove 'Open folder: Original loadout' 'Open folder: Imported loadout'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Cancelling folder order wrote to the profile'
        }
        Press $reorder
        Press 'Move up: Imported loadout'
        Press 'Save folder order'
        Assert-FolderAbove 'Open folder: Imported loadout' 'Open folder: Original loadout'
        Press 'Build equipment root'
        Assert-FolderAbove 'Open folder: Local build collection' 'Open folder: Other build collection'
        Press $reorder
        Press 'Move down: Local build collection'
        Press 'Save folder order'
        Assert-FolderAbove 'Open folder: Other build collection' 'Open folder: Local build collection'
        $savedHash = (Get-FileHash -LiteralPath $profile).Hash
        $savedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        if ($savedHash -eq $hash) { throw 'Saving folder order did not write to the profile' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-folder-order-cold.log'
        $window = Find-Window $app
        Press 'Custom equipment'
        Assert-FolderAbove 'Open folder: Separate custom collection' 'Open folder: Custom-only parent'
        if (Find-Name $reorder) { throw 'Build folder ordering appeared in the custom root' }
        Press 'Build equipment library'
        Assert-FolderAbove 'Open folder: Other build collection' 'Open folder: Local build collection'
        Press 'Open folder: Local build collection'
        Assert-FolderAbove 'Open folder: Imported loadout' 'Open folder: Original loadout'
        Press 'Open folder: Original loadout'
        Press 'Local build ring'
        Expect-Text 'PoB item ID: 9998'
        Press 'Up one folder'
        Press 'Open folder: Imported loadout'
        Press 'Open folder: Rings'
        Expect-Text 'Local build collection / Imported loadout / Rings'
        Press 'Imported build ring'
        Expect-Text 'PoB item ID: 9999'
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Ordering folders opened a WebView' }
        Press 'Build workspace'
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'library-folder-order-after.spoe-backup')
        Expect-Text 'Backup saved.'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $savedHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $savedTime) {
            throw 'Cold start, browsing or export changed the saved profile'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-folder-order-verify $tmp
        if ($LASTEXITCODE) { throw 'Folder ordering changed hierarchy or equipment' }
        @{ runtime = 'Windows native UI'; rootOrder = @('build-outer', 'shared-root'); childOrder = @('build-imported', 'build-original');
            draftAndCancelDidNotWrite = $true; nonSiblingsNotOffered = $true; coldOrderMatches = $true;
            onlySortOrderChanged = $true; hierarchyAndMembershipUnchanged = $true; backupMatches = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-folder-order-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows folder order: root and nested siblings kept their saved order after restart; hierarchy and memberships unchanged. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentFolderMoveTest) {
        function Restore-FolderMoveFixture($File, $Expected) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $File)
            Press 'Confirm backup restore'
            Expect-Text $Expected
        }
        function Assert-MoveHereDisabled {
            Expect-Text 'Move here'
            if ((Find-Name 'Move here').Current.IsEnabled) { throw 'Folder move offered an invalid destination' }
        }
        function Assert-MovedSubtree {
            Expect-Text 'Other build collection / Imported loadout'
            Press 'Local build ring'
            Expect-Text 'PoB item ID: 9998'
            Press 'Open folder: Rings'
            Expect-Text 'Other build collection / Imported loadout / Rings'
            Press 'Imported build ring'
            Expect-Text 'PoB item ID: 9999'
            Expect-Text 'Equipment set / item / slot: 2 / 17 / Ring 2'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create the folder move fixtures' }
        $app = Start-Preview 'build-equipment-folder-move.log'
        $window = Find-Window $app
        Press 'English'
        Restore-FolderMoveFixture 'build-equipment-local.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-FolderMoveFixture 'build-equipment-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        $move = 'Move folder' + [char]0x2026
        Press 'Build equipment library'
        Expect-Text 'Open folder: Local build collection'
        if (Find-Name $move) { throw 'The fixed build root can be moved' }
        Press 'Open folder: Local build collection'
        Press 'Open folder: Original loadout'
        Press 'Local build ring'
        Press ('Move equipment' + [char]0x2026)
        Press 'Up one folder'
        Press 'Open folder: Imported loadout'
        Press 'Move here'
        Expect-Text 'Equipment moved.'
        Expect-Text 'Local build collection / Imported loadout'

        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-folder-move.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $cycle = 'A folder cannot be moved into itself or one of its subfolders.'
        Press $move
        Expect-Text 'Move folder: Imported loadout'
        Expect-Text 'Local build collection'
        Assert-MoveHereDisabled
        Press 'Open folder: Imported loadout'
        Expect-Text 'Local build collection / Imported loadout'
        Expect-Text $cycle
        Assert-MoveHereDisabled
        Press 'Open folder: Rings'
        Expect-Text 'Local build collection / Imported loadout / Rings'
        Expect-Text $cycle
        Assert-MoveHereDisabled
        Press 'Build equipment root'
        Expect-Text 'Open folder: Other build collection'
        if ((Find-Name 'Custom equipment root') -or (Find-Name 'Open folder: Separate custom collection') -or (Find-Name 'Open folder: Custom-only parent')) {
            throw 'Folder move offered a different source root'
        }
        Press 'Cancel move'
        Expect-Text 'Local build collection / Imported loadout'
        Expect-Text 'Local build ring'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Trying invalid destinations or cancelling folder move wrote to the profile'
        }

        Press $move
        Press 'Build equipment root'
        Press 'Open folder: Other build collection'
        Press 'Move here'
        Expect-Text 'Folder moved.'
        Assert-MovedSubtree
        $movedHash = (Get-FileHash -LiteralPath $profile).Hash
        $movedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        if ($movedHash -eq $hash) { throw 'Moving the folder did not write to the profile' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-folder-move-cold.log'
        $window = Find-Window $app
        Press 'Custom equipment'
        Press 'Open folder: Separate custom collection'
        Expect-Text 'Separate custom collection'
        if (Find-Name $move) { throw 'Constructed folder move action appeared under the custom root' }
        Press 'Build equipment library'
        Press 'Open folder: Local build collection'
        Expect-Text 'Open folder: Original loadout'
        if (Find-Name 'Open folder: Imported loadout') { throw 'The moved folder is still under its original parent' }
        Press 'Build equipment root'
        Press 'Open folder: Other build collection'
        Press 'Open folder: Imported loadout'
        Assert-MovedSubtree
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Moving a folder opened a WebView' }
        Press 'Build workspace'
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'library-folder-move-after.spoe-backup')
        Expect-Text 'Backup saved.'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $movedHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $movedTime) {
            throw 'Cold start, reading or export changed the saved profile'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-folder-move-verify $tmp
        if ($LASTEXITCODE) { throw 'Folder move changed equipment or other data' }
        @{ runtime = 'Windows native UI'; folderId = 'build-imported'; oldParent = 'shared-root'; newParent = 'build-outer'; childId = 'build-deep';
            foreignRootsNotOffered = $true; selfAndDescendantDestinationsDisabled = $true; currentParentDisabled = $true;
            invalidDestinationsAndCancelDidNotWrite = $true; coldHierarchyAndMembershipMatch = $true;
            onlyMovedFolderPlacementChanged = $true; backupMatches = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-folder-move-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows folder move: invalid destinations disabled, subtree and direct and nested equipment kept after restart. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentMoveTest) {
        function Open-OldRingFolder {
            Press 'Open folder: Local build collection'
            Press 'Open folder: Imported loadout'
            Press 'Open folder: Rings'
        }
        function Assert-RingDetail {
            Press 'Imported build ring'
            Expect-Text 'PoB item ID: 9999'
            Expect-Text 'Source build: Equipment source Stormweaver (build-equipment-fixture)'
            Expect-Text 'Source build: not in this library (not-restored-build)'
            Expect-Text 'Equipment set / item / slot: 2 / 17 / Ring 2'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create move fixtures' }
        $app = Start-Preview 'build-equipment-move.log'
        $window = Find-Window $app
        Press 'English'
        foreach ($name in @('local', 'incoming')) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp ('build-equipment-' + $name + '.spoe-backup'))
            Press 'Confirm backup restore'
        }
        Expect-Text 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-before-move.json')
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $move = 'Move equipment' + [char]0x2026
        Press 'Build equipment library'
        Open-OldRingFolder
        Assert-RingDetail
        Press $move
        Expect-Text 'Choose a destination in the build equipment library'
        if ((Find-Name 'Move here').Current.IsEnabled) { throw 'Move offered for the existing folder' }
        Press 'Build equipment root'
        Expect-Text 'Open folder: Local build collection'
        if ((Find-Name 'Custom equipment root') -or (Find-Name 'Open folder: Separate custom collection') -or
            (Find-Name 'Open folder: Custom-only parent')) { throw 'Move offered a different source root' }
        Press 'Open folder: Other build collection'
        Press 'Cancel move'
        Expect-Text 'Local build collection / Imported loadout / Rings'
        Expect-Text 'PoB item ID: 9999'
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $hash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $mtime) {
            throw 'Cancelled move wrote to the profile'
        }

        Press $move
        Press 'Build equipment root'
        Press 'Move here'
        Expect-Text 'Equipment moved.'
        Expect-Text 'Imported build ring'
        Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'build-equipment-at-root.json')
        Open-OldRingFolder
        Expect-Text 'This folder is empty.'
        Press 'Build equipment root'
        Press 'Imported build ring'
        Press $move
        Press 'Open folder: Local build collection'
        Press 'Open folder: Original loadout'
        Press 'Move here'
        Expect-Text 'Equipment moved.'
        Expect-Text 'Local build collection / Original loadout'
        Expect-Text 'Imported build ring'
        Expect-Text 'Local build ring'
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }

        $app = Start-Preview 'build-equipment-move-cold.log'
        $window = Find-Window $app
        Press 'Build equipment library'
        Open-OldRingFolder
        Expect-Text 'This folder is empty.'
        Press 'Build equipment root'
        if (Find-Name 'Imported build ring') { throw 'The moved item was at the root after restart' }
        Press 'Open folder: Local build collection'
        Press 'Open folder: Original loadout'
        Assert-RingDetail
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Moving equipment created a WebView' }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-move-verify $tmp
        if ($LASTEXITCODE) { throw 'Moving equipment changed data outside its folder membership' }
        @{ runtime = 'Windows native UI'; item = 'build-equipment-new'; previousFolder = 'build-deep'; movedViaRoot = $true;
            coldFolder = 'build-original'; foreignDestinationsHidden = $true; cancelledMoveDidNotWrite = $true;
            onlyFolderIdChanged = $true; pobAndSourcesUnchanged = $true; webViewCreated = $false } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-move-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows equipment move: cancelled with no write, moved via root to the nested folder, cold membership matched. Evidence: ' + $tmp)
        return
    }
    if ($BuildEquipmentBackupTest) {
        function Restore-BuildEquipmentFixture($file, $message) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $file)
            Press 'Confirm backup restore'
            Expect-Text $message
        }
        function Close-BuildEquipmentPreview {
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Build equipment preview did not close' }
        }
        function Assert-BuildEquipmentDetails {
            Press 'Custom equipment'
            Expect-Text 'Open folder: Separate custom collection'
            if (Find-Name 'Open folder: Local build collection') { throw 'Build folder leaked into the custom root' }
            Press 'Build equipment library'
            Expect-Text 'Equipment from builds'
            Expect-Text 'Fallback build ring'
            if ((Find-Name 'Imported build ring') -or (Find-Name 'Open folder: Separate custom collection') -or (Find-Name 'Open folder: Custom-only parent')) {
                throw 'Equipment or folders leaked into the wrong root'
            }
            Press 'Open folder: Local build collection'
            Press 'Open folder: Original loadout'
            Expect-Text 'Local build collection / Original loadout'
            Press 'Local build ring'
            Expect-Text 'PoB item ID: 9998'
            Press 'Up one folder'
            Press 'Open folder: Imported loadout'
            Press 'Open folder: Rings'
            Expect-Text 'Local build collection / Imported loadout / Rings'
            Press 'Imported build ring'
            Expect-Text 'Source build: Equipment source Stormweaver (build-equipment-fixture)'
            Expect-Text 'PoB item ID: 9999'
            Expect-Text 'Source build: not in this library (not-restored-build)'
            Expect-Text 'Equipment set / item / slot: 2 / 17 / Ring 2'
            if ((Find-Name 'Conflicting build ring') -or (Find-Name 'Invalid build source ring') -or
                [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Invalid item or WebView appeared in the native library' }
            Press 'Build equipment root'
            Press 'Open folder: Other build collection'
            Expect-Text 'This folder is empty.'
            if (Find-Name 'Open folder: Conflicting build collection') { throw 'Local folder was reparented' }
            Press 'Build equipment root'
            Press 'Open folder: Local build collection'
            Press 'Open folder: Imported loadout'
            Press 'Open folder: Rings'
            Press 'Imported build ring'
            Press 'Open source build: Equipment source Stormweaver'
            Expect-Text 'Saved'
            $name = (Find-Name 'Build name').GetCurrentPattern($valuePattern).Current.Value
            if ($name -ne 'Equipment source Stormweaver') { throw 'The original build did not open' }
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create Electron build equipment fixtures' }
        $app = Start-Preview 'build-equipment-restore.log'
        $window = Find-Window $app
        Press 'English'
        Restore-BuildEquipmentFixture 'build-equipment-local.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 1; kept 0. Build folders: restored 2; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-BuildEquipmentFixture 'build-equipment-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Build equipment: restored 2; kept 1. Build folders: restored 3; kept 1; skipped 3. Build equipment restored at the root due to unavailable folders: 1. Skipped 1 unsupported equipment entries.'
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        $mtime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        Restore-BuildEquipmentFixture 'build-equipment-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Build equipment: restored 0; kept 3. Build folders: restored 0; kept 4; skipped 3. Skipped 1 unsupported equipment entries.'
        if ($mtime -ne (Get-Item -LiteralPath $profile).LastWriteTimeUtc -or (Get-FileHash -LiteralPath $profile).Hash -ne $hash) {
            throw 'Repeating the restore rewrote the profile'
        }
        $state = Get-Content $profile -Raw -Encoding UTF8 | ConvertFrom-Json
        $expected = Get-Content (Join-Path $tmp 'build-equipment-expected.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($state.buildFolders.Count -ne $expected.buildFolders.Count) { throw 'Wrong number of build folders' }
        foreach ($folder in $expected.buildFolders) {
            $saved = @($state.buildFolders | Where-Object { $_.id -eq $folder.id })
            if ($saved.Count -ne 1 -or $saved[0].name -cne $folder.name -or $saved[0].parentId -cne $folder.parentId -or $saved[0].sortOrder -ne $folder.sortOrder) {
                throw 'Local folder conflict or hierarchy changed'
            }
        }
        foreach ($entry in $expected.items) {
            $saved = @($state.buildEquipment | Where-Object { $_.id -eq $entry.id })
            if ($saved.Count -ne 1 -or $saved[0].folderId -cne $entry.folderId -or $saved[0].item.fingerprint -cne $entry.item.fingerprint) {
                throw 'Equipment membership or fingerprint changed'
            }
        }
        Close-BuildEquipmentPreview
        $app = Start-Preview 'build-equipment-cold.log'
        $window = Find-Window $app
        Assert-BuildEquipmentDetails
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'build-equipment-export.spoe-backup')
        Expect-Text 'Backup saved.'
        & node --import tsx native/nsh-preview/smoke-fixtures.ts build-equipment-export-verify $tmp
        if ($LASTEXITCODE) { throw 'Native backup changed the original item or source' }
        Close-BuildEquipmentPreview
        $recovery = Join-Path $tmp 'build-equipment-recovery'
        [void][IO.Directory]::CreateDirectory($recovery)
        $app = Start-Preview 'build-equipment-export-restore.log' $recovery
        $window = Find-Window $app
        Press 'English'
        Restore-BuildEquipmentFixture 'build-equipment-export.spoe-backup' 'Restored 1 builds; kept 0 existing. Build equipment: restored 3; kept 0. Build folders: restored 5; kept 0; skipped 0. Custom folders: restored 2; kept 0; skipped 0.'
        Assert-BuildEquipmentDetails
        @{ runtime = 'Windows native UI'; electronV3Imported = $true; restoredBuildOpenedById = $true;
            originalPobItemId = '9999'; originalBuildId = 'build-equipment-fixture'; favoriteSourceNotRestored = $true;
            favoriteReference = @{ buildId = 'not-restored-build'; equipmentSetId = '2'; itemId = '17'; slotName = 'Ring 2' };
            localIdConflictKept = $true; invalidSourceSkipped = $true; repeatDidNotRewrite = $true;
            coldDetailReadable = $true; nativeBackupRoundTrip = $true; webViewCreated = $false;
            nestedMembershipRestored = $true; sameIdFolderNameAndParentKept = $true; rootsIsolated = $true;
            skippedInvalidFolders = 3; fallbackItemAtBuildRoot = $true;
            buildFolders = @($state.buildFolders); buildMemberships = @($state.buildEquipment | ForEach-Object { @{ id = $_.id; folderId = $_.folderId } }) } |
            ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'build-equipment-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows build PoB folders: nested memberships and local conflicts preserved, retry made no write, cold native view and backup round trip. Evidence: ' + $tmp)
        return
    }
    if ($CustomEquipmentBackupTest) {
        function Restore-CustomFixture($file, $message) {
            Press ('Restore backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp $file)
            Press 'Confirm backup restore'
            Expect-Text $message
        }
        function Close-CustomPreview {
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Custom equipment preview did not close' }
        }
        function Open-ImportedRing {
            Press 'Custom equipment'
            Expect-Text 'Custom PoB equipment'
            Expect-Text 'Fallback custom ring'
            if (Find-Name 'Imported custom ring') { throw 'Nested item was visible at the root' }
            Press 'Open folder: Local collection'
            Expect-Text 'Local collection'
            Press 'Open folder: Imported collection'
            Press 'Open folder: Rings'
            Expect-Text 'Local collection / Imported collection / Rings'
            Press 'Imported custom ring'
            Expect-Text ('Amethyst Ring ' + [char]0x00b7 + ' RARE')
            Expect-Text 'PoB item text'
            [void](Wait-For 'rendered canonical PoB text' {
                $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -like '*Imported custom ring*+30 to maximum Mana*' } | Select-Object -First 1
            })
            if ((Find-Name 'Conflicting custom ring') -or (Find-Name 'Tampered custom ring') -or
                [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Invalid item or WebView appeared in the native library' }
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts custom-equipment-fixtures $tmp
        if ($LASTEXITCODE) { throw 'Could not create Electron v3 custom equipment fixtures' }
        $app = Start-Preview 'custom-equipment-restore.log'
        $window = Find-Window $app
        Press 'English'
        Restore-CustomFixture 'custom-local.spoe-backup' 'Restored 0 builds; kept 0 existing. Custom equipment: restored 1; kept 0. Custom folders: restored 2; kept 0; skipped 0.'
        Restore-CustomFixture 'custom-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Custom equipment: restored 2; kept 2. Custom folders: restored 3; kept 1; skipped 3. Restored 1 items at the root because their folders were unavailable. Skipped 1 unsupported equipment entries.'
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        $before = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
        $hash = (Get-FileHash -LiteralPath $profile).Hash
        Restore-CustomFixture 'custom-incoming.spoe-backup' 'Restored 0 builds; kept 0 existing. Custom equipment: restored 0; kept 4. Custom folders: restored 0; kept 4; skipped 3. Skipped 1 unsupported equipment entries.'
        if ($before -ne (Get-Item -LiteralPath $profile).LastWriteTimeUtc -or (Get-FileHash -LiteralPath $profile).Hash -ne $hash) {
            throw 'Repeating the restore rewrote the profile'
        }
        $expected = Get-Content (Join-Path $tmp 'custom-expected.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        $state = Get-Content $profile -Raw -Encoding UTF8 | ConvertFrom-Json
        $kept = $state.customEquipment
        $folders = Get-Content (Join-Path $tmp 'custom-expected-folders.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($state.customFolders.Count -ne $folders.Count) { throw 'Unexpected folder count' }
        foreach ($folder in $folders) {
            $saved = @($state.customFolders | Where-Object { $_.id -eq $folder.id })
            if ($saved.Count -ne 1 -or $saved[0].name -cne $folder.name -or $saved[0].parentId -cne $folder.parentId) {
                throw 'Invalid folder hierarchy or local conflict overwritten'
            }
        }
        if ($kept.Count -ne 3) { throw 'Wrong number of custom items after restore' }
        for ($index = 0; $index -lt $kept.Count; $index++) {
            if ($kept[$index].id -cne $expected[$index].id -or $kept[$index].item.raw -cne $expected[$index].item.raw -or
                $kept[$index].item.fingerprint -cne $expected[$index].fingerprint -or $kept[$index].folderId -cne $expected[$index].folderId) { throw 'Custom equipment changed or a duplicate was written' }
        }
        Close-CustomPreview
        $app = Start-Preview 'custom-equipment-cold.log'
        $window = Find-Window $app
        Open-ImportedRing
        Press 'Up one folder'
        Expect-Text 'Local collection / Imported collection'
        if (Find-Name 'Imported custom ring') { throw 'Nested item leaked into parent' }
        Press 'Custom equipment root'
        Press 'Open folder: Local collection'
        Press 'Open folder: Original'
        Press 'Local custom ring'
        Expect-Text ('Amethyst Ring ' + [char]0x00b7 + ' RARE')
        Press 'Build workspace'
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'custom-export.spoe-backup')
        Expect-Text 'Backup saved.'
        & node --import tsx native/nsh-preview/smoke-fixtures.ts custom-equipment-export-verify $tmp
        if ($LASTEXITCODE) { throw 'Native backup did not contain restored custom equipment' }
        Close-CustomPreview
        $recovery = Join-Path $tmp 'custom-recovery'
        [void][IO.Directory]::CreateDirectory($recovery)
        $app = Start-Preview 'custom-equipment-export-restore.log' $recovery
        $window = Find-Window $app
        Press 'English'
        Restore-CustomFixture 'custom-export.spoe-backup' 'Restored 0 builds; kept 0 existing. Custom equipment: restored 3; kept 0. Custom folders: restored 5; kept 0; skipped 0.'
        Open-ImportedRing
        @{ runtime = 'Windows native UI'; electronV3Imported = $true; fingerprintMismatchSkipped = $true;
            localIdConflictKept = $true; fingerprintDuplicateSkipped = $true; repeatDidNotRewrite = $true;
            coldDetailReadable = $true; nativeBackupRoundTrip = $true; webViewCreated = $false;
            sameIdFolderNameAndParentKept = $true; nestedMembershipRestored = $true; skippedInvalidFolders = 3; orphanedItemAtRoot = $true;
            folders = @($state.customFolders | ForEach-Object { @{ id = $_.id; name = $_.name; parentId = $_.parentId } });
            ids = @($kept | ForEach-Object { $_.id }) } |
            ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'custom-equipment-verification.json') -Encoding UTF8
        Write-Output ('PASS Windows custom PoB folders: nested membership and local conflicts preserved, retry made no write, cold native view and backup round trip. Evidence: ' + $tmp)
        return
    }
    if ($AgentTradeTest) {
        $server = Start-Process -FilePath node -ArgumentList @('native/nsh-preview/agent-model-fixture.mjs', ('"' + $tmp + '"')) -PassThru -WindowStyle Hidden
        try {
            $portPath = Join-Path $tmp 'model-port.txt'
            [void](Wait-For 'loopback trade and model fixture ready' { Test-Path -LiteralPath $portPath })
            $tradePort = [IO.File]::ReadAllText($portPath)
            $requestLog = Join-Path $tmp 'agent-market-requests.json'
            $app = Start-Preview agent-trade.log
            $window = Find-Window $app
            Press 'English'
            Press 'Official marketplace'
            Press 'Price check'
            $ring = @('Rarity: Rare', 'Storm Loop', 'Amethyst Ring', '--------', '+20 to maximum Mana') -join [char]10
            Enter-Text 'Equipment text' $ring
            Enter-Text 'League ID' 'Global Trade Fixture'
            Press 'Check official prices'
            Expect-Text 'Verified prices for matching base and rarity.'
            function Ask-TradeSample($Case, $Evidence) {
                $before = [IO.File]::ReadAllText($requestLog)
                Press 'PoE2 Assistant'
                if (!(Find-Name 'Send question')) { Press 'Ask the model' }
                if ($Case -eq 'global') {
                    Enter-Text 'Model service URL' "http://127.0.0.1:$tradePort/v1"
                    Enter-Text 'Model name' 'fixture-model'
                    Enter-Text 'API key (optional)' 'fixture-session-key'
                }
                Enter-Text 'Question' "Trade fixture $Case"
                Press 'Send question'
                [void](Wait-For "model verified $Case" {
                    $errorFile = Join-Path $tmp 'fixture-error.txt'
                    if (Test-Path $errorFile) { throw (Get-Content $errorFile -Raw) }
                    Test-Path (Join-Path $tmp "Trade-fixture-$Case.ok")
                })
                Expect-Text "Sample checked: $Case."
                foreach ($text in $Evidence) { Expect-Text $text }
                if ([IO.File]::ReadAllText($requestLog) -ne $before) { throw 'Assistant fetched market listings' }
                Press 'Close assistant'
            }
            $dash = [char]0x2013
            Ask-TradeSample global @(('exalted: 7{0}8 (n=2)' -f $dash), ('divine: 2{0}2 (n=1)' -f $dash))
            Press 'Official marketplace'
            Enter-Text 'League ID' 'Empty Trade Fixture'
            Ask-TradeSample changed-league @()
            Press 'Official marketplace'
            Press 'Check official prices'
            Expect-Text 'No listings matched the base item and rarity.'
            Ask-TradeSample empty @('No matching listings; no price evidence.')
            Press 'Official marketplace'
            Press 'China realm'
            Ask-TradeSample changed-realm @()
            Press 'Official marketplace'
            Press 'Use current realm for price check'
            Enter-Text 'League ID' 'China Trade Fixture'
            Press 'Check official prices'
            Expect-Text 'Verified prices for matching base and rarity.'
            Ask-TradeSample cn @(('chaos: 11{0}11 (n=1)' -f $dash))
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Seed process did not close' }
            $app = Start-Preview agent-trade-cold.log
            $window = Find-Window $app
            Press 'PoE2 Assistant'
            Press 'Ask the model'
            Expect-Text ('chaos: 11{0}11 (n=1)' -f $dash)
            if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Restoring assistant evidence created a WebView' }
            if (Test-Path (Join-Path $tmp 'fixture-error.txt')) { throw (Get-Content (Join-Path $tmp 'fixture-error.txt') -Raw) }
            @{ runtime = 'Windows native UI'; service = 'loopback SSE and official trade fixture';
                realmIsolated = $true; leagueIsolated = $true; emptyHasNoPrice = $true; noMarketRequestsFromAssistant = $true;
                noListingIdsOrSellerToModel = $true; quoteEvidenceRestoredAfterRestart = $true; coldAssistantWebView = $false;
                global = @{ league = 'Global Trade Fixture'; fetched = 3; total = 12; exalted = @(7,8); divine = @(2) };
                cn = @{ league = 'China Trade Fixture'; fetched = 1; total = 12; chaos = @(11) } } |
                ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $tmp 'agent-trade-verification.json') -Encoding UTF8
            Write-Output ('PASS native Agent read_trade_results: realm/league isolation, empty state, read-only quotes and cold evidence. Evidence: ' + $tmp)
            return
        } finally {
            if (!$server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
        }
    }
    if ($AgentKnowledgeTest) {
        $server = Start-Process -FilePath node -ArgumentList @('native/nsh-preview/agent-model-fixture.mjs', ('"' + $tmp + '"')) -PassThru -WindowStyle Hidden
        try {
            $portPath = Join-Path $tmp 'model-port.txt'
            [void](Wait-For 'loopback model and PoE2DB fixture ready' { Test-Path -LiteralPath $portPath })
            $knowledgePort = [IO.File]::ReadAllText($portPath)
            $app = Start-Preview agent-knowledge.log
            $window = Find-Window $app
            Press 'English'
            Press 'PoE2 Assistant'
            Press 'Ask the model'
            Enter-Text 'Model service URL' "http://127.0.0.1:$knowledgePort/v1"
            Enter-Text 'Model name' 'fixture-model'
            Enter-Text 'API key (optional)' 'fixture-session-key'
            Enter-Text 'Question' 'Knowledge lookup fixture'
            Press 'Send question'
            Expect-Text 'Current conversation: Knowledge lookup fixture'
            Expect-Text 'Deflect and Spark explained from PoE2DB evidence.'
            Expect-Text 'Open source: Deflect'
            Expect-Text 'Open source: Spark'
            [void](Wait-For 'fixture verified both tool replies' { Test-Path (Join-Path $tmp 'knowledge-evidence-confirmed') })
            $paths = [IO.File]::ReadAllText((Join-Path $tmp 'knowledge-paths.json')) | ConvertFrom-Json
            $required = @('/us/Deflect', '/us/', '/js/poedb_header.a1.js', '/json/autocomplete_us.b2.json', '/us/Spark')
            if (Compare-Object $paths $required) { throw 'Unexpected network path or escaped catalog entry was requested' }
            Press 'Open source: Deflect'
            $link = Join-Path $tmp 'SuperPoE2 NSH Preview/agent-knowledge-link.txt'
            [void](Wait-For 'safe external-link request' { (Test-Path -LiteralPath $link) -and ([IO.File]::ReadAllText($link) -eq 'https://poe2db.tw/us/Deflect') })
            if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'PoE2DB knowledge used a WebView' }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Seed process did not close' }
            $app = Start-Preview agent-knowledge-cold.log
            $window = Find-Window $app
            Press 'PoE2 Assistant'
            Press 'Ask the model'
            Expect-Text 'Deflect and Spark explained from PoE2DB evidence.'
            Expect-Text 'Open source: Deflect'
            Expect-Text 'Open source: Spark'
            $after = [IO.File]::ReadAllText((Join-Path $tmp 'knowledge-paths.json')) | ConvertFrom-Json
            if (Compare-Object $after $required) { throw 'Displaying persisted sources fetched the web again' }
            $evidence = @{ runtime = 'Windows native UI'; service = 'loopback SSE and PoE2DB fixtures';
                allowedRequests = @($required); mechanismAndCatalogTools = $true; noCredentialsToKnowledgeHost = $true;
                malformedCatalogLinkRejected = $true; systemLinkTarget = [IO.File]::ReadAllText($link);
                sourcesRestoredAfterRestart = $true; webViewCreated = $false }
            $evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'agent-knowledge-verification.json') -Encoding UTF8
            Write-Output ('PASS native Agent PoE2DB: two tools, bounded source routes, system link and cold source restore. Evidence: ' + $tmp)
            return
        } finally {
            if (!$server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
        }
    }
    if ($AgentConnectionTest) {
        $server = Start-Process -FilePath node -ArgumentList @('native/nsh-preview/agent-model-fixture.mjs', ('"' + $tmp + '"')) -PassThru -WindowStyle Hidden
        try {
            $portPath = Join-Path $tmp 'model-port.txt'
            [void](Wait-For 'loopback model ready' { Test-Path -LiteralPath $portPath })
            $port = [IO.File]::ReadAllText($portPath)
            $base = "http://127.0.0.1:$port/v1"
            $settings = Join-Path $tmp 'SuperPoE2 NSH Preview/agent-model.v1.json'
            function Open-ConnectionSettings { Press 'PoE2 Assistant'; Press 'Ask the model' }

            $app = Start-Preview agent-connection-seed.log
            $window = Find-Window $app
            Press 'English'
            Open-ConnectionSettings
            Enter-Text 'Model service URL' $base
            Enter-Text 'Model name' 'fixture-model'
            Enter-Text 'API key (optional)' 'fixture-session-key'
            Press 'Test model connection'
            Expect-Text 'Connection verified: streaming and tool calling work.'
            if (Test-Path -LiteralPath $settings) { throw 'Testing a draft saved settings' }
            if (Test-Path -LiteralPath (Join-Path $tmp 'SuperPoE2 NSH Preview/agent-history.v1.json')) { throw 'Connection probe wrote conversation history' }
            Press 'Save model connection'
            Expect-Text 'Model connection saved.'
            Expect-Text 'Protected API key is saved for this service.'
            $raw = [IO.File]::ReadAllText($settings)
            $stored = $raw | ConvertFrom-Json
            if ($raw.Contains('fixture-session-key') -or !$stored.encryptedApiKey -or $stored.baseUrl -ne $base -or
                [Text.Encoding]::UTF8.GetString([byte[]]$stored.encryptedApiKey).Contains('fixture-session-key')) {
                throw 'Expected protected credentials bound to the saved endpoint'
            }
            $settingsHash = (Get-FileHash -LiteralPath $settings).Hash
            Enter-Text 'Model service URL' "http://127.0.0.1:$port/other"
            Press 'Test model connection'
            Expect-Text 'Streaming text works; tool calling was not verified.'
            if ((Get-FileHash -LiteralPath $settings).Hash -ne $settingsHash) { throw 'Testing another service changed saved configuration' }
            Press 'App settings'
            Press 'Enable quick question'
            Expect-Text 'Quick question shortcut: Ctrl+Shift+F8'
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Seed process did not close' }

            $app = Start-Preview agent-connection-restart.log
            $window = Find-Window $app
            Press 'App settings'
            Expect-Text 'Quick question shortcut: Ctrl+Shift+F8'
            Press 'App settings'
            [PreviewSmokeWin32]::PressQuickQuestionShortcut()
            $quick = Wait-For 'cold quick question window' {
                $desktop.FindAll($children, $all) | Where-Object {
                    $_.Current.ProcessId -eq $app.Id -and $_.Current.Name -eq 'SuperPoE2 Quick Question' -and !$_.Current.IsOffscreen
                } | Select-Object -First 1
            }
            & {
                $window = $quick
                Enter-Text 'Question' 'Saved connection cold question'
                Press 'Send question'
                Expect-Text 'Current conversation: Saved connection cold question'
                Expect-Text 'Protected key worked after restart.'
                Press 'Continue in assistant'
            }
            Expect-Text 'Protected API key is saved for this service.'
            Press 'Test model connection'
            Expect-Text 'Connection verified: streaming and tool calling work.'
            Press 'Remove saved API key'
            Expect-Text 'Saved API key removed.'
            $withoutKey = [IO.File]::ReadAllText($settings)
            if ($withoutKey.Contains('encryptedApiKey')) { throw 'Removing key left encrypted credentials' }
            Press 'Test model connection'
            Expect-Text 'Model authentication failed. Check the API key.'
            if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Model settings created a WebView' }
            $evidence = @{ runtime = 'Windows native UI'; service = 'local OpenAI-compatible SSE fixture';
                toolCallingProbe = $true; textOnlyReportedSeparately = $true; probeDoesNotPersist = $true;
                keyProtectedOnDisk = $true; changedEndpointReceivedNoKey = $true; coldQuickWindowUsedSavedKey = $true;
                removedKeyRejectedByService = $true; webViewCreated = $false }
            $evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'agent-connection-verification.json') -Encoding UTF8
            Write-Output ('PASS native Agent connection: SSE tool probe, DPAPI, endpoint isolation, cold reuse and removal. Evidence: ' + $tmp)
            return
        } finally {
            if (!$server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
        }
    }
    if ($AgentQuickTest) {
        $server = Start-Process -FilePath node -ArgumentList @('native/nsh-preview/agent-model-fixture.mjs', ('"' + $tmp + '"')) -PassThru -WindowStyle Hidden
        $foreground = $null
        try {
            $portPath = Join-Path $tmp 'model-port.txt'
            [void](Wait-For 'loopback model ready' { Test-Path -LiteralPath $portPath })
            $port = [IO.File]::ReadAllText($portPath)
            $app = Start-Preview agent-quick.log
            $window = Find-Window $app
            $mainHandle = [IntPtr]$window.Current.NativeWindowHandle
            Press 'English'
            Press 'App settings'
            Expect-Text 'Quick question shortcut: Off'
            if (![PreviewSmokeWin32]::RegisterHotKey([IntPtr]::Zero, 73, 6, 0x77)) { throw 'Could not reserve the shortcut for the conflict fixture' }
            try {
                Press 'Enable quick question'
                Expect-Text 'Windows could not register that shortcut. Try a different key combination.'
                Expect-Text 'Quick question shortcut: Off'
            } finally {
                [void][PreviewSmokeWin32]::UnregisterHotKey([IntPtr]::Zero, 73)
            }
            Press 'Enable quick question'
            Expect-Text 'Quick question shortcut: Ctrl+Shift+F8'
            Press 'App settings'
            Press 'PoE2 Assistant'
            Press 'Ask the model'
            Enter-Text 'Model service URL' "http://127.0.0.1:$port/v1"
            Enter-Text 'Model name' 'fixture-model'
            Enter-Text 'API key (optional)' 'fixture-session-key'
            Enter-Text 'Question' 'Quick main start'
            Press 'Send question'
            Expect-Text 'Current conversation: Quick main start'
            Expect-Text 'Main window answered.'

            function Find-Quick {
                $desktop.FindAll($children, $all) | Where-Object {
                    $_.Current.ProcessId -eq $app.Id -and $_.Current.Name -eq 'SuperPoE2 Quick Question' -and !$_.Current.IsOffscreen
                } | Select-Object -First 1
            }
            function Invoke-QuickShortcut {
                [PreviewSmokeWin32]::PressQuickQuestionShortcut()
                Wait-For 'separate quick question HWND' { Find-Quick }
            }
            function Quick-Press($Name) { $window = $quick; Press $Name }
            function Quick-Expect($Text) { $window = $quick; Expect-Text $Text }
            function Quick-Ask($Text) { $window = $quick; Enter-Text 'Question' $Text; Press 'Send question' }

            Add-Type -AssemblyName System.Windows.Forms
            $foreground = New-Object System.Windows.Forms.Form
            $foreground.Text = 'SuperPoE2 hotkey foreground fixture'
            $foreground.Show()
            [System.Windows.Forms.Application]::DoEvents()
            $foreground.Activate()
            [void][PreviewSmokeWin32]::SetForegroundWindow($foreground.Handle)
            [void](Wait-For 'non-SuperPoE fixture foreground' { [PreviewSmokeWin32]::GetForegroundWindow() -eq $foreground.Handle })
            $quick = Invoke-QuickShortcut
            $quickHandle = [IntPtr]$quick.Current.NativeWindowHandle
            if ($quickHandle -eq $mainHandle) { throw 'Hotkey opened the main window instead of a separate HWND' }
            [void](Wait-For 'quick window foreground' { [PreviewSmokeWin32]::GetForegroundWindow() -eq $quickHandle })
            [void](Wait-For 'question input focus' {
                $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
                $focused.Current.ProcessId -eq $app.Id -and $focused.Current.Name -eq 'Question'
            })
            $foreground.Close()
            $foreground.Dispose()
            $foreground = $null
            Quick-Expect 'Current conversation: Quick main start'
            Quick-Expect 'Main window answered.'
            Quick-Ask 'Quick cross reply'
            Quick-Expect 'Quick window continued the same conversation.'
            Expect-Text 'Quick window continued the same conversation.'
            Quick-Press 'Continue in assistant'
            [void](Wait-For 'quick window closed on continue' { !(Find-Quick) })
            [void](Wait-For 'main window foreground on continue' { [PreviewSmokeWin32]::GetForegroundWindow() -eq $mainHandle })
            Enter-Text 'Question' 'Quick return to main'
            Press 'Send question'
            Expect-Text 'Main window continued the same conversation.'

            Enter-Text 'Question' 'Cancel fixture'
            Press 'Send question'
            Expect-Text 'Partial reply to cancel.'
            $quick = Invoke-QuickShortcut
            Quick-Expect 'Partial reply to cancel.'
            Quick-Press 'Cancel reply'
            Quick-Expect 'Reply cancelled.'
            Expect-Text 'Reply cancelled.'
            [void](Wait-For 'server observed quick-window cancellation' { Test-Path (Join-Path $tmp 'cancel-disconnected') })
            Quick-Ask 'Quick main cancellation'
            Quick-Expect 'Quick reply waiting for cancellation.'
            Expect-Text 'Quick reply waiting for cancellation.'
            Press 'Cancel reply'
            Expect-Text 'Reply cancelled.'
            Quick-Expect 'Reply cancelled.'
            [void](Wait-For 'server observed main-window cancellation' { Test-Path (Join-Path $tmp 'quick-main-cancelled') })
            Quick-Ask 'Quick held reply'
            Quick-Expect 'Reply continues after closing the quick window.'
            if ([PreviewSmokeWin32]::HasWebView($quick.Current.NativeWindowHandle) -or [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) {
                throw 'Assistant created a WebView in one of its native windows'
            }
            Quick-Press 'Close quick question'
            [void](Wait-For 'quick window closed without cancelling' { !(Find-Quick) })
            Expect-Text 'Reply continues after closing the quick window.'
            [IO.File]::WriteAllText((Join-Path $tmp 'release-quick-reply'), 'ok')
            Expect-Text 'Reply continues after closing the quick window. Completed in main.'
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Assistant main window did not close' }
            $app = Start-Preview agent-quick-reopen.log
            $window = Find-Window $app
            Press 'App settings'
            Expect-Text 'Quick question shortcut: Ctrl+Shift+F8'
            $quick = Invoke-QuickShortcut
            Quick-Expect 'Current conversation: Quick main start'
            Quick-Expect 'Set up the model in the main assistant first.'
            Quick-Press 'Close quick question'
            Press 'Disable quick question'
            Expect-Text 'Quick question shortcut: Off'
            $evidence = @{ runtime = 'Windows native UI'; service = 'local OpenAI-compatible SSE fixture';
                shortcutConflictReported = $true; shortcutRestoredAfterRestart = $true; questionInputFocused = $true;
                globalHotkeyFromExternalForeground = $true; foregroundQuickWindow = $true; separateNativeWindow = $true;
                sharedContextBothDirections = $true; cancelBothDirections = $true; closePreservedInFlightReply = $true; webViewCreated = $false }
            $evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'agent-quick-verification.json') -Encoding UTF8
            Write-Output ('PASS native Agent quick question: global hotkey, shared conversation, two-way cancel and close without cancelling. Evidence: ' + $tmp)
            return
        } finally {
            if ($foreground) { $foreground.Close(); $foreground.Dispose() }
            if (!$server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
        }
    }
    if ($AgentHistoryTest) {
        $server = Start-Process -FilePath node -ArgumentList @('native/nsh-preview/agent-model-fixture.mjs', ('"' + $tmp + '"')) -PassThru -WindowStyle Hidden
        try {
            $portPath = Join-Path $tmp 'model-port.txt'
            [void](Wait-For 'loopback model ready' { Test-Path -LiteralPath $portPath })
            $port = [IO.File]::ReadAllText($portPath)
            function Open-Questions {
                Press 'PoE2 Assistant'
                Press 'Ask the model'
            }
            function Configure-Model($ModelName) {
                Enter-Text 'Model service URL' "http://127.0.0.1:$port/v1"
                Enter-Text 'Model name' $ModelName
                Enter-Text 'API key (optional)' 'fixture-session-key'
            }
            function Ask-Question($Text) {
                Enter-Text 'Question' $Text
                Press 'Send question'
            }
            function Switch-History($Title) {
                Press 'Switch conversation'
                Press "Open conversation: $Title"
                Expect-Text "Current conversation: $Title"
            }
            $app = Start-Preview agent-history-seed.log
            $window = Find-Window $app
            Press 'English'
            Open-Questions
            Configure-Model 'fixture-model'
            Ask-Question 'History A start'
            Expect-Text 'Current conversation: History A start'
            Expect-Text 'Session A was answered.'
            Ask-Question 'Cancel fixture'
            Expect-Text 'Partial reply to cancel.'
            Press 'Cancel reply'
            Expect-Text 'Reply cancelled.'
            [void](Wait-For 'cancelled connection closed' { Test-Path (Join-Path $tmp 'cancel-disconnected') })
            Ask-Question 'Rate limit fixture'
            Expect-Text 'The model is rate limited. Try again later.'
            Press 'New conversation'
            Expect-Text 'Current conversation: Untitled conversation'
            if (Find-Name 'Session A was answered.') { throw 'Conversation A remained visible in the new session' }
            Ask-Question 'History B start'
            Expect-Text 'Current conversation: History B start'
            Expect-Text 'Session B was answered.'
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Seed window did not close' }

            $app = Start-Preview agent-history-reopen.log
            $window = Find-Window $app
            Open-Questions
            Expect-Text 'Current conversation: History B start'
            Expect-Text 'Session B was answered.'
            Switch-History 'History A start'
            Expect-Text 'Session A was answered.'
            if ((Find-Name 'Session B was answered.') -or (Find-Name 'Asked: Cancel fixture') -or (Find-Name 'Asked: Rate limit fixture')) {
                throw 'Conversation A restored foreign or incomplete turns'
            }
            Configure-Model 'fixture-model'
            Ask-Question 'History A continue'
            Expect-Text 'Session A context restored.'
            Switch-History 'History B start'
            Ask-Question 'History B continue'
            Expect-Text 'Session B context restored.'
            Enter-Text 'Model name' 'fixture-other-model'
            Ask-Question 'History other model'
            Expect-Text 'Other model received no previous turns.'
            $historyPath = Join-Path $tmp 'SuperPoE2 NSH Preview/agent-history.v1.json'
            [void](Wait-For 'two persisted conversations with only completed turns' {
                $state = [IO.File]::ReadAllText($historyPath) | ConvertFrom-Json
                $state.sessions.Count -eq 2 -and $state.sessions[0].turns.Count -eq 2 -and $state.sessions[1].turns.Count -eq 3
            })
            $stored = [IO.File]::ReadAllText($historyPath)
            if ($stored -match 'fixture-session-key|Cancel fixture|Rate limit fixture|Partial reply|127\.0\.0\.1|fixture-model') {
                throw 'Credentials, connection settings, or incomplete turns were persisted'
            }
            Press 'Clear conversation'
            Expect-Text 'Permanently clear this conversation?'
            Press 'Keep conversation'
            Expect-Text 'Current conversation: History B start'
            Press 'Clear conversation'
            Press 'Confirm clear'
            Expect-Text 'Current conversation: Untitled conversation'
            Switch-History 'History A start'
            Expect-Text 'Session A context restored.'
            if (([IO.File]::ReadAllText($historyPath)) -match 'History B start') { throw 'Cleared conversation is still on disk' }
            if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Conversation history created a WebView' }
            $evidence = @{ runtime = 'Windows native UI'; service = 'local OpenAI-compatible SSE fixture'; coldRestartRestored = $true;
                sessionSwitchIsolatedContext = $true; cancelledAndFailedExcluded = $true; differentModelExcludedPriorTurns = $true;
                confirmedClearPreservedOtherSession = $true; credentialsAndConnectionSettingsPersisted = $false; webViewCreated = $false }
            $evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'agent-history-verification.json') -Encoding UTF8
            Write-Output ('PASS native Agent history: cold restore, session switching, context isolation and confirmed clear. Evidence: ' + $tmp)
            return
        } finally {
            if (!$server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
        }
    }
    if ($AgentModelTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-agent $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare model stream build fixture' }
        $server = Start-Process -FilePath node -ArgumentList @('native/nsh-preview/agent-model-fixture.mjs', ('"' + $tmp + '"')) -PassThru -WindowStyle Hidden
        try {
            $portPath = Join-Path $tmp 'model-port.txt'
            [void](Wait-For 'loopback model ready' { Test-Path -LiteralPath $portPath })
            $port = Get-Content -LiteralPath $portPath
            $app = Start-Preview agent-model.log
            $window = Find-Window $app
            Press 'English'
            Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
            Press 'PoE2 Assistant'
            Press 'Ask the model'
            Enter-Text 'Model service URL' "http://127.0.0.1:$port/v1"
            Enter-Text 'Model name' 'fixture-model'
            Enter-Text 'API key (optional)' 'fixture-session-key'
            Enter-Text 'Question' 'Stream fixture'
            Press 'Send question'
            Expect-Text 'First reply segment.'
            if (!(Find-Name 'Cancel reply').Current.IsEnabled) { throw 'Reply was not active when the first segment appeared' }
            if (Find-Name 'First reply segment. Second reply segment.') { throw 'The final answer appeared before release' }
            [IO.File]::WriteAllText((Join-Path $tmp 'release-first'), 'ok')
            Expect-Text 'First reply segment. Second reply segment.'
            Enter-Text 'Question' 'Cancel fixture'
            Press 'Send question'
            Expect-Text 'Partial reply to cancel.'
            Press 'Cancel reply'
            Expect-Text 'Reply cancelled.'
            [void](Wait-For 'model fixture observed the cancelled socket close' { Test-Path (Join-Path $tmp 'cancel-disconnected') })
            [IO.File]::WriteAllText((Join-Path $tmp 'release-cancel'), 'ok')
            if ((Find-Name 'Partial reply to cancel.') -or (Find-Name 'Late reply after cancel.')) { throw 'Cancelled reply remained visible' }
            Enter-Text 'Question' 'Rate limit fixture'
            Press 'Send question'
            Expect-Text 'The model is rate limited. Try again later.'
            if (Find-Name 'raw-private-provider-error') { throw 'Raw error leaked into the UI' }
            Enter-Text 'Question' 'Truncated fixture'
            Press 'Send question'
            Expect-Text 'The model reply could not be completed. Try again.'
            if (Find-Name 'Incomplete text.') { throw 'A truncated reply remained visible' }
            Enter-Text 'Question' 'Tool follow-up fixture'
            Press 'Send question'
            [void](Wait-For 'fixture received PoB2 tool evidence' { Test-Path (Join-Path $tmp 'tool-evidence-confirmed') })
            $ehp = [IO.File]::ReadAllText((Join-Path $tmp 'reference-ehp.txt'))
            Expect-Text "Verified effective hit pool: $ehp."
            Expect-Text ('PoB2 ' + [char]0x00b7 + " TotalEHP: $ehp")
            if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Model chat created a WebView' }
            $evidence = @{ runtime = 'Windows native UI'; service = 'local OpenAI-compatible SSE fixture';
                firstSegmentBeforeRelease = $true; cancelledSocketClosed = $true; lateTextDiscarded = $true;
                rateLimitShown = $true; truncatedStreamRejected = $true; recoveredWithPoB2Tool = $true;
                completedTurnOnlyInFollowup = $true; ehp = [double]::Parse($ehp, [Globalization.CultureInfo]::InvariantCulture); webViewCreated = $false }
            $evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'agent-model-verification.json') -Encoding UTF8
            Write-Output ('PASS native Agent model: incremental reply, transport cancellation, errors and PoB2 follow-up. Evidence: ' + $tmp)
            return
        } finally {
            if (!$server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
        }
    }
    if ($AgentEquipmentTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-agent-equipment $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Agent equipment fixture' }
        $app = Start-Preview agent-equipment.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        $profileHash = (Get-FileHash -LiteralPath $profile).Hash
        Export-SpoeFile (Join-Path $tmp 'agent-equipment-before.spoe')
        & node --import tsx native/nsh-preview/smoke-fixtures.ts reference-agent-equipment $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not calculate the exact active snapshot in the reference LuaJIT runner' }
        $reference = Get-Content (Join-Path $tmp 'agent-equipment.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        Press 'PoE2 Assistant'
        Press 'Compare selected equipment'
        Press ('Compare in ' + $reference.slotName)
        Enter-Text 'Candidate 1' $reference.candidates[0]
        Enter-Text 'Candidate 2' $reference.candidates[1]
        Enter-Text 'Candidate 3 (optional)' 'Not a PoB item'
        Press 'Run equipment comparison'
        $separator = [char]0x00b7
        Expect-Text "Observed $separator PoB2 $separator snapshot: Stormweaver file fixture $separator r0"
        foreach ($row in $reference.rows) { Expect-Text $row }
        Expect-Text 'Candidate 3: Invalid PoB item text'
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Equipment comparison created a WebView' }
        Press 'Close assistant'
        Export-SpoeFile (Join-Path $tmp 'agent-equipment-after.spoe')
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $profileHash) { throw 'Equipment comparison changed the saved build' }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts verify-agent-equipment $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Equipment comparison changed the active build' }
        $evidence = @{ runtime = 'Windows native UI'; task = 'compare selected equipment'; slot = $reference.slotName; revision = 0;
            candidates = $reference.expected; invalidCandidateIsolated = $true; webViewCreated = $false; activeXmlChanged = $false; profileChanged = $false }
        $evidence | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath (Join-Path $tmp 'agent-equipment-verification.json') -Encoding UTF8
        Write-Output ('PASS native Agent equipment: same snapshot and slot, PoB2 numeric deltas matched and no build writes. Evidence: ' + $tmp)
        return
    }
    if ($AgentSkillTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-agent-skill $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Agent skill fixture' }
        $app = Start-Preview agent-skill.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        $profileHash = (Get-FileHash -LiteralPath $profile).Hash
        $separator = [char]0x00b7
        Press 'PoE2 Assistant'
        Press 'Explain current skill'
        Expect-Text "Observed $separator PoB2 $separator snapshot: Stormweaver file fixture $separator r0"
        $expected = Get-Content (Join-Path $tmp 'agent-skill.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($row in $expected) { Expect-Text $row }
        Press 'Review skill group'
        Press 'Include in Full DPS'
        Press 'PoE2 Assistant'
        Expect-Text 'Based on a previous build revision.'
        Expect-Text 'Skill in PoB2 Full DPS: Included'
        if ((Find-Name 'Review skill group').Current.IsEnabled) { throw 'Stale skill report still offered navigation' }
        Press 'Explain current skill'
        Expect-Text "Observed $separator PoB2 $separator snapshot: Stormweaver file fixture $separator r1"
        Expect-Text 'Skill group: 10'
        Expect-Text 'Damage source: Skill'
        Expect-Text 'Group Full DPS setting: Not included'
        Expect-Text 'Skill in PoB2 Full DPS: Not included'
        if (Find-Name 'Based on a previous build revision.') { throw 'Fresh skill explanation still marked stale' }
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $profileHash) { throw 'Skill explanation saved the unsaved edit' }
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Skill explanation created a WebView' }
        $evidence = @{ runtime = 'Windows native UI'; task = 'explain current skill'; initialMetrics = @($expected | ForEach-Object { [string]$_ });
            oldRevisionMarked = $true; recalculatedRevision = 1; fullDpsAfterEdit = $false; webViewCreated = $false; profileChanged = $false }
        $evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'agent-skill-verification.json') -Encoding UTF8
        Write-Output ('PASS native Agent skill: PoB2 source and Full DPS membership matched; group navigation and r0-to-r1 stale handling passed. Evidence: ' + $tmp)
        return
    }
    if ($AgentTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-agent $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Agent fixture' }
        $app = Start-Preview agent.log
        $window = Find-Window $app
        Press 'English'
        Press 'PoE2 Assistant'
        Expect-Text 'Open a build to run the health check.'
        $check = Find-Name 'Run build health check'
        if (!$check -or $check.Current.IsEnabled) { throw 'Health check enabled without a build' }
        Press 'Close assistant'
        Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
        $profileHash = (Get-FileHash -LiteralPath $profile).Hash
        Press 'PoE2 Assistant'
        Expect-Text 'Current build: Stormweaver file fixture'
        Press 'Run build health check'
        $separator = [char]0x00b7
        Expect-Text "Observed $separator PoB2 $separator snapshot: Stormweaver file fixture $separator r0"
        $expected = Get-Content (Join-Path $tmp 'agent-health.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($row in $expected) { Expect-Text $row }
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Agent health check created a WebView' }
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $profileHash) { throw 'Agent health check changed persisted data' }
        Press 'Review equipment'
        Press 'Helmet'
        Enter-Text 'Item ID (0 = empty)' '0'
        Press 'Assign item'
        Press 'PoE2 Assistant'
        Expect-Text 'Based on a previous build revision.'
        if ((Find-Name 'Review equipment').Current.IsEnabled) { throw 'Old result still offered live navigation' }
        Press 'Run build health check'
        Expect-Text "Observed $separator PoB2 $separator snapshot: Stormweaver file fixture $separator r1"
        if (Find-Name 'Based on a previous build revision.') { throw 'Fresh result still marked stale' }
        if ((Get-FileHash -LiteralPath $profile).Hash -ne $profileHash) { throw 'Agent recheck saved the unsaved edit' }
        $evidence = @{ runtime = 'Windows native UI'; task = 'read-only build health'; native = $true;
            initialMetrics = @($expected | ForEach-Object { [string]$_ }); oldRevisionMarked = $true; recalculatedRevision = 1;
            webViewCreated = $false; profileChanged = $false;
            profileSha256 = $profileHash.ToLowerInvariant() }
        $evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tmp 'agent-verification.json') -Encoding UTF8
        Write-Output ('PASS native Agent health: PoB2 metrics match fixture; no WebView or profile writes; old r0 marked stale and r1 recalculated. Evidence: ' + $tmp)
        return
    }
    if ($WeGameTestPort) {
        $label = 'WeGame share link'
        $action = 'Import WeGame build'
        $prefix = 'https://www.wegame.com.cn/helper/poe2/'
        $app = Start-Preview 'wegame.log'
        $window = Find-Window $app
        Press 'English'
        Enter-Text $label ($prefix + '#/share/too-short')
        Press $action
        Expect-Text 'Invalid WeGame share code'
        Enter-Text $label ($prefix + '?fixture-secret=discard#/share/' + ('A' * 64))
        Press $action
        Expect-Text 'Unsaved'
        Press 'Save build'
        Expect-Text 'Saved to the preview library.'
        Export-SpoeFile (Join-Path $tmp 'wegame.spoe')
        Enter-Text $label ($prefix + '#/share/' + ('B' * 64))
        Press $action
        Expect-Text 'PoE2DB returned an unexpected build location'
        Enter-Text $label ($prefix + '#/share/' + ('C' * 64))
        Press $action
        Expect-Text 'PoE2DB did not return a valid PoB build code'
        Expect-Text 'Saved'
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'WeGame import created a WebView' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'WeGame import preview did not close' }
        $app = Start-Preview 'wegame-cold.log'
        $window = Find-Window $app
        Press 'Imported WeGame build'
        Expect-Text 'Saved'
        Press 'Calculate'
        $metric = Wait-For 'Main skill DPS' {
            $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -like 'Main skill DPS: *' } | Select-Object -First 1
        } 60
        $value = [double]::Parse($metric.Current.Name.Substring('Main skill DPS: '.Length), [Globalization.CultureInfo]::InvariantCulture)
        $expected = (Get-Content (Join-Path $tmp 'stats.json') -Raw | ConvertFrom-Json).'Main skill DPS'
        if ([math]::Abs($value - $expected) -gt [math]::Max(0.000001, [math]::Abs($expected) * 1e-9)) { throw 'WeGame build DPS did not match the fixture' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Reopened WeGame preview did not close' }
        Write-Output "PASS Windows native WeGame: invalid conversion rejected, clear source saved, explicit export and cold reopen; matching LuaJIT DPS $value."
        return
    }
    if ($PoeNinjaTestPort) {
        $label = 'poe.ninja character link'
        $action = 'Import poe.ninja character'
        $app = Start-Preview 'poe-ninja.log'
        $window = Find-Window $app
        Press 'English'
        Enter-Text $label 'https://example.test/poe2/profile/account/league/character/example'
        Press $action
        Expect-Text 'Only HTTPS poe.ninja character links are supported'
        Enter-Text $label 'https://poe.ninja/poe2/profile/account/league/character/name%2Fextra'
        Press $action
        Expect-Text 'Invalid poe.ninja character link segment'
        Enter-Text $label 'https://ninja.710421059.xyz/poe2/builds/fixture-league/character/fixture-0001/%E7%8C%8E%E4%BA%BA/passive-tree?secret=fixture#skills'
        Press $action
        Expect-Text 'Unsaved'
        $buildName = (Find-Name 'Build name').GetCurrentPattern($valuePattern).Current.Value
        if ($buildName -ne 'Fixture Ninja build') { throw 'Character name not applied to the build' }
        Press 'Save build'
        Expect-Text 'Saved to the preview library.'
        Enter-Text $label 'https://poe.ninja/poe2/profile/fixture-0001/fixture-league/character/missing'
        Press $action
        Expect-Text 'This poe.ninja character has no usable Path of Building code'
        Enter-Text $label 'https://poe.ninja/poe2/profile/fixture-0001/fixture-league/character/broken'
        Press $action
        Expect-Text 'poe.ninja returned an invalid PoB build.'
        Enter-Text $label 'https://poe.ninja/poe2/profile/fixture-0001/fixture-league/character/redirect'
        Press $action
        Expect-Text 'poe.ninja could not load this character'
        Expect-Text 'Saved'
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Character import created a WebView' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Character import preview did not close' }
        $app = Start-Preview 'poe-ninja-cold.log'
        $window = Find-Window $app
        Press 'Fixture Ninja build'
        Expect-Text 'Saved'
        Press 'Calculate'
        $metric = Wait-For 'Main skill DPS' {
            $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -like 'Main skill DPS: *' } | Select-Object -First 1
        } 60
        $value = [double]::Parse($metric.Current.Name.Substring('Main skill DPS: '.Length), [Globalization.CultureInfo]::InvariantCulture)
        $expected = (Get-Content (Join-Path $tmp 'stats.json') -Raw | ConvertFrom-Json).'Main skill DPS'
        if ([math]::Abs($value - $expected) -gt [math]::Max(0.000001, [math]::Abs($expected) * 1e-9)) { throw 'Imported character DPS did not match the fixture' }
        Write-Output "PASS imported build reopened with matching LuaJIT DPS: $value"
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Reopened preview did not close' }
        Write-Output 'PASS Windows native poe.ninja import: invalid links and unavailable builds rejected; fixture saved and reopened without a WebView.'
        return
    }
    if ($InstallerBuildData) {
        $app = Start-Preview 'installer-build.log' (Join-Path $tmp 'appdata')
        $window = Find-Window $app
        if ($InstallerBuildSeed) {
            & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare $tmp
            if ($LASTEXITCODE) { throw 'Could not prepare installer build fixture' }
            Press 'English'
            Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
            Enter-Text 'Build name' 'Build kept across installer versions'
            Press 'Save build'
            Expect-Text 'Saved to the preview library.'
        } else {
            Press 'Build kept across installer versions'
            Expect-Text 'Saved'
        }
        if ($InstallerVersion) {
            Press 'App settings'
            Expect-Text "NSH Preview $InstallerVersion"
        }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Installed audit application did not close' }
        Write-Output 'PASS installed build and English setting visible in the native window'
        return
    }
    if ($UpdateTest) {
        $app = Start-Preview "update-$UpdateTest.log" (Join-Path $tmp 'appdata')
        $null = $app.Handle
        $window = Find-Window $app
        if ($UpdateTest -eq 'seed') {
            & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare $tmp
            if ($LASTEXITCODE) { throw 'Could not prepare update fixture' }
            Press 'English'
            Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
            Enter-Text 'Build name' 'Build kept across updates'
            Press 'Save build'
            Expect-Text 'Saved to the preview library.'
        }
        if ($UpdateTest -eq 'cold') {
            Press 'Build kept across updates'
            Expect-Text 'Saved'
        }
        Press 'App settings'
        if ($UpdateTest -eq 'seed') { Press 'Default: China' }
        Expect-Text 'Default realm: China'
        $version = if ($UpdateTest -eq 'cold') { '0.1.1' } else { '0.1.0' }
        Expect-Text "NSH Preview $version"
        if ($UpdateTest -ne 'seed') { Press 'Check preview updates' }
        switch ($UpdateTest) {
            'bad-signature' { Expect-Text 'Preview update signature verification failed' }
            'bad-download' {
                Expect-Text 'Update available: 0.1.1'
                Press 'Install update and close'
                Expect-Text 'Preview update archive verification failed'
            }
            'locked' {
                Expect-Text 'Update available: 0.1.1'
                $lock = [IO.File]::OpenRead($exePath)
                try {
                    Press 'Install update and close'
                    Expect-Text 'Could not replace the preview package'
                } finally { $lock.Dispose() }
            }
            'install' {
                Expect-Text 'Update available: 0.1.1'
                Press 'Install update and close'
            }
            'cold' { Expect-Text 'NSH Preview is up to date.' }
        }
        if ($UpdateTest -ne 'install') { [void]$app.CloseMainWindow() }
        if (!$app.WaitForExit(40000) -or $app.ExitCode -ne 0) { throw "Update fixture did not close cleanly: $UpdateTest" }
        Write-Output "PASS Windows update window: $UpdateTest (running version $version)"
        return
    }
    if ($BackupTest) {
        function Close-BackupPreview {
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Preview did not close for backup cold start' }
        }
        function Restore-PreviewBackup([string]$file, [string]$label = ('Restore backup' + [char]0x2026)) {
            Press $label
            Dialog-Path (Join-Path $tmp $file)
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare $tmp
        if ($LASTEXITCODE) { throw 'Could not prepare backup fixture' }
        $fixture = Join-Path $tmp 'fixture.spoe'
        $source = Join-Path $tmp 'SuperPoE2 NSH Preview'
        foreach ($relative in @('market-webview/cn/Network/Cookies','market-webview/global/Network/Cookies',
                                  'tree-webview/Local Storage/fixture','auth/session.bin','trade/credentials.v1.json')) {
            $path = Join-Path $source $relative
            [void][IO.Directory]::CreateDirectory((Split-Path -Parent $path))
            [IO.File]::WriteAllText($path, 'backup-fixture-secret: POESESSID')
        }
        $app = Start-Preview 'backup-source.log'
        $window = Find-Window $app
        Press 'English'
        foreach ($name in @('Backup first build', 'Backup second build')) {
            Open-SpoeFile $fixture
            Enter-Text 'Build name' $name
            Press 'Save build'
            Expect-Text 'Saved to the preview library.'
        }
        Press 'App settings'
        Press 'Default: China'
        Expect-Text 'Default realm: China'
        Press 'Exit confirmation: On'
        Expect-Text 'Exit confirmation: Off'
        Press 'Reference resources'
        Press 'Add reference site'
        Enter-Text 'Site name' 'Backup reference'
        Enter-Text 'HTTPS URL' 'https://example.test/guide'
        Press 'Save reference site'
        Expect-Text 'Backup reference'
        Press 'Build workspace'
        Press ('Export backup' + [char]0x2026)
        Dialog-Path (Join-Path $tmp 'builds.spoe-backup')
        Expect-Text 'Backup saved.'
        Close-BackupPreview
        & node --import tsx native/nsh-preview/smoke-fixtures.ts backup-verify $tmp
        if ($LASTEXITCODE) { throw 'Shared backup contract verification failed' }

        $recovery = Join-Path $tmp 'recovery-profile'
        $target = Join-Path $recovery 'SuperPoE2 NSH Preview'
        [void][IO.Directory]::CreateDirectory($target)
        $legacySettings = Join-Path $target 'settings.v1.json'
        $legacySites = Join-Path $target 'reference-sites-v1.json'
        Copy-Item -LiteralPath (Join-Path $tmp 'legacy-settings.json') -Destination $legacySettings
        Copy-Item -LiteralPath (Join-Path $tmp 'legacy-sites.json') -Destination $legacySites
        $legacyHashes = (Get-FileHash -LiteralPath $legacySettings,$legacySites).Hash -join ','
        $labels = Get-Content -LiteralPath (Join-Path $tmp 'backup-labels.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        $libraryFile = Join-Path $target 'build-library.v1.json'
        $app = Start-Preview 'backup-clean.log' $recovery
        $window = Find-Window $app
        if (Test-Path -LiteralPath $libraryFile) { throw 'Recovery profile was not empty' }
        Restore-PreviewBackup 'builds.spoe-backup' $labels.restore
        Press $labels.confirm
        Expect-Text 'Restored 2 builds; kept 0 existing.'
        $beforeRestore = (Get-Content -LiteralPath (Join-Path $source 'build-library.v1.json') -Raw -Encoding UTF8 | ConvertFrom-Json).builds
        $afterRestore = (Get-Content -LiteralPath $libraryFile -Raw -Encoding UTF8 | ConvertFrom-Json).builds
        for ($index = 0; $index -lt 2; $index++) {
            if ($afterRestore[$index].pob.code -cne $beforeRestore[$index].pob.code -or
                $afterRestore[$index].pob.contentHash -cne $beforeRestore[$index].pob.contentHash) {
                throw 'Backup restore changed the saved PoB payload'
            }
        }
        Close-BackupPreview

        $app = Start-Preview 'backup-reopened.log' $recovery
        $window = Find-Window $app
        Expect-Text 'Build workspace'
        Press 'App settings'
        Expect-Text 'Default realm: China'
        Expect-Text 'Exit confirmation: Off'
        Press 'Reference resources'
        Expect-Text 'Local reference'
        Expect-Text 'Backup reference'
        Press 'Build workspace'
        Expect-Text 'Backup first build'
        Expect-Text 'Backup second build'
        Press 'Backup first build'
        Press 'Calculate'
        Expect-Text 'Life: 1479'
        Enter-Text 'Build name' 'Existing local edit'
        Press 'Save build'
        Expect-Text 'Saved to the preview library.'
        $before = (Get-FileHash -LiteralPath $libraryFile).Hash
        Restore-PreviewBackup 'builds.spoe-backup'
        Press 'Confirm backup restore'
        Expect-Text 'Restored 0 builds; kept 2 existing.'
        foreach ($file in @('corrupt.spoe-backup', 'bad-build.spoe-backup')) {
            Restore-PreviewBackup $file
            Expect-Text 'Backup rejected. Existing data was not changed.'
            if ((Get-FileHash -LiteralPath $libraryFile).Hash -ne $before) { throw 'Rejected backup modified the library' }
        }
        Restore-PreviewBackup 'bad-reference.spoe-backup'
        Press 'Confirm backup restore'
        Expect-Text 'Backup rejected. Existing data was not changed.'
        if ((Get-FileHash -LiteralPath $libraryFile).Hash -ne $before -or (Find-Name 'Should not be created')) { throw 'Restore modified a local edit or partially merged a failed batch' }
        if (((Get-FileHash -LiteralPath $legacySettings,$legacySites).Hash -join ',') -ne $legacyHashes) { throw 'Restore overwrote a legacy preference file' }
        Expect-Text 'Default realm: China'
        Expect-Text 'Exit confirmation: Off'
        Expect-Text 'Existing local edit'
        Expect-Text 'Backup second build'
        Press 'Reference resources'
        Expect-Text 'Local reference'
        Expect-Text 'Backup reference'
        if (Find-Name 'Invalid site') { throw 'Invalid site reached the reference list' }
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Backup workflow created a WebView' }
        Close-BackupPreview
        "PASS Windows backup: builds, language, default China realm, exit confirmation, and reference sites recovered after cold startup; local edits and legacy files preserved; corrupt hash, invalid PoB and invalid site rejected without a write. Evidence: $tmp" |
            Tee-Object -FilePath (Join-Path $tmp 'backup-evidence.txt')
        return
    }
    if ($CurrencyTestPort) {
        function Assert-NoCurrencyWebView {
            if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Currency market created a WebView' }
            if ((Test-Path (Join-Path $tmp 'SuperPoE2 NSH Preview/market-webview')) -or
                (Test-Path (Join-Path $tmp 'SuperPoE2 NSH Preview/tree-webview'))) { throw 'Currency market initialized a WebView profile' }
        }
        function Close-CurrencyPreview {
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Currency preview failed to close' }
        }
        $app = Start-Preview 'currency.log'
        $window = Find-Window $app
        Press 'English'
        Press 'Currency market'
        Expect-Text 'Third-party source: poe2scout'
        Expect-Text 'Fixture Standard League'
        Expect-Text 'Fixture Global Rune'
        Expect-Text '7 exalted'
        if ((Find-Name 'Fixture China Rune') -or (Find-Name '2 exalted')) { throw 'Unexpected global projection' }
        Assert-NoCurrencyWebView
        Press 'China realm'
        Expect-Text 'Third-party source: poecurrency.top'
        Expect-Text 'Fixture China Rune'
        Expect-Text '10 exalted'
        if ((Find-Name 'Fixture Global Rune') -or (Find-Name 'Fixture Standard League')) { throw 'Global currency data leaked into China' }
        Press 'Divine Orb'
        Expect-Text '0.5 divine'
        Press 'Exalted Orb'
        Expect-Text '10 exalted'
        Assert-NoCurrencyWebView
        New-Item -ItemType File -Path (Join-Path $tmp 'providers-offline') | Out-Null
        Press 'Refresh currency prices'
        $stale = 'Refresh failed ' + [char]0x00B7 + ' showing last saved prices'
        Expect-Text $stale
        Expect-Text '10 exalted'
        if (Find-Name 'Fixture Global Rune') { throw 'China fallback used the global snapshot' }
        Close-CurrencyPreview
        $app = Start-Preview 'currency-reopen.log'
        $window = Find-Window $app
        Press 'Currency market'
        Expect-Text 'Recent cached prices'
        Expect-Text 'Fixture Global Rune'
        Press 'Refresh currency prices'
        Expect-Text $stale
        Expect-Text '7 exalted'
        if (Find-Name 'Fixture China Rune') { throw 'Global fallback used the China snapshot' }
        Assert-NoCurrencyWebView
        Close-CurrencyPreview
        "PASS Windows native currency market: independent providers and standard league, 7 / 10 exalted, divine conversion, realm-local fallback on HTTP errors, disk cache after restart; no WebView. Evidence: $tmp" |
            Tee-Object -FilePath (Join-Path $tmp 'currency-evidence.txt')
        return
    }
    if ($ReferencesTest) {
        $app = Start-Preview 'references.log'
        $window = Find-Window $app
        Press 'English'
        Press 'Reference resources'
        Expect-Text 'Ninja builds'
        Expect-Text 'PoE2DB'
        $external = Join-Path $tmp 'SuperPoE2 NSH Preview/external-link.txt'
        function Expect-ExternalUrl($Url) {
            [void](Wait-For 'native external URL dispatch' {
                (Test-Path -LiteralPath $external) -and ([IO.File]::ReadAllText($external) -eq $Url)
            })
            if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Reference page created a WebView' }
        }
        Press 'Open KOOK community'
        Expect-ExternalUrl 'https://kook.vip/CU9Bfx'
        Press 'PoE2DB'
        Expect-ExternalUrl 'https://poe2db.tw/cn/'
        Press 'Add reference site'
        Enter-Text 'Site name' 'Fixture reference'
        Enter-Text 'HTTPS URL' 'file:///C:/temp'
        Press 'Save reference site'
        Expect-Text 'Use a valid HTTPS URL without credentials'
        Enter-Text 'HTTPS URL' 'https://example.com/poe2'
        Press 'Save reference site'
        Expect-Text 'Fixture reference'
        Press 'Edit: Fixture reference'
        Enter-Text 'Site name' 'Edited reference'
        Press 'Save reference site'
        Expect-Text 'Edited reference'
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Reference page prevented app shutdown' }
        $app = Start-Preview 'references-reopen.log'
        $window = Find-Window $app
        Press 'Reference resources'
        Press 'Edited reference'
        Expect-ExternalUrl 'https://example.com/poe2'
        Press 'Remove: Edited reference'
        [void](Wait-For 'custom reference removed' { !(Find-Name 'Edited reference') })
        Press 'Remove: Ninja builds'
        [void](Wait-For 'built-in reference removed' { !(Find-Name 'Ninja builds') })
        Press 'Restore reference defaults'
        Press 'Confirm restore defaults'
        Expect-Text 'Ninja builds'
        if (Find-Name 'Edited reference') { throw 'Removed reference returned when defaults were restored' }
        if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Restore created a WebView' }
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { throw 'Reference page prevented final shutdown' }
        "PASS Windows native references: HTTPS dispatch for KOOK, PoE2DB and custom link; local scheme rejected; add/edit/restart/remove/restore; no WebView. Evidence: $tmp" |
            Tee-Object -FilePath (Join-Path $tmp 'references-evidence.txt')
        return
    }
    if ($ClockTest -or $MapTimerTest -or $CampaignTimerTest) {
        $app = Start-Preview 'timer.log'
        $window = Find-Window $app
        Press 'English'
        $title = 'SuperPoE2 ' + [char]0x00B7 + ' System Clock'
        $pidCondition = New-Object System.Windows.Automation.PropertyCondition($pidProperty, $app.Id)
        function Find-ClockWindows {
            $matchesTitle = New-Object System.Windows.Automation.PropertyCondition($nameProperty, $title)
            $elements = @($desktop.FindAll($children, $pidCondition)) + @($window.FindAll($descendants, $matchesTitle))
            $elements | Where-Object { $_.Current.Name -eq $title -and $_.Current.NativeWindowHandle } |
                Sort-Object { $_.Current.NativeWindowHandle } -Unique
        }
        function Read-Clock($Clock) {
            $Clock.FindAll($descendants, $all) | ForEach-Object { $_.Current.Name } |
                Where-Object { $_ -match '^[0-9]{2}:[0-9]{2}:[0-9]{2}$' } | Select-Object -First 1
        }
        if ($CampaignTimerTest) {
            $clientLog = Join-Path $tmp 'Client.txt'
            $encoding = [Text.UTF8Encoding]::new($false)
            [IO.File]::WriteAllText($clientLog, '', $encoding)
            $clockTitle = $title
            $campaignTitle = 'SuperPoE2 ' + [char]0x00B7 + ' Campaign Timer'
            $title = $campaignTitle
            function Open-CampaignWindow {
                Press 'Campaign timer'
                Wait-For 'native campaign timer' { Find-ClockWindows | Select-Object -First 1 }
            }
            function Find-CampaignText($Text) {
                $campaign.FindFirst($descendants, (New-Object System.Windows.Automation.PropertyCondition($nameProperty, $Text)))
            }
            function Expect-CampaignText($Text) {
                [void](Wait-For "campaign text '$Text'" { Find-CampaignText $Text })
            }
            function Press-Campaign($Text) {
                $button = Wait-For "campaign button '$Text'" { $el = Find-CampaignText $Text; if ($el -and $el.Current.IsEnabled) { $el } }
                $button.GetCurrentPattern($invokePattern).Invoke()
            }
            function Add-Area($Id) {
                [IO.File]::AppendAllText($clientLog, ('Generating level 45 area "' + $Id + '" with seed 123' + [Environment]::NewLine), $encoding)
            }
            $campaign = Open-CampaignWindow
            $campaignHandle = $campaign.Current.NativeWindowHandle
            if (![PreviewSmokeWin32]::IsTopmost($campaignHandle) -or [PreviewSmokeWin32]::HasWebView($campaignHandle) -or
                [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Campaign window is not a native topmost panel' }
            Press-Campaign ('Choose Client.txt' + [char]0x2026)
            Dialog-Path $clientLog
            $settings = Join-Path $tmp 'SuperPoE2 NSH Preview/map-timer.json'
            [void](Wait-For 'Client.txt selection persisted' { Test-Path -LiteralPath $settings })
            Add-Area 'G1_town'
            Expect-CampaignText 'Current chapter: Act 1'
            Press-Campaign 'Start campaign'
            Expect-CampaignText 'Campaign running'
            [void](Wait-For 'campaign timer ticking' { $clockValue = Read-Clock $campaign; if ($clockValue -and $clockValue -ne '00:00:00') { $clockValue } })
            Add-Area 'G2_town'
            Expect-CampaignText 'Current chapter: Act 2'
            Add-Area 'G4_unknown'
            Add-Area 'MapSavanna'
            Add-Area 'G1_town'
            Start-Sleep -Milliseconds 700
            if (!(Find-CampaignText 'Current chapter: Act 2')) { throw 'Unknown or earlier area changed campaign progression' }
            Press-Campaign 'Pause campaign'
            Expect-CampaignText 'Campaign paused'
            $paused = Read-Clock $campaign
            Start-Sleep -Milliseconds 1250
            if (!$paused -or (Read-Clock $campaign) -ne $paused) { throw 'Campaign counted elapsed time while paused' }
            Press-Campaign 'Resume campaign'
            Expect-CampaignText 'Campaign running'
            $resumed = Wait-For 'campaign resumed ticking' { $clockValue = Read-Clock $campaign; if ($clockValue -and $clockValue -ne $paused) { $clockValue } }
            [void][PreviewSmokeWin32]::PostMessage($window.Current.NativeWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
            if (!$app.WaitForExit(10000)) { throw 'Campaign panel prevented app shutdown' }
            Start-Sleep -Milliseconds 2250
            $app = Start-Preview 'campaign-reopen.log'
            $window = Find-Window $app
            $pidCondition = New-Object System.Windows.Automation.PropertyCondition($pidProperty, $app.Id)
            $campaign = Open-CampaignWindow
            Expect-CampaignText 'Campaign running'
            Expect-CampaignText 'Current chapter: Act 2'
            $restored = Read-Clock $campaign
            if (([TimeSpan]::Parse($restored) - [TimeSpan]::Parse($resumed)).TotalSeconds -lt 2) { throw 'Running campaign lost time while the app was closed' }
            Add-Area 'P1_Town'
            Expect-CampaignText 'Current chapter: Interlude'
            $campaignHandle = $campaign.Current.NativeWindowHandle
            Press 'System clock'
            $title = $clockTitle
            $clockWindow = Wait-For 'campaign-to-clock switch' { Find-ClockWindows | Select-Object -First 1 }
            if ($clockWindow.Current.NativeWindowHandle -ne $campaignHandle) { throw 'Mode switch created a second timer window' }
            $title = $campaignTitle
            $campaign = Open-CampaignWindow
            Expect-CampaignText 'Campaign paused'
            Press-Campaign 'Complete campaign'
            Expect-CampaignText 'Campaign completed'
            if ([PreviewSmokeWin32]::HasWebView($campaignHandle) -or [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Campaign timer created a WebView' }
            [void][PreviewSmokeWin32]::PostMessage($window.Current.NativeWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
            if (!$app.WaitForExit(10000)) { throw 'Campaign panel prevented final app shutdown' }
            Assert-Offline
            "PASS Windows native campaign timer: Act 1 -> Act 2 -> Interlude, known forward areas only; pause froze $paused, resume and restart counted $resumed -> $restored, mode switch auto-paused on the same HWND, completion saved; no WebView. Evidence: $tmp" |
                Tee-Object -FilePath (Join-Path $tmp 'campaign-evidence.txt')
            return
        }
        if ($MapTimerTest) {
            $clientLog = Join-Path $tmp 'Client.txt'
            $encoding = [Text.UTF8Encoding]::new($false)
            [IO.File]::WriteAllLines($clientLog, @('Generating level 80 area "MapHistorical" with seed 1', '[LOADING SCREEN]'), $encoding)
            $mapTitle = 'SuperPoE2 ' + [char]0x00B7 + ' Map Timer'
            $clockTitle = $title
            $title = $mapTitle
            Press 'Map timer'
            $timerWindow = Wait-For 'native map timer' { Find-ClockWindows | Select-Object -First 1 }
            $timerHandle = $timerWindow.Current.NativeWindowHandle
            function Find-TimerText($Text) {
                $timerWindow.FindFirst($descendants, (New-Object System.Windows.Automation.PropertyCondition($nameProperty, $Text)))
            }
            function Assert-TimerNative {
                if (![PreviewSmokeWin32]::IsTopmost($timerHandle) -or
                    [PreviewSmokeWin32]::HasWebView($timerHandle) -or [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) {
                    throw 'Map timer must be a native topmost window without a WebView'
                }
            }
            Assert-TimerNative
            $chooseLabel = 'Choose Client.txt' + [char]0x2026
            $choose = Wait-For 'choose PoE2 log button' { Find-TimerText $chooseLabel }
            $choose.GetCurrentPattern($invokePattern).Invoke()
            Dialog-Path $clientLog
            [void](Wait-For 'Client.txt watcher' { Find-TimerText 'Watching Client.txt' })
            if (!(Find-TimerText 'Waiting for map entry') -or (Find-TimerText 'MapHistorical')) { throw 'Timer replayed an existing map' }
            [IO.File]::AppendAllText($clientLog, 'Generating level 80 area "MapSav', $encoding)
            Start-Sleep -Milliseconds 450
            [IO.File]::AppendAllLines($clientLog, [string[]]@('anna" with seed 2', '[SCENE] Set Source [Savanna]'), $encoding)
            Start-Sleep -Milliseconds 450
            if (!(Find-TimerText 'Waiting for map entry')) { throw 'Scene text started the map prematurely' }
            [IO.File]::AppendAllLines($clientLog, [string[]]@('[LOADING SCREEN] Map loaded'), $encoding)
            [void](Wait-For 'map visit started' { Find-TimerText 'In map' })
            [void](Wait-For 'MapSavanna area id' { Find-TimerText 'MapSavanna' })
            [void](Wait-For 'map timer ticking' { $value = Read-Clock $timerWindow; if ($value -and $value -ne '00:00:00') { $value } })
            Assert-TimerNative
            Press 'System clock'
            $title = $clockTitle
            $clockWindow = Wait-For 'system clock mode' { Find-ClockWindows | Select-Object -First 1 }
            if ($clockWindow.Current.NativeWindowHandle -ne $timerHandle) { throw 'Clock mode opened a second floating window' }
            [void](Wait-For 'clock mode time' { Read-Clock $clockWindow })
            [IO.File]::AppendAllLines($clientLog, [string[]]@('Generating level 60 area "HideoutExample" with seed 3'), $encoding)
            Press 'Map timer'
            $title = $mapTitle
            $timerWindow = Wait-For 'map mode after switching back' { Find-ClockWindows | Select-Object -First 1 }
            [void](Wait-For 'map visit finished' { Find-TimerText 'Map visit finished' })
            $finished = Read-Clock $timerWindow
            Start-Sleep -Milliseconds 1150
            if ($finished -eq '00:00:00' -or (Read-Clock $timerWindow) -ne $finished) { throw 'Finished map time did not remain frozen' }
            Assert-TimerNative
            [void][PreviewSmokeWin32]::PostMessage($window.Current.NativeWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
            if (!$app.WaitForExit(10000)) { throw 'Map timer prevented app shutdown' }
            [IO.File]::AppendAllLines($clientLog, [string[]]@('Generating level 80 area "MapWhileClosed" with seed 4', '[LOADING SCREEN]'), $encoding)
            $app = Start-Preview 'timer-reopen.log'
            $window = Find-Window $app
            $pidCondition = New-Object System.Windows.Automation.PropertyCondition($pidProperty, $app.Id)
            Press 'Map timer'
            $timerWindow = Wait-For 'map timer after app restart' { Find-ClockWindows | Select-Object -First 1 }
            [void](Wait-For 'restored Client.txt watcher' { Find-TimerText 'Watching Client.txt' })
            if (!(Find-TimerText 'Waiting for map entry') -or (Find-TimerText 'MapWhileClosed')) { throw 'Restart replayed old visits' }
            $timerHandle = $timerWindow.Current.NativeWindowHandle
            Assert-TimerNative
            [void][PreviewSmokeWin32]::PostMessage($window.Current.NativeWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
            if (!$app.WaitForExit(10000)) { throw 'Restarted map timer prevented app shutdown' }
            Assert-Offline
            "PASS Windows native map timer: Client.txt selected and restored on restart without replaying history; split MapSavanna line starts on loading marker; hideout ends and freezes $finished across modes on one HWND; no WebView. Evidence: $tmp" |
                Tee-Object -FilePath (Join-Path $tmp 'map-timer-evidence.txt')
            return
        }
        Press 'System clock'
        $clockWindow = Wait-For 'native system clock' { Find-ClockWindows | Select-Object -First 1 }
        $clockHandle = $clockWindow.Current.NativeWindowHandle
        if (![PreviewSmokeWin32]::IsTopmost($clockHandle)) { throw 'System clock is not topmost' }
        if ([PreviewSmokeWin32]::HasWebView($clockHandle) -or [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) {
            throw 'Opening the system clock created a WebView'
        }
        $first = Wait-For 'formatted system time' { Read-Clock $clockWindow }
        $second = Wait-For 'running system clock' { $value = Read-Clock $clockWindow; if ($value -and $value -ne $first) { $value } } 5
        $now = Get-Date
        $nearby = -3..1 | ForEach-Object { $now.AddSeconds($_).ToString('HH:mm:ss') }
        if ($second -notin $nearby) { throw 'Clock time does not match the Windows local time' }
        Press 'System clock'
        $clocks = @(Find-ClockWindows)
        if ($clocks.Count -ne 1 -or $clocks[0].Current.NativeWindowHandle -ne $clockHandle) { throw 'Opening the clock again created a second window' }
        if (![PreviewSmokeWin32]::PostMessage($clockHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Could not close the clock' }
        [void](Wait-For 'system clock to close' { @(Find-ClockWindows).Count -eq 0 })
        Press 'System clock'
        $clockWindow = Wait-For 'system clock to reopen' { Find-ClockWindows | Select-Object -First 1 }
        [void](Wait-For 'reopened clock time' { Read-Clock $clockWindow })
        if (![PreviewSmokeWin32]::PostMessage($window.Current.NativeWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Could not close the main window' }
        if (!$app.WaitForExit(10000)) { throw 'Closing the main window left the clock running' }
        Assert-Offline
        "PASS Windows native system clock: $first -> $second, local time, topmost, no WebView, single window, close/reopen and main shutdown. Evidence: $tmp" |
            Tee-Object -FilePath (Join-Path $tmp 'clock-evidence.txt')
        return
    }
    if ($MarketTestPort) {
        function Equipment-FileHash([string]$path) {
            $algorithm = [Security.Cryptography.SHA256]::Create()
            $stream = [IO.File]::OpenRead($path)
            try { return [Convert]::ToBase64String($algorithm.ComputeHash($stream)) }
            finally { $stream.Dispose(); $algorithm.Dispose() }
        }
        function Expect-MarketRequest($Step) {
            $marker = Join-Path $tmp ($MarketTestPhase + '-' + $Step + '.ok')
            [void](Wait-For "market fixture $MarketTestPhase/$Step" { Test-Path -LiteralPath $marker } 45)
        }
        function Find-CardButton($Card, $Label) {
            $group = Find-Name $Card
            if ($group) {
                $group.FindFirst($descendants, (New-Object System.Windows.Automation.PropertyCondition($nameProperty, $Label)))
            }
        }
        function Press-CardButton($Card, $Label) {
            $button = Wait-For "web card '$Card' button '$Label'" { Find-CardButton $Card $Label }
            $button.GetCurrentPattern($invokePattern).Invoke()
        }
        function Test-MarketSearch($Realm) {
            if ($MarketTestPhase -eq 'seed') {
                Expect-MarketRequest "$Realm-search"
                Expect-MarketRequest "$Realm-search-other"
                Expect-Text 'Search results ready'
                [void](Wait-For "captured marketplace search for $Realm" {
                    if (Find-Name 'Saved search for this realm.') { return $true }
                    Press 'Save current search'
                } 15)
            } elseif ($MarketTestPhase -eq 'restart') {
                Press 'Restore saved search'
                Expect-Text 'Search restored. Fetch verified one listing.'
                Expect-MarketRequest "$Realm-search"
                Expect-MarketRequest "$Realm-fetch"
                Expect-MarketRequest "$Realm-result-page"
                Expect-Text "Restored results: $Realm"
                Expect-MarketRequest "$Realm-card-isolation"
                if ((Find-CardButton 'Foreign listing card' 'Save listing to equipment library') -or (Find-CardButton 'Expired query card' 'Save listing to equipment library')) {
                    throw 'A cross-realm or cross-query card offered a favorite button'
                }
                if (Test-Path (Join-Path $tmp "restart-$Realm-favorite-fetch-favorite-shared-id.ok")) { throw 'A synthetic page click fetched a listing' }
                Press-CardButton 'Failed listing card' 'Save listing to equipment library'
                Expect-Text 'The official Fetch could not verify this listing.'
                Expect-MarketRequest "$Realm-favorite-fetch-wrong-fetch-id"
                [void](Wait-For 'failed card offers retry' { Find-CardButton 'Failed listing card' 'Retry saving listing' })
                $saved = if ($Realm -eq 'global') { 'Saved as a normalized PoB item.' } else { 'Verified listing saved; PoB conversion is pending.' }
                Press-CardButton 'Valid listing card' 'Save listing to equipment library'
                Expect-Text $saved
                [void](Wait-For 'card confirms saved listing' { Find-CardButton 'Valid listing card' 'Listing saved to equipment library' })
                Press 'Read current listings'
                Expect-Text 'Choose a listing by its order on the results page.'
                if ((Find-Name 'Favorite listing #2') -or (Find-Name 'Favorite listing #3')) { throw 'A cross-realm or cross-query row was offered by fallback' }
                Press 'Favorite listing #1'
                Expect-Text $saved
                Expect-MarketRequest "$Realm-favorite-fetch-favorite-shared-id"
                Press 'Reload marketplace'
                Expect-Text "Reloaded results: $Realm"
                [void](Wait-For 'saved card state restored after reload' { Find-CardButton 'Valid listing card' 'Listing saved to equipment library' })
                Press 'Equipment library'
                Expect-Text "Verified $Realm item"
                Expect-Text '3 exalted'
                if ($Realm -eq 'global') { Expect-Text 'PoB item' } else { Expect-Text 'Awaiting PoB conversion' }
            } elseif ($MarketTestPhase -eq 'after-clear' -and $Realm -eq 'cn') {
                Press 'Restore saved search'
                Expect-Text 'No usable saved search for this realm.'
            }
            if ($MarketTestPhase -eq 'after-clear') {
                Press 'Equipment library'
                Expect-Text "Verified $Realm item"
                if ($Realm -eq 'global') {
                    Expect-Text 'PoB item'
                    Press 'Price check this item'
                    Expect-Text 'Equipment library item loaded into price check.'
                    Expect-Text 'Draft: Global'
                    $league = (Find-Name 'League ID').GetCurrentPattern($valuePattern).Current.Value
                    $itemText = (Find-Name 'Equipment text').GetCurrentPattern($valuePattern).Current.Value
                    if ($league -ne ('Fixture + ' + [char]0x8d5b + [char]0x5b63) -or $itemText -notmatch 'Verified global item' -or $itemText -notmatch '20 to maximum Mana') {
                        throw 'Favorite price draft did not contain the stored league and canonical item'
                    }
                    if (Test-Path (Join-Path $tmp 'after-clear-global-library-price-leagues.ok')) { throw 'Loading a favorite automatically sent a request' }
                    Press 'Check official prices'
                    Expect-Text 'Verified prices for matching base and rarity.'
                    Expect-MarketRequest 'global-library-price-leagues'
                    Expect-MarketRequest 'global-library-price-items'
                    Expect-MarketRequest 'global-library-price-search'
                    Expect-MarketRequest 'global-library-price-fetch'
                    Expect-Text '23 exalted'
                    Expect-Text '24 exalted'
                } else {
                    Expect-Text 'Legacy verified item'
                    if (Find-Name 'Price check this item') { throw 'Unresolved or cross-realm item offered a price draft' }
                }
            }
        }
        function Test-PriceCheck($Realm) {
            $equipment = @('Item Class: Rings', 'Rarity: Rare', 'Storm Loop', 'Amethyst Ring', '--------', 'Item Level: 75', '--------', '+20 to maximum Mana') -join [char]10
            $traditionalRing = ConvertFrom-Json '"\u7269\u54c1\u7a2e\u985e: \u6212\u6307\n\u7a00\u6709\u5ea6: \u7a00\u6709\n\u660f\u6697 \u795e\u529b\n\u91d1\u5149\u6212\u6307\n--------\n{ \u524d\u7db4 \"\u9237\u85cd\u7684\"(\u968e\u5c64\uff1a1) \u2014 \u9b54\u529b }\n+176(165-179)\u6700\u5927\u9b54\u529b"'
            $simplifiedRing = ConvertFrom-Json '"\u7269\u54c1\u7c7b\u522b\uff1a\u6212\u6307\n\u7a00\u6709\u5ea6\uff1a\u7a00\u6709\n\u660f\u6697 \u795e\u529b\n\u91d1\u5149\u6212\u6307\n--------\n+176\u6700\u5927\u9b54\u529b"'
            if ($Realm -eq 'global') {
                Press 'Price check'
                Enter-Text 'League ID' 'Global Price Fixture'
                Enter-Text 'Equipment text' ('Rarity: Rare' + [char]10 + 'Unknown Fixture Base')
                Press 'Check official prices'
                Expect-Text 'PoB could not parse this equipment text.'
                if (Test-Path (Join-Path $tmp 'restart-global-price-leagues.ok')) { throw 'Invalid equipment accessed the official session' }
                Enter-Text 'Equipment text' ($equipment.Replace('Amethyst Ring', 'Sapphire Ring'))
                Press 'Check official prices'
                Expect-Text 'This item is not supported for base-price checks in this realm.'
                Expect-MarketRequest 'global-price-items'
                if (Test-Path (Join-Path $tmp 'restart-global-price-search.ok')) { throw 'A base missing from the official catalog reached Search' }
                Enter-Text 'Equipment text' $traditionalRing
                Press 'Review price affixes'
                Expect-Text 'Review the identified affixes before searching.'
                Expect-Text ((ConvertFrom-Json '"+176(165-179)\u6700\u5927\u9b54\u529b"') + ' ' + [char]0x00B7 + ' ' + [char]0x2265 + ' 176')
            } else {
                Press 'Check official prices'
                Expect-Text 'Price check rejected: the draft belongs to another realm.'
                if ((Test-Path (Join-Path $tmp 'restart-cn-price-leagues.ok')) -or (Find-Name '7 exalted')) {
                    throw 'Cross-realm price check accessed the other profile or retained stale results'
                }
                Press 'Use current realm for price check'
                Enter-Text 'League ID' 'Global Price Fixture'
                Press 'Check official prices'
                Expect-Text 'This league is not available in the current realm.'
                Expect-MarketRequest 'cn-price-leagues'
                if ((Test-Path (Join-Path $tmp 'restart-cn-price-items.ok')) -or (Test-Path (Join-Path $tmp 'restart-cn-price-search.ok'))) {
                    throw 'Foreign league reached base verification or Search'
                }
                Enter-Text 'League ID' 'China Price Fixture'
                Enter-Text 'Equipment text' $simplifiedRing
            }
            Press 'Check official prices'
            Expect-Text 'Verified prices for matching base and rarity.'
            Expect-MarketRequest "$Realm-price-leagues"
            Expect-MarketRequest "$Realm-price-items"
            Expect-MarketRequest "$Realm-price-search"
            Expect-MarketRequest "$Realm-price-fetch"
            $currency = if ($Realm -eq 'global') { 'exalted' } else { 'chaos' }
            $first, $second = if ($Realm -eq 'global') { 7, 8 } else { 11, 12 }
            Expect-Text "$first $currency"
            Expect-Text "$second $currency"
            foreach ($invalid in 401..405) {
                if (Find-Name "$invalid $currency") { throw 'Invalid or foreign Fetch result reached native UI' }
            }
            if (Find-Name 'fixture-seller-must-not-appear') { throw 'Seller data reached native price results' }
            Enter-Text 'Equipment text' ($equipment + [char]10 + 'Adds 1 to 3 Physical Damage to Attacks')
            Press 'Review price affixes'
            Expect-Text 'Review the identified affixes before searching.'
            Expect-Text 'Omitted affixes: 1'
            Expect-Text ('+20 to maximum Mana ' + [char]0x00B7 + ' ' + [char]0x2265 + ' 20')
            if (Test-Path (Join-Path $tmp "restart-$Realm-price-stats.ok")) { throw 'Review accessed the realm before confirmation' }
            Press 'Search with reviewed affixes'
            Expect-MarketRequest "$Realm-price-stats"
            if ($Realm -eq 'global') {
                Expect-Text 'Verified prices for matching base and rarity.'
                Expect-MarketRequest 'global-affix-search'
                Expect-MarketRequest 'global-affix-fetch'
                Expect-Text '19 exalted'
                Expect-Text '21 exalted'
            } else {
                Expect-Text 'This realm could not verify the selected affixes. No Search was sent.'
                if (Test-Path (Join-Path $tmp 'restart-cn-affix-search.ok')) { throw 'A missing Stat ID reached Search' }
                $localizedPrefix = ($simplifiedRing -split [char]10 | Select-Object -SkipLast 1) -join [char]10
                $unknown = ConvertFrom-Json '"{ \u540e\u7f00\u5c5e\u6027 }\n+9 \u865a\u6784\u8bcd\u7f00"'
                Enter-Text 'Equipment text' ($localizedPrefix + [char]10 + $unknown)
                Press 'Review price affixes'
                Expect-Text 'Omitted affixes: 1'
                Expect-Text 'No unambiguous numeric affixes were found.'
                if (Find-Name 'Search with reviewed affixes') { throw 'Unknown modifier could be submitted' }
                $recognized = ConvertFrom-Json '"{ \u524d\u7f00\u5c5e\u6027 \u2014 \u9b54\u529b }\n+176(165-179) \u9b54\u529b\u4e0a\u9650"'
                $implicit = ConvertFrom-Json '"{ \u57fa\u5e95\u5c5e\u6027 }\n+17 \u9b54\u529b\u4e0a\u9650"'
                Enter-Text 'Equipment text' (@($localizedPrefix, $implicit, $recognized, $unknown) -join [char]10)
                Press 'Review price affixes'
                Expect-Text 'Omitted affixes: 2'
                Expect-Text ((ConvertFrom-Json '"+176(165-179) \u9b54\u529b\u4e0a\u9650"') + ' ' + [char]0x00B7 + ' ' + [char]0x2265 + ' 176')
                if (Test-Path (Join-Path $tmp 'restart-cn-affix-search.ok')) { throw 'Review sent Search before confirmation' }
                New-Item -ItemType File -Path (Join-Path $tmp 'restart-cn-localized-affixes.enabled') | Out-Null
                Press 'Search with reviewed affixes'
                Expect-Text 'Verified prices for matching base and rarity.'
                Expect-MarketRequest 'cn-affix-search'
                Expect-MarketRequest 'cn-affix-fetch'
                Expect-Text 'Affix filters: 1'
                Expect-Text '31 chaos'
                Expect-Text '32 chaos'
                foreach ($invalid in 401..405) {
                    if (Find-Name "$invalid chaos") { throw 'Invalid Fetch result reached the localized quote' }
                }
            }
        }
        if ($MarketTestPhase -eq 'equipment-export') {
            $app = Start-Preview 'equipment-backup-export.log'
            $window = Find-Window $app
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'equipment.spoe-backup')
            Expect-Text 'Backup saved.'
            if ([PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Equipment backup created a WebView' }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Export preview did not close' }
            & node --import tsx native/nsh-preview/smoke-fixtures.ts equipment-backup-verify $tmp
            if ($LASTEXITCODE) { throw 'Equipment backup contract verification failed' }
            return
        }
        if ($MarketTestPhase -in ('equipment-restore', 'favorites-tags', 'favorites-tags-backup')) {
            $field = 'Favorite tags, one per line'
            function Expect-FavoriteTags($Expected) {
                Expect-Text $field
                $actual = (Find-Name $field).GetCurrentPattern($valuePattern).Current.Value -replace '\r\n?', "`n"
                if ($actual -cne $Expected) { throw 'Unexpected tags in the favorite editor' }
            }
        }
        if ($MarketTestPhase -in ('equipment-restore', 'favorites-note', 'favorites-note-backup')) {
            function Expect-MarketNote($Expected) {
                Expect-Text 'Favorite note'
                $actual = (Find-Name 'Favorite note').GetCurrentPattern($valuePattern).Current.Value -replace '\r\n?', "`n"
                if ($actual -cne $Expected) { throw 'The favorite note editor did not show the expected multiline text' }
            }
        }
        if ($MarketTestPhase -eq 'equipment-restore') {
            function Select-EquipmentBackup([string]$file) {
                Press ('Restore backup' + [char]0x2026)
                Dialog-Path (Join-Path $tmp $file)
            }
            function Expect-ImportedFavoriteTags($Item, $Expected) {
                Press ('Edit favorite tags: ' + $Item)
                Expect-FavoriteTags $Expected
                Press 'Cancel tag editing'
                Expect-Text ('Edit favorite tags: ' + $Item)
            }
            function Expect-ImportedFavoriteNote($Item, $Expected) {
                Press ('Edit favorite note: ' + $Item)
                Expect-MarketNote $Expected
                Press 'Cancel note editing'
                Expect-Text ('Edit favorite note: ' + $Item)
            }
            function Expect-PausedTarget([string]$league) {
                Press 'Live monitoring'
                Expect-Text 'Live target paused'
                Expect-Text $league
                $start = Find-Name 'Start Live'
                $stop = Find-Name 'Stop Live'
                if (!$start -or !$start.Current.IsEnabled -or !$stop -or $stop.Current.IsEnabled) {
                    throw 'Restored Live target is not paused or cannot be started manually'
                }
            }
            $recovery = Join-Path $tmp 'equipment-recovery'
            $profile = Join-Path $recovery 'SuperPoE2 NSH Preview/build-library.v1.json'
            $conflict = Get-ChildItem (Join-Path $recovery "SuperPoE2 NSH Preview/equipment-library-smoke-$MarketTestPort/cn") -Filter 'listing-*.json' | Select-Object -First 1
            $conflictHash = Equipment-FileHash $conflict.FullName
            $legacyTarget = Join-Path $recovery "SuperPoE2 NSH Preview/market-search-smoke-$MarketTestPort/live-targets/cn.json"
            $legacyTargetHash = Equipment-FileHash $legacyTarget
            $app = Start-Preview 'equipment-backup-restore.log' $recovery
            $window = Find-Window $app
            Press 'English'
            Select-EquipmentBackup 'equipment.spoe-backup'
            Press 'Confirm backup restore'
            Expect-Text 'Restored 0 builds; kept 0 existing. Equipment: restored 2; kept 1. Market searches: restored 2; kept 0; skipped 0. Live targets: restored 1 paused; kept 1.'
            $hash = Equipment-FileHash $profile
            Select-EquipmentBackup 'equipment-corrupt.spoe-backup'
            Expect-Text 'Backup rejected. Existing data was not changed.'
            if ((Equipment-FileHash $profile) -ne $hash) { throw 'Corrupt backup modified the profile' }
            Select-EquipmentBackup 'equipment-invalid.spoe-backup'
            Press 'Confirm backup restore'
            Expect-Text 'Backup rejected. Existing data was not changed.'
            if ((Equipment-FileHash $profile) -ne $hash -or (Equipment-FileHash $conflict.FullName) -ne $conflictHash) {
                throw 'Restore altered the local conflict or committed part of an invalid batch'
            }
            Select-EquipmentBackup 'live-corrupt.spoe-backup'
            Expect-Text 'Backup rejected. Existing data was not changed.'
            if ((Equipment-FileHash $profile) -ne $hash) { throw 'Corrupt Live backup modified the profile' }
            Select-EquipmentBackup 'live-invalid.spoe-backup'
            Press 'Confirm backup restore'
            Expect-Text 'Backup rejected. Existing data was not changed.'
            if ((Equipment-FileHash $profile) -ne $hash -or (Equipment-FileHash $legacyTarget) -ne $legacyTargetHash) {
                throw 'Live restore modified a local target or committed part of an invalid batch'
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Restore preview did not close' }

            $app = Start-Preview 'equipment-backup-cold.log' $recovery
            $window = Find-Window $app
            Press 'Official marketplace'
            Expect-MarketRequest 'global'
            Press 'Equipment library'
            Expect-Text 'Verified global item'
            Expect-Text 'PoB item'
            Press 'Price check this item'
            Expect-Text 'Equipment library item loaded into price check.'
            $league = (Find-Name 'League ID').GetCurrentPattern($valuePattern).Current.Value
            $itemText = (Find-Name 'Equipment text').GetCurrentPattern($valuePattern).Current.Value
            if ($league -ne ('Fixture + ' + [char]0x8D5B + [char]0x5B63) -or $itemText -notmatch '20 to maximum Mana') {
                throw 'Restored normalized item did not retain its league and canonical PoB text'
            }
            Expect-PausedTarget ('Fixture + ' + [char]0x8D5B + [char]0x5B63)
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Press 'Equipment library'
            Expect-Text 'Legacy verified item'
            Expect-Text 'Awaiting PoB conversion'
            Press 'Archive favorite: Legacy verified item'
            Expect-Text 'No unarchived favorites in this folder.'
            Press 'Open favorite folder: Local China rings'
            Expect-Text 'Local China item'
            Expect-Text '91 exalted'
            Press 'Edit favorite tags: Local China item'
            Enter-Text $field 'Local market tag'
            Press 'Save favorite tags'
            Expect-Text 'Edit favorite tags: Local China item'
            Press 'Edit favorite note: Local China item'
            Enter-Text 'Favorite note' 'Local market note.'
            Press 'Save favorite note'
            Expect-Text 'Edit favorite note: Local China item'
            if ((Find-Name 'Never committed item') -or (Find-Name 'Verified cn item')) { throw 'Invalid or conflicting imported record reached the library' }
            Expect-PausedTarget 'Local China Live target'
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'live-recovered.spoe-backup')
            Expect-Text 'Backup saved.'
            & node --import tsx native/nsh-preview/smoke-fixtures.ts live-backup-recovered $tmp
            if ($LASTEXITCODE) { throw 'Cold Live conditions did not round trip' }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Cold review did not close' }
            $app = Start-Preview 'electron-equipment-import.log' $recovery
            $window = Find-Window $app
            Select-EquipmentBackup 'electron-equipment.spoe-backup'
            Press 'Confirm backup restore'
            Expect-Text 'Restored 0 builds; kept 0 existing. Equipment: restored 5; kept 2. Market folders: restored 5; kept 1. Skipped 3 unsupported equipment entries. Some equipment organization or source details were not imported.'
            $afterImport = Equipment-FileHash $profile
            $afterImportTime = [IO.File]::GetLastWriteTimeUtc($profile)
            Select-EquipmentBackup 'electron-equipment.spoe-backup'
            Press 'Confirm backup restore'
            Expect-Text 'Restored 0 builds; kept 0 existing. Equipment: restored 0; kept 7. Market folders: restored 0; kept 6. Skipped 3 unsupported equipment entries. Some equipment organization or source details were not imported.'
            if ((Equipment-FileHash $profile) -ne $afterImport -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $afterImportTime -or (Equipment-FileHash $conflict.FullName) -ne $conflictHash) {
                throw 'Repeated Electron equipment restore altered existing data'
            }
            $state = Get-Content -LiteralPath $profile -Raw -Encoding UTF8
            if ($state -match 'fixture-secret|electron-foreign-listing|electron-tampered-listing') {
                throw 'Unsupported metadata or entries reached the profile'
            }
            $imported = @((ConvertFrom-Json $state).marketFavorites | Where-Object { $_.listingId -eq 'electron-shared-id' })
            if ($imported.Count -ne 2 -or ($imported | Where-Object { $_.sourceUrl -match '[?#]' -or $_.resolution -ne 'normalized' })) {
                throw 'Wrong canonical item or URL in Electron import'
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Electron import preview did not close' }
            $app = Start-Preview 'electron-equipment-cold.log' $recovery
            $window = Find-Window $app
            $importedTags = 'Imported market tag', 'Mana, budget' -join [char]10
            $importedNote = 'Imported Electron note.', '  Keep the mana roll.' -join [char]10
            Press 'Official marketplace'
            Press 'Equipment library'
            Expect-Text '43 exalted'
            Expect-ImportedFavoriteTags 'Fallback Electron ring' ''
            Expect-ImportedFavoriteNote 'Fallback Electron ring' ''
            if (Find-Name 'Archived Electron ring') { throw 'The archived favorite appeared at the Global root' }
            Press 'Open favorite folder: Electron empty folder'
            Expect-Text 'Electron empty folder'
            if (Find-Name 'Imported Electron ring') { throw 'The imported empty folder contains a favorite' }
            Press 'Up one folder'
            Press 'Open favorite folder: Electron collection'
            Press 'Open favorite folder: Electron rings'
            Expect-Text 'Electron collection / Electron rings'
            Expect-Text 'Imported Electron ring'
            Expect-Text '42 exalted'
            Expect-ImportedFavoriteTags 'Imported Electron ring' $importedTags
            Expect-ImportedFavoriteNote 'Imported Electron ring' $importedNote
            if ((Find-Name '41 exalted') -or (Find-Name '43 exalted') -or (Find-Name 'Archived Electron ring')) {
                throw 'The default Global folder showed an archived or unrelated favorite'
            }
            Press 'Show archived favorites'
            Expect-Text 'Archived Electron ring'
            Expect-Text '51 exalted'
            Expect-Text 'Unarchive favorite: Archived Electron ring'
            Expect-ImportedFavoriteTags 'Archived Electron ring' 'Archived source tag'
            Expect-ImportedFavoriteNote 'Archived Electron ring' 'Archived Electron note.'
            Press 'Hide archived favorites'
            Expect-Text 'Show archived favorites'
            if (Find-Name 'Archived Electron ring') { throw 'Hiding archived favorites did not hide the imported row' }
            Press 'China realm'
            Press 'Equipment library'
            Press 'Open favorite folder: Local China parent'
            Press 'Open favorite folder: Local China collection'
            Press 'Open favorite folder: Electron rings'
            Expect-Text 'Local China parent / Local China collection / Electron rings'
            Expect-Text 'Imported Electron ring'
            Expect-Text '41 exalted'
            Expect-Text 'Active China counterpart'
            Expect-Text '44 exalted'
            Expect-Text 'Archive favorite: Active China counterpart'
            Expect-ImportedFavoriteTags 'Imported Electron ring' $importedTags
            Expect-ImportedFavoriteTags 'Active China counterpart' ''
            Expect-ImportedFavoriteNote 'Imported Electron ring' $importedNote
            Expect-ImportedFavoriteNote 'Active China counterpart' ''
            if ((Find-Name '42 exalted') -or (Find-Name '51 exalted') -or (Find-Name '91 exalted')) {
                throw 'The China folder contains an unrelated favorite'
            }
            Press 'Up one folder'
            Expect-Text 'Local China parent / Local China collection'
            Press 'Up one folder'
            Expect-Text 'Local China parent'
            Press 'Up one folder'
            Expect-Text 'No unarchived favorites in this folder.'
            if (Find-Name 'Legacy verified item') { throw 'An unarchived backup reference changed the local archived favorite' }
            Press 'Show archived favorites'
            Expect-Text 'Legacy verified item'
            Expect-Text 'Unarchive favorite: Legacy verified item'
            Expect-ImportedFavoriteTags 'Legacy verified item' ''
            Expect-ImportedFavoriteNote 'Legacy verified item' ''
            Press 'Hide archived favorites'
            Press 'Open favorite folder: Local China rings'
            Expect-Text 'Local China item'
            Expect-Text '91 exalted'
            Expect-Text 'Archive favorite: Local China item'
            Expect-ImportedFavoriteTags 'Local China item' 'Local market tag'
            Expect-ImportedFavoriteNote 'Local China item' 'Local market note.'
            if ((Find-Name '41 exalted') -or (Find-Name '42 exalted')) { throw 'The local favorite did not retain its separate folder' }
            if ((Equipment-FileHash $profile) -ne $afterImport -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $afterImportTime) {
                throw 'Cold browsing modified the restored profile'
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Imported equipment cold preview did not close' }
            @{ runtime = 'Windows native UI'; schema = 'Electron equipment v3'; imported = @($imported | ForEach-Object {
                    @{ realm = $_.realm; listingId = $_.listingId; sourceUrl = $_.sourceUrl; resolution = $_.resolution; price = $_.snapshot.price }
                }); skippedEntries = 3; localConflictKept = $true; localFolderAndMembershipKept = $true;
                archivedFavoriteHiddenByDefaultAndShownInOriginalFolder = $true; sameListingInOtherRealmStillUnarchived = $true;
                localArchivedAndUnarchivedConflictsKept = $true;
                coldImportedTagsInOriginalFolders = $true; sameIdChinaCounterpartStayedUntagged = $true;
                localTagAndUntaggedConflictsKept = $true; invalidTagsOmittedWithoutDroppingFavorite = $true;
                coldImportedNotesInOriginalFolders = $true; sameIdChinaCounterpartStayedWithoutNote = $true;
                localNoteAndEmptyConflictsKept = $true; invalidNoteOmittedWithoutDroppingFavorite = $true;
                repeatedRestoreUnchanged = $true; coldRealmIsolation = $true; coldFoldersAndMembershipsVerified = $true } |
                ConvertTo-Json -Depth 7 | Set-Content -LiteralPath (Join-Path $tmp 'electron-equipment-import-verification.json') -Encoding UTF8
            Write-Output 'PASS Windows Electron v3 equipment import: both realm trees and memberships cold-restored, local folder and favorite kept, repeated import unchanged, invalid folder membership returned to root.'
            Write-Output 'PASS Windows Electron v3 archived favorites: cold default hidden, revealed in original folder, same-ID China favorite visible, both local archive conflicts preserved.'
            Write-Output 'PASS Windows Electron v3 market tags: cold tags in original folders, same-ID China counterpart untagged, local tagged/untagged conflicts kept, invalid tags omitted.'
            Write-Output 'PASS Windows Electron v3 market notes: cold notes in original folders, same-ID realm isolation, local and empty notes kept, overlong note omitted.'
            Write-Output 'PASS Windows equipment restore: both realms visible after cold restart, normalized item opens price draft, local conflict retained, invalid backups made no writes.'
            Write-Output 'PASS Windows Live backup: one target restored paused, same-realm legacy conflict retained, both paused after cold restart, bad hash and credential field rejected without writes or reconnect.'
            return
        }
        if ($MarketTestPhase -in ('favorites-archive-backup', 'favorites-tags-backup', 'favorites-note-backup', 'electron-search-restore', 'nsh-search-backup')) {
            function Restore-MarketFavoriteBackup($File, $Result) {
                Press ('Restore backup' + [char]0x2026)
                Dialog-Path (Join-Path $tmp $File)
                Press 'Confirm backup restore'
                Expect-Text $Result
            }
        }
        if ($MarketTestPhase -in ('electron-search-restore', 'nsh-search-backup')) {
            $electron = $MarketTestPhase -eq 'electron-search-restore'
            if ($electron) {
                & node --import tsx native/nsh-preview/smoke-fixtures.ts market-electron-search-fixture $tmp
                $prefix = 'electron-search'
                $backupFile = 'electron-searches.spoe-backup'
                $skipCount = 5
            } else {
                & node --import tsx native/nsh-preview/smoke-fixtures.ts market-search-backup-fixtures $tmp
                $prefix = 'nsh-search'
                $backupFile = 'market-searches.spoe-backup'
                $skipCount = 0
            }
            if ($LASTEXITCODE) { throw 'Could not prepare the search backup fixtures' }
            $modeFile = Join-Path $tmp 'search-replay-mode.txt'
            $unchanged = "Restored 0 builds; kept 0 existing. Market searches: restored 0; kept 2; skipped $skipCount."
            foreach ($mode in @('fresh', 'conflict')) {
                Set-Content -LiteralPath $modeFile -Value '' -Encoding ASCII
                $recovery = Join-Path $tmp ("$prefix-$mode")
                $profile = Join-Path $recovery 'SuperPoE2 NSH Preview/build-library.v1.json'
                if (Test-Path -LiteralPath $profile) { throw 'The search recovery profile already exists' }
                $app = Start-Preview ("$prefix-restore-$mode.log") $recovery
                $window = Find-Window $app
                Press 'English'
                $expected = if ($mode -eq 'fresh') { "Restored 0 builds; kept 0 existing. Market searches: restored 2; kept 0; skipped $skipCount." }
                    else { "Restored 0 builds; kept 0 existing. Market searches: restored 1; kept 1; skipped $skipCount." }
                Restore-MarketFavoriteBackup $backupFile $expected
                $hash = Equipment-FileHash $profile
                $time = [IO.File]::GetLastWriteTimeUtc($profile)
                Restore-MarketFavoriteBackup $backupFile $unchanged
                if (!$electron -and $mode -eq 'fresh') {
                    Restore-MarketFavoriteBackup 'market-searches-legacy.spoe-backup' 'Restored 0 builds; kept 0 existing.'
                    foreach ($name in @('wrong-realm', 'credential-field', 'wrong-version')) {
                        Restore-MarketFavoriteBackup ("market-searches-$name.spoe-backup") 'Backup rejected. Existing data was not changed.'
                    }
                }
                if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                    throw 'Repeating, rejecting or importing an older search backup rewrote the profile'
                }
                [void]$app.CloseMainWindow()
                if (!$app.WaitForExit(10000)) { throw 'Search recovery preview did not close' }

                $app = Start-Preview ("$prefix-cold-$mode.log") $recovery
                $window = Find-Window $app
                Press 'Official marketplace'
                foreach ($choice in @(@('global', 'Global realm'), @('cn', 'China realm'))) {
                    $realm, $label = $choice
                    Press $label
                    Expect-Text "Search fixture ready: $realm"
                    Set-Content -LiteralPath $modeFile -Value $mode -Encoding ASCII
                    Press 'Restore saved search'
                    Expect-MarketRequest "$mode-$realm-search"
                    Expect-MarketRequest "$mode-$realm-result-page"
                    Expect-Text 'Search restored with no matching listings.'
                    Set-Content -LiteralPath $modeFile -Value '' -Encoding ASCII
                }
                if (($electron -and $mode -eq 'conflict') -or (!$electron -and $mode -eq 'fresh')) {
                    $exportName = if ($electron) { 'market-searches.spoe-backup' } else { 'market-searches-recovered.spoe-backup' }
                    Press 'Build workspace'
                    Press ('Export backup' + [char]0x2026)
                    Dialog-Path (Join-Path $tmp $exportName)
                    Expect-Text 'Backup saved.'
                }
                if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                    throw 'Cold search replay rewrote the imported snapshot'
                }
                [void]$app.CloseMainWindow()
                if (!$app.WaitForExit(10000)) { throw 'Cold search recovery preview did not close' }
            }
            if ($electron) {
                Write-Output 'PASS Windows Electron v3 saved search: both realms cold-replayed the expected sanitized bodies; same-key local snapshot won; import and repeat sent no Search.'
            } else {
                & node --import tsx native/nsh-preview/smoke-fixtures.ts market-search-backup-verify $tmp
                if ($LASTEXITCODE) { throw 'The cold marketplace search backup did not match the original' }
                Write-Output 'PASS Windows NSH saved search backup: both realms cold-replayed, same-key local snapshot won, legacy and invalid backups did not replace conditions.'
            }
            return
        }
        if ($MarketTestPhase -in ('favorites-tags', 'favorites-tags-backup')) {
            $expectedTags = 'Mana, budget', 'Spark' -join [char]10
            function Open-ChinaTags {
                Press 'China realm'
                Expect-MarketRequest 'cn'
                Press 'Equipment library'
                Press 'Open favorite folder: China transfer'
                Press 'Open favorite folder: China deep rings'
                Expect-Text 'China transfer / China deep rings'
                Press 'Edit favorite tags: Verified cn item'
                Expect-Text 'Editing tags: Verified cn item'
            }
            function Assert-FavoriteTagProfile($Hash, $Time) {
                if ((Equipment-FileHash $profile) -ne $Hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $Time) {
                    throw 'The favorite tag operation unexpectedly wrote to the profile'
                }
            }
        }
        if ($MarketTestPhase -in ('favorites-note', 'favorites-note-backup')) {
            $globalNote = 'Keep this Global ring.'
            $chinaNote = 'Use for Spark.', '  Keep the mana roll.' -join [char]10
            function Open-MarketNote($Realm) {
                if ($Realm -eq 'cn') {
                    Press 'China realm'
                    Expect-MarketRequest 'cn'
                    Press 'Equipment library'
                    Press 'Open favorite folder: China transfer'
                    Press 'Open favorite folder: China deep rings'
                    Expect-Text 'China transfer / China deep rings'
                } else {
                    Press 'Global realm'
                    Expect-MarketRequest 'global'
                    Press 'Equipment library'
                    Press 'Open favorite folder: Renamed Global collection'
                    Press 'Open favorite folder: Global rings'
                    Expect-Text 'Renamed Global collection / Global rings'
                }
                Press ('Edit favorite note: Verified ' + $Realm + ' item')
                Expect-Text ('Editing note: Verified ' + $Realm + ' item')
            }
            function Assert-MarketNoteProfile($Hash, $Time) {
                if ((Equipment-FileHash $profile) -ne $Hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $Time) {
                    throw 'The favorite note operation unexpectedly wrote to the profile'
                }
            }
        }
        if ($MarketTestPhase -eq 'favorites-note-backup') {
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-notes-backup-fixtures $tmp
            if ($LASTEXITCODE) { throw 'Could not verify the v11 export and prepare invalid fixtures' }
            $recovery = Join-Path $tmp 'market-notes-recovery'
            $profile = Join-Path $recovery 'SuperPoE2 NSH Preview/build-library.v1.json'
            if (Test-Path -LiteralPath $recovery) { throw 'Notes recovery profile is not empty' }
            $app = Start-Preview 'market-notes-backup-restore.log' $recovery
            $window = Find-Window $app
            Press 'English'
            Restore-MarketFavoriteBackup 'market-notes.spoe-backup' 'Restored 0 builds; kept 0 existing. Equipment: restored 3; kept 0. Market folders: restored 7; kept 0. Market searches: restored 2; kept 0; skipped 0. Live targets: restored 2 paused; kept 0.'
            $hash = Equipment-FileHash $profile
            $time = [IO.File]::GetLastWriteTimeUtc($profile)
            foreach ($name in @('wrong-realm', 'noncanonical', 'wrong-version')) {
                Restore-MarketFavoriteBackup ('market-notes-' + $name + '.spoe-backup') 'Backup rejected. Existing data was not changed.'
                Assert-MarketNoteProfile $hash $time
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Notes recovery preview did not close' }

            $app = Start-Preview 'market-notes-backup-cold.log' $recovery
            $window = Find-Window $app
            Press 'Official marketplace'
            Open-MarketNote 'global'
            Expect-MarketNote $globalNote
            Press 'Cancel note editing'
            Open-MarketNote 'cn'
            Expect-MarketNote $chinaNote
            Press 'Cancel note editing'
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-notes-recovered.spoe-backup')
            Expect-Text 'Backup saved.'
            Assert-MarketNoteProfile $hash $time
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-notes-backup-verify $tmp
            if ($LASTEXITCODE) { throw 'The cold note backup did not match the original' }

            Press 'Official marketplace'
            Open-MarketNote 'cn'
            Enter-Text 'Favorite note' 'Local China note.'
            Press 'Save favorite note'
            Expect-Text 'Edit favorite note: Verified cn item'
            Open-MarketNote 'global'
            Expect-MarketNote $globalNote
            Enter-Text 'Favorite note' ''
            Press 'Save favorite note'
            Expect-Text 'Edit favorite note: Verified global item'
            $editedHash = Equipment-FileHash $profile
            $editedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            if ($editedHash -eq $hash) { throw 'The local conflict was not staged' }
            Press 'Build workspace'
            $unchanged = 'Restored 0 builds; kept 0 existing. Equipment: restored 0; kept 3. Market folders: restored 0; kept 7. Market searches: restored 0; kept 2; skipped 0. Live targets: restored 0 paused; kept 2.'
            Restore-MarketFavoriteBackup 'market-notes.spoe-backup' $unchanged
            Restore-MarketFavoriteBackup 'market-tags.spoe-backup' $unchanged
            Assert-MarketNoteProfile $editedHash $editedTime
            Press 'Official marketplace'
            Open-MarketNote 'global'
            Expect-MarketNote ''
            Press 'Cancel note editing'
            Open-MarketNote 'cn'
            Expect-MarketNote 'Local China note.'
            Press 'Cancel note editing'
            Assert-MarketNoteProfile $editedHash $editedTime
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Cold notes recovery preview did not close' }
            @{ runtime = 'Windows native UI'; service = 'loopback marketplace fixture'; equipmentSchema = 11; emptyProfileRestore = $true;
                restoredFolders = 7; restoredFavorites = 3; listingId = 'favorite-shared-id';
                coldRealmNotesInOriginalFolders = $true; sameIdNotesIndependent = $true; localEditedAndClearedNotesPreserved = $true;
                repeatV11AndLegacyV10DidNotWrite = $true; invalidNoteBackupsRejectedWithoutWrites = $true; reexportMatches = $true } |
                ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'market-favorite-note-backup-verification.json') -Encoding UTF8
            Write-Output 'PASS Windows market notes backup: fresh v11 restore and cold re-export, both original folders and distinct notes, v11/v10 conflicts keep local edited and cleared notes.'
            return
        }
        if ($MarketTestPhase -eq 'favorites-tags-backup') {
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-tags-backup-fixtures $tmp
            if ($LASTEXITCODE) { throw 'Could not verify the v10 export and prepare invalid fixtures' }
            $recovery = Join-Path $tmp 'market-tags-recovery'
            $profile = Join-Path $recovery 'SuperPoE2 NSH Preview/build-library.v1.json'
            if (Test-Path -LiteralPath $recovery) { throw 'Tags recovery profile is not empty' }
            $app = Start-Preview 'market-tags-backup-restore.log' $recovery
            $window = Find-Window $app
            Press 'English'
            Restore-MarketFavoriteBackup 'market-tags.spoe-backup' 'Restored 0 builds; kept 0 existing. Equipment: restored 3; kept 0. Market folders: restored 7; kept 0. Market searches: restored 2; kept 0; skipped 0. Live targets: restored 2 paused; kept 0.'
            $hash = Equipment-FileHash $profile
            $time = [IO.File]::GetLastWriteTimeUtc($profile)
            foreach ($name in @('wrong-realm', 'noncanonical', 'wrong-version')) {
                Restore-MarketFavoriteBackup ('market-tags-' + $name + '.spoe-backup') 'Backup rejected. Existing data was not changed.'
                Assert-FavoriteTagProfile $hash $time
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Tags recovery preview did not close' }

            $app = Start-Preview 'market-tags-backup-cold.log' $recovery
            $window = Find-Window $app
            Press 'Official marketplace'
            Press 'Equipment library'
            Press 'Open favorite folder: Renamed Global collection'
            Press 'Open favorite folder: Global rings'
            Expect-Text 'Renamed Global collection / Global rings'
            Press 'Edit favorite tags: Verified global item'
            Expect-FavoriteTags ''
            Press 'Cancel tag editing'
            Open-ChinaTags
            Expect-FavoriteTags $expectedTags
            Press 'Cancel tag editing'
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-tags-recovered.spoe-backup')
            Expect-Text 'Backup saved.'
            Assert-FavoriteTagProfile $hash $time
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-tags-backup-verify $tmp
            if ($LASTEXITCODE) { throw 'The cold tag backup did not match the original' }

            Press 'Official marketplace'
            Open-ChinaTags
            Enter-Text $field 'Local tag'
            Press 'Save favorite tags'
            Expect-Text 'Edit favorite tags: Verified cn item'
            $editedHash = Equipment-FileHash $profile
            $editedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            if ($editedHash -eq $hash) { throw 'The local conflict was not staged' }
            Press 'Build workspace'
            $unchanged = 'Restored 0 builds; kept 0 existing. Equipment: restored 0; kept 3. Market folders: restored 0; kept 7. Market searches: restored 0; kept 2; skipped 0. Live targets: restored 0 paused; kept 2.'
            Restore-MarketFavoriteBackup 'market-tags.spoe-backup' $unchanged
            Restore-MarketFavoriteBackup 'market-archive.spoe-backup' $unchanged
            Assert-FavoriteTagProfile $editedHash $editedTime
            Press 'Official marketplace'
            Open-ChinaTags
            Expect-FavoriteTags 'Local tag'
            Press 'Cancel tag editing'
            Assert-FavoriteTagProfile $editedHash $editedTime
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Cold tags recovery preview did not close' }
            @{ runtime = 'Windows native UI'; service = 'loopback marketplace fixture'; equipmentSchema = 10; emptyProfileRestore = $true;
                restoredFolders = 7; restoredFavorites = 3; taggedRealm = 'cn'; listingId = 'favorite-shared-id';
                coldTagsInOriginalFolder = $true; sameIdGlobalStillUntagged = $true; localTagsPreserved = $true;
                repeatV10AndLegacyV9DidNotWrite = $true; invalidTagBackupsRejectedWithoutWrites = $true; reexportMatches = $true } |
                ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'market-favorite-tags-backup-verification.json') -Encoding UTF8
            Write-Output 'PASS Windows market tags backup: fresh v10 restore and cold re-export, original folder, same-ID Global untagged, v10/v9 conflicts keep local tags.'
            return
        }
        if ($MarketTestPhase -eq 'favorites-archive-backup') {
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-archive-backup-fixtures $tmp
            if ($LASTEXITCODE) { throw 'Could not verify the v9 export and prepare compatibility fixtures' }
            $recovery = Join-Path $tmp 'market-archive-recovery'
            $profile = Join-Path $recovery 'SuperPoE2 NSH Preview/build-library.v1.json'
            if (Test-Path -LiteralPath $recovery) { throw 'Archive recovery profile is not empty' }
            $app = Start-Preview 'market-archive-backup-restore.log' $recovery
            $window = Find-Window $app
            Press 'English'
            Restore-MarketFavoriteBackup 'market-archive.spoe-backup' 'Restored 0 builds; kept 0 existing. Equipment: restored 3; kept 0. Market folders: restored 7; kept 0. Market searches: restored 2; kept 0; skipped 0. Live targets: restored 2 paused; kept 0.'
            $hash = Equipment-FileHash $profile
            $time = [IO.File]::GetLastWriteTimeUtc($profile)
            $unchanged = 'Restored 0 builds; kept 0 existing. Equipment: restored 0; kept 3. Market folders: restored 0; kept 7. Market searches: restored 0; kept 2; skipped 0. Live targets: restored 0 paused; kept 2.'
            Restore-MarketFavoriteBackup 'market-archive.spoe-backup' $unchanged
            Restore-MarketFavoriteBackup 'market-archive-legacy-v8.spoe-backup' $unchanged
            Restore-MarketFavoriteBackup 'market-archive-invalid.spoe-backup' 'Backup rejected. Existing data was not changed.'
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Repeat, older or invalid backup changed the restored archive profile'
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Archive backup recovery preview did not close' }

            $app = Start-Preview 'market-archive-backup-cold.log' $recovery
            $window = Find-Window $app
            Press 'Official marketplace'
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Press 'Equipment library'
            Press 'Open favorite folder: China transfer'
            Press 'Open favorite folder: China deep rings'
            Expect-Text 'China transfer / China deep rings'
            Expect-Text 'No unarchived favorites in this folder.'
            if (Find-Name 'Verified cn item') { throw 'The recovered archived favorite is visible by default' }
            Press 'Show archived favorites'
            Expect-Text 'Verified cn item'
            Expect-Text 'Archived favorite'
            Expect-Text 'Unarchive favorite: Verified cn item'
            Press 'Open favorite folder: China inner'
            Expect-Text 'China transfer / China deep rings / China inner'
            Expect-Text 'Legacy verified item'
            Expect-Text 'Archive favorite: Legacy verified item'
            Press 'Global realm'
            Expect-MarketRequest 'global'
            Press 'Equipment library'
            Press 'Open favorite folder: Renamed Global collection'
            Press 'Open favorite folder: Global rings'
            Expect-Text 'Renamed Global collection / Global rings'
            Expect-Text 'Verified global item'
            Expect-Text 'Archive favorite: Verified global item'
            if (Find-Name 'Archived favorite') { throw 'The Global favorite was archived by the China flag' }
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-archive-recovered.spoe-backup')
            Expect-Text 'Backup saved.'
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Cold browsing or re-export changed the restored archive profile'
            }
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-archive-backup-verify $tmp
            if ($LASTEXITCODE) { throw 'The cold archive backup did not match the original' }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Cold archive backup preview did not close' }
            @{ runtime = 'Windows native UI'; service = 'loopback marketplace fixture'; equipmentSchema = 9; emptyProfileRestore = $true;
                restoredFolders = 7; restoredFavorites = 3; archivedRealm = 'cn'; listingId = 'favorite-shared-id';
                coldArchivedFavoriteHiddenAndInOriginalFolder = $true; sameIdInGlobalStillUnarchived = $true;
                repeatV9AndLegacyV8DidNotWrite = $true; foreignArchiveRejectedWithoutWrites = $true; reexportMatches = $true } |
                ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'market-favorite-archive-backup-verification.json') -Encoding UTF8
            Write-Output 'PASS Windows market archive backup: fresh v9 restore, cold archive and folder state, unaffected Global counterpart and valid-hash cross-realm rejection.'
            return
        }
        $app = Start-Preview ('market-' + $MarketTestPhase + '.log')
        # Keep an open process handle so Windows PowerShell can read ExitCode after shutdown.
        $null = $app.Handle
        $window = Find-Window $app
        $hwnd = $window.Current.NativeWindowHandle
        Press 'English'
        if ([PreviewSmokeWin32]::HasWebView($hwnd)) { throw 'Cold workspace unexpectedly created a WebView' }
        if ($MarketTestPhase -eq 'seed' -and (Test-Path (Join-Path $tmp "SuperPoE2 NSH Preview/market-smoke-$MarketTestPort"))) {
            throw 'Market profiles were created before opening the market workspace'
        }
        Press 'Official marketplace'
        Expect-MarketRequest 'global'
        if ($MarketTestPhase -eq 'favorites-search') {
            $search = 'Search market favorites by name or base type'
            $noMatches = 'No matching market favorites in this realm.'
            $clear = 'Clear favorite search'
            $globalItem = 'Verified global item'
            $chinaItem = 'Verified cn item'
            $legacyItem = 'Legacy verified item'
            Press 'Equipment library'
            Expect-Text $globalItem
            Enter-Text $search '  AmEtHySt RiNg  '
            Expect-Text $globalItem
            if ((Find-Name $chinaItem) -or (Find-Name $legacyItem)) { throw 'A China favorite matched a Global base search' }
            Enter-Text $search 'legacy'
            Expect-Text $noMatches
            if (Find-Name $globalItem) { throw 'A nonmatching favorite remained visible' }
            Press $clear
            Expect-Text $globalItem
            if ((Find-Name $search).GetCurrentPattern($valuePattern).Current.Value -ne '' -or (Find-Name $noMatches)) {
                throw 'Clearing the Global favorite search did not restore its list'
            }

            Enter-Text $search 'global'
            Expect-Text $globalItem
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Press 'Equipment library'
            Expect-Text $chinaItem
            Expect-Text $legacyItem
            if (Find-Name $globalItem) { throw 'A Global favorite remained visible after switching realms' }
            Enter-Text $search '  LeGaCy  '
            Expect-Text $legacyItem
            [void](Wait-For 'China nonmatching row to hide' { !(Find-Name $chinaItem) })
            Enter-Text $search 'Verified global item'
            Expect-Text $noMatches
            if ((Find-Name $globalItem) -or (Find-Name $legacyItem) -or (Find-Name $chinaItem)) {
                throw 'China favorite search returned a foreign or nonmatching row'
            }
            Enter-Text $search 'Amethyst Ring'
            Expect-Text $chinaItem
            Expect-Text $legacyItem
            if (Find-Name $globalItem) { throw 'A Global favorite matched a China base search' }
            Enter-Text $search 'legacy'
            [void](Wait-For 'China nonmatching row to hide again' { !(Find-Name $chinaItem) })
            Press $clear
            Expect-Text $chinaItem
            Expect-Text $legacyItem
            if ((Find-Name $search).GetCurrentPattern($valuePattern).Current.Value -ne '' -or (Find-Name $globalItem)) {
                throw 'Clearing the China favorite search did not restore just its own list'
            }
            Write-Output 'PASS Windows native favorite search: name and base filtering stayed in the current realm; clearing restored both realm lists.'
        }
        if ($MarketTestPhase -eq 'favorites-folders') {
            function Add-MarketFolder($Name) {
                Press 'New favorite folder'
                Enter-Text 'Favorite folder name' $Name
                Press 'Create favorite folder'
                Expect-Text "Open favorite folder: $Name"
            }
            function Browse-MarketFolders($Parent, $Child, $Foreign, $RootItem) {
                Expect-Text $RootItem
                if (Find-Name "Open favorite folder: $Foreign") { throw 'A directory from the other realm appeared at the root' }
                if (Find-Name "Open favorite folder: $Child") { throw 'A child directory appeared at the root' }
                Press "Open favorite folder: $Parent"
                Press "Open favorite folder: $Child"
                Expect-Text "$Parent / $Child"
                Expect-Text 'This favorite folder is empty.'
                if (Find-Name $RootItem) { throw 'A root favorite appeared in a new empty directory' }
                Press 'Up one folder'
                Expect-Text "Open favorite folder: $Child"
                Press 'Market favorites root'
                Expect-Text "Open favorite folder: $Parent"
                Expect-Text $RootItem
            }
            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            $initialHash = Equipment-FileHash $profile
            $initialTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
            Press 'Equipment library'
            Expect-Text 'Verified global item'
            Press 'New favorite folder'
            Expect-Text 'Create favorite folder'
            if ((Find-Name 'Create favorite folder').Current.IsEnabled) { throw 'Empty folder name was accepted' }
            Enter-Text 'Favorite folder name' 'Cancelled collection'
            Press 'Cancel folder creation'
            Expect-Text 'New favorite folder'
            if ((Find-Name 'Open favorite folder: Cancelled collection') -or
                (Equipment-FileHash $profile) -ne $initialHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $initialTime) {
                throw 'Cancelling folder creation wrote to the profile'
            }
            Add-MarketFolder 'Global collection'
            Press 'Open favorite folder: Global collection'
            Add-MarketFolder 'Global rings'
            Press 'Market favorites root'
            Browse-MarketFolders 'Global collection' 'Global rings' 'China collection' 'Verified global item'
            Press 'Open favorite folder: Global collection'
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Press 'Equipment library'
            Expect-Text 'Verified cn item'
            if (Find-Name 'Open favorite folder: Global collection') { throw 'The Global directory leaked into China' }
            Add-MarketFolder 'China collection'
            Press 'Open favorite folder: China collection'
            Add-MarketFolder 'China rings'
            Press 'Market favorites root'
            Browse-MarketFolders 'China collection' 'China rings' 'Global collection' 'Verified cn item'
            $savedHash = Equipment-FileHash $profile
            $savedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Market folders preview did not close' }

            $app = Start-Preview 'market-favorites-folders-cold.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Press 'Global realm'
            Press 'Equipment library'
            Browse-MarketFolders 'Global collection' 'Global rings' 'China collection' 'Verified global item'
            Press 'China realm'
            Press 'Equipment library'
            Browse-MarketFolders 'China collection' 'China rings' 'Global collection' 'Verified cn item'
            if ((Equipment-FileHash $profile) -ne $savedHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $savedTime) {
                throw 'Cold start or folder browsing changed the profile'
            }
            Write-Output 'PASS Windows native favorite folders: both realms kept their own root and child folders after cold start; root favorites stayed in place.'
        }
        if ($MarketTestPhase -eq 'favorites-move') {
            function Open-GlobalRings {
                Press 'Open favorite folder: Global collection'
                Press 'Open favorite folder: Global rings'
                Expect-Text 'Global collection / Global rings'
            }
            function Expect-ChinaRootFavorites {
                Press 'China realm'
                Expect-MarketRequest 'cn'
                Press 'Equipment library'
                Expect-Text 'Open favorite folder: China collection'
                Expect-Text 'Verified cn item'
                Expect-Text 'Legacy verified item'
                if ((Find-Name 'Verified global item') -or (Find-Name 'Open favorite folder: Global collection')) {
                    throw 'A Global favorite or folder appeared in China'
                }
                Press 'Open favorite folder: China collection'
                Press 'Open favorite folder: China rings'
                Expect-Text 'This favorite folder is empty.'
                if (Find-Name 'Verified cn item') { throw 'The China counterpart moved with the Global favorite' }
            }
            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            $initialHash = Equipment-FileHash $profile
            $initialTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
            Press 'Equipment library'
            $move = 'Move favorite: Verified global item'
            Press $move
            Expect-Text 'Move favorite here'
            if ((Find-Name 'Move favorite here').Current.IsEnabled -or (Find-Name 'Open favorite folder: China collection')) {
                throw 'Move picker accepted the current folder or displayed a foreign folder'
            }
            Open-GlobalRings
            Press 'Cancel favorite move'
            Expect-Text 'Verified global item'
            if ((Equipment-FileHash $profile) -ne $initialHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $initialTime) {
                throw 'Cancelling a favorite move wrote to the profile'
            }
            Press $move
            Open-GlobalRings
            Press 'Move favorite here'
            Expect-Text 'Verified global item'
            Expect-Text '3 exalted'
            Expect-Text 'PoB item'
            Enter-Text 'Search market favorites by name or base type' 'not a fixture name'
            Expect-Text 'No matching favorites in this folder.'
            Press 'Clear favorite search'
            Expect-Text 'Verified global item'
            Press 'Market favorites root'
            Expect-Text 'No market favorites at the root.'
            if (Find-Name 'Verified global item') { throw 'The moved favorite remained in the Global root' }
            Expect-ChinaRootFavorites
            Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'favorite-move-nested-profile.json')
            $nestedTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
            $nestedHash = Equipment-FileHash $profile
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Market preview did not close after the move' }

            $app = Start-Preview 'market-favorites-move-cold-folder.log'
            $window = Find-Window $app
            Press 'Official marketplace'
            Press 'Global realm'
            Press 'Equipment library'
            Expect-Text 'No market favorites at the root.'
            Open-GlobalRings
            Expect-Text 'Verified global item'
            if ((Equipment-FileHash $profile) -ne $nestedHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $nestedTime) {
                throw 'Cold start or browsing altered the saved membership'
            }
            Press $move
            Press 'Market favorites root'
            Press 'Move favorite here'
            Expect-Text 'Verified global item'
            Open-GlobalRings
            Expect-Text 'This favorite folder is empty.'
            if (Find-Name 'Verified global item') { throw 'The favorite remained in its former directory' }
            if ((Equipment-FileHash $profile) -ne $initialHash) { throw 'Returning the favorite to the root did not restore the profile' }
            $restoredTime = (Get-Item -LiteralPath $profile).LastWriteTimeUtc
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Market preview did not close after returning to the root' }

            $app = Start-Preview 'market-favorites-move-cold-root.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Press 'Global realm'
            Press 'Equipment library'
            Expect-Text 'Verified global item'
            Open-GlobalRings
            Expect-Text 'This favorite folder is empty.'
            Expect-ChinaRootFavorites
            if ((Equipment-FileHash $profile) -ne $initialHash -or (Get-Item -LiteralPath $profile).LastWriteTimeUtc -ne $restoredTime) {
                throw 'Cold root browsing rewrote the profile'
            }
            Write-Output 'PASS Windows native favorite move: Global favorite moved into its nested folder and back to root, both cold-restored; China counterparts stayed in place.'
        }
        if ($MarketTestPhase -eq 'favorites-folder-backup') {
            function Move-FixtureFavorite($Label, $Item) {
                Press 'Equipment library'
                Press "Move favorite: $Item"
                Press "Open favorite folder: $Label collection"
                Press "Open favorite folder: $Label rings"
                Press 'Move favorite here'
                Expect-Text $Item
            }
            function Restore-FolderBackup($File, $Result) {
                Press ('Restore backup' + [char]0x2026)
                Dialog-Path (Join-Path $tmp $File)
                Press 'Confirm backup restore'
                Expect-Text $Result
            }
            function Assert-ColdFolder($Label, $Item, $ForeignLabel, $ForeignItem) {
                Press 'Equipment library'
                Expect-Text "Open favorite folder: $Label collection"
                if ((Find-Name $Item) -or (Find-Name "Open favorite folder: $ForeignLabel collection")) {
                    throw 'A nested favorite or foreign directory reached the root'
                }
                Press "Open favorite folder: $Label collection"
                Press "Open favorite folder: $Label rings"
                Expect-Text "$Label collection / $Label rings"
                Expect-Text $Item
                if (Find-Name $ForeignItem) { throw 'The other realm favorite reached the directory' }
            }
            Move-FixtureFavorite 'Global' 'Verified global item'
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Move-FixtureFavorite 'China' 'Verified cn item'
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-folders.spoe-backup')
            Expect-Text 'Backup saved.'
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Folder backup source preview did not close' }
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-folder-backup-fixtures $tmp
            if ($LASTEXITCODE) { throw 'Could not verify the exported folders or prepare invalid references' }

            $recovery = Join-Path $tmp 'market-folders-recovery'
            $profile = Join-Path $recovery 'SuperPoE2 NSH Preview/build-library.v1.json'
            if (Test-Path -LiteralPath $recovery) { throw 'Folder backup target profile is not empty' }
            $app = Start-Preview 'market-folders-restore.log' $recovery
            $window = Find-Window $app
            Press 'English'
            Restore-FolderBackup 'market-folders.spoe-backup' 'Restored 0 builds; kept 0 existing. Equipment: restored 3; kept 0. Market folders: restored 4; kept 0. Market searches: restored 2; kept 0; skipped 0. Live targets: restored 2 paused; kept 0.'
            $hash = Equipment-FileHash $profile
            $time = [IO.File]::GetLastWriteTimeUtc($profile)
            Restore-FolderBackup 'market-folders.spoe-backup' 'Restored 0 builds; kept 0 existing. Equipment: restored 0; kept 3. Market folders: restored 0; kept 4. Market searches: restored 0; kept 2; skipped 0. Live targets: restored 0 paused; kept 2.'
            Restore-FolderBackup 'equipment.spoe-backup' 'Restored 0 builds; kept 0 existing. Equipment: restored 0; kept 3. Market searches: restored 0; kept 2; skipped 0. Live targets: restored 0 paused; kept 2.'
            foreach ($kind in 'foreign-membership', 'foreign-parent') {
                Restore-FolderBackup "market-folders-$kind.spoe-backup" 'Backup rejected. Existing data was not changed.'
            }
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Repeat, legacy or invalid restore changed the profile'
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Folder backup destination preview did not close' }

            $app = Start-Preview 'market-folders-restore-cold.log' $recovery
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Press 'Global realm'
            Assert-ColdFolder 'Global' 'Verified global item' 'China' 'Verified cn item'
            Expect-Text 'PoB item'
            Press 'China realm'
            Assert-ColdFolder 'China' 'Verified cn item' 'Global' 'Verified global item'
            Expect-Text 'Awaiting PoB conversion'
            Press 'Market favorites root'
            Expect-Text 'Legacy verified item'
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-folders-recovered.spoe-backup')
            Expect-Text 'Backup saved.'
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Cold browse or re-export changed the recovered profile'
            }
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-folder-backup-verify $tmp
            if ($LASTEXITCODE) { throw 'Cold folder backup output did not match the original' }
            @{ runtime = 'Windows native UI'; service = 'loopback marketplace fixture'; equipmentSchema = 8; emptyProfileRestore = $true;
                restoredFolders = 4; restoredFavorites = 3; sameListingIdInBothRealms = $true; coldMembershipsVerified = $true;
                rejectedForeignMembership = $true; rejectedForeignParent = $true; retriedV8AndReadV1WithoutWrites = $true;
                invalidRestoreDidNotWrite = $true; reexportMatches = $true } |
                ConvertTo-Json | Set-Content -LiteralPath (Join-Path $tmp 'market-favorite-folder-backup-verification.json') -Encoding UTF8
            Write-Output 'PASS Windows market folder backup: cold recovery preserved both realm trees and assignments; valid-hash foreign parent and membership were rejected.'
        }
        if ($MarketTestPhase -eq 'favorites-folder-rename') {
            function Assert-RenamedGlobalPath {
                Expect-Text 'Open favorite folder: Renamed Global collection'
                if ((Find-Name 'Open favorite folder: Global collection') -or (Find-Name 'Open favorite folder: China collection')) {
                    throw 'The old or foreign directory name reached the Global list'
                }
                Press 'Open favorite folder: Renamed Global collection'
                Expect-Text 'Renamed Global collection'
                Press 'Open favorite folder: Global rings'
                Expect-Text 'Renamed Global collection / Global rings'
                Expect-Text 'Verified global item'
                Expect-Text '3 exalted'
                Expect-Text 'PoB item'
            }
            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            $before = Equipment-FileHash $profile
            $beforeTime = [IO.File]::GetLastWriteTimeUtc($profile)
            Press 'Equipment library'
            Expect-Text 'Open favorite folder: Global collection'
            if (Find-Name 'Rename favorite folder') { throw 'Rename is available at the fixed root' }
            Press 'Open favorite folder: Global collection'
            Press 'Rename favorite folder'
            Expect-Text 'Save favorite folder name'
            $nameField = Find-Name 'Favorite folder name'
            if ($nameField.GetCurrentPattern($valuePattern).Current.Value -ne 'Global collection' -or
                (Find-Name 'Save favorite folder name').Current.IsEnabled) {
                throw 'Rename did not load the existing name or allowed saving the unchanged name'
            }
            Enter-Text 'Favorite folder name' 'Discard this rename'
            Press 'Cancel folder rename'
            Expect-Text 'Global collection'
            if ((Equipment-FileHash $profile) -ne $before -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $beforeTime) {
                throw 'Cancelling a directory rename rewrote the profile'
            }

            Press 'Rename favorite folder'
            Enter-Text 'Favorite folder name' '  Renamed Global collection  '
            Press 'Save favorite folder name'
            Expect-Text 'Renamed Global collection'
            Press 'Market favorites root'
            Assert-RenamedGlobalPath
            $saved = Equipment-FileHash $profile
            $savedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            if ($saved -eq $before) { throw 'Renaming did not save the profile' }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Favorite folder rename preview did not close' }

            $app = Start-Preview 'market-favorites-folder-rename-cold.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Press 'Global realm'
            Press 'Equipment library'
            Assert-RenamedGlobalPath
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Press 'Equipment library'
            Expect-Text 'Legacy verified item'
            if (Find-Name 'Open favorite folder: Renamed Global collection') { throw 'The renamed directory appeared in China' }
            Press 'Open favorite folder: China collection'
            Press 'Open favorite folder: China rings'
            Expect-Text 'China collection / China rings'
            Expect-Text 'Verified cn item'
            if (Find-Name 'Verified global item') { throw 'The Global favorite appeared in China' }
            if ((Equipment-FileHash $profile) -ne $saved -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $savedTime) {
                throw 'Cold browsing rewrote the renamed directory or membership'
            }
            Write-Output 'PASS Windows native favorite folder rename: warm and cold paths match, child favorite stayed in place and China was untouched.'
        }
        if ($MarketTestPhase -eq 'favorites-folder-delete') {
            function Assert-PromotedChinaRoot {
                Expect-Text 'Open favorite folder: China deep rings'
                Expect-Text 'Legacy verified item'
                if ((Find-Name 'Open favorite folder: China collection') -or (Find-Name 'Open favorite folder: China rings') -or
                    (Find-Name 'Verified cn item') -or (Find-Name 'Delete favorite folder')) {
                    throw 'The China root contains a deleted folder, a nested item or a delete action'
                }
                Press 'Open favorite folder: China deep rings'
                Expect-Text 'Verified cn item'
                Expect-Text 'Awaiting PoB conversion'
                if (Find-Name 'Legacy verified item') { throw 'The direct favorite was not promoted to the root' }
            }
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Press 'Equipment library'
            Press 'Open favorite folder: China collection'
            Press 'Open favorite folder: China rings'
            Press 'New favorite folder'
            Enter-Text 'Favorite folder name' 'China deep rings'
            Press 'Create favorite folder'
            Press 'Move favorite: Verified cn item'
            Press 'Open favorite folder: China deep rings'
            Press 'Move favorite here'
            Expect-Text 'Verified cn item'
            Press 'Market favorites root'
            Press 'Move favorite: Legacy verified item'
            Press 'Open favorite folder: China collection'
            Press 'Open favorite folder: China rings'
            Press 'Move favorite here'
            Expect-Text 'Legacy verified item'
            Expect-Text 'Open favorite folder: China deep rings'

            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'favorite-folder-delete-before.json')
            $hash = Equipment-FileHash $profile
            $time = [IO.File]::GetLastWriteTimeUtc($profile)
            Press 'Delete favorite folder'
            Expect-Text 'Delete favorite folder: China rings'
            Expect-Text 'Direct subfolders and favorites will move up one level.'
            Press 'Cancel favorite folder deletion'
            Expect-Text 'China collection / China rings'
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Cancelling folder deletion rewrote the profile'
            }
            Press 'Delete favorite folder'
            Press 'Confirm favorite folder deletion'
            Expect-Text 'China collection'
            Expect-Text 'Legacy verified item'
            if (Find-Name 'Open favorite folder: China rings') { throw 'The deleted nested directory remained visible' }
            Press 'Open favorite folder: China deep rings'
            Expect-Text 'China collection / China deep rings'
            Expect-Text 'Verified cn item'
            if (Find-Name 'Legacy verified item') { throw 'The direct favorite was not promoted to the parent' }
            Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'favorite-folder-delete-nested.json')

            Press 'Up one folder'
            Press 'Delete favorite folder'
            Expect-Text 'Delete favorite folder: China collection'
            Press 'Confirm favorite folder deletion'
            Assert-PromotedChinaRoot
            $saved = Equipment-FileHash $profile
            $savedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Favorite folder delete preview did not close' }

            $app = Start-Preview 'market-favorites-folder-delete-cold.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Press 'China realm'
            Press 'Equipment library'
            Assert-PromotedChinaRoot
            Press 'Global realm'
            Press 'Equipment library'
            Press 'Open favorite folder: Renamed Global collection'
            Press 'Open favorite folder: Global rings'
            Expect-Text 'Renamed Global collection / Global rings'
            Expect-Text 'Verified global item'
            Expect-Text 'PoB item'
            if ((Find-Name 'Verified cn item') -or (Find-Name 'Legacy verified item')) { throw 'A China favorite appeared in Global' }
            if ((Equipment-FileHash $profile) -ne $saved -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $savedTime) {
                throw 'Cold browsing rewrote the saved folder hierarchy or membership'
            }
            Write-Output 'PASS Windows native favorite folder delete: direct content promoted to parent then root; cold memberships and other realm were unchanged.'
        }
        if ($MarketTestPhase -eq 'favorites-folder-move') {
            function Create-FolderMoveFixture($Name) {
                Press 'New favorite folder'
                Enter-Text 'Favorite folder name' $Name
                Press 'Create favorite folder'
                Expect-Text "Open favorite folder: $Name"
            }
            function Assert-MovedFavoriteContents {
                Expect-Text 'China transfer / China deep rings'
                Expect-Text 'Verified cn item'
                if (Find-Name 'Legacy verified item') { throw 'The nested favorite left its own directory' }
                Press 'Open favorite folder: China inner'
                Expect-Text 'China transfer / China deep rings / China inner'
                Expect-Text 'Legacy verified item'
                if (Find-Name 'Verified cn item') { throw 'The direct favorite left the moved directory' }
            }
            function Assert-FavoriteMoveDisabled {
                Expect-Text 'Move folder here'
                if ((Find-Name 'Move folder here').Current.IsEnabled) { throw 'An invalid directory move could be submitted' }
            }
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Press 'Equipment library'
            Expect-Text 'Open favorite folder: China deep rings'
            if (Find-Name 'Move favorite folder') { throw 'The fixed favorites root can be moved' }
            Create-FolderMoveFixture 'China transfer'
            Press 'Open favorite folder: China deep rings'
            Create-FolderMoveFixture 'China inner'
            Press 'Market favorites root'
            Press 'Move favorite: Legacy verified item'
            Press 'Open favorite folder: China deep rings'
            Press 'Open favorite folder: China inner'
            Press 'Move favorite here'
            Expect-Text 'Legacy verified item'
            Press 'Up one folder'
            Expect-Text 'Verified cn item'

            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'favorite-folder-move-before.json')
            $hash = Equipment-FileHash $profile
            $time = [IO.File]::GetLastWriteTimeUtc($profile)
            Press 'Move favorite folder'
            Assert-FavoriteMoveDisabled
            if (Find-Name 'Open favorite folder: Renamed Global collection') { throw 'A foreign destination was offered' }
            Press 'Open favorite folder: China deep rings'
            Expect-Text 'China deep rings'
            Assert-FavoriteMoveDisabled
            Press 'Open favorite folder: China inner'
            Expect-Text 'China deep rings / China inner'
            Assert-FavoriteMoveDisabled
            Press 'Cancel favorite folder move'
            Expect-Text 'Verified cn item'
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Cancelling folder move rewrote the profile'
            }

            Press 'Move favorite folder'
            Press 'Open favorite folder: China transfer'
            Press 'Move folder here'
            Assert-MovedFavoriteContents
            Press 'Market favorites root'
            Expect-Text 'Open favorite folder: China transfer'
            if (Find-Name 'Open favorite folder: China deep rings') { throw 'The moved folder is still under its old parent' }
            $saved = Equipment-FileHash $profile
            $savedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            if ($saved -eq $hash) { throw 'The directory move did not write to the profile' }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Favorite folder move preview did not close' }

            $app = Start-Preview 'market-favorites-folder-move-cold.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Press 'China realm'
            Press 'Equipment library'
            Expect-Text 'Open favorite folder: China transfer'
            if (Find-Name 'Open favorite folder: China deep rings') { throw 'The previous path returned at cold start' }
            Press 'Open favorite folder: China transfer'
            Press 'Open favorite folder: China deep rings'
            Assert-MovedFavoriteContents
            Press 'Global realm'
            Press 'Equipment library'
            if (Find-Name 'Open favorite folder: China transfer') { throw 'The moved China tree appeared in Global' }
            Press 'Open favorite folder: Renamed Global collection'
            Press 'Open favorite folder: Global rings'
            Expect-Text 'Renamed Global collection / Global rings'
            Expect-Text 'Verified global item'
            Expect-Text 'PoB item'
            if ((Equipment-FileHash $profile) -ne $saved -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $savedTime) {
                throw 'Cold browsing rewrote the saved folder tree'
            }
            Write-Output 'PASS Windows native favorite folder move: cold path retained child and both favorites; invalid destinations were disabled and Global was untouched.'
        }
        if ($MarketTestPhase -eq 'favorites-folder-order') {
            function Create-FolderOrderFixture($Name) {
                Press 'New favorite folder'
                Enter-Text 'Favorite folder name' $Name
                Press 'Create favorite folder'
                Expect-Text "Open favorite folder: $Name"
            }
            function Assert-MarketFolderAbove($First, $Second) {
                [void](Wait-For "'$First' above '$Second'" {
                    $upper = Find-Name $First
                    $lower = Find-Name $Second
                    if ($upper -and $lower -and $upper.Current.BoundingRectangle.Top -lt $lower.Current.BoundingRectangle.Top) { $true }
                })
            }
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Press 'Equipment library'
            Create-FolderOrderFixture 'China spare'
            Assert-MarketFolderAbove 'Open favorite folder: China transfer' 'Open favorite folder: China spare'
            Press 'Open favorite folder: China transfer'
            Create-FolderOrderFixture 'China sibling'
            Assert-MarketFolderAbove 'Open favorite folder: China deep rings' 'Open favorite folder: China sibling'

            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'favorite-folder-order-before.json')
            $hash = Equipment-FileHash $profile
            $time = [IO.File]::GetLastWriteTimeUtc($profile)
            $reorder = 'Reorder folders' + [char]0x2026
            Press $reorder
            Expect-Text 'Save folder order'
            Expect-Text 'Move up: China deep rings'
            Expect-Text 'Move down: China sibling'
            if ((Find-Name 'Save folder order').Current.IsEnabled -or (Find-Name 'Move up: China deep rings').Current.IsEnabled -or
                (Find-Name 'Move down: China sibling').Current.IsEnabled -or (Find-Name 'Move up: China inner') -or
                (Find-Name 'Move up: China spare') -or (Find-Name 'Move up: Renamed Global collection')) {
                throw 'An unchanged or invalid sibling order was offered'
            }
            Press 'Move up: China sibling'
            Assert-MarketFolderAbove 'Move up: China sibling' 'Move up: China deep rings'
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Editing a directory order draft rewrote the profile'
            }
            Press 'Cancel folder order'
            Assert-MarketFolderAbove 'Open favorite folder: China deep rings' 'Open favorite folder: China sibling'
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Cancelling directory order rewrote the profile'
            }

            Press $reorder
            Press 'Move up: China sibling'
            Press 'Save folder order'
            Assert-MarketFolderAbove 'Open favorite folder: China sibling' 'Open favorite folder: China deep rings'
            Press 'Market favorites root'
            Press $reorder
            Press 'Move down: China transfer'
            Press 'Save folder order'
            Assert-MarketFolderAbove 'Open favorite folder: China spare' 'Open favorite folder: China transfer'
            $saved = Equipment-FileHash $profile
            $savedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            if ($saved -eq $hash) { throw 'Saving the directory order did not write to the profile' }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Favorite folder order preview did not close' }

            $app = Start-Preview 'market-favorites-folder-order-cold.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Press 'China realm'
            Press 'Equipment library'
            Assert-MarketFolderAbove 'Open favorite folder: China spare' 'Open favorite folder: China transfer'
            Press 'Open favorite folder: China transfer'
            Assert-MarketFolderAbove 'Open favorite folder: China sibling' 'Open favorite folder: China deep rings'
            Press 'Open favorite folder: China deep rings'
            Expect-Text 'China transfer / China deep rings'
            Expect-Text 'Verified cn item'
            Press 'Open favorite folder: China inner'
            Expect-Text 'China transfer / China deep rings / China inner'
            Expect-Text 'Legacy verified item'
            Press 'Global realm'
            Press 'Equipment library'
            Press 'Open favorite folder: Renamed Global collection'
            Press 'Open favorite folder: Global rings'
            Expect-Text 'Renamed Global collection / Global rings'
            Expect-Text 'Verified global item'
            Expect-Text 'PoB item'
            if ((Equipment-FileHash $profile) -ne $saved -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $savedTime) {
                throw 'Cold browsing rewrote the saved directory order'
            }
            Write-Output 'PASS Windows native favorite folder order: root and nested sibling order survived cold start; hierarchy, memberships and Global were unchanged.'
        }
        if ($MarketTestPhase -eq 'favorites-tags') {
            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            $beforeHash = Equipment-FileHash $profile
            $beforeTime = [IO.File]::GetLastWriteTimeUtc($profile)
            Open-ChinaTags
            Expect-FavoriteTags ''
            Enter-Text $field 'Cancelled tag'
            Press 'Cancel tag editing'
            Expect-Text 'Edit favorite tags: Verified cn item'
            Assert-FavoriteTagProfile $beforeHash $beforeTime

            Press 'Edit favorite tags: Verified cn item'
            Enter-Text $field ('x' * 65)
            Press 'Save favorite tags'
            Expect-Text 'Could not save favorite tags.'
            Assert-FavoriteTagProfile $beforeHash $beforeTime
            Enter-Text $field ('  Mana, budget  ', '', 'Spark', 'Spark' -join [Environment]::NewLine)
            Press 'Save favorite tags'
            Expect-Text 'Edit favorite tags: Verified cn item'
            $savedHash = Equipment-FileHash $profile
            $savedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            if ($savedHash -eq $beforeHash) { throw 'Saving tags did not update the profile' }
            Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'favorite-tags-saved-profile.json')
            Press 'Edit favorite tags: Verified cn item'
            Expect-FavoriteTags $expectedTags
            Press 'Save favorite tags'
            Expect-Text 'Edit favorite tags: Verified cn item'
            Assert-FavoriteTagProfile $savedHash $savedTime
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Favorite tags preview did not close' }

            $app = Start-Preview 'market-favorites-tags-cold.log'
            $window = Find-Window $app
            Press 'Official marketplace'
            Press 'Equipment library'
            Press 'Open favorite folder: Renamed Global collection'
            Press 'Open favorite folder: Global rings'
            Press 'Edit favorite tags: Verified global item'
            Expect-FavoriteTags ''
            Press 'Cancel tag editing'
            Open-ChinaTags
            Expect-FavoriteTags $expectedTags
            Assert-FavoriteTagProfile $savedHash $savedTime
            Press 'Cancel tag editing'
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-tags.spoe-backup')
            Expect-Text 'Backup saved.'
            Assert-FavoriteTagProfile $savedHash $savedTime
            Press 'Official marketplace'
            Open-ChinaTags
            Expect-FavoriteTags $expectedTags
            Enter-Text $field ''
            Press 'Save favorite tags'
            Expect-Text 'Edit favorite tags: Verified cn item'
            if ((Equipment-FileHash $profile) -ne $beforeHash) { throw 'Clearing tags did not restore the original profile' }
            $clearedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Cleared favorite tags preview did not close' }

            $app = Start-Preview 'market-favorites-tags-cleared-cold.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Open-ChinaTags
            Expect-FavoriteTags ''
            Press 'Cancel tag editing'
            Assert-FavoriteTagProfile $beforeHash $clearedTime
            Write-Output 'PASS Windows favorite tags: cold tags and clearing, original folder, same-ID Global unaffected, cancel/invalid/unchanged actions did not write.'
        }
        if ($MarketTestPhase -eq 'favorites-note') {
            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            $before = Equipment-FileHash $profile
            Open-MarketNote 'global'
            Expect-MarketNote ''
            Enter-Text 'Favorite note' $globalNote
            Press 'Save favorite note'
            Expect-Text 'Edit favorite note: Verified global item'
            $globalHash = Equipment-FileHash $profile
            $globalTime = [IO.File]::GetLastWriteTimeUtc($profile)
            Open-MarketNote 'cn'
            Expect-MarketNote ''
            Enter-Text 'Favorite note' 'Cancelled note'
            Press 'Cancel note editing'
            Expect-Text 'Edit favorite note: Verified cn item'
            Assert-MarketNoteProfile $globalHash $globalTime

            Press 'Edit favorite note: Verified cn item'
            Enter-Text 'Favorite note' ('x' * 4001)
            Press 'Save favorite note'
            Expect-Text 'Could not save the favorite note.'
            Assert-MarketNoteProfile $globalHash $globalTime
            Enter-Text 'Favorite note' ('  Use for Spark.', '  Keep the mana roll.  ' -join [Environment]::NewLine)
            Press 'Save favorite note'
            Expect-Text 'Edit favorite note: Verified cn item'
            $savedHash = Equipment-FileHash $profile
            $savedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            if ($savedHash -eq $globalHash) { throw 'Saving the China note did not write to the profile' }
            Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'favorite-notes-saved-profile.json')
            Press 'Edit favorite note: Verified cn item'
            Expect-MarketNote $chinaNote
            Press 'Save favorite note'
            Expect-Text 'Edit favorite note: Verified cn item'
            Assert-MarketNoteProfile $savedHash $savedTime
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Favorite note preview did not close' }

            $app = Start-Preview 'market-favorite-notes-cold.log'
            $window = Find-Window $app
            Press 'Official marketplace'
            Open-MarketNote 'global'
            Expect-MarketNote $globalNote
            Press 'Cancel note editing'
            Open-MarketNote 'cn'
            Expect-MarketNote $chinaNote
            Assert-MarketNoteProfile $savedHash $savedTime
            Press 'Cancel note editing'
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-notes.spoe-backup')
            Expect-Text 'Backup saved.'
            Assert-MarketNoteProfile $savedHash $savedTime
            Press 'Official marketplace'
            Open-MarketNote 'cn'
            Expect-MarketNote $chinaNote
            Enter-Text 'Favorite note' ''
            Press 'Save favorite note'
            Expect-Text 'Edit favorite note: Verified cn item'
            if ((Equipment-FileHash $profile) -ne $globalHash) { throw 'Clearing the China note changed more than the local note' }
            $clearedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Cleared favorite note preview did not close' }

            $app = Start-Preview 'market-favorite-notes-cleared-cold.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Open-MarketNote 'cn'
            Expect-MarketNote ''
            Press 'Cancel note editing'
            Open-MarketNote 'global'
            Expect-MarketNote $globalNote
            Assert-MarketNoteProfile $globalHash $clearedTime
            Enter-Text 'Favorite note' ''
            Press 'Save favorite note'
            Expect-Text 'Edit favorite note: Verified global item'
            if ((Equipment-FileHash $profile) -ne $before) { throw 'Clearing both notes did not restore the original profile' }
            Write-Output 'PASS Windows market favorite notes: distinct notes cold-restored in original folders; China clear left Global unchanged; cancelled, invalid and unchanged drafts did not write.'
        }
        if ($MarketTestPhase -eq 'favorites-archive') {
            function Open-ArchiveChinaFavoriteFolder {
                Press 'China realm'
                Expect-MarketRequest 'cn'
                Press 'Equipment library'
                Press 'Open favorite folder: China transfer'
                Press 'Open favorite folder: China deep rings'
                Expect-Text 'China transfer / China deep rings'
                Expect-Text 'Open favorite folder: China inner'
            }
            function Expect-ArchivedFavoriteHidden {
                Expect-Text 'No unarchived favorites in this folder.'
                if ((Find-Name 'Verified cn item') -or (Find-Name 'Unarchive favorite: Verified cn item')) {
                    throw 'The archived favorite remained in the default list'
                }
            }
            function Show-ArchiveChinaFavorite {
                Press 'Show archived favorites'
                Expect-Text 'Verified cn item'
                Expect-Text 'Archived favorite'
                Expect-Text 'Unarchive favorite: Verified cn item'
            }
            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            $beforeHash = Equipment-FileHash $profile
            Open-ArchiveChinaFavoriteFolder
            $search = 'Search market favorites by name or base type'
            Enter-Text $search 'Verified cn item'
            Press 'Archive favorite: Verified cn item'
            Expect-ArchivedFavoriteHidden
            $savedHash = Equipment-FileHash $profile
            $savedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            if ($savedHash -eq $beforeHash) { throw 'Archiving did not save the profile' }
            Copy-Item -LiteralPath $profile -Destination (Join-Path $tmp 'favorite-archive-saved-profile.json')
            Show-ArchiveChinaFavorite
            Enter-Text $search 'not a fixture name'
            Expect-Text 'No matching favorites in this folder.'
            Press 'Clear favorite search'
            Expect-Text 'Verified cn item'
            Press 'Hide archived favorites'
            Expect-ArchivedFavoriteHidden
            if ((Equipment-FileHash $profile) -ne $savedHash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $savedTime) {
                throw 'Searching or showing archived favorites rewrote the profile'
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Favorite archive preview did not close' }

            $app = Start-Preview 'market-favorites-archive-cold.log'
            $window = Find-Window $app
            Press 'Official marketplace'
            Open-ArchiveChinaFavoriteFolder
            Expect-ArchivedFavoriteHidden
            Show-ArchiveChinaFavorite
            Press 'Global realm'
            Press 'Equipment library'
            Press 'Open favorite folder: Renamed Global collection'
            Press 'Open favorite folder: Global rings'
            Expect-Text 'Verified global item'
            Expect-Text 'Archive favorite: Verified global item'
            if (Find-Name 'Archived favorite') { throw 'The same Global listing was also archived' }
            if ((Equipment-FileHash $profile) -ne $savedHash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $savedTime) {
                throw 'Cold browsing changed the archive status on disk'
            }
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-archive.spoe-backup')
            Expect-Text 'Backup saved.'
            if ((Equipment-FileHash $profile) -ne $savedHash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $savedTime) {
                throw 'Export rewrote the archived profile'
            }
            Press 'Official marketplace'
            Open-ArchiveChinaFavoriteFolder
            Expect-ArchivedFavoriteHidden
            Show-ArchiveChinaFavorite
            Press 'Unarchive favorite: Verified cn item'
            Expect-Text 'Archive favorite: Verified cn item'
            Press 'Hide archived favorites'
            Expect-Text 'Verified cn item'
            if ((Find-Name 'Archived favorite') -or (Equipment-FileHash $profile) -ne $beforeHash) {
                throw 'Unarchiving did not restore the original profile and default row'
            }
            $restoredTime = [IO.File]::GetLastWriteTimeUtc($profile)
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Favorite unarchive preview did not close' }

            $app = Start-Preview 'market-favorites-unarchive-cold.log'
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Open-ArchiveChinaFavoriteFolder
            Expect-Text 'Verified cn item'
            Expect-Text 'Archive favorite: Verified cn item'
            Press 'Open favorite folder: China inner'
            Expect-Text 'Legacy verified item'
            if ((Equipment-FileHash $profile) -ne $beforeHash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $restoredTime) {
                throw 'Cold browsing rewrote the unarchived profile'
            }
            Write-Output 'PASS Windows native favorite archive: both archive states survived cold start, with the entry in its original folder and the Global counterpart untouched.'
        }
        if ($MarketTestPhase -eq 'favorites-delete') {
            function Open-FavoriteDeleteChina {
                Press 'China realm'
                Expect-MarketRequest 'cn'
                Press 'Equipment library'
                Press 'Open favorite folder: China transfer'
                Press 'Open favorite folder: China deep rings'
                Expect-Text 'China transfer / China deep rings'
                Expect-Text 'Open favorite folder: China inner'
            }
            function Expect-DeletedFavoriteAbsent($Name) {
                [void](Wait-For "deleted favorite '$Name' to disappear" {
                    !(Find-Name $Name) -and !(Find-Name "Delete saved favorite: $Name") -and !(Find-Name 'Confirm favorite deletion')
                })
            }
            function Expect-RestoredGlobalFolder {
                Press 'Global realm'
                Press 'Equipment library'
                Press 'Open favorite folder: Global collection'
                Press 'Open favorite folder: Global rings'
                Expect-Text 'Global collection / Global rings'
            }
            $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/build-library.v1.json'
            Open-FavoriteDeleteChina
            Expect-Text 'Verified cn item'
            $hash = Equipment-FileHash $profile
            $time = [IO.File]::GetLastWriteTimeUtc($profile)
            Press 'Delete saved favorite: Verified cn item'
            Expect-Text 'Delete favorite: Verified cn item'
            Expect-Text 'This removes the saved entry from this realm. This cannot be undone.'
            Press 'Cancel favorite deletion'
            Expect-Text 'Verified cn item'
            if ((Equipment-FileHash $profile) -ne $hash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $time) {
                throw 'Cancelling favorite deletion rewrote the profile'
            }
            Press 'Delete saved favorite: Verified cn item'
            Press 'Confirm favorite deletion'
            Expect-DeletedFavoriteAbsent 'Verified cn item'
            Expect-Text 'China transfer / China deep rings'
            Press 'Open favorite folder: China inner'
            Expect-Text 'Legacy verified item'
            $legacySavedHash = Equipment-FileHash $profile
            $legacySavedTime = [IO.File]::GetLastWriteTimeUtc($profile)
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Legacy favorite deletion preview did not close' }

            $app = Start-Preview 'market-favorites-delete-legacy-cold.log'
            $window = Find-Window $app
            Press 'Official marketplace'
            Open-FavoriteDeleteChina
            Expect-DeletedFavoriteAbsent 'Verified cn item'
            Press 'Open favorite folder: China inner'
            Expect-Text 'Legacy verified item'
            Press 'Global realm'
            Press 'Equipment library'
            Press 'Open favorite folder: Renamed Global collection'
            Press 'Open favorite folder: Global rings'
            Expect-Text 'Verified global item'
            Expect-Text 'PoB item'
            if ((Equipment-FileHash $profile) -ne $legacySavedHash -or [IO.File]::GetLastWriteTimeUtc($profile) -ne $legacySavedTime) {
                throw 'Cold browsing rewrote the legacy favorite deletion'
            }
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Cold legacy favorite preview did not close' }

            $recovery = Join-Path $tmp 'market-folders-recovery'
            $restoredProfile = Join-Path $recovery 'SuperPoE2 NSH Preview/build-library.v1.json'
            $app = Start-Preview 'market-favorites-delete-restored.log' $recovery
            $window = Find-Window $app
            Press 'Official marketplace'
            Expect-RestoredGlobalFolder
            Expect-Text 'Verified global item'
            Press 'Delete saved favorite: Verified global item'
            Expect-Text 'Delete favorite: Verified global item'
            Press 'Confirm favorite deletion'
            Expect-Text 'This favorite folder is empty.'
            Expect-DeletedFavoriteAbsent 'Verified global item'
            $savedHash = Equipment-FileHash $restoredProfile
            $savedTime = [IO.File]::GetLastWriteTimeUtc($restoredProfile)
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Restored favorite deletion preview did not close' }

            $app = Start-Preview 'market-favorites-delete-restored-cold.log' $recovery
            $null = $app.Handle
            $window = Find-Window $app
            $hwnd = $window.Current.NativeWindowHandle
            Press 'Official marketplace'
            Expect-RestoredGlobalFolder
            Expect-Text 'This favorite folder is empty.'
            Expect-DeletedFavoriteAbsent 'Verified global item'
            Press 'China realm'
            Press 'Equipment library'
            Expect-Text 'Legacy verified item'
            Press 'Open favorite folder: China collection'
            Press 'Open favorite folder: China rings'
            Expect-Text 'Verified cn item'
            Press 'Build workspace'
            Press ('Export backup' + [char]0x2026)
            Dialog-Path (Join-Path $tmp 'market-favorite-delete-recovered.spoe-backup')
            Expect-Text 'Backup saved.'
            if ((Equipment-FileHash $restoredProfile) -ne $savedHash -or [IO.File]::GetLastWriteTimeUtc($restoredProfile) -ne $savedTime) {
                throw 'Cold browsing or re-export rewrote the profile'
            }
            & node --import tsx native/nsh-preview/smoke-fixtures.ts market-favorite-delete-verify $tmp
            if ($LASTEXITCODE) { throw 'The backup retained the deleted favorite or changed other contents' }
            Write-Output 'PASS Windows native favorite deletion: legacy and restored entries stayed deleted after cold start; folders and other-realm counterparts remained.'
        }
        if ($MarketTestPhase -eq 'live-rate-status') {
            $modePath = Join-Path $tmp 'live-fetch-mode.txt'
            $rateLimited = 'The marketplace limited this connection. Live stopped.'
            $cases = [ordered]@{ 'search-429' = 'Search HTTP 429'; '429' = 'Fetch HTTP 429'; 'ws-1013' = 'WebSocket 1013' }
            $rateStatuses = @{
                'Search HTTP 429' = @{ source = 'search'; code = 429 }
                'Fetch HTTP 429' = @{ source = 'fetch'; code = 429 }
                'WebSocket 1013' = @{ source = 'websocket'; code = 1013 }
            }
            $recorded = [Collections.Generic.List[object]]::new()
            function Read-LiveRateStatus {
                foreach ($label in $cases.Values) {
                    $element = Find-Name $label
                    if ($element) { $element.Current.Name }
                }
            }
            Press 'Live monitoring'
            Press 'Use saved search for Live target'
            Expect-Text 'Live target paused'
            foreach ($mode in $cases.Keys) {
                [IO.File]::WriteAllText($modePath, $mode)
                Press 'Start Live'
                Expect-Text $rateLimited
                $observed = @(Wait-For "status-only Live classification for $($cases[$mode])" { Read-LiveRateStatus } 6)
                if ($observed.Count -ne 1 -or $observed[0] -cne $cases[$mode]) { throw 'Native Live rate-limit source or code did not match the fixture' }
                $recorded.Add($rateStatuses[$observed[0]])
                Start-Sleep -Milliseconds 2500
                Expect-Text $rateLimited
                $stopped = @(Read-LiveRateStatus)
                if ($stopped.Count -ne 1 -or $stopped[0] -cne $observed[0] -or !(Find-Name 'Start Live').Current.IsEnabled -or (Find-Name 'Stop Live').Current.IsEnabled) {
                    throw 'Terminal Live status changed before an explicit restart'
                }
                Write-Output "PASS native status-only observation: $($observed[0]); Live stopped"
            }
            [IO.File]::WriteAllText($modePath, 'rate-resume')
            Press 'Start Live'
            Expect-Text 'Live monitoring active'
            Expect-Text 'Verified new listings: 1'
            if (Read-LiveRateStatus) { throw 'A successful manual restart retained a previous rate-limit code' }
            Press 'Stop Live'
            Expect-Text 'Live target paused'
            Expect-MarketRequest 'rate-resume-live-closed-1'
            ConvertTo-Json -InputObject $recorded.ToArray() -Depth 3 | Set-Content -LiteralPath (Join-Path $tmp 'live-rate-status-native.json') -Encoding UTF8
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000) -or $app.ExitCode -ne 0) { throw 'Live rate status preview did not close normally' }
            Write-Output 'PASS manual Live restart after the loopback limit verified a listing and cleared the previous code.'
            return
        }
        if ($MarketTestPhase -eq 'live-fetch-recovery') {
            $modePath = Join-Path $tmp 'live-fetch-mode.txt'
            [IO.File]::WriteAllText($modePath, 'recover')
            Press 'Live monitoring'
            if (Find-Name 'No Live target in this realm.') { Press 'Use saved search for Live target' }
            Expect-Text 'Live target paused'
            Press 'Start Live'
            Expect-Text 'Live monitoring active'
            Expect-Text 'Verified new listings: 1'
            [IO.File]::WriteAllText((Join-Path $tmp 'live-fetch-start-interrupted-batch.ok'), '')
            Expect-MarketRequest 'recover-live-response-in-flight'
            Expect-Text 'Live monitoring active'
            Expect-Text 'Verified new listings: 1'
            [IO.File]::WriteAllText((Join-Path $tmp 'live-fetch-cut-in-flight.ok'), '')
            $fetchFailed = 'Could not verify new listings. Live stopped.'
            $waitingToReconnect = 'Waiting to reconnect Live' + [char]0x2026
            [void](Wait-For 'backoff after the in-flight Fetch disconnect' {
                if (Find-Name $fetchFailed) { throw 'The interrupted Fetch stopped Live instead of entering backoff' }
                Find-Name $waitingToReconnect
            })
            Expect-MarketRequest 'recover-live-closed-1'
            Expect-MarketRequest 'recover-live-backoff'
            Expect-MarketRequest 'recover-live-recovered-fetch'
            Expect-Text 'Live monitoring active'
            Expect-Text 'Verified new listings: 3'
            $price = ' ' + [char]0x00B7 + ' 17 exalted'
            Expect-Text ('Verified before the Fetch disconnect' + $price)
            Expect-Text ('Verified after re-delivery' + $price)
            Expect-Text ('Verified after Live reconnect' + $price)
            Press 'Stop Live'
            Expect-Text 'Live target paused'
            Expect-MarketRequest 'recover-live-closed-2'
            $terminal = [ordered]@{
                '401' = 'Sign in to this realm before starting Live.'
                '403' = 'Sign in to this realm before starting Live.'
                '429' = 'The marketplace limited this connection. Live stopped.'
                'malformed' = $fetchFailed
                'redirect' = $fetchFailed
            }
            foreach ($mode in $terminal.Keys) {
                [IO.File]::WriteAllText($modePath, $mode)
                Press 'Start Live'
                Expect-MarketRequest "$mode-live-terminal-fetch"
                Expect-Text $terminal[$mode]
                Expect-MarketRequest "$mode-live-closed-1"
                Start-Sleep -Milliseconds 2500  # A mistakenly armed initial retry would have fired.
                Expect-Text $terminal[$mode]
                if ((Find-Name 'Stop Live').Current.IsEnabled) { throw "Live remained active after $mode Fetch" }
            }
            $null = $app.Handle
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000) -or $app.ExitCode -ne 0) { throw 'Fetch recovery preview did not close normally' }
            Write-Output 'PASS Windows native Live Fetch: body interrupted in flight, backed off, reconnected and verified new listings; 401, 403, 429, malformed JSON and redirects stayed terminal.'
            return
        }
        if ($MarketTestPhase -eq 'live') {
            $opportunityTitle = 'SuperPoE2 ' + [char]0x00B7 + ' Market Opportunities'
            $previewPid = New-Object System.Windows.Automation.PropertyCondition($pidProperty, $app.Id)
            $opportunityName = New-Object System.Windows.Automation.PropertyCondition($nameProperty, $opportunityTitle)
            function Find-OpportunityWindows {
                $elements = @($desktop.FindAll($children, $previewPid)) + @($window.FindAll($descendants, $opportunityName))
                $elements | Where-Object { $_.Current.Name -eq $opportunityTitle -and $_.Current.NativeWindowHandle } |
                    Sort-Object { $_.Current.NativeWindowHandle } -Unique
            }
            function Find-OpportunityText($Name) {
                $float = Find-OpportunityWindows | Select-Object -First 1
                if ($float) { $float.FindFirst($descendants, (New-Object System.Windows.Automation.PropertyCondition($nameProperty, $Name))) }
            }
            function Test-LiveTarget($Realm, $Amount) {
                $before = [PreviewSmokeWin32]::VisibleWebViewCount($hwnd)
                if ($before -le 0) { throw 'Marketplace WebView is missing before Live' }
                Press 'Live monitoring'
                Expect-Text 'No Live target in this realm.'
                Press 'Use saved search for Live target'
                Expect-Text 'Live target paused'
                Press 'Start Live'
                Expect-Text 'Live monitoring active'
                Expect-MarketRequest "$Realm-live-search"
                Expect-MarketRequest "$Realm-live-open"
                Expect-MarketRequest "$Realm-live-fetch"
                Expect-Text 'Verified new listings: 1'
                Expect-Text ('Verified ' + $Realm + ' Live listing ' + [char]0x00B7 + ' ' + $Amount + ' exalted')
                $other = if ($Realm -eq 'global') { 'cn' } else { 'global' }
                if ((Find-Name 'Wrong realm Live listing') -or (Find-Name 'Do not project Live seller') -or
                    (Find-Name ('Verified ' + $other + ' Live listing ' + [char]0x00B7 + ' ' + (40 - $Amount) + ' exalted'))) {
                    throw 'Unverified, foreign or private data reached the Live panel'
                }
                if ([PreviewSmokeWin32]::VisibleWebViewCount($hwnd) -ne $before) { throw 'Live changed the number of visible WebViews' }
            }
            Test-LiveTarget 'global' 17
            $float = Wait-For 'first native market opportunity' { Find-OpportunityWindows | Select-Object -First 1 }
            $floatHandle = $float.Current.NativeWindowHandle
            if (![PreviewSmokeWin32]::IsTopmost($floatHandle) -or [PreviewSmokeWin32]::HasWebView($floatHandle)) {
                throw 'Market opportunity window is not native and topmost'
            }
            Press 'China realm'
            Expect-MarketRequest 'cn'
            Test-LiveTarget 'cn' 23
            Press 'Build workspace'
            [void](Wait-For 'background marketplace WebViews hidden' { [PreviewSmokeWin32]::VisibleWebViewCount($hwnd) -eq 0 })
            if (Find-Name 'Live monitoring') { throw 'Market controls visible in build workspace' }
            [IO.File]::WriteAllText((Join-Path $MarketTestData 'live-in-build-workspace.ok'), '')
            Expect-MarketRequest 'cn-live-background-fetch'
            Expect-MarketRequest 'global-live-background-fetch'
            $separator = ' ' + [char]0x00B7 + ' '
            [void](Wait-For 'China listing in native float while in Build' { Find-OpportunityText ('China' + $separator + 'Verified cn background listing' + $separator + '23 exalted') })
            [void](Wait-For 'Global listing in native float while in Build' { Find-OpportunityText ('Global' + $separator + 'Verified global background listing' + $separator + '17 exalted') })
            [void](Wait-For 'four unique opportunities across both realms' { Find-OpportunityText 'Verified new listings: 4' })
            Expect-MarketRequest 'global-live-backoff-2'
            Expect-MarketRequest 'global-live-backoff-3'
            $windows = @(Find-OpportunityWindows)
            if ($windows.Count -ne 1 -or $windows[0].Current.NativeWindowHandle -ne $floatHandle -or !(Find-OpportunityText 'Verified new listings: 4')) {
                throw 'Duplicate pushes or reconnect created another opportunity or window'
            }
            Press 'Official marketplace'
            Press 'Live monitoring'
            Expect-Text 'Live monitoring active'
            Expect-Text 'Verified new listings: 2'
            Expect-Text ('Verified cn background listing ' + [char]0x00B7 + ' 23 exalted')
            Press 'Global realm'
            Press 'Live monitoring'
            Expect-Text 'Live monitoring active'
            Expect-Text 'Verified new listings: 2'
            Expect-Text ('Verified global background listing ' + [char]0x00B7 + ' 17 exalted')
            [IO.File]::WriteAllText((Join-Path $MarketTestData 'live-drop-before-stop.ok'), '')
            Expect-Text ('Waiting to reconnect Live' + [char]0x2026)
            Press 'Stop Live'
            Expect-Text 'Live target paused'
            [void](Wait-For 'only China opportunities after Global stop' { Find-OpportunityText 'Verified new listings: 2' })
            Press 'China realm'
            Press 'Live monitoring'
            Press 'Stop Live'
            Expect-MarketRequest 'cn-live-closed'
            Expect-MarketRequest 'late-opportunity-offered'
            Expect-Text 'Live target paused'
            [void](Wait-For 'opportunity window closed after both targets stopped' { @(Find-OpportunityWindows).Count -eq 0 })
            Press 'Build workspace'
            [void](Wait-For 'market WebView to unmount' { ![PreviewSmokeWin32]::HasWebView($hwnd) })
            $observeUntil = [DateTime]::UtcNow.AddSeconds(7)  # Longer than the cancelled Global retry, including jitter.
            do {
                if (@(Find-OpportunityWindows).Count) { throw 'An opportunity reopened the window after stop' }
                Start-Sleep -Milliseconds 100
            } while ([DateTime]::UtcNow -lt $observeUntil)
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(10000)) { throw 'Live preview did not close' }
            Write-Output 'PASS Windows native Live: both hidden realm sessions fetched listings in Build, Global reconnected with backoff, and stop released both WebViews.'
            Write-Output 'PASS Windows opportunity float: one native topmost HWND, four unique verified listings across both realms, no late Fetch or reopen after stop.'
            return
        }
        if ($MarketTestPhase -notin 'favorites-folder-backup', 'favorites-delete') {
            Test-MarketSearch 'global'
            if ($MarketTestPhase -eq 'restart') { Test-PriceCheck 'global' }
            Press 'China realm'
            Expect-MarketRequest 'cn'
            if ($MarketTestPhase -eq 'restart') {
                Test-PriceCheck 'cn'
                Press 'Close listing panel'
            }
            Test-MarketSearch 'cn'
        }
        if ($MarketTestPhase -eq 'clear') {
            Press ('Clear this realm' + [char]0x2026)
            Press 'Cancel realm clear'
            if (Test-Path (Join-Path $tmp 'clear-cn-cleared.ok')) { throw 'Cancel unexpectedly cleared the China realm' }
            Press ('Clear this realm' + [char]0x2026)
            New-Item -ItemType File (Join-Path $tmp 'clear-requested') | Out-Null
            Press 'Confirm realm clear'
            Expect-Text ('Cleared this realm' + [char]0x2019 + 's session.')
            Expect-MarketRequest 'cn-cleared'
            Press 'Global realm'
            Expect-MarketRequest 'global-after-clear'
        }
        Press 'Build workspace'
        [void](Wait-For 'market child unmounted' { ![PreviewSmokeWin32]::HasWebView($hwnd) })
        if (![PreviewSmokeWin32]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Could not close the preview HWND' }
        if (!$app.WaitForExit(15000)) { throw 'Market workspace did not close after WM_CLOSE' }
        if ($app.ExitCode -ne 0) { throw "Market workspace exit code: $($app.ExitCode)" }
        Write-Output "Native market navigation, unmount and shutdown passed: $MarketTestPhase"
        return
    }
    if ($TreeDpiTest) {
        . (Join-Path $PSScriptRoot 'smoke-tree-dpi.ps1')
        $monitors = [TreeDpiSmoke]::Monitors()
        $standard = $monitors | Where-Object Scale -eq 100 | Select-Object -First 1
        $high = $monitors | Where-Object { $_.Scale -gt 100 -and $_.Scale -le 200 } | Sort-Object Scale -Descending | Select-Object -First 1
        if (!$standard -or !$high) { throw 'Tree DPI smoke requires separate displays at 100% and 125-200% scaling' }
        if ($TreeDpiWebViewInput) {
            Write-Output 'Input path: WebView2 test dispatcher (physical client pixels mapped using the controller scale).'
        } else {
            $treeDpiCursor = [TreeDpiSmoke]::CursorPosition()
            Write-Output 'Input path: Windows desktop cursor and SendInput.'
        }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-radius $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Stormweaver DPI fixture' }
        $previousDiagnostics = $env:SUPERPOE_NSH_TREE_DPI_SMOKE
        $env:SUPERPOE_NSH_TREE_DPI_SMOKE = '1'
        try { $app = Start-Preview tree-dpi.log }
        finally { $env:SUPERPOE_NSH_TREE_DPI_SMOKE = $previousDiagnostics }
        $window = Find-Window $app
        $hwnd = $window.Current.NativeWindowHandle
        # Launch may start on the high-DPI primary monitor. Let that transition
        # settle before sizing the 100% starting window in physical pixels.
        [TreeDpiSmoke]::Move($hwnd, $standard, $false)
        [void](Wait-For 'preview on the 100% starting display' {
            [TreeDpiSmoke]::MonitorFromWindow($hwnd, 0) -eq $standard.Handle -and [TreeDpiSmoke]::GetDpiForWindow($hwnd) -eq 96
        })
        [TreeDpiSmoke]::Move($hwnd, $standard, $true)
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'radius.spoe')
        Press 'Passive tree'
        Press 'Jewel sockets'
        Press 'Socket 21984'
        Press 'Radius options'
        Press 'Small'
        Expect-Text 'Pixi radius: 0.00 / 1200.00'
        if (!$TreeDpiWebViewInput -and [PreviewSmokeWin32]::GetForegroundWindow() -ne $hwnd) {
            [void][PreviewSmokeWin32]::SetForegroundWindow($hwnd)
            if ([PreviewSmokeWin32]::GetForegroundWindow() -ne $hwnd) {
                [TreeDpiSmoke]::ClickToActivate($hwnd, (Find-TreeRenderer))
            }
            [void](Wait-For 'preview foreground for desktop tree input' { [PreviewSmokeWin32]::GetForegroundWindow() -eq $hwnd })
        }
        $view = Test-TreeMonitor $standard
        Test-TreePointer $view '21984'
        Test-TreeModal

        Expect-Text 'Pixi radius: 0.00 / 1200.00'
        $beforeMove = [TreeDpiSmoke]::Surface((Find-TreeRenderer))
        $view = Test-TreeMonitor $high
        if ($beforeMove -eq [IntPtr]::Zero -or $beforeMove -ne [TreeDpiSmoke]::Surface($view)) { throw 'Moving between displays recreated the NSH tree surface' }
        Test-TreePointer $view '21984'
        Test-TreeModal

        Expect-Text 'Pixi radius: 0.00 / 1200.00'
        $beforeMove = [TreeDpiSmoke]::Surface((Find-TreeRenderer))
        $view = Test-TreeMonitor $standard
        if ($beforeMove -eq [IntPtr]::Zero -or $beforeMove -ne [TreeDpiSmoke]::Surface($view)) { throw 'Returning to the first display recreated the NSH tree surface' }
        Test-TreePointer $view '21984'
        Assert-Offline
        Write-Output "Native tree crossed displays and returned with correct backing resolution, pointer coordinates, and modal stacking. Evidence: $tmp"
        return
    }
    if ($RadiusTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-radius $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Stormweaver radius fixture' }
        $reference = Get-Content (Join-Path $tmp 'radius-reference.json') -Raw | ConvertFrom-Json
        $app = Start-Preview radius.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'radius.spoe')
        Export-SpoeFile (Join-Path $tmp 'radius-before.spoe')
        Press 'Passive tree'
        Press 'Jewel sockets'
        Press ('Socket ' + $reference.nodeId)
        Expect-Text 'Controlled Metamorphosis'
        Expect-Text 'Socketed radius: Medium Ring'
        $format = [Globalization.CultureInfo]::InvariantCulture
        foreach ($choice in $reference.choices) {
            Press 'Radius options'
            Press $choice.label
            $bounds = $choice.inner.ToString('F2', $format) + ' / ' + $choice.outer.ToString('F2', $format)
            Expect-Text ('Pixi radius: ' + $bounds)
            Write-Output ($choice.label + ' Pixi inner / outer world radii match LuaJIT: ' + $bounds)
        }
        Press 'Hide radius preview'
        [void](Wait-For 'preview bounds hidden' { !(Find-Name ('Pixi radius: ' + $bounds)) })
        Press 'Socket 26196'
        Expect-Text 'Empty jewel socket'
        if (Find-Name 'Socketed radius: Medium Ring') { throw 'Previous socket radius survived selection change' }
        Export-SpoeFile (Join-Path $tmp 'radius-after.spoe')
        & node --import tsx native/nsh-preview/smoke-fixtures.ts verify-radius $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Radius preview altered the build' }
        Assert-Offline
        Write-Output "Native jewel radius smoke passed (PoB distance multiplier $($reference.multiplier)). Evidence: $tmp"
        return
    }
    if ($AscendancyTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Stormweaver ascendancy fixture' }
        $app = Start-Preview ascendancy.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
        Press 'Passive tree'
        $separator = ' ' + [char]0xB7 + ' '
        Expect-Text ('Canvas ascendancy: Stormweaver' + $separator + '0')
        Export-SpoeFile (Join-Path $tmp 'ascendancy-before.spoe')
        Press 'Chronomancer'
        Expect-Text ('Canvas ascendancy: Chronomancer' + $separator + '1')
        Export-SpoeFile (Join-Path $tmp 'ascendancy-switched.spoe')
        Press 'Undo tree edit'
        Expect-Text ('Canvas ascendancy: Stormweaver' + $separator + '2')
        Export-SpoeFile (Join-Path $tmp 'ascendancy-undone.spoe')
        & node --import tsx native/nsh-preview/smoke-fixtures.ts verify-ascendancy $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Canonical ascendancy XML verification failed' }
        Assert-Offline
        Write-Output "Pixi projected revisions 0-2: Stormweaver -> Chronomancer -> Stormweaver. Evidence: $tmp"
        return
    }
    if ($JewelTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Stormweaver jewel fixture' }
        $app = Start-Preview jewels.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
        Press 'Passive tree'
        Expect-Text 'https://tree.superpoe.local/index.html'
        Press 'Jewel sockets'
        Press 'Socket 21984'
        $separator = ' ' + [char]0xB7 + ' '
        Expect-Text ('No jewel drawn on tree' + $separator + '0')
        Export-SpoeFile (Join-Path $tmp 'jewel-before.spoe')
        Press 'Edit jewel text'
        Enter-Text 'PoB jewel text' (@('Rarity: RARE', 'Native Smoke Jewel', 'Ruby', 'Implicits: 0', '3% increased maximum Life') -join [Environment]::NewLine)
        Press 'Insert jewel'
        Expect-Text 'Native Smoke Jewel'
        Expect-Text ('Jewel drawn on tree' + $separator + '1')
        Export-SpoeFile (Join-Path $tmp 'jewel-inserted.spoe')
        Press 'Remove jewel'
        Expect-Text 'Empty jewel socket'
        Expect-Text ('No jewel drawn on tree' + $separator + '2')
        Export-SpoeFile (Join-Path $tmp 'jewel-removed.spoe')
        Press 'Undo tree edit'
        Expect-Text 'Native Smoke Jewel'
        Expect-Text ('Jewel drawn on tree' + $separator + '3')
        Export-SpoeFile (Join-Path $tmp 'jewel-undo-remove.spoe')
        Press 'Undo tree edit'
        Expect-Text 'Empty jewel socket'
        Expect-Text ('No jewel drawn on tree' + $separator + '4')
        Export-SpoeFile (Join-Path $tmp 'jewel-undo-insert.spoe')
        & node --import tsx native/nsh-preview/smoke-fixtures.ts verify-jewels $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Canonical jewel XML verification failed' }
        Assert-Offline
        Write-Output "Pixi acknowledged socket 21984 at revisions 0-4: empty -> drawn -> empty -> drawn -> empty. Evidence: $tmp"
        return
    }
    if ($ReportImageTest) {
        . (Join-Path $PSScriptRoot 'smoke-report-images.ps1')
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Stormweaver report fixture' }
        $app = Start-Preview report-images.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
        Press 'Calculate'
        Press 'Damage structure'
        $dps = (Get-Content (Join-Path $tmp 'report-dps.txt') -Raw).Trim()
        Expect-Text $dps
        $damageCopyError = Test-ReportImage (Join-Path $tmp 'damage-structure.png') @(
            'Damage structure', 'Stormweaver file fixture', 'Spark', $dps,
            'damage by type', 'Damage calculation stages', 'Recalculated DPS'
        )
        Press 'Attribute gains'
        Enter-Text 'Filter attributes' 'generic-damage'
        Press 'Run attribute probes'
        Expect-Text 'No matching calculated results.'
        $gainsCopyError = Test-ReportImage (Join-Path $tmp 'attribute-gains.png') @(
            'Attribute gains', 'DPS skills', 'Spark', 'Attack gains', 'damage +1%', '55052.20',
            'Defense gains', '1494.00', 'Cold resistance'
        )
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/tree-webview'
        if ((Test-Path $profile) -or [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Report images unexpectedly started a WebView' }
        Assert-Offline
        if ($damageCopyError -or $gainsCopyError) { throw "Clipboard verification failed: $damageCopyError / $gainsCopyError. PNG evidence: $tmp" }
        Write-Output "Native report image smoke passed. Evidence: $tmp"
        return
    }
    if ($ProbeTest) {
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-probes $tmp $ProbeTest
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare native probe reference' }
        $app = Start-Preview probes.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'probes.spoe')
        Export-SpoeFile (Join-Path $tmp 'probes-before.spoe')
        Press 'Attribute gains'
        Press 'Run attribute probes'
        $reference = Get-Content (Join-Path $tmp 'probe-reference.json') -Raw | ConvertFrom-Json
        foreach ($probe in $reference) {
            Enter-Text 'Filter attributes' $probe.id
            $format = [Globalization.CultureInfo]::InvariantCulture
            $row = $probe.label + ' | +1% | +' + $probe.delta.ToString('F2', $format) + ' | +' + $probe.relative.ToString('F2', $format) + '%'
            Expect-Text $row
            Write-Output ($probe.metric + ' native UI matches individual LuaJIT recalculation: ' + $row)
        }
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/tree-webview'
        if ((Test-Path $profile) -or [PreviewSmokeWin32]::HasWebView($window.Current.NativeWindowHandle)) { throw 'Attribute gains unexpectedly started a WebView' }
        Export-SpoeFile (Join-Path $tmp 'probes-export.spoe')
        & node --import tsx native/nsh-preview/smoke-fixtures.ts verify-probes $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Attribute probe export verification failed' }
        Assert-Offline
        Write-Output "Native attribute gain smoke passed. Evidence: $tmp"
        return
    }
    if ($TreeFixture) {
        $file = (Resolve-Path $TreeFixture).Path
        $app = Start-Preview tree.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile $file
        $hwnd = $window.Current.NativeWindowHandle
        $profile = Join-Path $tmp 'SuperPoE2 NSH Preview/tree-webview'
        if ((Test-Path $profile) -or [PreviewSmokeWin32]::HasWebView($hwnd)) { throw 'Tree WebView was created before entering the tree' }
        Press 'Passive tree'
        Expect-Text 'https://tree.superpoe.local/index.html'
        [void](Wait-For 'isolated WebView2 tree profile' { Test-Path $profile })
        [void](Wait-For 'WebView2 child HWND' { [PreviewSmokeWin32]::HasWebView($hwnd) })
        Write-Output 'No WebView2 profile before entering the tree; Pixi canvas rendered from https://tree.superpoe.local/index.html.'
        Press 'Equipment'
        [void](Wait-For 'tree HWND unmounted' { ![PreviewSmokeWin32]::HasWebView($hwnd) })
        Press 'Passive tree'
        Expect-Text 'https://tree.superpoe.local/index.html'
        [void]$app.CloseMainWindow()
        Expect-Text 'This build has unsaved changes.'
        [void](Wait-For 'tree HWND unmounted by unsaved prompt' { ![PreviewSmokeWin32]::HasWebView($hwnd) })
        Press 'Discard changes'
        if (!$app.WaitForExit(10000)) { throw 'Preview did not close' }
        Write-Output 'Tree tab re-entered successfully; unsaved prompt and window close handled.'
        return
    }
    if ($FromElectron) {
        $file = (Resolve-Path $FromElectron).Path
        $metadata = (Get-Content $file -Raw -Encoding UTF8 | ConvertFrom-Json).data.metadata
        $app = Start-Preview electron-import.log
        $window = Find-Window $app
        Press 'English'
        Open-SpoeFile $file
        if ((Find-Name 'Build name').GetCurrentPattern($valuePattern).Current.Value -ne $metadata.name) { throw 'Electron build metadata did not import' }
        Press 'Calculate'
        [void](Wait-For 'life calculation from Electron file' { $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -match '^Life: [0-9]' } | Select-Object -First 1 } 60)
        Write-Output "NSH native window opened and calculated the Electron export: $($metadata.name)"
        return
    }
    & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare $tmp
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare smoke fixtures' }
    $app = Start-Preview first.log
    $window = Find-Window $app
    Press 'English'
    Enter-Text 'PoB Code' ([IO.File]::ReadAllText((Join-Path $tmp 'fixture.code')))
    Press 'Import PoB Code'
    Expect-Text 'Unsaved'
    Press 'Calculate'
    $stats = Get-Content (Join-Path $tmp 'stats.json') -Raw | ConvertFrom-Json
    foreach ($stat in $stats.PSObject.Properties) {
        $prefix = $stat.Name + ': '
        $item = Wait-For $prefix { $window.FindAll($descendants, $all) | Where-Object { ([string]$_.Current.Name).StartsWith($prefix) } | Select-Object -First 1 } 60
        $value = [double]::Parse($item.Current.Name.Substring($prefix.Length), [Globalization.CultureInfo]::InvariantCulture)
        if ([math]::Abs($value - $stat.Value) -gt [math]::Max(0.000001, [math]::Abs($stat.Value) * 1e-9)) { throw "Parity mismatch for $prefix $value" }
    }
    Write-Output ('PoB Code and LuaJIT parity: ' + ($stats | ConvertTo-Json -Compress))
    Press 'Damage structure'
    $reportDps = [IO.File]::ReadAllText((Join-Path $tmp 'report-dps.txt'))
    Expect-Text $reportDps
    Write-Output ('Native damage structure matches the shared report model: ' + $reportDps)

    Press 'Equipment'
    Press 'Helmet'
    Enter-Text 'Item ID (0 = empty)' '0'
    Press 'Assign item'
    Press 'Skills'
    $firstSkill = Wait-For 'first skill group' {
        $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -match '^10 .+ Spark$' } | Select-Object -First 1
    }
    Press $firstSkill.Current.Name
    Enter-Text 'Gem level' '19'
    # Both editors use Apply; only the edited level has an enabled button.
    $apply = Wait-For 'enabled gem Apply' { $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -eq 'Apply' -and $_.Current.IsEnabled } | Select-Object -First 1 }
    $apply.GetCurrentPattern($invokePattern).Invoke()
    Press 'Configuration'
    Enter-Text 'Search configuration' 'enemyLevel'
    Press 'Enemy Level:'
    Enter-Text 'Enemy Level:' '80'
    Press 'Apply configuration'

    $lua = Wait-For 'LuaJIT child' { Get-CimInstance Win32_Process -Filter "ParentProcessId = $($app.Id) AND Name = 'luajit.exe'" }
    if ($Packaged) {
        $expectedLua = (Resolve-Path (Join-Path $packagedResources 'native/bin/win32-x64/luajit.exe')).Path
        if ($lua.ExecutablePath -ne $expectedLua) { throw 'Packaged preview used LuaJIT outside its own resources' }
        Write-Output 'PASS packaged preview used the LuaJIT executable beside its own application, from a separate working directory.'
    }
    Stop-Process -Id $lua.ProcessId
    Press 'Calculate'
    Expect-Text 'Restart calculation'
    Enter-Text 'Build name' 'Stormweaver native smoke'
    Press 'Save build'
    Expect-Text 'Saved to the preview library.'
    Press 'Restart calculation'
    [void](Wait-For 'recalculated life' { $window.FindAll($descendants, $all) | Where-Object { $_.Current.Name -match '^Life: \d' } | Select-Object -First 1 } 60)
    Write-Output 'Terminated LuaJIT: native edit and save remained available; restart recalculated.'

    Export-SpoeFile (Join-Path $tmp 'edited.spoe')
    & node --import tsx native/nsh-preview/smoke-fixtures.ts verify $tmp
    if ($LASTEXITCODE -ne 0) { throw 'Electron .spoe contract verification failed' }

    Open-SpoeFile (Join-Path $tmp 'fixture.spoe')
    $field = Find-Name 'Build name'
    if ($field.GetCurrentPattern($valuePattern).Current.Value -ne 'Stormweaver file fixture') { throw 'Build metadata did not import' }
    [void]$app.CloseMainWindow()
    Expect-Text 'This build has unsaved changes.'
    Press 'Discard changes'
    if (!$app.WaitForExit(10000)) { throw 'Preview did not close' }

    $app = Start-Preview second.log
    $window = Find-Window $app
    Press 'Stormweaver native smoke'
    Expect-Text 'Saved'
    $field = Find-Name 'Build name'
    if ($field.GetCurrentPattern($valuePattern).Current.Value -ne 'Stormweaver native smoke') { throw 'Saved build did not reopen' }
    [void]$app.CloseMainWindow()
    if (!$app.WaitForExit(10000)) { throw 'Preview did not close after reopening saved build' }
    Assert-Offline
    Write-Output "Windows native smoke passed: PoB Code, .spoe, edit, sidecar recovery, unsaved prompt, cold restart. Evidence: $tmp"
} catch {
    if ($window) { $window.FindAll($descendants, $all) | ForEach-Object { Write-Output $_.Current.Name } }
    Get-ChildItem $tmp -Filter '*.log' | ForEach-Object { Get-Content $_.FullName }
    throw
} finally {
    if ($app -and !$app.HasExited) { Stop-Process -Id $app.Id }
    if ($null -ne $treeDpiCursor) { [TreeDpiSmoke]::RestoreCursor($treeDpiCursor) }
    Pop-Location
}
