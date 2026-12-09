# C.O.D.Y. 0.15.45

## Highlights

- The screen-recording timer now matches exported MP4 playback. It counts the initial frames captured by the recorder and excludes time spent paused or saving.
- Chat keeps a separate unsent draft for each conversation during the session and restores the draft if sending fails. Send errors appear next to the composer, and new replies respect your scroll position.
- C.O.D.Y. recovers more reliably when the Windows engine exits. Emergency Stop disables local computer control immediately, and update restarts wait while dictation or computer control is active.
- Direct Word editing handles destination-first drafting requests and more title and heading edits. Computer Use applies the selected typing speed, and the FPS monitor labels readings that come from the desktop.
- Updated Electron and the bundled WebSocket dependency.

## Verification

Six live recording trials on a Windows ARM64 PC, including two using the packaged app, matched decoded H.264 MP4 playback to the timer within 46 ms without a pause and 16 ms with a pause. The x64 and ARM64 review builds also passed unpacked startup checks. Clean install, in-place upgrade, uninstall and signed-in journeys remain outside this verification.

## Install or update

Use **Settings → Updates**, or download the x64 installer for Intel and AMD PCs or the ARM64 installer for ARM and Snapdragon PCs. The installers are unsigned.
