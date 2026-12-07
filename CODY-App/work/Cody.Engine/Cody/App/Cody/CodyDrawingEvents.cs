using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace HeyClicky.App.Cody;

// Created and disposed on the drawing thread, which pumps Win32 messages.
// Never query accessibility inside an event callback: providers can re-enter it.
internal sealed class CodyDrawingEvents : IDisposable
{
    private readonly nint window;
    private readonly Action<Action> post;
    private readonly Action<bool> changed;
    private readonly Callback callback;
    private readonly List<nint> hooks = new();
    private bool queued, focusChanged, disposed;

    internal CodyDrawingEvents(nint window, uint processId, Action<Action> post, Action<bool> changed, bool contentEvents = true)
    {
        this.window = window;
        this.post = post;
        this.changed = changed;
        callback = OnEvent;
        Hook(3, 3, 0); // Foreground changes, including other apps.
        if (!contentEvents) return;
        Hook(0x16,0x17,processId); // Minimize/restore.
        Hook(0x8002, 0x8003, processId); // Owner window show/hide.
        Hook(0x8005, 0x8009, processId); // Focus/selection, including browser tabs.
        Hook(0x800B, 0x800B, processId); // EVENT_OBJECT_LOCATIONCHANGE.
        Hook(0x8015, 0x8015, processId); // EVENT_OBJECT_CONTENTSCROLLED.
    }

    private void Hook(uint first, uint last, uint processId)
    {
        nint hook = SetWinEventHook(first, last, 0, callback, processId, 0, 0);
        if (hook != 0) hooks.Add(hook);
    }

    private void OnEvent(nint hook, uint kind, nint target, int obj, int child, uint thread, uint time)
    {
        if (disposed || target == 0 || kind != 3 && GetAncestor(target, 2) != window) return;
        if (kind is 0x8002 or 0x8003 && (target != window || obj != 0 || child != 0)) return;
        // Caret and cursor movement cannot move page annotations. Exclude them
        // so typing/hovering does not keep the fast geometry loop running.
        if (obj is -8 or -9) return;
        focusChanged |= kind == 3;
        if (queued) return;
        queued = true;
        post(() =>
        {
            queued = false;
            if (disposed) return;
            bool focus = focusChanged;
            focusChanged = false;
            changed(focus);
        });
    }

    public void Dispose()
    {
        disposed = true;
        foreach (nint hook in hooks) UnhookWinEvent(hook);
        hooks.Clear();
    }

    private delegate void Callback(nint hook, uint kind, nint target, int obj, int child, uint thread, uint time);
    [DllImport("user32.dll")] private static extern nint SetWinEventHook(uint first, uint last, nint module, Callback callback, uint process, uint thread, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(nint hook);
    [DllImport("user32.dll")] private static extern nint GetAncestor(nint window, uint flags);
}
