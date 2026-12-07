using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using HeyClicky.Platform.Win32;

namespace HeyClicky.App.Cody;

// The Island can have focus while the user asks about the last external window.
// Other Electron windows, including the ChatGPT session, are separate views.
internal static class CodyDrawingOwner
{
    private sealed record Window(nint Handle, int Pid);
    private static readonly object gate = new();
    private static readonly List<Window> recent = new();
    private static readonly HashSet<nint> neutralWindows = new();
    private static Window client = new(0, 0);

    internal static void Start()
    {
        ForegroundTracker.ExternalWindowCameForward += Remember;
        Remember(GetForegroundWindow());
    }

    internal static void Client(int pid, nint island = 0)
    {
        var handle = Pid(island) == pid ? GetAncestor(island, 2) : 0;
        var previous = Interlocked.Exchange(ref client, new Window(handle, pid));
        lock (gate)
        {
            if (previous.Pid != pid) neutralWindows.Clear();
            else neutralWindows.RemoveWhere(window => Pid(window) != pid);
            recent.RemoveAll(window => IsNeutral(window.Handle, window.Pid));
        }
        Remember(GetForegroundWindow());
    }

    internal static bool NeutralWindow(nint handle, bool enabled)
    {
        if (!enabled) { lock (gate) return neutralWindows.Remove(handle); }
        if (handle == 0 || Pid(handle) != Volatile.Read(ref client).Pid) return false;
        handle = GetAncestor(handle, 2);
        lock (gate)
        {
            if (enabled) neutralWindows.Add(handle); else neutralWindows.Remove(handle);
            recent.RemoveAll(window => IsNeutral(window.Handle, window.Pid));
        }
        return true;
    }

    internal static bool Own(int pid) => pid == Environment.ProcessId || pid == Volatile.Read(ref client).Pid;
    private static bool IsNeutral(nint window, int pid)
    {
        var island = Volatile.Read(ref client);
        lock (gate) return pid == Environment.ProcessId || pid == island.Pid &&
            (island.Handle == 0 || window == island.Handle || neutralWindows.Contains(window));
    }

    private static nint Root(nint window)
    {
        // A foreground dialog is its own visible view. GA_ROOTOWNER would
        // silently replace it with the covered parent app and its geometry.
        return GetAncestor(window, 2);
    }
    private static nint Front()
    {
        // The cached event can still point to a visible window after a switch.
        // Use it only during the gap when Windows reports no foreground window.
        nint active = GetForegroundWindow();
        if (active != 0) return Root(active);
        nint tracked = ForegroundTracker.LastExternalWindow;
        return tracked != 0 && IsWindowVisible(tracked) && !IsIconic(tracked) ? Root(tracked) : 0;
    }
    internal static nint ForegroundWindow => Front();
    private static int Pid(nint window) { GetWindowThreadProcessId(window, out int pid); return pid; }
    private static void Remember(nint window)
    {
        window = Root(window);
        int pid = Pid(window);
        if (window == 0 || pid == 0 || IsNeutral(window, pid)) return;
        lock (gate)
        {
            // Client registration can race the foreground-event callback.
            if (IsNeutral(window, pid)) return;
            if (recent.Count > 0 && recent[0].Handle == window && recent[0].Pid == pid) return;
            recent.RemoveAll(item => item.Handle == window);
            recent.Insert(0, new Window(window, pid));
            if (recent.Count > 16) recent.RemoveAt(16);
        }
    }

    private static Window Last()
    {
        Window window;
        lock (gate) window = recent.Count == 0 ? null : recent[0];
        // Validate both handle and process; Windows can recycle an HWND.
        return window != null && !IsNeutral(window.Handle, window.Pid) && IsWindow(window.Handle) &&
            Pid(window.Handle) == window.Pid ? window : null;
    }

