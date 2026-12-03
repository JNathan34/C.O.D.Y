// These tests use real UIA and Win32 selection/focus. AI and app lifecycle are
// deliberately unavailable: any attempted network request fails the test.
namespace HeyClicky.Core.Brain
{
    public class BrainReplyAccumulator { public bool SpeechOnly {get;set;} public string RawText=>throw new NotSupportedException(); }
}
namespace HeyClicky.App.Cody
{
    internal static class CodyEngineBridge { internal static bool IsRunning=>false; }
    internal static class CodyMonitorAccess { internal static bool AllowsWindow(nint window)=>true; internal const string Blocked="Monitor blocked"; }
    internal class AppHost { public AppHost Real=>this;public AppHost Core=>this;public AppHost Auth=>this;public AppHost BrainClient=>this;
        public Task<string> GetValidAccessTokenAsync(CancellationToken token)=>throw new NotSupportedException("AI is disabled in text-target tests.");
        public Task StreamTurnAsync(Action<System.Text.Json.Utf8JsonWriter> writer,string token,string mode,HeyClicky.Core.Brain.BrainReplyAccumulator accumulator,CancellationToken cancellation)=>throw new NotSupportedException("AI is disabled in text-target tests.");
    }
    internal static class SayLines { internal static List<string> InOrder(string text)=>throw new NotSupportedException(); }
}
