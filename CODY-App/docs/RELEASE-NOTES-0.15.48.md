# C.O.D.Y. 0.15.48

## Fixes

- **Exit** in the Windows system tray now keeps C.O.D.Y. closed when the browser extension retries its connection. Your Windows startup preference stays the same.
- Fixed a missing file that could prevent Chrome and Edge from reconnecting while C.O.D.Y. was running.

## Verification

In an isolated Windows profile, the browser helper connected while the engine was running. We retried the connection at shutdown and again after 30 and 60 seconds. C.O.D.Y. stayed closed each time.

## Install or update

Use **Settings → Updates** or download the **x64** installer for Intel and AMD PCs or the **ARM64** installer for ARM and Snapdragon PCs. Both installers are unsigned.
