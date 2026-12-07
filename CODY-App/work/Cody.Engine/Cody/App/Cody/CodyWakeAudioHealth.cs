namespace HeyClicky.App.Cody;

internal static class CodyWakeAudioHealth
{
    // Silent PCM still counts as live input. Only a gap in frame delivery is
    // a stall; quiet speech/rooms must never restart a healthy microphone.
    internal static bool Stalled(bool listening, bool acknowledged, long now, long lastFrame) =>
        listening && acknowledged && now - lastFrame >= 3000;
}
