using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

namespace HeyClicky.App.Cody;

internal static class CodyWordFocus
{
    // An explicit Word destination takes precedence over the field cached before
    // chat opened. Never substitute an arbitrary document when several are open.
    internal static async Task<(nint Window, string Reason)> Activate(CancellationToken cancellation)
    {
        var windows = new List<nint>();
        EnumWindows((window, _) => {
            if (!IsWindowVisible(window)) return true;
            GetWindowThreadProcessId(window, out int pid);
            try {
                using var process = Process.GetProcessById(pid);
                if (process.ProcessName.Equals("WINWORD", StringComparison.OrdinalIgnoreCase) && ClassName(window) == "OpusApp")
                    windows.Add(window);
            } catch (ArgumentException) { }
            return true;
        }, 0);
        nint foreground = GetForegroundWindow();
        nint target = windows.Contains(foreground) ? foreground : windows.Count == 1 ? windows[0] : 0;
        if (target == 0) return (0, windows.Count == 0 ? "Open a document in Microsoft Word first." : "Choose which open Word document you want me to type in.");
        if (!CodyMonitorAccess.AllowsWindow(target)) return (0, CodyMonitorAccess.Blocked);
        if (cancellation.IsCancellationRequested || !CodyPermissions.CanUseComputer) return (0, "Typing was stopped.");
        if (IsIconic(target)) ShowWindow(target, 9);
        SetForegroundWindow(target);
        for (int i = 0; i < 25 && GetForegroundWindow() != target; i++) {
            if (cancellation.IsCancellationRequested) return (0, "Typing was stopped.");
            await Task.Delay(20, cancellation).ConfigureAwait(false);
        }
        if (GetForegroundWindow() != target) return (0, "Windows could not activate the Word document.");
        var focused = await CodyAccessibilityInput.FocusWordDocument(target,
            () => !cancellation.IsCancellationRequested && CodyPermissions.CanUseComputer &&
                CodyMonitorAccess.AllowsWindow(target) && GetForegroundWindow() == target).ConfigureAwait(false);
        return focused.Handled ? (target, null) : (0, focused.Reason);
    }

    private static string ClassName(nint window) { var name = new System.Text.StringBuilder(128); GetClassName(window, name, name.Capacity); return name.ToString(); }
    private delegate bool WindowCallback(nint window, nint data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, nint data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll")] private static extern bool IsIconic(nint window);
    [DllImport("user32.dll")] private static extern bool ShowWindow(nint window, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(nint window);
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint window, out int pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(nint window, System.Text.StringBuilder name, int count);
}
