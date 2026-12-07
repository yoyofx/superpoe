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
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MouseInput {
        public int X, Y;
        public uint Data, Flags, Time;
        public UIntPtr ExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint Type; public MouseInput Mouse; }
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
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr child);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int metric);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll", SetLastError=true)] static extern bool GetClientRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll", SetLastError=true)] static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll", SetLastError=true)] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll", SetLastError=true)] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, Input[] inputs, int size);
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
        TestInput(renderer, command, center ? rect.Width / 2 : 1, center ? rect.Height / 2 : 1);
    }
    public static void TestInput(IntPtr renderer, int command, int x, int y) {
        var surface = Surface(renderer);
        if (surface == IntPtr.Zero) throw new Exception("Could not find the NSH WebView2 host window");
        Mouse(surface, 0x8053, command, Coordinates(x, y));
    }
    public static Point CursorPosition() {
        var previous = PerMonitor();
        try { Point point; if (!GetCursorPos(out point)) throw new Win32Exception(); return point; }
        finally { SetThreadDpiAwarenessContext(previous); }
    }
    public static void RestoreCursor(Point point) {
        var previous = PerMonitor();
        try { SetCursorPos(point.X, point.Y); }
        finally { SetThreadDpiAwarenessContext(previous); }
    }
    static Input MouseEvent(uint flags, uint data = 0) {
        return new Input { Mouse = new MouseInput { Flags = flags, Data = data } };
    }
    static int AbsoluteCoordinate(int point, int origin, int extent) {
        return (int)(((point - (long)origin) * 65536 + extent - 1) / extent);
    }
    static Input MoveEvent(Point point) {
        const uint AbsoluteVirtualDesktopMove = 0x0001 | 0x2000 | 0x4000 | 0x8000;
        return new Input { Mouse = new MouseInput {
            X = AbsoluteCoordinate(point.X, GetSystemMetrics(76), GetSystemMetrics(78)),
            Y = AbsoluteCoordinate(point.Y, GetSystemMetrics(77), GetSystemMetrics(79)),
            Flags = AbsoluteVirtualDesktopMove,
        } };
    }
    public static void ClickPoint(IntPtr hwnd, int x, int y) {
        var previous = PerMonitor();
        try {
            var point = new Point { X = x, Y = y };
            var hit = WindowFromPoint(point);
            if (hit != hwnd && !IsChild(hwnd, hit))
                throw new InvalidOperationException("The preview is obstructed at the test point");
            var input = new[] { MoveEvent(point), MouseEvent(0x0002), MouseEvent(0x0004) };
            if (SendInput((uint)input.Length, input, Marshal.SizeOf(typeof(Input))) != input.Length)
                throw new Win32Exception();
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
    public static void WheelPoint(IntPtr hwnd, int x, int y, int delta) {
        var previous = PerMonitor();
        try {
            var point = new Point { X = x, Y = y };
            var hit = WindowFromPoint(point);
            if (hit != hwnd && !IsChild(hwnd, hit))
                throw new InvalidOperationException("The preview is obstructed at the wheel point");
            SendMouse(MoveEvent(point), MouseEvent(0x0800, unchecked((uint)delta)));
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
    static void SendMouse(params Input[] input) {
        if (SendInput((uint)input.Length, input, Marshal.SizeOf(typeof(Input))) != input.Length)
            throw new Win32Exception();
    }
    public static void DragPoint(IntPtr hwnd, int x, int y, int endX, int endY) {
        var previous = PerMonitor();
        try {
            var start = new Point { X = x, Y = y };
            var hit = WindowFromPoint(start);
            if (hit != hwnd && !IsChild(hwnd, hit))
                throw new InvalidOperationException("The preview is obstructed at the drag point");
            SendMouse(MoveEvent(start), MouseEvent(0x0002));
            try {
                for (var step = 1; step <= 8; step++) {
                    System.Threading.Thread.Sleep(35);
                    SendMouse(MoveEvent(new Point { X = x + (endX - x) * step / 8, Y = y + (endY - y) * step / 8 }));
                }
                System.Threading.Thread.Sleep(70);
            } finally { SendMouse(MouseEvent(0x0004)); }
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
    public static void ClickToActivate(IntPtr main, IntPtr renderer) {
        DesktopInput(main, renderer, 2, true, true);
    }
    public static void DesktopInput(IntPtr main, IntPtr renderer, int command, bool center) {
        DesktopInput(main, renderer, command, center, false);
    }
    static void DesktopInput(IntPtr main, IntPtr renderer, int command, bool center, bool activate) {
        var previous = PerMonitor();
        try {
            Rect rect;
            if (!GetClientRect(renderer, out rect)) throw new Win32Exception();
            var point = new Point { X = center ? rect.Width / 2 : 1, Y = center ? rect.Height / 2 : 1 };
            if (!ClientToScreen(renderer, ref point)) throw new Win32Exception();
            var surface = Surface(renderer);
            var hit = WindowFromPoint(point);
            if (surface == IntPtr.Zero || (hit != surface && !IsChild(surface, hit)))
                throw new InvalidOperationException("The test tree is obstructed at the target screen point");
            if (!activate && GetForegroundWindow() != main)
                throw new InvalidOperationException("The preview must stay in the foreground for desktop input");
            // A single input batch keeps the screen move and click or wheel together.
            var move = MoveEvent(point);
            Input[] input;
            switch (command) {
                case 1: input = new[] { move }; break;
                case 2: input = new[] { move, MouseEvent(0x0002), MouseEvent(0x0004) }; break;
                case 3: input = new[] { move, MouseEvent(0x0800, 120) }; break;
                default: throw new ArgumentOutOfRangeException("command");
            }
            if (SendInput((uint)input.Length, input, Marshal.SizeOf(typeof(Input))) != input.Length)
                throw new Win32Exception();
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
}
'@

function Tree-DiagnosticLines($Tag, $Log = 'tree-dpi.log') {
    Get-Content (Join-Path $tmp $Log) | Where-Object {
        $_.StartsWith("NSH tree $Tag ") -and $_.EndsWith('}')
    }
}

function Last-TreeDiagnostic($Tag, $Log = 'tree-dpi.log') {
    $line = Tree-DiagnosticLines $Tag $Log | Select-Object -Last 1
    if ($line) { return $line.Substring("NSH tree $Tag ".Length) | ConvertFrom-Json }
}

function Count-TreeSelections {
    @(Tree-DiagnosticLines selection).Count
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

function Wait-TreeCenterHit($View, $NodeId, $Description) {
    $before = @(Tree-DiagnosticLines viewport).Count
    $client = [TreeDpiSmoke]::Client($View)
    Send-TreePointer $View 1 $true
    # Check new events so later cursor motion cannot overwrite a validated hit.
    Wait-For $Description {
        foreach ($line in (Tree-DiagnosticLines viewport | Select-Object -Skip $before)) {
            $item = $line.Substring('NSH tree viewport '.Length) | ConvertFrom-Json
            if ($item.hoveredNode -ne $NodeId -or $item.pointer.Count -ne 2) { continue }
            $x = [Math]::Floor($client.Width / 2) / $item.dpr
            $y = [Math]::Floor($client.Height / 2) / $item.dpr
            if ([Math]::Abs($item.pointer[0] - $x) -le 1 -and [Math]::Abs($item.pointer[1] - $y) -le 1) { return $item }
        }
    }
}

function Test-TreePointer($View, $NodeId) {
    Send-TreePointer $View 1 $false
    [void](Wait-For 'mouse leaves the test socket' { (Last-TreeDiagnostic viewport).hoveredNode -ne $NodeId })
    $metric = Wait-TreeCenterHit $View $NodeId "pointer hits socket $NodeId at the expected CSS center"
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
    [void](Wait-TreeCenterHit $View $NodeId 'cursor-anchored zoom retains the centered socket hit')
    Write-Output ("Pointer hit and selected socket $NodeId at CSS ($($metric.pointer -join ', ')); wheel zoom $($metric.zoom) -> $($changed.zoom) retained the hit.")
}

function Send-TreePointer($View, [int]$Command, [bool]$Center) {
    if ($TreeDpiWebViewInput) { [TreeDpiSmoke]::TestInput($View, $Command, $Center); return }
    [TreeDpiSmoke]::DesktopInput($hwnd, $View, $Command, $Center)
}

function Test-TreeModal {
    [void]$app.CloseMainWindow()
    Expect-Text 'This build has unsaved changes.'
    [void](Wait-For 'tree child removed below the NSH modal' { ![PreviewSmokeWin32]::HasWebView($hwnd) })
    Press 'Cancel'
    [void](Find-TreeRenderer)
    Write-Output 'Native unsaved modal had no WebView2 child above it; Cancel restored the tree.'
}
