using System;
using System.Collections.Generic;
using System.Linq;
using System.Numerics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using HeyClicky.Platform.Capture;
using HeyClicky.Platform.Win32;
using Windows.UI.Composition;

namespace HeyClicky.App.Cody;

internal sealed class CodyDrawingFollow : IDisposable
{
    // Window ownership is independent of accessibility and geometry tracking.
    internal static bool ContentTrackingEnabled => true;
    private const int TargetReadGraceMs = 1500;
    private sealed record CaptureOrigin(ForegroundApp App, Bounds Viewport, Task<CodyDrawingTarget.Document> Document, bool Global);
    private sealed record Placement(Visual Visual, Vector3 Offset, Vector3 Scale);
    private sealed class Mark
    {
        internal int Id;
        internal RectD Box;
        internal string Role;
        internal Placement[] Units = [];
        internal CodyDrawingTarget.Anchor Anchor;
        internal bool BindingAttempted;
        internal Vector2 Offset;
        internal Vector2 Scale = Vector2.One;
        internal bool Control;
        internal bool VerifyingControl;
        internal bool Visible;
        internal bool Removed;
        internal long LastVerified;
        internal RectD? LastBounds;
    }

    private static readonly ConditionalWeakTable<byte[], CaptureOrigin> origins = new();
    private readonly DisplayInfo display;
    private readonly ForegroundApp owner;
    private readonly Bounds origin;
    private readonly bool contentTracking;
    private readonly Dictionary<int, Mark> marks = new();
    private readonly Action<Action> post;
    private readonly Action<RectD> resizeSurface;
    private readonly Action<RectD?> clipSurface;
    private readonly Action<int[]> retireMarks;
    private readonly CancellationTokenSource cancelled = new();
    private readonly CancellationToken token;
    private readonly CodyDrawingEvents events;
    private readonly Func<int, Action, Action> scheduleUpdate;
    private Action cancelScheduled;
    private long scheduledAt;
    private readonly double imageWidth, imageHeight;
    private CodyDrawingTarget.Document document;
    private RectD surface;
    private long nextRead, lastRead, screenVersion;
    private long fastReadsUntil;
    private bool reading, readingDocument, scheduled, contextChanged, pageCurrent;
    private bool capturePositionInvalidated;
    private long nextDocumentRead;
    private int documentAttempts;
    private int sampleCount, discardedSamples, eventUpdates;
    private long providerReadMs;
    private string confirmedTitle;
    private string lastProviderPageState;
    private long nextContextRead;
    private Bounds contextViewport;
    private RectD? documentViewport;
    private string lastScreenChange;
    private readonly Queue<(long Interval,long Provider,bool Geometry,long Context)> motionIntervals=new(256);
    private bool lastReadMoving;
    private bool lastGeometryOnly;
    private int inputWatchRearms;

    internal CodyDrawingFollow(DisplayInfo display, byte[] screenshot, Vector2 imageSize, Action<Action> post,
        Action<RectD> resizeSurface, Action<int[]> retireMarks, Func<int, Action, Action> scheduleUpdate,Action<RectD?> clipSurface)
    {
        this.display = display;
        this.post = post;
        this.resizeSurface = resizeSurface;
        this.clipSurface = clipSurface;
        this.retireMarks = retireMarks;
        this.scheduleUpdate = scheduleUpdate;
        surface = display.BoundsPx;
        token = cancelled.Token;
        imageWidth = imageSize.X;
        imageHeight = imageSize.Y;
        if (screenshot != null && origins.TryGetValue(screenshot, out var captured))
        {
            owner = captured.App;
            Global = captured.Global;
            origin = captured.Viewport;
            contentTracking = owner != null && ContentTrackingEnabled && TracksDocument(owner);
            if (captured.Document != null) _ = UseDocument(captured.Document);
        }
        else
        {
            Global = CodyDrawingScope.GlobalRequest;
            // Rendering can start seconds after capture, after a focus switch.
            // Never attach old screenshot coordinates to the app focused now.
            // Unregistered frames have no verified app ownership.
        }
        if (owner != null)
            // Firefox's ARM64 accessibility bridge can crash the x64 CLR when
            // object-event subscriptions activate it. Keep foreground events,
            // and use the bounded polling path for Firefox content geometry.
            events = new CodyDrawingEvents(owner.WindowHandle, (uint)owner.ProcessId, post, ContextEvent,
                contentEvents: !IsFirefox(owner));
    }

