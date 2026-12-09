# C.O.D.Y. 0.15.45-rc.4

Local Windows review build. The installers are unsigned.

- The screen-recording timer includes frames captured before the encoder signals readiness. It excludes paused time and time spent saving the MP4.
- Six live tests on a Galaxy Book4 Edge, including two using the ARM64 package, matched the timer to decoded H.264 playback. The largest difference was 46 ms without pausing and 16 ms with a pause.

See [the audit record](../../docs/polish/STATUS.md) for the test logs and outstanding installed acceptance.
