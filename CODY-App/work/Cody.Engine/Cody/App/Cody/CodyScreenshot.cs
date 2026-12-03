using System;
using System.Runtime.InteropServices;

namespace HeyClicky.App.Cody;

internal static class CodyScreenshot
{
    // Read the last external app even when the Island owns keyboard focus.
    // Capture remains the visible desktop: never render hidden document pages.
    internal static object Context()
    {
        DwmFlush();
        var app = CodyDrawingOwner.Capture();
        if (app == null) return new { window = (object)null };
        if (DwmGetWindowAttribute(app.WindowHandle, 9, out Rect r, Marshal.SizeOf<Rect>()) != 0 &&
            !GetWindowRect(app.WindowHandle, out r)) return new { window = (object)null };
        return new { window = (object)new { x = r.Left, y = r.Top, width = r.Right-r.Left, height = r.Bottom-r.Top,
            handle = app.WindowHandle.ToString(), processId = app.ProcessId } };
    }
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("dwmapi.dll")] private static extern int DwmFlush();
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(nint window, int attribute, out Rect rect, int size);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint window, out Rect rect);
}
