# Drawing scroll tracking

Screen annotations follow retained accessibility elements or text ranges in the captured document. They use measured geometry instead of accumulated wheel deltas, supporting inertia, nested scroll panes, window movement and resizing.

## Ownership and visibility

A drawing retains its captured window and document identity. Switching apps or tabs hides it; returning to the original document restores its retained marks. Matching titles, URLs or names cannot substitute a different browser object. Explorer can reacquire a virtualized file row only inside its verified original folder and only when its displayed identity is unambiguous.

Marks keep their original IDs. Clicking a circled actionable control retires that mark; an ordinary image does not become dismissible merely because it is circled. Paper/card drawings and explicitly global notes retain their separate behavior.

## Sampling and browser work

Motion targets an 8 ms cycle. Measured movement extends fast sampling after wheel input stops. Slow motion reads leave at least twice their measured duration before another request; this request pacing does not measure actual provider CPU use or browser FPS.

Visible, fully bound Firefox marks use a position-only idle probe targeting 16 ms. Expensive idle probes back off to six times their measured duration. Unbound, offscreen and other-app tracking retain a 250 ms idle interval. This reduces scroll-start latency without registering a raw-touchpad listener.

Full idle context discovery is spaced one second apart. Firefox page visibility/URL validation runs at most every 125 ms, independently of geometry. A completed inactive result hides ink. Validation older than 750 ms hides ink temporarily while preserving the retained page, avoiding repeated browser-tree rediscovery during a provider stall.

Page and target-content validation use bounded, coalesced MTA work. Name/value checks wait until movement settles, since even metadata calls can block a browser's accessibility service. Confirmed content replacement permanently invalidates the old anchor. A temporarily unavailable target can restore.

Firefox uses retained geometry, foreground events and polling. Object-event subscriptions are disabled because they activated an unstable cross-architecture accessibility bridge during validation. Other supported providers retain content-event wakeups. Other MSAA browsers may require full discovery to refresh their geometry caches.

Sampling uses the drawing thread's high-resolution timer and monotonic performance counter. Overlapping input events extend motion without bypassing provider pacing. Results from a changed window, title, viewport or navigation context are discarded. Measured positions apply directly, with no extra easing toward older samples.

## Clipping and headers

An outline remains visible while any portion intersects the page viewport. A compositor clip trims it at the page edge instead of hiding the entire ring when a margin crosses that boundary. Physical page bounds are converted to the original drawing stage's logical coordinates, including mixed displays and negative monitor origins.

Owner-scoped hit tests discover possible edge headers after movement settles. Containers that contain a retained target, such as a full-width product carousel, cannot become occluding headers for that target. Known header rectangles refresh separately every 125 ms during motion, without broad hit tests.

## Wheel decoder and packaging

The bundled platform watcher packed wheel events into the high two bits of a signed integer. Its arithmetic right shift decoded wheel kind 2 as -2 and treated scrolling as a click. The source uses an unsigned shift. `tools/drawing-wheel-patch` verifies the exact managed instruction sequence and applies that narrow correction to the bundled platform assembly, disabling its obsolete ReadyToRun directory so the corrected IL executes. Packaging verifies the patch.

## Validation and limits

`drawing-target-tests`, `drawing-controls-tests` and `drawing-sampling-tests` cover retained identity, app/tab isolation, Explorer virtualization, click dismissal, clipping, header exclusions, delayed-validation recovery and request pacing. The wheel patch has an independent self-test. Live fixtures use isolated application profiles.

In a deterministic provider fixture, repeated page-state and URL checks fell from 39 each to 8 each over approximately 1.1 seconds; every requested target position was returned. These are provider-call counts, not Firefox FPS measurements.

An isolated native-engine/Electron test passed scripted scrolling, restoring the target after motion, Clear availability, window switching and final clearing. Its renderer measured approximately 120 FPS with and without ink. Native tracking on that Electron full-context path averaged about 66 updates per second, with a 20 ms p95 interval and a 71 ms worst interval.

Renderer FPS, requested sample intervals and internal coordinates do not establish seamless visual synchronization. Real Firefox touchpad behavior remains dependent on accessibility latency and can still show delay or uneven movement. Live browser alignment needs physical-gesture validation. The experimental raw-touchpad listener was withdrawn and is excluded from the current source.

Local diagnostic reports are written under the ignored `reports` directory and are not release assets. Useful tools include `verify-drawing-pacing.cjs`, `verify-firefox-drawing.cjs`, `verify-explorer-drawing.cjs`, and the read-only `verify-live-drawing-clip.cjs` probe.