    private void ContextEvent(bool focus)
    {
        if (token.IsCancellationRequested || Global || marks.Count == 0) return;
        eventUpdates++;
        if (!IsOwnerForeground()) { Hide(); return; }
        // Events wake the idle sampler, but do not invalidate an in-flight read:
        // continuous layout/scroll notifications must not starve the tracker.
        // The provider still verifies the retained document/tab on every read.
        long now=CodyDrawingSampling.Now;
        bool alreadyMoving=now<fastReadsUntil;
        if (!focus) CodyDrawingSampling.ExtendMotion(ref fastReadsUntil,now);
        if(focus)nextContextRead=0;
        if(focus||!alreadyMoving)nextRead = 0;
        Tick();
    }

    internal static Action<ScreenCaptureFrame, byte[]> RememberCapture()
    {
        bool global = CodyDrawingScope.GlobalRequest;
        var app = CodyDrawingOwner.Capture();
        Bounds bounds = default;
        if (app != null && (app.ProcessId == Environment.ProcessId || !TryClientBounds(app.WindowHandle, out bounds))) app = null;
        var document = app != null && ContentTrackingEnabled && TracksDocument(app)
            ? CodyDrawingTarget.Capture(app.WindowHandle, bounds.Rect, IsBrowser(app), () => OwnerIsForeground(app), PreferLegacy(app), IsFirefox(app), IsExplorer(app))
            : null;
        return (frame, original) =>
        {
            // Register even an ownerless capture so it cannot later be rebound.
            // If focus changed during capture, the association is unverified.
            var capturedApp = app != null && OwnerIsForeground(app) &&
                TryClientBounds(app.WindowHandle, out var current) && current.Equals(bounds) ? app : null;
            var capture = new CaptureOrigin(capturedApp, bounds, capturedApp != null ? document : null, global);
            // Preserve the clean frame's capture identity when highlight
            // compositing produces a second JPEG after the capture completes.
            if (original != null && origins.TryGetValue(original, out var source)) capture = source;
            origins.GetValue(frame.Jpeg, _ => capture);
            // Highlight compositing can provide both clean and marked JPEGs.
            if (original != null) origins.GetValue(original, _ => capture);
        };
    }

    private static bool IsBrowser(ForegroundApp app) => ForegroundAppInfo.IsBrowserProcess(app.ProcessName, out _);
    private static bool IsFirefox(ForegroundApp app) => app.ProcessName.Equals("firefox", StringComparison.OrdinalIgnoreCase);
    private static bool IsExplorer(ForegroundApp app) => app.ProcessName.Equals("explorer", StringComparison.OrdinalIgnoreCase);
    private static bool PreferLegacy(ForegroundApp app) => IsBrowser(app) ||
        app.ProcessName.Equals("electron", StringComparison.OrdinalIgnoreCase);
    private static bool TracksDocument(ForegroundApp app) =>
        IsBrowser(app) || app.ProcessName.Equals("winword", StringComparison.OrdinalIgnoreCase) ||
        app.ProcessName.Equals("electron", StringComparison.OrdinalIgnoreCase) || IsExplorer(app);

    private async Task UseDocument(Task<CodyDrawingTarget.Document> pending)
    {
        readingDocument = true;
        documentAttempts++;
        var captured = await pending.ConfigureAwait(false);
        post(() =>
        {
            readingDocument = false;
            if (!token.IsCancellationRequested) document = captured;
        });
    }

    internal bool Global { get; set; }
    internal bool ScopeVisible => Global || owner != null && IsOwnerForeground();
    internal bool Available => owner != null && imageWidth > 0 && imageHeight > 0 && IntersectsDisplay(origin);
    internal bool OwnerForeground => Available && IsOwnerForeground();
    internal bool TracksContent=>contentTracking;
    internal bool IsMoving=>CodyDrawingSampling.Now<fastReadsUntil;
    internal void InputWatchRearmed()=>inputWatchRearms++;
    internal bool Hidden => marks.Count > 0 && marks.Values.All(mark => !mark.Visible || mark.Removed);
    internal bool HasHiddenDrawing => marks.Values.Any(mark => !mark.Visible && !mark.Removed &&
        (mark.Anchor != null || !contentTracking));
    internal bool Moved => marks.Values.Any(mark => mark.Offset != Vector2.Zero || mark.Scale != Vector2.One);
    internal Vector2 Offset => marks.Values.FirstOrDefault(mark => mark.Visible)?.Offset / (float)display.Scale ?? Vector2.Zero;

