# C.O.D.Y. 0.15.45-rc.3

Local Windows review build. The installers are unsigned. Recording-duration verification and installed acceptance remain open.

- Chat keeps the exact draft when a send fails and restores the draft when you return to a conversation in the same session. Older messages stay in place during a reply, and send errors appear beside the composer.
- Releasing a voice shortcut twice finalizes the recording once. Stopping a request ignores its late reply or transcript. A microphone that declines to start releases the turn.
- Each launch connects to its own native engine. Interrupted requests fail promptly, and a normal exit gives the engine time to release its resources. Emergency Stop disables local control immediately while the native stop is confirmed.
- Update and restart waits for dictation, active computer control, voice, recording, and running tasks.
- Updates the bundled Electron and WebSocket dependencies. Screenshot capture and MP4 decode work in the owned-window fixture. Reported recording time and exported video duration diverge in repeated tests.
- Includes the existing Word heading and direct-edit work, typing speed, and a separately labelled desktop composition reading when focused-app FPS is unavailable.

See [the review ledger](../../docs/polish/STATUS.md) for the tested scope and outstanding acceptance checks.
