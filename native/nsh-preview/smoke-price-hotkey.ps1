# Dot-sourced by smoke.ps1 -PriceHotkeySettingsTest so it uses the same isolated profile and UIA helpers.
Add-Type -AssemblyName System.Windows.Forms
$fixture = Join-Path $PSScriptRoot 'fixtures/windows-price-hotkey-game.cs'
$fixtureExe = Join-Path $tmp 'PathOfExile2_x64.exe'
$keyLog = Join-Path $tmp 'game-keys.log'
$profile = Join-Path $tmp 'SuperPoE2 NSH Preview'
$preference = Join-Path $profile 'price-hotkey.v1.json'
$library = Join-Path $profile 'build-library.v1.json'
$defaultKeys = [byte[]](0x11, 0x44) # Ctrl+D
$customKeys = [byte[]](0x11, 0x10, 0x78) # Ctrl+Shift+F9
$conflictKeys = [byte[]](0x11, 0x10, 0x7A) # Ctrl+Shift+F11
$game = $null
$gameHandle = [IntPtr]::Zero
$savedClipboard = Save-FilterClipboard
$browserArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS

function Hotkey-Fingerprint($Path) {
    $file = Get-Item -LiteralPath $Path
    [ordered]@{ sha256 = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant();
        bytes = $file.Length; lastWriteUtcTicks = [string]$file.LastWriteTimeUtc.Ticks }
}

function Hotkey-Click([IntPtr]$Handle, $Element) {
    $rect = $Element.Current.BoundingRectangle
    if ($Element.Current.IsOffscreen -or $rect.IsEmpty) { throw 'The hotkey test target is offscreen' }
    [PreviewSmokeWin32]::ClickToActivate($Handle, [int]($rect.X + $rect.Width / 2), [int]($rect.Y + $rect.Height / 2))
}

function Hotkey-FocusGame {
    [void](Wait-For 'stable foreground synthetic game HWND' {
        if ([PreviewSmokeWin32]::GetForegroundWindow() -ne $gameHandle) {
            [void][PreviewSmokeWin32]::ShowWindowAsync($gameHandle, 9) # SW_RESTORE
            [void][PreviewSmokeWin32]::SetForegroundWindow($gameHandle)
            if ([PreviewSmokeWin32]::GetForegroundWindow() -ne $gameHandle) {
                try { Hotkey-Click $gameHandle ([System.Windows.Automation.AutomationElement]::FromHandle($gameHandle)) }
                catch [System.Management.Automation.MethodInvocationException] { }
            }
        }
        Start-Sleep -Milliseconds 250
        [PreviewSmokeWin32]::GetForegroundWindow() -eq $gameHandle
    } 5)
}

function Hotkey-CanRegister([uint32]$Modifiers, [uint32]$Key) {
    if (![PreviewSmokeWin32]::RegisterHotKey([IntPtr]::Zero, 74, $Modifiers, $Key)) { return $false }
    [void][PreviewSmokeWin32]::UnregisterHotKey([IntPtr]::Zero, 74)
    $true
}

function Hotkey-FocusRecorder($Current) {
    $label = "Price-check hotkey keys: $Current"
    $recorder = Wait-For 'price-check hotkey recorder' { Find-Name $label } 5
    $mainHandle = [IntPtr]$window.Current.NativeWindowHandle
    if ([PreviewSmokeWin32]::GetForegroundWindow() -ne $mainHandle) {
        $frame = $window.Current.BoundingRectangle
        [PreviewSmokeWin32]::ClickToActivate($mainHandle, [int]($frame.X + $frame.Width / 2), [int]$frame.Y + 18)
    }
    $recorder.SetFocus()
    [void](Wait-For 'focused hotkey recorder' {
        $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
        [PreviewSmokeWin32]::GetForegroundWindow() -eq $mainHandle -and $focused.Current.Name -eq $label
    } 5)
}

function Hotkey-Record([byte[]]$Keys, $Current, $Expected) {
    Hotkey-FocusRecorder $Current
    [PreviewSmokeWin32]::PressKeyChord($Keys, 60)
    [void](Wait-For "recorded $Expected" { Find-Name "Price-check hotkey keys: $Expected" } 5)
}

function Hotkey-Events($Prefix) {
    if (Test-Path -LiteralPath $keyLog) {
        Get-Content -LiteralPath $keyLog | Where-Object { $_.StartsWith($Prefix) }
    }
}

