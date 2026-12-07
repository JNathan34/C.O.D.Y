using System;
using System.Diagnostics;
using System.Threading;

namespace HeyClicky.App.Cody;

// Accessibility calls run in the annotated app too. Count that work toward
// the motion interval, and leave slow providers time to process their own UI.
internal static class CodyDrawingSampling
{
    internal const int IdleIntervalMs = 250;
    internal const int MotionIntervalMs = 8;
    internal const int RetainedIdleIntervalMs = 16;
    internal const int ContextIntervalMs = 1000;
    // TickCount64 advances in 10–16 ms steps on this app's .NET 9 runtime.
    // Use QPC for an 8 ms schedule; wall-clock adjustments must not move it.
    internal static long Now => (long)(Stopwatch.GetTimestamp() * (1000d / Stopwatch.Frequency));

    internal static bool ExtendMotion(ref long until,long now)
    {
        long desired=now+250;
        for(;;)
        {
            long previous=Volatile.Read(ref until);
            if(previous>=desired)return false;
            if(Interlocked.CompareExchange(ref until,desired,previous)==previous)return previous<=now;
        }
    }

    internal static long NextRead(long completed, long providerMs, long movingUntil,bool retainedGeometry=false)
    {
        long cost=Math.Max(0,providerMs);
        long pause=completed<movingUntil
            // A slow provider must not spend two thirds of its time answering
            // the overlay. Keep its measured occupancy at most one third.
            ? Math.Max(2,Math.Max(MotionIntervalMs-cost,cost*2))
            // A verified Firefox target needs only accLocation between context
            // checks. Keep that inexpensive probe ready for any scroll source,
            // while limiting settled provider occupancy to one seventh.
            : retainedGeometry?Math.Max(4,Math.Max(RetainedIdleIntervalMs-cost,cost*6))
                : Math.Max(IdleIntervalMs,cost);
        return completed+pause;
    }
}