    internal bool CanContinue(ScreenCaptureFrame frame)
    {
        if (!Available) return Global;
        if (Global != CodyDrawingScope.GlobalRequest) return false;
        CaptureOrigin source = null;
        if (frame.Jpeg != null) origins.TryGetValue(frame.Jpeg, out source);
        bool sameWindow = source?.App != null &&
            source.App.WindowHandle == owner.WindowHandle && source.App.ProcessId == owner.ProcessId;
        if (!ContentTrackingEnabled)
            return sameWindow && source.App.WindowTitle == owner.WindowTitle && source.Viewport.Equals(origin) &&
                IsOwnerForeground() && TryClientBounds(owner.WindowHandle, out var viewport) && MatchesCaptureView(viewport);
        // A continued program would interpret new screenshot coordinates in
        // this canvas's old capture basis. After scroll/window context changes,
        // start a fresh canvas; RealStack retains these existing annotations.
        return sameWindow && !contextChanged && IsPageCurrent() && !marks.Values.Any(mark => !mark.Visible);
    }

    internal object Inspect() => new { ownerForeground = OwnerForeground, pageCurrent = Available && IsPageCurrent(),
        global = Global, scopeVisible = ScopeVisible, ownership = CodyDrawingOwner.Inspect(),
        owner = owner?.WindowHandle.ToString(), foreground = CodyDrawingOwner.ForegroundWindow.ToString(),
        sampling = reading, sampleCount, discardedSamples, providerReadMs, eventUpdates,
        fastSampling = CodyDrawingSampling.Now < fastReadsUntil,
        nextReadInMs = nextRead - CodyDrawingSampling.Now, scheduled,
        lastReadAgeMs = lastRead == 0 ? (long?)null : CodyDrawingSampling.Now - lastRead,
        hasSampled = marks.Values.Any(mark => mark.Anchor != null),
        viewport = owner != null && TryClientBounds(owner.WindowHandle, out var view) ? view.Rect : (RectD?)null,
        tracking = contentTracking ? "document" : "window", hasDocument = document != null, documentAttempts,
        provider = document?.Legacy != null ? "MSAA" : document != null ? "UIA" : null,
        providerPageState = document?.Legacy?.Status ?? lastProviderPageState,
        hasBrowserTab = document?.Tab != null || document?.Legacy?.Tab != null,
        nativeCollectionView = document!=null&&document.ViewWindow != 0,
        positionMode = "measured",
        ownerProcess=owner?.ProcessName,firefox=owner!=null&&IsFirefox(owner),providerFirefox=document?.Legacy?.Firefox,
        readGeometryOnly=lastGeometryOnly,readMoving=lastReadMoving,
        inputWatchRearms,
        readPhases = document?.Legacy is {} legacy?new {contextMs=legacy.ContextReadMs,targetMs=legacy.TargetReadMs,coverMs=legacy.CoverReadMs,coverDiscoveries=legacy.CoverDiscoveries}:null,
        pageValidation = document?.Legacy is {} guarded?new{pending=guarded.PageGuard.Pending,ageMs=guarded.PageGuard.Current?.AgeMs,readMs=guarded.PageGuard.Current?.ReadMs}:null,
        motionTiming = MotionTiming(),
        documentViewport,
        lastScreenChange,
        marks = marks.Values.Select(mark => new { id = mark.Id, role = mark.Role, control = mark.Control,
            visible = mark.Visible, removed = mark.Removed, anchored = mark.Anchor != null,
            x = mark.Offset.X, y = mark.Offset.Y, box = ToScreen(mark), anchorBox=mark.Anchor?.Original,targetBounds=mark.LastBounds }).ToArray() };

    internal void Sync(IReadOnlyList<(int Id, string Role, RectD Box, Visual[] Units)> visible,
        bool streaming = false, IReadOnlyCollection<int> retained = null)
    {
        // Incremental drawing feeds can omit existing render units briefly.
        if (!streaming)
            foreach (int id in marks.Keys.Except(retained ?? visible.Select(mark => mark.Id).ToArray()).ToArray())
            {
                marks.Remove(id);
            }
        foreach (var item in visible)
        {
            if (!marks.TryGetValue(item.Id, out var mark))
            {
                mark = new Mark { Id = item.Id, Box = item.Box, Role = item.Role };
                if (IsOwnerForeground() && TryClientBounds(owner.WindowHandle, out var viewport))
                    mark.Visible = !ContentTrackingEnabled ? MatchesCaptureView(viewport) :
                        contentTracking ? CanUseCapturePosition(mark, viewport) : IsPageCurrent();
                marks[item.Id] = mark;
            }
            var old = mark.Units;
            mark.Units = item.Units.Select(unit => old.FirstOrDefault(p => p.Visual == unit) ??
                new Placement(unit, unit.Offset, unit.Scale)).ToArray();
            Paint(mark);
        }
    }