function Hotkey-ExpectCopy([byte[]]$Keys, [uint32]$Modifiers, [uint32]$Key, [int]$Ordinal) {
    Hotkey-FocusGame
    [void](Wait-For 'game-scoped hotkey reservation' { !(Hotkey-CanRegister $Modifiers $Key) } 5)
    $before = [PreviewSmokeWin32]::GetClipboardSequenceNumber()
    [PreviewSmokeWin32]::PressKeyChord($Keys, 180) # Hold modifiers long enough to exercise release before Ctrl+C.
    $field = Find-Edit 'Equipment text'
    $marker = "Hotkey Fixture $Ordinal"
    [void](Wait-For "fixture copy $Ordinal shown in the native price draft" {
        $field.GetCurrentPattern($valuePattern).Current.Value -match "(?m)^$marker\r?$"
    } 8)
    Expect-Text 'Item loaded. The clipboard now contains the copied equipment.'
    $after = [PreviewSmokeWin32]::GetClipboardSequenceNumber()
    if (@(Hotkey-Events 'copy:').Count -ne $Ordinal -or @(Hotkey-Events 'key:67:').Count) {
        throw 'The game did not receive exactly one plain Ctrl+C per hotkey press'
    }
    if ($before -eq $after -or [PreviewSmokeWin32]::GetClipboardOwner() -ne $gameHandle -or
        [System.Windows.Forms.Clipboard]::GetText() -notmatch "(?m)^$marker\r?$") { throw 'The copied item was not kept on the clipboard' }
    if ((Find-Edit 'League ID').GetCurrentPattern($valuePattern).Current.Value -or (Find-Name 'Check official prices').Current.IsEnabled) {
        throw 'The hotkey did more than fill a draft that still requires a season and explicit submission'
    }
    [ordered]@{ copy = $Ordinal; clipboardSequenceBefore = $before; clipboardSequenceAfter = $after; draftMatched = $true }
}

function Hotkey-ExpectPassthrough([byte[]]$Keys, [string]$Event) {
    Hotkey-FocusGame
    $keyCount = @(Hotkey-Events $Event).Count
    $copies = @(Hotkey-Events 'copy:').Count
    $sequence = [PreviewSmokeWin32]::GetClipboardSequenceNumber()
    [PreviewSmokeWin32]::PressKeyChord($Keys, 60)
    [void](Wait-For "direct game input '$Event'" { @(Hotkey-Events $Event).Count -eq $keyCount + 1 } 5)
    if (@(Hotkey-Events 'copy:').Count -ne $copies -or [PreviewSmokeWin32]::GetClipboardSequenceNumber() -ne $sequence) {
        throw "Unexpected clipboard capture while the game received '$Event'"
    }
    $Event
}

function Hotkey-ClosePreview {
    [void]$app.CloseMainWindow()
    if (!$app.WaitForExit(10000)) { throw 'The preview did not exit for the cold launch' }
}

