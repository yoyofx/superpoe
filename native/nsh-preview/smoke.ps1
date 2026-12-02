param(
    [string]$Exe = "$PSScriptRoot/target/debug/superpoe-nsh-preview.exe",
    [switch]$Packaged,
    [string]$InstallerBuildData,
    [switch]$InstallerBuildSeed,
    [string]$InstallerVersion,
    [ValidateSet('seed', 'bad-signature', 'bad-download', 'locked', 'install', 'cold')][string]$UpdateTest,
    [string]$UpdateTestData,
    [switch]$BackupTest,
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
    [ValidateSet('seed', 'restart', 'live', 'clear', 'after-clear', 'equipment-export', 'equipment-restore')][string]$MarketTestPhase,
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
        if ($MarketTestPhase -eq 'equipment-restore') {
            function Equipment-FileHash([string]$path) {
                $algorithm = [Security.Cryptography.SHA256]::Create()
                $stream = [IO.File]::OpenRead($path)
                try { return [Convert]::ToBase64String($algorithm.ComputeHash($stream)) }
                finally { $stream.Dispose(); $algorithm.Dispose() }
            }
            function Select-EquipmentBackup([string]$file) {
                Press ('Restore backup' + [char]0x2026)
                Dialog-Path (Join-Path $tmp $file)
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
            Expect-Text 'Restored 0 builds; kept 0 existing. Equipment: restored 2; kept 1. Live targets: restored 1 paused; kept 1.'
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
            Expect-Text 'Local China item'
            Expect-Text '91 exalted'
            Expect-Text 'Legacy verified item'
            Expect-Text 'Awaiting PoB conversion'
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
            Write-Output 'PASS Windows equipment restore: both realms visible after cold restart, normalized item opens price draft, local conflict retained, invalid backups made no writes.'
            Write-Output 'PASS Windows Live backup: one target restored paused, same-realm legacy conflict retained, both paused after cold restart, bad hash and credential field rejected without writes or reconnect.'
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
        Test-MarketSearch 'global'
        if ($MarketTestPhase -eq 'restart') { Test-PriceCheck 'global' }
        Press 'China realm'
        Expect-MarketRequest 'cn'
        if ($MarketTestPhase -eq 'restart') {
            Test-PriceCheck 'cn'
            Press 'Close listing panel'
        }
        Test-MarketSearch 'cn'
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
        if ($TreeDpiWebViewInput) { Write-Output 'Input path: WebView2 test dispatcher (physical client pixels mapped using the controller scale).' }
        & node --import tsx native/nsh-preview/smoke-fixtures.ts prepare-radius $tmp
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare Stormweaver DPI fixture' }
        $previousDiagnostics = $env:SUPERPOE_NSH_TREE_DPI_SMOKE
        $env:SUPERPOE_NSH_TREE_DPI_SMOKE = '1'
        try { $app = Start-Preview tree-dpi.log }
        finally { $env:SUPERPOE_NSH_TREE_DPI_SMOKE = $previousDiagnostics }
        $window = Find-Window $app
        $hwnd = $window.Current.NativeWindowHandle
        [TreeDpiSmoke]::Move($hwnd, $standard, $true)
        Press 'English'
        Open-SpoeFile (Join-Path $tmp 'radius.spoe')
        Press 'Passive tree'
        Press 'Jewel sockets'
        Press 'Socket 21984'
        Press 'Radius options'
        Press 'Small'
        Expect-Text 'Pixi radius: 0.00 / 1200.00'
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
    Pop-Location
}