    internal void ScreenChanged(string reason)
    {
        lastScreenChange=reason;
        if (!Available) return;
        if (!ContentTrackingEnabled) { Tick(); return; }
        // Moving focus between the Island and the same target is not a page
        // change. In particular it must not prevent the first anchor binding.
        if (reason == "app switch" && IsOwnerForeground()) { nextRead = 0; return; }
        // Scrolling changes geometry inside the retained document, not its
        // identity. Cancelling every in-flight read here starves the tracker
        // while wheel/trackpad events arrive faster than the provider answers.
        if (reason is not "scroll") screenVersion++;
        if(reason!="scroll")
        {
            nextContextRead=0;
            if(document?.Legacy is {} legacy)legacy.CoversCaptured=false;
        }
        // Switching away hides ink, but does not itself change document
        // coordinates. Preserve unanchored ink for a return to the same view.
        if (reason is "scroll" or "window moved" or "space change") contextChanged = true;
        long now=CodyDrawingSampling.Now;
        bool alreadyMoving=now<fastReadsUntil;
        if (reason is "scroll" or "window moved") CodyDrawingSampling.ExtendMotion(ref fastReadsUntil,now);
        // Wheel/location bursts must not bypass the provider's pacing. The
        // first event wakes idle tracking; later ones extend the motion window.
        if(reason!="scroll"||!alreadyMoving)nextRead = 0;
        Schedule();
        if (!IsOwnerForeground()) Hide();
        else if (contextChanged) Hide(mark => mark.Anchor == null);
    }

    internal int? Press(PointD point)
    {
        if (!OwnerForeground || !IsPageCurrent() ||
            WindowAt(point) != owner.WindowHandle)
            return null;

        double proximity = 12 * Math.Max(1, display.Scale);
        var hit = marks.Values.Where(mark => mark.Control && mark.Visible && !mark.Removed)
            .Select(mark =>
            {
                var box = ToScreen(mark);
                return (Mark: mark, Distance: CodyDrawingControlState.HitDistance(point.X, point.Y,
                    box.X, box.Y, box.Width, box.Height));
            })
            .Where(candidate => candidate.Distance <= proximity * proximity)
            .OrderBy(candidate => candidate.Distance)
            .ThenBy(candidate => candidate.Mark.Box.Width * candidate.Mark.Box.Height)
            .ThenByDescending(candidate => candidate.Mark.Id)
            .FirstOrDefault().Mark;
        if (hit == null) return null;
        hit.Removed = true;
        Paint(hit);
        return hit.Id;
    }

    internal void Tick()
    {
        if (token.IsCancellationRequested || marks.Count == 0) return;
        if (Global)
        {
            clipSurface(null);
            foreach (var mark in marks.Values) { mark.Visible = !mark.Removed; Paint(mark); }
            return;
        }
        if (!Available) return;
        if (!IsOwnerForeground() || !TryClientBounds(owner.WindowHandle, out var viewport))
        {
            Hide();
            return;
        }
        if (!ContentTrackingEnabled)
        {
            bool visible = MatchesCaptureView(viewport);
            foreach (var mark in marks.Values)
            {
                mark.Visible = visible;
                Paint(mark);
            }
            return;
        }
        ResizeSurface(viewport);
        UpdateClip(viewport);
        if (!contentTracking)
        {
            foreach (var mark in marks.Values)
            {
                mark.Offset = new Vector2(viewport.Left - origin.Left, viewport.Top - origin.Top);
                mark.Visible = IsPageCurrent() && IsOnDisplay(ToScreen(mark), viewport);
                VerifyIfNeeded(mark);
                Paint(mark);
            }
            return;
        }
        // A valid screenshot position can be used without a precise element
        // anchor. Invalidate it as soon as the captured view or geometry changes.
        if (!viewport.Equals(origin) || owner.WindowTitle != WindowTitle()) capturePositionInvalidated = true;
        foreach (var mark in marks.Values.Where(mark => mark.Anchor == null))
        {
            mark.Visible = CanUseCapturePosition(mark, viewport);
            Paint(mark);
        }
        if (document == null)
        {
            // Providers can miss the initial capture while accessibility starts.
            // Retry only while the original screen context is still unchanged.
            long currentTime = CodyDrawingSampling.Now;
            if (!readingDocument && !contextChanged && viewport.Equals(origin) &&
                owner.WindowTitle == WindowTitle() && currentTime >= nextDocumentRead)
            {
                nextDocumentRead = currentTime + (documentAttempts >= 5 ? 2000 : 500);
                _ = UseDocument(CodyDrawingTarget.Capture(owner.WindowHandle, viewport.Rect,
                    IsBrowser(owner), () => !token.IsCancellationRequested && IsOwnerForeground(), PreferLegacy(owner), IsFirefox(owner), IsExplorer(owner)));
            }
            return;
        }
        if (!IsPageCurrent()) Hide(mark => mark.Anchor != null);

        long now = CodyDrawingSampling.Now;
        if (reading) return;
        if (now < nextRead) { Schedule(); return; }
        bool sameGeometry = viewport.Equals(origin);
        bool canBind = sameGeometry && (!contextChanged || document.Legacy == null && document.Scroll != null);
        var queries = marks.Values.Where(mark => !mark.Removed &&
            (mark.Anchor != null || !mark.BindingAttempted && canBind))
            .Select(mark => new CodyDrawingTarget.Query(mark.Id, OriginalBox(mark), mark.Anchor,
                canBind)).ToArray();
        if (queries.Length == 0) return;
        reading = true;
        // Sample live geometry faster while the document moves. Always use
        // measured positions: interpolating wheel deltas drifts with smooth
        // scrolling, nested scroll panes, zoom and touchpad inertia.
        nextRead = now + CodyDrawingSampling.MotionIntervalMs;
        _ = ReadTargets(viewport, WindowTitle(), queries, screenVersion);
    }

