# Windows PowerShell: run against a debug build or pass -Exe for an unpacked distribution.
[CmdletBinding()]
param(
    [string]$Exe = "$PSScriptRoot\..\target\debug\superpoe-nsh-preview.exe",
    [ValidateRange(3,60)][int]$Seconds = 5,
    [switch]$NoTiles
)
$ErrorActionPreference = 'Stop'
if (Get-Process superpoe-nsh-preview -ErrorAction SilentlyContinue) { throw 'Close the running NSH preview first.' }
$Exe = (Resolve-Path $Exe).Path
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public class TreeInput {
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; }
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window, ref Point p);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int msg, int w, int l);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    static void Send(IntPtr w, int msg, int flags, int x, int y) {
        if (!PostMessage(w, msg, flags, (y << 16) | (x & 65535))) throw new Exception("Cannot send input");
    }
    public static void Run(IntPtr w, int x, int y, int radius, bool zoom, int seconds) {
        Point p = new Point { x=x, y=y };
        if (!ScreenToClient(w, ref p)) throw new Exception("Missing window");
        Send(w, 0x200, 0, p.x, p.y);
        if (!zoom) Send(w, 0x201, 1, p.x, p.y);
        var timer = Stopwatch.StartNew();
        int last = -1;
        while (timer.ElapsedMilliseconds < seconds * 1000) {
            int ms = (int)timer.ElapsedMilliseconds;
            if (zoom) {
                // Wheel messages take screen coordinates. Six steps each way, anchored at the canvas centre.
                int step = ms / 80;
                if (step != last) Send(w, 0x20a, (step % 12 < 6 ? 120 : -120) << 16, x, y);
                last = step;
            } else {
                double angle = ms * Math.PI / 1000;
                Send(w, 0x200, 1, p.x + (int)(radius*Math.Sin(angle)), p.y + (int)(radius*Math.Cos(angle)));
            }
            Thread.Sleep(4);
        }
        if (!zoom) Send(w, 0x202, 0, p.x, p.y);
    }
}
'@
function Await-UI($label, $read) {
    $time = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ($app.HasExited) { throw "Preview exited: $($app.ExitCode)" }
        $value = & $read
        if ($value) { return $value }
        Start-Sleep -Milliseconds 100
    } while ($time.Elapsed.TotalSeconds -lt 25)
    throw "Timeout: $label"
}
function Find-UI($label) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $label)
    Await-UI $label {
        foreach ($el in $window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition)) {
            if ($el.Current.IsEnabled) { return $el }
        }
    }
}
function Press($name) { (Find-UI $name).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Milliseconds 200 }
function Samples { @(Get-Content $log | Where-Object { $_ -match 'fps \d+/\d+ .*gap ' }) }

$dir = New-Item -Type Directory -Path (Join-Path $env:TEMP "superpoe-tree-$([guid]::NewGuid())")
$log = Join-Path $dir 'frames.log'
$previous = [TreeInput]::SetThreadDpiAwarenessContext([IntPtr](-4))
try {
    $start = [Diagnostics.ProcessStartInfo]::new($Exe)
    $start.UseShellExecute = $false
    $start.EnvironmentVariables['APPDATA'] = $dir.FullName
    $start.EnvironmentVariables['NSH_FPS'] = 'hidden'
    $start.EnvironmentVariables['NSH_CANVAS_TILES'] = if ($NoTiles) { '0' } else { '1' }
    $start.EnvironmentVariables['SUPERPOE_NSH_TREE_WEBVIEW'] = '0'
    $start.EnvironmentVariables['SUPERPOE_NSH_TREE_DPI_SMOKE'] = '0'
    $start.RedirectStandardError = $true
    $app = [Diagnostics.Process]::Start($start)
    $stream = [IO.File]::Open($log, 'Create', 'Write', 'ReadWrite')
    $copy = $app.StandardError.BaseStream.CopyToAsync($stream, 4096)
    # The timer overlay can acquire a handle before the build window.
    $owner = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$app.Id)
    $launcher = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, '新建构筑')
    $window = Await-UI 'build window' {
        foreach ($candidate in [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $owner)) {
            if ($candidate.FindFirst([Windows.Automation.TreeScope]::Descendants, $launcher)) { return $candidate }
        }
    }
    $hwnd = [IntPtr]$window.Current.NativeWindowHandle
    Press '新建构筑'; Press '女巫'; Press '下一步'; Press '巫妖'; Press '下一步'
    (Find-UI '新构筑名称').GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('Tree benchmark')
    Press '创建构筑'; Press '天赋'
    [void](Find-UI '天赋树')
    Start-Sleep -Seconds 5
    $app.Refresh()
    Write-Host "Tiles=$($start.EnvironmentVariables['NSH_CANVAS_TILES']), initial working set $([math]::Round($app.WorkingSet64/1MB)) MiB"
    foreach ($phase in 'pan','zoom') {
        # Read screen coordinates after layout and any initial per-monitor DPI adjustment.
        $canvas = (Find-UI '天赋树').Current
        $rect = $canvas.BoundingRectangle
        if ($canvas.IsOffscreen -or $rect.Width -lt 400 -or $rect.Height -lt 300) { throw "Invalid tree bounds: $rect" }
        Write-Host "$phase tree $rect"
        $stream.Flush()
        $count = @(Samples).Count
        [TreeInput]::Run($hwnd, $rect.X+$rect.Width/2, $rect.Y+$rect.Height/2, [math]::Min(300, $rect.Height*0.38), ($phase -eq 'zoom'), ($Seconds+4))
        $stream.Flush()
        # FPS covers one second but gap statistics retain 120 frames. Warm up each input phase.
        $rows = @(Samples | Select-Object -Skip ($count+3) | Select-Object -Last $Seconds)
        if ($rows.Count -lt $Seconds-1) { throw "Too few NSH samples: $phase ($($rows.Count))" }
        $p95 = $max = $frames = $slots = 0
        foreach ($row in $rows) {
            Write-Verbose "$phase $row"
            if ($row -notmatch 'fps (\d+)/(\d+) .*gap [\d.]+/[\d.]+/([\d.]+)/([\d.]+)') { throw $row }
            $frames += [int]$Matches[1]; $slots += [int]$Matches[2]
            $p95 = [math]::Max([double]$p95, [double]$Matches[3]); $max = [math]::Max([double]$max, [double]$Matches[4])
        }
        if (!$frames -or !$slots -or $app.HasExited) { throw "No frames for $phase; keep the preview visible." }
        if ((Find-UI '天赋树').Current.BoundingRectangle -ne $rect) { throw "Window moved during $phase; rerun the test." }
        [pscustomobject]@{ Phase=$phase; Samples=$rows.Count; FPS=[math]::Round($frames/$rows.Count,1); RefreshHz=[math]::Round($slots/$rows.Count,1);
            WorstP95Ms=$p95; MaxGapMs=$max; UnusedRefreshPct=[math]::Round(100*[math]::Max(0.0,1-$frames/$slots),1) }
    }
} catch {
    if ($stream) { $stream.Flush(); Get-Content $log -Tail 4 | Write-Warning }
    throw
} finally {
    [void][TreeInput]::SetThreadDpiAwarenessContext($previous)
    if ($app -and !$app.HasExited) {
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(2000)) { $app.Kill(); $app.WaitForExit() }
    }
    if ($copy) { [void]$copy.Wait(2000) }
    if ($stream) { $stream.Dispose() }
    Remove-Item $dir.FullName -Recurse -Force
}
