using System;
using System.Runtime.InteropServices;

namespace HeyClicky.App.Cody;

// The native engine and wake detector are components of the Electron shell.
// Set the shared Shell identity before either worker creates any windows.
// Task Manager ultimately decides its Processes-tab grouping heuristics.
internal static class CodyProcessIdentity
{
    internal const string DefaultAppId = "uk.cody.integrated";
    internal static int Configure()
    {
        string appId = Environment.GetEnvironmentVariable("CODY_APP_USER_MODEL_ID");
        if (string.IsNullOrWhiteSpace(appId) || appId.Length > 128 || appId.IndexOfAny(new[] { ' ', '\t', '\r', '\n', '\0' }) >= 0)
            appId = DefaultAppId;
        return SetCurrentProcessExplicitAppUserModelID(appId);
    }

    internal static string Current()
    {
        nint value = 0;
        try
        {
            int result = GetCurrentProcessExplicitAppUserModelID(out value);
            return result == 0 && value != 0 ? Marshal.PtrToStringUni(value) : null;
        }
        finally { if (value != 0) Marshal.FreeCoTaskMem(value); }
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);
    [DllImport("shell32.dll", ExactSpelling = true)]
    private static extern int GetCurrentProcessExplicitAppUserModelID(out nint appId);
}