    private async Task ReadTargets(Bounds viewport, string title, CodyDrawingTarget.Query[] queries, long version)
    {
        long started = CodyDrawingSampling.Now;
        bool moving=started<fastReadsUntil;
        // Gecko's remote geometry cache stays live without a hit test. Some
        // Chromium MSAA providers refresh it only during document discovery.
        bool geometryOnly=IsFirefox(owner)&&pageCurrent&&confirmedTitle==title&&(moving||started<nextContextRead)&&
            viewport.Equals(contextViewport)&&queries.All(query=>query.Anchor!=null);
        var frames = await CodyDrawingTarget.Read(owner.WindowHandle, document, viewport.Rect, queries,
            () => !token.IsCancellationRequested && IsOwnerForeground(),geometryOnly,allowCoverDiscovery:!moving,
            discoveryValid:()=>CodyDrawingSampling.Now>=Volatile.Read(ref fastReadsUntil)).ConfigureAwait(false);
        post(() =>
        {
            if (token.IsCancellationRequested) return;
            long completed = CodyDrawingSampling.Now;
            providerReadMs = completed - started;
            lastGeometryOnly=geometryOnly;
            lastProviderPageState=document?.Legacy?.Status;
            // Count all motion reads toward the provider budget. An infrequent
            // full context search must not add another long idle pause before
            // the next cheap position probe.
            long maintenance=geometryOnly?0:(document?.Legacy?.ContextReadMs??0)+(document?.Legacy?.CoverReadMs??0);
            long pacingCost=Math.Max(0,providerReadMs-maintenance);
            nextRead = CodyDrawingSampling.NextRead(completed, pacingCost, fastReadsUntil);
            reading = false;
            if (version != screenVersion || !IsOwnerForeground() || title != WindowTitle() || !TryClientBounds(owner.WindowHandle, out var current) ||
                !current.Equals(viewport))
            {
                discardedSamples++;
                Schedule();
                return;
            }

            if (frames?.TabClosed == true)
            {
                Hide();
                document = null;
                pageCurrent = false;
                foreach (var mark in marks.Values) mark.Removed = true;
                retireMarks(marks.Keys.ToArray());
                return;
            }
            if(frames?.Unverified==true)
            {
                // A delayed page check is not a new page. Hide safely while
                // retaining the geometry path; rediscovery here would add a
                // browser tree walk precisely when its provider is overloaded.
                Hide(mark=>mark.Anchor!=null);
                nextRead=CodyDrawingSampling.NextRead(completed,pacingCost,fastReadsUntil,
                    retainedGeometry:geometryOnly);
                Schedule();return;
            }
            if (frames != null)
            {
                if(!geometryOnly&&frames.Targets.Length>0)
                {
                    nextContextRead=completed+CodyDrawingSampling.ContextIntervalMs;
                    contextViewport=viewport;
                }
                if(frames.Viewport is {} pageViewport)documentViewport=pageViewport;
                UpdateClip(viewport);
                if (frames.Targets.Length == 0 && !contextChanged && !capturePositionInvalidated &&
                    marks.Values.All(mark => mark.Anchor == null))
                {
                    // Browsers can expose a loading/chrome document before
                    // their actual content provider is ready. Reacquire only
                    // before any anchor exists and while the capture is intact.
                    document = null;
                    nextRead = CodyDrawingSampling.Now + 150;
                    Schedule();
                    return;
                }
                sampleCount++;
                if(lastReadMoving&&moving&&lastRead>0)
                {
                    if(motionIntervals.Count==256)motionIntervals.Dequeue();
                    motionIntervals.Enqueue((CodyDrawingSampling.Now-lastRead,providerReadMs,geometryOnly,document?.Legacy?.ContextReadMs??0));
                }
                lastReadMoving=moving;
                lastRead = CodyDrawingSampling.Now;
                pageCurrent = frames.Targets.Length > 0;
                if (!pageCurrent)
                {
                    nextRead = lastRead + 150;
                    capturePositionInvalidated = true;
                    Hide();
                }
                confirmedTitle = title;
                foreach (var frame in frames.Targets)
                {
                    if (!marks.TryGetValue(frame.Id, out var mark) || mark.Removed) continue;
                    if (frame.Unavailable)
                    {
                        if (mark.Anchor != null && lastRead - mark.LastVerified > TargetReadGraceMs)
                        {
                            mark.Visible = false;
                            Paint(mark);
                        }
                        continue;
                    }
                    mark.LastVerified = lastRead;
                    mark.LastBounds=frame.Bounds;
                    if (mark.Anchor == null && queries.Any(query => query.Id == mark.Id && query.Bind))
                    {
                        mark.BindingAttempted = frame.Anchor != null;
                        mark.Anchor = frame.Anchor;
                        if (mark.Role == "ring" && mark.Anchor?.Control == true)
                        {
                            mark.Control = true;
                            mark.VerifyingControl = true;
                        }
                    }
                    mark.Visible = mark.Anchor == null && CanUseCapturePosition(mark, current);
                    if (mark.Anchor != null && frame.Bounds is { } bounds)
                    {
                        var basis = mark.Anchor.Original;
                        var scale = new Vector2((float)(bounds.Width / basis.Width), (float)(bounds.Height / basis.Height));
                        var original = OriginalBox(mark);
                        var projected = CodyDrawingGeometry.Project(original, basis, bounds);
                        var offset = new Vector2((float)(projected.X - original.X), (float)(projected.Y - original.Y));
                        // Inertia and scripted scrolling can continue after the
                        // last wheel event. Measured motion keeps fast sampling
                        // alive until the content itself settles.
                        if (mark.Offset != offset || mark.Scale != scale)
                        {
                            CodyDrawingSampling.ExtendMotion(ref fastReadsUntil,CodyDrawingSampling.Now);
                            nextRead = CodyDrawingSampling.NextRead(completed, pacingCost, fastReadsUntil);
                        }
                        mark.Scale = scale;
                        mark.Offset = offset;
                        mark.Visible = !frame.Covered&&IsOnDisplay(ToScreen(mark), viewport);
                        VerifyIfNeeded(mark);
                    }
                    Paint(mark);
                }
                if(pageCurrent&&IsFirefox(owner)&&marks.Values.Any(mark=>mark.Visible&&!mark.Removed)&&
                    marks.Values.Where(mark=>!mark.Removed).All(mark=>mark.Anchor!=null))
                    nextRead=CodyDrawingSampling.NextRead(completed,pacingCost,fastReadsUntil,retainedGeometry:true);
            }
            else if (CodyDrawingSampling.Now - lastRead > TargetReadGraceMs) Hide(mark => mark.Anchor != null);
            Schedule();
        });
    }