    private static Window VisibleView(Window remembered)
    {
        if (remembered == null || !GetWindowRect(remembered.Handle, out var bounds)) return null;
        int x = bounds.Left + (bounds.Right - bounds.Left) / 2;
        int y = bounds.Top + (bounds.Bottom - bounds.Top) / 2;
        Window visible = null;
        // Focus history is not z-order: a window can be shown or raised without
        // activation. Resolve the view underneath CODY on the remembered app's
        // display instead of binding to a covered historical window.
        EnumWindows((window, _) => {
            int pid = Pid(window);
            var kind = new StringBuilder(128);
            GetClassName(window, kind, kind.Capacity);
            if (!IsWindowVisible(window) || IsIconic(window) || IsNeutral(window, pid) ||
                kind.ToString() is "HeyClickyDrawingWindow" or "HeyClickyOverlayWindow" or "SysShadow" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd" ||
                DwmGetWindowAttribute(window, 14, out int cloaked, 4) == 0 && cloaked != 0 ||
                ((long)GetWindowLongPtr(window, -20) & 0x20) != 0 ||
                !GetWindowRect(window, out var rect) ||
                x < rect.Left || x >= rect.Right || y < rect.Top || y >= rect.Bottom) return true;
            visible = new Window(window, pid);
            return false;
        }, 0);
        return visible;
    }

    private static Window CaptureWindow()
    {
        nint front = Front();
        int pid = Pid(front);
        Window target;
        if (front != 0 && pid != 0 && !IsNeutral(front, pid))
        {
            Remember(front);
            target = new Window(front, pid);
        }
        else target = VisibleView(Last());
        return target == null || IsIconic(target.Handle) || !IsWindowVisible(target.Handle)?null:target;
    }
    internal static ForegroundApp Capture()
    {
        var target=CaptureWindow();
        if(target==null)return null;
        try
        {
            using var process = Process.GetProcessById(target.Pid);
            var title = new StringBuilder(1024);
            GetWindowText(target.Handle, title, title.Capacity);
            var description = ForegroundAppInfo.DescribeProcess(target.Pid);
            return new ForegroundApp(target.Handle, target.Pid, process.ProcessName, null,
                description.AppName, title.ToString(), null);
        }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
        catch (System.ComponentModel.Win32Exception) { return null; }
    }

    internal static bool IsCurrent(ForegroundApp app)
    {
        if (app == null || IsNeutral(app.WindowHandle, app.ProcessId) || !IsWindowVisible(app.WindowHandle) ||
            IsIconic(app.WindowHandle) || Pid(app.WindowHandle) != app.ProcessId) return false;
        nint front = Front();
        if (front == 0) return false;
        if (!IsNeutral(front, Pid(front)))
        {
            Remember(front);
            return front == app.WindowHandle;
        }
        // Opening the Island is neutral. A genuine app change updates Last and
        // hides old annotations, including while the Island is opened again.
        var last = VisibleView(Last());
        return last?.Handle == app.WindowHandle && last.Pid == app.ProcessId;
    }

    internal static object Inspect()
    {
        nint front = Front();
        var title = new StringBuilder(256);
        GetWindowText(front, title, title.Capacity);
        var last = Last();
        // Diagnostics run on the drawing thread. Process-name/version lookup
        // here made frequent timing observations stall the very loop measured.
        var captured = CaptureWindow();
        var capturedTitle=new StringBuilder(1024);
        if(captured!=null)GetWindowText(captured.Handle,capturedTitle,capturedTitle.Capacity);
        return new { foreground = front.ToString(), foregroundPid = Pid(front), capturedWindow = captured?.Handle.ToString(), capturedTitle = captured==null?null:capturedTitle.ToString(), clientPid = Volatile.Read(ref client).Pid,
            enginePid = Environment.ProcessId, title = title.ToString(), lastWindow = last?.Handle.ToString(), lastPid = last?.Pid };
    }

    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    private struct Rect { public int Left, Top, Right, Bottom; }
    private delegate bool WindowCallback(nint window, nint data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, nint data);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint window, out Rect rect);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(nint window, StringBuilder name, int length);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern nint GetWindowLongPtr(nint window, int index);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(nint window, int attribute, out int value, int size);
    [DllImport("user32.dll")] private static extern nint GetAncestor(nint window, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint window, out int pid);
    [DllImport("user32.dll")] private static extern bool IsWindow(nint window);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll")] private static extern bool IsIconic(nint window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(nint window, StringBuilder text, int length);
}
