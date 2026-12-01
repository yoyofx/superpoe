# Loaded by smoke.ps1 -TreeDpiTest. Uses real monitor geometry and HWND input.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class TreeDpiSmoke {
    [StructLayout(LayoutKind.Sequential)] public struct Rect {
        public int Left, Top, Right, Bottom;
        public int Width { get { return Right - Left; } }
        public int Height { get { return Bottom - Top; } }
    }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
    public class Monitor { public IntPtr Handle; public Rect Bounds; public int Scale; }
    delegate bool MonitorCallback(IntPtr handle, IntPtr dc, ref Rect bounds, IntPtr data);
    delegate bool ChildCallback(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorCallback callback, IntPtr data);
    [DllImport("shcore.dll")] static extern int GetScaleFactorForMonitor(IntPtr monitor, out int scale);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll", SetLastError=true)] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr hwnd, ChildCallback callback, IntPtr data);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder buffer, int size);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll", SetLastError=true)] static extern bool GetClientRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll", SetLastError=true)] static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll", SetLastError=true)] static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);

    static IntPtr PerMonitor() { return SetThreadDpiAwarenessContext(new IntPtr(-4)); }
    public static Monitor[] Monitors() {
        var previous = PerMonitor();
        try {
            var result = new List<Monitor>();
            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr monitor, IntPtr dc, ref Rect bounds, IntPtr data) {
                int scale;
                if (GetScaleFactorForMonitor(monitor, out scale) == 0)
                    result.Add(new Monitor { Handle = monitor, Bounds = bounds, Scale = scale });
                return true;
            }, IntPtr.Zero);
            return result.ToArray();
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
    public static void Move(IntPtr hwnd, Monitor monitor, bool initial = false) {
        var previous = PerMonitor();
        try {
            // Size the 100% starting window once. A move-only transition lets
            // WM_DPICHANGED scale that size exactly once on the target screen.
            if (!SetWindowPos(hwnd, IntPtr.Zero, monitor.Bounds.Left + 40, monitor.Bounds.Top + 40, 1200, 690, initial ? 0x0014u : 0x0015u))
                throw new Win32Exception();
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
    public static IntPtr Renderer(IntPtr hwnd) {
        IntPtr result = IntPtr.Zero;
        EnumChildWindows(hwnd, (child, data) => {
            var name = new StringBuilder(80);
            GetClassName(child, name, name.Capacity);
            if (name.ToString() == "Chrome_RenderWidgetHostHWND" && IsWindowVisible(child)) result = child;
            return result == IntPtr.Zero;
        }, IntPtr.Zero);
        return result;
    }
    public static Rect Client(IntPtr hwnd) {
        var previous = PerMonitor();
        try { Rect rect; if (!GetClientRect(hwnd, out rect)) throw new Win32Exception(); return rect; }
        finally { SetThreadDpiAwarenessContext(previous); }
    }
    static IntPtr Coordinates(int x, int y) { return new IntPtr((x & 0xffff) | ((y & 0xffff) << 16)); }
    static void Mouse(IntPtr target, uint message, int state, IntPtr position) {
        if (!PostMessage(target, message, new IntPtr(state), position)) throw new Win32Exception();
    }
    public static IntPtr Surface(IntPtr renderer) {
        for (var ancestor = GetParent(renderer); ancestor != IntPtr.Zero; ancestor = GetParent(ancestor)) {
            var name = new StringBuilder(80);
            GetClassName(ancestor, name, name.Capacity);
            if (name.ToString() == "Static") return ancestor;
        }
        return IntPtr.Zero;
    }
    public static void TestInput(IntPtr renderer, int command, bool center) {
        var rect = Client(renderer);
        var surface = Surface(renderer);
        if (surface == IntPtr.Zero) throw new Exception("Could not find the NSH WebView2 host window");
        Mouse(surface, 0x8053, command, center ? Coordinates(rect.Width / 2, rect.Height / 2) : Coordinates(1, 1));
    }
    public static void Hover(IntPtr hwnd, bool center) {
        var rect = Client(hwnd);
        Mouse(hwnd, 0x0200, 0, center ? Coordinates(rect.Width / 2, rect.Height / 2) : Coordinates(1, 1));
    }
    public static void ClickCenter(IntPtr hwnd) {
        var rect = Client(hwnd);
        var center = Coordinates(rect.Width / 2, rect.Height / 2);
        Mouse(hwnd, 0x0201, 1, center);
        Mouse(hwnd, 0x0202, 0, center);
    }
    public static void ZoomCenter(IntPtr hwnd) {
        var previous = PerMonitor();
        try {
            Rect rect;
            if (!GetClientRect(hwnd, out rect)) throw new Win32Exception();
            var center = new Point { X = rect.Width / 2, Y = rect.Height / 2 };
            if (!ClientToScreen(hwnd, ref center)) throw new Win32Exception();
            Mouse(hwnd, 0x020a, 120 << 16, Coordinates(center.X, center.Y));
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
}
'@

function Last-TreeDiagnostic($Tag) {
    $line = Get-Content (Join-Path $tmp 'tree-dpi.log') | Where-Object {
        $_.StartsWith("NSH tree $Tag ") -and $_.EndsWith('}')
    } | Select-Object -Last 1
    if ($line) { return $line.Substring("NSH tree $Tag ".Length) | ConvertFrom-Json }
}

function Count-TreeSelections {
    @(Get-Content (Join-Path $tmp 'tree-dpi.log') | Where-Object { $_.StartsWith('NSH tree selection ') -and $_.EndsWith('}') }).Count
}

function Find-TreeRenderer {
    Wait-For 'visible Chromium render HWND' {
        $handle = [TreeDpiSmoke]::Renderer($hwnd)
        if ($handle -ne [IntPtr]::Zero) { $handle }
    }
}

function Test-TreeMonitor($Monitor) {
    [TreeDpiSmoke]::Move($hwnd, $Monitor, $false)
    $dpi = [int][Math]::Round($Monitor.Scale * 96 / 100)
    [void](Wait-For "window on the $($Monitor.Scale)% display" {
        [TreeDpiSmoke]::MonitorFromWindow($hwnd, 0) -eq $Monitor.Handle -and [TreeDpiSmoke]::GetDpiForWindow($hwnd) -eq $dpi
    })
    $view = Find-TreeRenderer
    $metric = Wait-For "Pixi buffer at $($Monitor.Scale)%" {
        $sample = Last-TreeDiagnostic viewport
        $client = [TreeDpiSmoke]::Client($view)
        $expected = $Monitor.Scale / 100
        if ($sample -and $sample.height -ge 100 -and [Math]::Abs($sample.dpr - $expected) -lt 0.01 -and
            [Math]::Abs($sample.bufferWidth - $sample.width * $sample.dpr) -le 2 -and
            [Math]::Abs($sample.bufferHeight - $sample.height * $sample.dpr) -le 2 -and
            [Math]::Abs($sample.bufferWidth - $client.Width) -le 2 -and
            [Math]::Abs($sample.bufferHeight - $client.Height) -le 2) { $sample }
    }
    Write-Host ('Monitor {0}x{1} at ({2},{3}), {4}%: HWND DPI {5}, WebView DPR {6}, viewport {7}x{8} CSS, Pixi buffer {9}x{10} physical pixels.' -f
        $Monitor.Bounds.Width, $Monitor.Bounds.Height, $Monitor.Bounds.Left, $Monitor.Bounds.Top,
        $Monitor.Scale, $dpi, $metric.dpr, $metric.width, $metric.height, $metric.bufferWidth, $metric.bufferHeight)
    return $view
}

function Test-TreePointer($View, $NodeId) {
    Send-TreePointer $View 1 $false
    [void](Wait-For 'mouse leaves the test socket' { (Last-TreeDiagnostic viewport).hoveredNode -ne $NodeId })
    Send-TreePointer $View 1 $true
    $metric = Wait-For "pointer hits socket $NodeId" {
        $item = Last-TreeDiagnostic viewport
        if ($item.hoveredNode -eq $NodeId) { $item }
    }
    $client = [TreeDpiSmoke]::Client($View)
    $x = [Math]::Floor($client.Width / 2) / $metric.dpr
    $y = [Math]::Floor($client.Height / 2) / $metric.dpr
    if ($metric.pointer.Count -ne 2 -or [Math]::Abs($metric.pointer[0] - $x) -gt 1 -or [Math]::Abs($metric.pointer[1] - $y) -gt 1) {
        throw "Pointer CSS coordinates $($metric.pointer -join ', ') did not match client pixels divided by DPR ($x, $y)"
    }
    $before = Count-TreeSelections
    Send-TreePointer $View 2 $true
    [void](Wait-For 'click selects the socket' {
        (Count-TreeSelections) -gt $before -and (Last-TreeDiagnostic selection).nodeId -eq $NodeId
    })
    Send-TreePointer $View 3 $true
    $changed = Wait-For 'wheel updates Pixi zoom' {
        $item = Last-TreeDiagnostic viewport
        if ($item.zoom -gt $metric.zoom) { $item }
    }
    Send-TreePointer $View 1 $false
    [void](Wait-For 'mouse leaves the zoomed socket' { (Last-TreeDiagnostic viewport).hoveredNode -ne $NodeId })
    Send-TreePointer $View 1 $true
    [void](Wait-For 'cursor-anchored zoom retains socket hit' { (Last-TreeDiagnostic viewport).hoveredNode -eq $NodeId })
    Write-Output ("Pointer hit and selected socket $NodeId; wheel zoom $($metric.zoom) -> $($changed.zoom) retained the hit.")
}

function Send-TreePointer($View, [int]$Command, [bool]$Center) {
    if ($TreeDpiWebViewInput) { [TreeDpiSmoke]::TestInput($View, $Command, $Center); return }
    switch ($Command) {
        1 { [TreeDpiSmoke]::Hover($View, $Center) }
        2 { [TreeDpiSmoke]::ClickCenter($View) }
        3 { [TreeDpiSmoke]::ZoomCenter($View) }
    }
}

function Test-TreeModal {
    [void]$app.CloseMainWindow()
    Expect-Text 'This build has unsaved changes.'
    [void](Wait-For 'tree child removed below the NSH modal' { ![PreviewSmokeWin32]::HasWebView($hwnd) })
    Press 'Cancel'
    [void](Find-TreeRenderer)
    Write-Output 'Native unsaved modal had no WebView2 child above it; Cancel restored the tree.'
}
