# C.O.D.Y. 0.15.43

- **Drawings follow their targets.** Retain the original website element or Explorer file as you scroll, hide annotations when their window or tab is inactive, and restore them when the same target returns. Rings around actionable controls dismiss when you press the control.
- **Improve drawing performance and clipping.** Reduce repeated page-state checks, use a lightweight retained-position check for scroll starts, and back off when an accessibility provider is slow. Keep partially visible rings clipped to the page instead of hiding them when a margin crosses the edge. Correct wheel events being mistaken for clicks and prevent a product carousel from being treated as a covering header.
- **More flexible “Hey Cody” recognition.** Use an English keyword model for enabled two-word wake phrases, respect the saved microphone selection, and reconnect stalled audio capture. Preserve the separately guarded bare-name detector and existing wake settings.
- **Measure FPS for the focused app.** Use PresentMon displayed-frame measurements for the foreground process and its GPU children, instead of the desktop compositor's rate. Keep the FPS card visible during startup or unavailable readings. Windows tracing permissions are required for numeric FPS; the card explains when access is needed.
- **Respect an explicit Word destination.** When you ask Cody to type into Word, focus its document editor instead of reusing a previously focused field. Ask which document to use when several are open.

## Install or update

Open **Settings → Updates**, or download the x64 installer for Intel/AMD PCs or the ARM64 installer for ARM/Snapdragon PCs. Conversations and preferences stay in your existing profile.

## Validation and current limits

Regression coverage includes drawing ownership, target identity, clipping, delayed-provider recovery, input pacing, wake phrase settings, focused-process FPS isolation and explicit text destinations. An isolated native drawing test passed scripted scrolling, Clear controls and window switching. Its renderer remained around 120 FPS, while native tracking averaged about 66 updates per second on that Electron test path. These measurements do not establish frame-perfect Firefox touchpad synchronization.

Scroll tracking still depends on the target application's accessibility responses, so some delay or uneven motion can remain. The earlier experimental raw-touchpad listener is excluded from this release. Wake-model improvements were checked with synthetic speech and do not guarantee recognition for every voice or environment. Apps without a supported presentation stream cannot provide a numeric FPS.

## Bundled lighting source

The installers include the upstream OpenRGB 1.1 portable helper. [OpenRGB 1.1 source archive](https://gitlab.com/CalcProgrammer1/OpenRGB/-/archive/8e16de27858cf2be6af54a33ce003df74cb9fd3e/OpenRGB-8e16de27858cf2be6af54a33ce003df74cb9fd3e.tar.gz) · [Third-party notices and library sources](https://github.com/JNathan34/C.O.D.Y/blob/v0.15.43/CODY-App/docs/OPENRGB.md)