    private void Schedule()
    {
        if (token.IsCancellationRequested) return;
        long now = CodyDrawingSampling.Now;
        long due = Math.Max(now + 1, nextRead);
        if (scheduled && scheduledAt <= due) return;
        cancelScheduled?.Invoke();
        scheduled = true;
        scheduledAt = due;
        cancelScheduled = scheduleUpdate((int)Math.Min(int.MaxValue, due - now), () =>
        {
            scheduled = false;
            cancelScheduled = null;
            if (!token.IsCancellationRequested) Tick();
        });
    }

    private object MotionTiming()
    {
        if(motionIntervals.Count==0)return null;
        var sorted=motionIntervals.Select(value=>value.Interval).OrderBy(value=>value).ToArray();
        double mean=motionIntervals.Average(value=>value.Interval);
        return new{samples=sorted.Length,meanIntervalMs=mean,p95IntervalMs=sorted[Math.Min(sorted.Length-1,(int)(sorted.Length*.95))],maxIntervalMs=sorted[^1],updatesPerSecond=mean>0?1000/mean:0,
            fullReadsDuringMotion=motionIntervals.Count(value=>!value.Geometry),slowGeometryReads=motionIntervals.Count(value=>value.Geometry&&value.Provider>16),maxProviderMs=motionIntervals.Max(value=>value.Provider),maxContextMs=motionIntervals.Max(value=>value.Context)};
    }

