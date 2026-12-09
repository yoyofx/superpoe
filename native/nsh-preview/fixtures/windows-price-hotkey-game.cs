// A standalone window and clipboard writer for the NSH Windows hotkey smoke.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

internal static class PriceHotkeyGame
{
    private const uint KeyDown = 0x0100, SystemKeyDown = 0x0104, Destroy = 0x0002;
    private const uint UnicodeText = 13, Movable = 2;
    private static readonly WindowProc Procedure = ProcessMessage;
    private static readonly string Log = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "game-keys.log");
    private static int copies;

    [STAThread]
    private static void Main()
    {
        IntPtr instance = GetModuleHandle(null);
        var windowClass = new WindowClass { Procedure = Procedure, Instance = instance, Name = "POEWindowClass" };
        if (RegisterClass(ref windowClass) == 0) throw new System.ComponentModel.Win32Exception();
        IntPtr window = CreateWindowEx(0, windowClass.Name, "SuperPoE2 synthetic game — hotkey smoke",
            0x10CF0000, 60, 100, 520, 220, IntPtr.Zero, IntPtr.Zero, instance, IntPtr.Zero);
        if (window == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
        Message message;
        while (GetMessage(out message, IntPtr.Zero, 0, 0) > 0) DispatchMessage(ref message);
    }

    private static IntPtr ProcessMessage(IntPtr window, uint message, IntPtr key, IntPtr bits)
    {
        if (message == Destroy) PostQuitMessage(0);
        if ((message == KeyDown || message == SystemKeyDown) && (bits.ToInt64() & (1L << 30)) == 0)
        {
            int modifiers = (GetKeyState(0x12) < 0 ? 1 : 0) | (GetKeyState(0x11) < 0 ? 2 : 0)
                | (GetKeyState(0x10) < 0 ? 4 : 0) | (GetKeyState(0x5B) < 0 || GetKeyState(0x5C) < 0 ? 8 : 0);
            int vk = key.ToInt32();
            if (vk == 0x43 && modifiers == 2)
            {
                CopyEquipment(window, ++copies);
                Record("copy:" + copies);
            }
            else if (vk == 0x43 || vk == 0x44 || vk == 0x78 || vk == 0x7A)
            {
                Record("key:" + vk + ":" + modifiers);
            }
        }
        return DefWindowProc(window, message, key, bits);
    }

    private static void CopyEquipment(IntPtr window, int copy)
    {
        string item = "Item Class: Rings\r\nRarity: Rare\r\nHotkey Fixture " + copy
            + "\r\nGold Ring\r\n--------\r\nItem Level: 75\0";
        for (int attempt = 0; !OpenClipboard(window); attempt++)
        {
            if (attempt == 15) throw new System.ComponentModel.Win32Exception();
            Thread.Sleep(10);
        }
        try
        {
            if (!EmptyClipboard()) throw new System.ComponentModel.Win32Exception();
            IntPtr storage = GlobalAlloc(Movable, new UIntPtr((uint)(item.Length * sizeof(char))));
            if (storage == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
            try
            {
                IntPtr data = GlobalLock(storage);
                if (data == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
                try { Marshal.Copy(item.ToCharArray(), 0, data, item.Length); }
                finally { GlobalUnlock(storage); }
                if (SetClipboardData(UnicodeText, storage) == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
                storage = IntPtr.Zero; // Clipboard owns it after a successful publish.
            }
            finally { if (storage != IntPtr.Zero) GlobalFree(storage); }
        }
        finally { CloseClipboard(); }
    }

    private static void Record(string line)
    {
        using (var file = new FileStream(Log, FileMode.Append, FileAccess.Write, FileShare.ReadWrite))
        using (var writer = new StreamWriter(file)) writer.WriteLine(line);
    }

    private delegate IntPtr WindowProc(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WindowClass
    {
        public uint Style;
        public WindowProc Procedure;
        public int ClassExtra, WindowExtra;
        public IntPtr Instance, Icon, Cursor, Background;
        public string Menu, Name;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Message
    {
        public IntPtr Window;
        public uint Id;
        public IntPtr WParam, LParam;
        public uint Time;
        public int X, Y;
        public uint Private;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern ushort RegisterClass(ref WindowClass windowClass);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr CreateWindowEx(uint ex, string className, string title, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr argument);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr DefWindowProc(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetMessage(out Message message, IntPtr window, uint min, uint max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr DispatchMessage(ref Message message);
    [DllImport("user32.dll")] private static extern void PostQuitMessage(int code);
    [DllImport("user32.dll")] private static extern short GetKeyState(int key);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool OpenClipboard(IntPtr window);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool EmptyClipboard();
    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetClipboardData(uint format, IntPtr memory);
    [DllImport("user32.dll")] private static extern bool CloseClipboard();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GlobalLock(IntPtr memory);
    [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr memory);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalFree(IntPtr memory);
}
