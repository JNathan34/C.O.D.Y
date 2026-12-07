using HeyClicky.App.Cody;

void Check(bool condition, string message)
{
    if (!condition) throw new Exception(message);
    Console.WriteLine("PASS: " + message);
}

Check(CodyDrawingSampling.NextRead(1000, 2, 0) == 1250,
    "stationary ink polls at most four times per second");
Check(CodyDrawingSampling.NextRead(1000, 2, 1250) == 1006,
    "fast reads count their provider work toward the eight millisecond motion interval");
Check(CodyDrawingSampling.NextRead(1250, 2, 1250) == 1500,
    "sampling returns to idle when motion settles");
Check(CodyDrawingSampling.NextRead(1000, 80, 1250) == 1160,
    "a slow moving provider gets two read times of breathing room for its own UI");
Check(CodyDrawingSampling.NextRead(1000, 8, 1250) == 1016,
    "a provider using a whole frame is not queried again while its app needs to render");
Check(CodyDrawingSampling.NextRead(1000, 700, 0) == 1700,
    "an idle timeout cannot trigger an immediate retry");
long completed = 0;
int reads = 0;
while (completed < 5000)
{
    completed += 2;
    reads++;
    completed = CodyDrawingSampling.NextRead(completed, 2, 0);
}
Check(reads == 20, "five seconds of settled ink makes twenty provider reads instead of hundreds");
Check(CodyDrawingSampling.NextRead(1000,2,0,retainedGeometry:true)==1014,
    "a cheap retained position probe detects scroll starts within a sixteen millisecond cycle");
Check(CodyDrawingSampling.NextRead(1000,8,0,retainedGeometry:true)==1048,
    "expensive settled probes back off rather than keeping the browser busy");
foreach(long cost in new long[]{2,4,8,16,80})
{
    long pause=CodyDrawingSampling.NextRead(1000,cost,1250)-1000;
    Check(pause>=cost*2,"moving provider occupancy stays below one third at cost "+cost+" ms");
}
long motionUntil=0;
Check(CodyDrawingSampling.ExtendMotion(ref motionUntil,1000)&&motionUntil==1250,
    "the first measured motion starts a new active sampling window");
Check(!CodyDrawingSampling.ExtendMotion(ref motionUntil,1010)&&motionUntil==1260,
    "later input extends the gesture without treating every notch as a new start");
Check(!CodyDrawingSampling.ExtendMotion(ref motionUntil,1005)&&motionUntil==1260,
    "an older callback cannot shorten a newer input's motion window");