    private bool IsPageCurrent() => contentTracking
        ? pageCurrent && confirmedTitle == WindowTitle()
        : owner.WindowTitle == WindowTitle();

    private void VerifyIfNeeded(Mark mark)
    {
        if (mark.VerifyingControl || !mark.Visible || mark.Removed || mark.Role != "ring" || mark.Anchor?.Image == true) return;
        mark.VerifyingControl = true;
        _ = VerifyControl(mark, ToScreen(mark));
    }

    private async Task VerifyControl(Mark mark, RectD box)
    {
        bool control = false;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(TimeSpan.FromMilliseconds(600));
            control = await UIAutomationHelpers.ControlFrameNearAsync(box, display.BoundsPx, display.Scale, timeout.Token)
                .WaitAsync(timeout.Token).ConfigureAwait(false) != null;
            // Quiz labels often extend much farther than the radio button.
            foreach (double fraction in new[] { .04, .10, .90, .96 })
            {
                if (control || box.Width < 35 * display.Scale) break;
                var element = await UIAutomationHelpers.ElementAtPointAsync(
                    new PointD(box.X + box.Width * fraction, box.Y + box.Height / 2), timeout.Token)
                    .WaitAsync(timeout.Token).ConfigureAwait(false);
                if (element == null || element.ProcessId != owner.ProcessId ||
                    !CodyDrawingControlState.IsPressable(element.ControlType, element.IsInvokable)) continue;
                RectD target = element.BoundsPx;
                control = box.Contains(new PointD(target.X + target.Width / 2, target.Y + target.Height / 2))
                    && target.Width <= box.Width * 1.3 && target.Height <= box.Height * 1.8;
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { Log.Warn("Drawing", "Could not verify the highlighted control: " + ex.Message); }
        post(() =>
        {
            if (!token.IsCancellationRequested && marks.TryGetValue(mark.Id, out var current) &&
                current == mark && OwnerForeground && IsPageCurrent() && ToScreen(mark).Equals(box))
                mark.Control = control;
            else mark.VerifyingControl = false;
        });
    }



    private string WindowTitle()
    {
        var title = new StringBuilder(1024);
        GetWindowText(owner.WindowHandle, title, title.Capacity);
        return title.ToString();
    }

    private bool IntersectsDisplay(Bounds rect) => rect.Right > display.BoundsPx.X && rect.Bottom > display.BoundsPx.Y &&
        rect.Left < display.BoundsPx.Right && rect.Top < display.BoundsPx.Bottom && rect.Right > rect.Left && rect.Bottom > rect.Top;

    private bool IsOwnerForeground() => OwnerIsForeground(owner);



    private static bool OwnerIsForeground(ForegroundApp app)
    {
        return CodyDrawingOwner.IsCurrent(app);
    }

    private RectD OriginalBox(Mark mark)
    {
        var area = display.BoundsPx;
        return new RectD(area.X + area.Width * mark.Box.X / imageWidth, area.Y + area.Height * mark.Box.Y / imageHeight,
            mark.Box.Width * area.Width / imageWidth, mark.Box.Height * area.Height / imageHeight);
    }

    private RectD ToScreen(Mark mark)
    {
        var box = OriginalBox(mark);
        return new RectD(box.X + mark.Offset.X, box.Y + mark.Offset.Y,
            box.Width * mark.Scale.X, box.Height * mark.Scale.Y);
    }

    private bool IsOnDisplay(RectD box, Bounds viewport)
    {
        var visible=contentTracking&&documentViewport is {} page
            ? CodyDrawingGeometry.Intersection(viewport.Rect,page) : viewport.Rect;
        return visible is {} region&&CodyDrawingGeometry.Visible(box,region,surface);
    }

    private void UpdateClip(Bounds viewport)
    {
        if(Global){clipSurface(null);return;}
        var content=contentTracking&&documentViewport is {} page?CodyDrawingGeometry.Intersection(viewport.Rect,page):viewport.Rect;
        clipSurface(content is {} region?CodyDrawingGeometry.Intersection(region,surface)??new RectD(0,0,0,0):new RectD(0,0,0,0));
    }

    private bool MatchesCaptureView(Bounds viewport) => viewport.Equals(origin) && owner.WindowTitle == WindowTitle();

    private bool CanUseCapturePosition(Mark mark, Bounds viewport) => !contextChanged && !capturePositionInvalidated &&
        MatchesCaptureView(viewport) && IsOnDisplay(OriginalBox(mark), viewport);

    private void ResizeSurface(Bounds viewport)
    {
        if (resizeSurface == null) return;
        var requested = display.BoundsPx;
        if (CodyDrawingGeometry.Intersection(viewport.Rect, requested) != viewport.Rect)
        {
            using var dpi = new PhysicalCoordinates();
            foreach (var monitor in DisplayEnumerator.GetDisplays())
                if (CodyDrawingGeometry.Intersection(viewport.Rect, monitor.BoundsPx) is { } visible)
                    requested = CodyDrawingGeometry.Union(requested, visible);
        }
        if (surface == requested) return;
        resizeSurface(requested);
        surface = requested;
    }

    private void Hide(Func<Mark, bool> where = null)
    {
        foreach (var mark in marks.Values)
        {
            if (where != null && !where(mark)) continue;
            mark.Visible = false;
            Paint(mark);
        }
    }

    private void Paint(Mark mark)
    {
        var area = display.BoundsPx;
        var scale = new Vector3(mark.Scale, 1);
        var translation = new Vector3(
            (float)(mark.Box.X * (1 - scale.X) + mark.Offset.X * imageWidth / area.Width),
            (float)(mark.Box.Y * (1 - scale.Y) + mark.Offset.Y * imageHeight / area.Height), 0);
        foreach (var unit in mark.Units)
        {
            var center = unit.Visual.CenterPoint;
            var offset = (unit.Offset + center) * scale - center + translation;
            bool visible = mark.Visible && !mark.Removed;
            var resized = unit.Scale * scale;
            // Accessibility already arrives after the app's rendered position.
            // Apply it directly; easing toward an old sample adds visible lag.
            if (unit.Visual.Offset != offset) unit.Visual.Offset = offset;
            if (scale != Vector3.One || mark.Anchor != null)
            {
                if (unit.Visual.Scale != resized) unit.Visual.Scale = resized;
            }
            if (unit.Visual.IsVisible != visible) unit.Visual.IsVisible = visible;
        }
    }

    public void Dispose()
    {
        cancelScheduled?.Invoke();
        cancelScheduled = null;
        events?.Dispose();
        cancelled.Cancel();
        cancelled.Dispose();
    }


    [StructLayout(LayoutKind.Sequential)]
    private struct Bounds { internal int Left, Top, Right, Bottom; internal RectD Rect => new(Left, Top, Right-Left, Bottom-Top); }
    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint { internal int X, Y; }

    private static bool TryClientBounds(nint hwnd, out Bounds rect)
    {
        using var dpi = new PhysicalCoordinates();
        var origin = new NativePoint();
        if (!GetClientRect(hwnd, out rect) || !ClientToScreen(hwnd, ref origin)) return false;
        rect.Left += origin.X;
        rect.Right += origin.X;
        rect.Top += origin.Y;
        rect.Bottom += origin.Y;
        return rect.Right > rect.Left && rect.Bottom > rect.Top;
    }

    private static nint WindowAt(PointD point)
    {
        using var dpi = new PhysicalCoordinates();
        return GetAncestor(WindowFromPoint(new NativePoint { X = (int)point.X, Y = (int)point.Y }), 3);
    }

    // CODYEngine is launched through a native host. Its drawing thread can
    // otherwise receive virtualized coordinates while screenshots use pixels.
    private readonly struct PhysicalCoordinates : IDisposable
    {
        private readonly nint previous;
        public PhysicalCoordinates() => previous = SetThreadDpiAwarenessContext(-4);
        public void Dispose()
        {
            if (previous != 0) SetThreadDpiAwarenessContext(previous);
        }
    }

    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern nint SetThreadDpiAwarenessContext(nint context);
    [DllImport("user32.dll")] private static extern nint GetAncestor(nint window, uint flags);
    [DllImport("user32.dll")] private static extern nint WindowFromPoint(NativePoint point);
    [DllImport("user32.dll")] private static extern bool IsIconic(nint window);
    [DllImport("user32.dll")] private static extern bool GetClientRect(nint window, out Bounds rect);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(nint window, ref NativePoint point);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(nint window, StringBuilder text, int maximum);
}
