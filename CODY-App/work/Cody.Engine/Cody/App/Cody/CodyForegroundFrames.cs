using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;

namespace HeyClicky.App.Cody;

internal static class CodyForegroundFrames
{
    internal static object Target()
    {
        nint window = GetForegroundWindow();
        GetWindowThreadProcessId(window, out uint pid);
        string name = "Focused window", identity = window + ":" + pid;
        try
        {
            using var process = Process.GetProcessById((int)pid);
            name = process.ProcessName;
            identity += ":" + process.StartTime.ToUniversalTime().Ticks;
        }
        catch { }
        // Chromium and Electron present from a GPU child process rather than
        // the process owning their foreground HWND. Include descendants only;
        // a shared launcher/parent must not pull in a different game's frames.
        var ids = new HashSet<uint> { pid };
        nint snapshot = CreateToolhelp32Snapshot(2, 0);
        if (snapshot != -1)
        {
            try
            {
                var entries = new List<(uint Id, uint Parent)>();
                var entry = new ProcessEntry { Size = (uint)Marshal.SizeOf<ProcessEntry>() };
                if (Process32First(snapshot, ref entry))
                    do { entries.Add((entry.ProcessId, entry.ParentProcessId)); }
                    while (Process32Next(snapshot, ref entry));
                bool added;
                do
                {
                    added = false;
                    foreach (var item in entries)
                        if (ids.Contains(item.Parent) && ids.Add(item.Id)) added = true;
                } while (added);
            }
            finally { CloseHandle(snapshot); }
        }
        return new { window = window.ToString(), processId = pid, processIds = ids.Where(id => id != 0).ToArray(), name, identity };
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ProcessEntry
    {
        internal uint Size, Usage, ProcessId;
        internal nuint DefaultHeap;
        internal uint ModuleId, Threads, ParentProcessId;
        internal int BasePriority;
        internal uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] internal string Exe;
    }
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint window, out uint pid);
    [DllImport("kernel32.dll")] private static extern nint CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", EntryPoint = "Process32FirstW", CharSet = CharSet.Unicode)] private static extern bool Process32First(nint snapshot, ref ProcessEntry entry);
    [DllImport("kernel32.dll", EntryPoint = "Process32NextW", CharSet = CharSet.Unicode)] private static extern bool Process32Next(nint snapshot, ref ProcessEntry entry);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(nint handle);
}
