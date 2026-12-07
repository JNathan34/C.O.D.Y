# Focused app FPS

The Island FPS card follows the foreground window's process and its child GPU
processes. PresentMon 2.6.1 supplies actual displayed-frame durations from Windows
ETW. Desktop composition counts and monitor refresh rates are never substituted.
The dominant active swap chain is measured individually; multiple swap chains are
not added together. The card updates once per second and stays pinned until hidden.

The first sample and windows without observed frame events show `FPS …` with the
focused app name. Previously observed streams with no new frames show zero after
two seconds. Tracking errors keep the card visible with an explanatory status;
they never reuse another app's FPS or show `N/A`.

## Windows permission

PresentMon requires an administrator token or membership in Windows' **Performance
Log Users** group. On access denial the card shows **Enable FPS tracking**. Windows
access must be granted before game FPS can be measured. An administrator can add
the Windows account to that local group; sign out and back in so Cody inherits the
new token. Alternatively launch Cody elevated for a temporary test. Cody does not
silently change group membership or repeatedly trigger elevation prompts.

## Scope

This is displayed FPS, which can differ from a game's internally rendered FPS
when frames are dropped or generated. Apps without a supported presentation
stream cannot supply a numeric FPS. Shared-process apps (including browser
windows sharing one GPU process) can expose multiple streams without an HWND
association; the dominant stream is an app-level reading, not a guarantee of
which tab or secondary window produced it. Protected desktops and exclusive
fullscreen surfaces may also prevent Windows from displaying external overlays.

## Runtime and validation

`tools/prepare-presentmon.ps1` downloads the pinned official x64 executable and
checks its published SHA-256. The build includes it and its MIT license in
`run/current/Tools/PresentMon`, which is also packaged by the standalone builder.
Capture starts only while FPS is selected, disables GPU/input telemetry, and
stops its uniquely named ETW session when FPS is hidden or Cody exits.

Tests: `focused-fps.test.cjs` covers process isolation, GPU children, dropped frames,
multiple swap chains, window switches, PID reuse, stale readings, permission
denial, shutdown races and streaming CSV. `island-monitors.test.cjs` covers the
visible card and late-sample cancellation. Live game acceptance requires the
Windows permission above.

Source: [PresentMon console documentation](https://github.com/GameTechDev/PresentMon/blob/v2.6.1/README-ConsoleApplication.md).