try {
    # The native draft may display the normal market pane. Block DNS in this test's WebView2 profile.
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--no-proxy-server --disable-background-networking --host-resolver-rules="MAP * ~NOTFOUND"'
    Add-Type -Path $fixture -OutputAssembly $fixtureExe -OutputType WindowsApplication
    $game = Start-Process -FilePath $fixtureExe -WorkingDirectory $tmp -PassThru
    $gameHandle = Wait-For 'synthetic POEWindowClass HWND' {
        $game.Refresh()
        if ([PreviewSmokeWin32]::IsPoeWindow($game.MainWindowHandle)) { $game.MainWindowHandle }
    }
    $app = Start-Preview 'price-hotkey.log'
    $window = Find-Window $app
    Press 'English'
    Press 'App settings'
    Expect-Text 'Game price-check hotkey: Ctrl+D'
    Hotkey-FocusRecorder 'Ctrl+D'
    $libraryBefore = Hotkey-Fingerprint $library
    if (Test-Path -LiteralPath $preference) { throw 'Opening settings saved the default unnecessarily' }
    if (!(Hotkey-CanRegister 2 0x44) -or !(Hotkey-CanRegister 6 0x78) -or !(Hotkey-CanRegister 6 0x7A)) {
        throw 'The default, candidate, or conflict-fixture key is already reserved outside the game'
    }
    Press 'App settings'
    $default = Hotkey-ExpectCopy $defaultKeys 2 0x44 1

    Press 'Build workspace'
    Press 'App settings'
    Hotkey-Record $customKeys 'Ctrl+D' 'Ctrl+Shift+F9'
    Press 'Apply price-check hotkey'
    Expect-Text 'Game price-check hotkey: Ctrl+Shift+F9'
    if ((Get-Content -Raw -LiteralPath $preference | ConvertFrom-Json).accelerator -cne 'Ctrl+Shift+F9') {
        throw 'The newly registered chord was not saved'
    }
    $saved = Hotkey-Fingerprint $preference
    Write-Host 'Recorded and saved Ctrl+Shift+F9 in the native settings.'
    [void](Wait-For 'new chord available outside the game' { Hotkey-CanRegister 6 0x78 } 5)
    Press 'App settings'
    $oldPasses = Hotkey-ExpectPassthrough $defaultKeys 'key:68:2'
    $changed = Hotkey-ExpectCopy $customKeys 6 0x78 2

    Press 'Build workspace'
    Press 'App settings'
    Hotkey-Record $conflictKeys 'Ctrl+Shift+F9' 'Ctrl+Shift+F11'
    if (![PreviewSmokeWin32]::RegisterHotKey([IntPtr]::Zero, 73, 6, 0x7A)) { throw 'Could not own the competing hotkey' }
    try {
        Press 'Apply price-check hotkey'
        Expect-Text 'That game hotkey is already in use. The previous hotkey was kept.'
        Expect-Text 'Game price-check hotkey: Ctrl+Shift+F9'
        $afterConflict = Hotkey-Fingerprint $preference
        if (($afterConflict | ConvertTo-Json -Compress) -cne ($saved | ConvertTo-Json -Compress)) {
            throw 'A refused shortcut modified the saved chord'
        }
        Write-Host 'Windows refused Ctrl+Shift+F11 while the test process owned it; the saved chord was unchanged.'
    } finally { [void][PreviewSmokeWin32]::UnregisterHotKey([IntPtr]::Zero, 73) }
    Press 'App settings'
    $conflictPasses = Hotkey-ExpectPassthrough $conflictKeys 'key:122:6'
    $afterRejection = Hotkey-ExpectCopy $customKeys 6 0x78 3
    $warmProcess = $app.Id
    Hotkey-ClosePreview

    $app = Start-Preview 'price-hotkey-cold.log'
    $window = Find-Window $app
    Press 'App settings'
    Expect-Text 'Game price-check hotkey: Ctrl+Shift+F9'
    $recorded = Wait-For 'cold shortcut recorder value' { Find-Name 'Price-check hotkey keys: Ctrl+Shift+F9' } 5
    $actual = $recorded.Current.Name.Substring('Price-check hotkey keys: '.Length)
    Press 'App settings'
    $cold = Hotkey-ExpectCopy $customKeys 6 0x78 4
    $coldProcess = $app.Id
    Hotkey-ClosePreview

    $app = Start-Preview 'price-hotkey-disabled.log' -DisablePriceHotkey
    $window = Find-Window $app
    Press 'App settings'
    Expect-Text 'Game price-check hotkey: Ctrl+Shift+F9'
    Expect-Text 'Start with --price-hotkey to use the game hotkey.'
    $disabledPasses = Hotkey-ExpectPassthrough $customKeys 'key:120:6'
    if (Find-Name 'Equipment text') { throw 'An ordinary launch activated the saved game hotkey' }
    Hotkey-ClosePreview

    $afterCold = Hotkey-Fingerprint $preference
    $libraryAfter = Hotkey-Fingerprint $library
    if (($afterCold | ConvertTo-Json -Compress) -cne ($saved | ConvertTo-Json -Compress) -or
        ($libraryAfter | ConvertTo-Json -Compress) -cne ($libraryBefore | ConvertTo-Json -Compress)) {
        throw 'The cold launch or hotkey setting modified an unrelated or already-saved file'
    }
    $report = [ordered]@{
        runtime = 'Windows native preview'; status = 'pass'; testedUtc = [DateTimeOffset]::UtcNow.ToString('o');
        fixture = @{ executable = $fixtureExe; hwnd = [long]$gameHandle; processId = $game.Id; class = 'POEWindowClass' };
        preview = @{ warmProcessId = $warmProcess; coldProcessId = $coldProcess };
        chords = @{ default = 'Ctrl+D'; applied = 'Ctrl+Shift+F9'; refused = 'Ctrl+Shift+F11'; cold = $actual };
        captures = [ordered]@{ default = $default; changed = $changed; afterConflict = $afterRejection; cold = $cold };
        gameKeyEvents = [IO.File]::ReadAllLines($keyLog); passthrough = @($oldPasses, $conflictPasses, $disabledPasses);
        ordinaryForegroundAllowsRegistration = $true; optInRequired = $true;
        preference = @{ path = $preference; saved = $saved; afterConflict = $afterConflict; afterCold = $afterCold };
        buildLibrary = @{ path = $library; before = $libraryBefore; after = $libraryAfter };
        clipboardMode = 'replace'; officialPriceButtonEnabled = $false
    }
    $reportPath = Join-Path $tmp 'price-hotkey-verification.json'
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    Write-Output "PASS Windows game hotkey: Ctrl+D -> Ctrl+Shift+F9, Ctrl+Shift+F11 rejected, old binding kept, cold restore, four Ctrl+C copies. Evidence: $reportPath"
} finally {
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $browserArgs
    try {
        if ($gameHandle -ne [IntPtr]::Zero -and [PreviewSmokeWin32]::GetClipboardOwner() -eq $gameHandle) {
            Restore-FilterClipboard $savedClipboard
        }
    } finally {
        if ($game -and !$game.HasExited) {
            [void]$game.CloseMainWindow()
            if (!$game.WaitForExit(5000)) { Stop-Process -Id $game.Id }
        }
    }
}
