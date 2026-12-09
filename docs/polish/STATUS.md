# C.O.D.Y. polish and release-candidate record

## Verdict

**0.15.45-rc.4 is the local review candidate. The recording-duration blocker is closed. Installed acceptance remains open.** The RC.3 packaged x64 engine passed real Firefox and Word annotation fixtures at 200% scaling on the ARM64 host. NSIS clean install, upgrade, uninstall, live account journeys, secondary hardware and the remaining drawing cases are listed below.

- Review branch `codex/master-polish`. RC.4 application source `2c1ad62`. The prior RC.3 application source was `50fc978`.
- Baseline `2ed7982acbadb35c2af815d29e1d41e8f4bfe78d`. The 20 pre-existing Word, typing-speed and monitor edits were copied to the review branch as `1101a03`. The original `main` checkout still had those 20 local edits after verification.
- Samsung Galaxy Book4 Edge, Windows build 26300 ARM64, Node 24.22.1, npm 11.19.1, .NET SDK 10.0.402, .NET 9.0.11 runtime, Electron 43.9.2, installed Store Firefox ARM64, desktop Microsoft Word 16.0.20625.20174. The x64 Electron smoke ran under emulation. PE headers identify the engine and Firefox native browser host as x64 in the ARM64 package.
- Build tree `%USERPROFILE%\.codex\worktrees\cody-master-polish\C.O.D.Y\CODY-App`. Development uses `frontend/original-cody/src/main.js` and `run/current`. Packages use `resources/app.asar` and `resources/native-engine`. The renderer calls isolated preloads, the Electron main process owns the transport and local profile, and the native engine owns provider operations, speech, guarded input and native drawing. Each engine launch gets its own same-user pipe. The intended profile is `%APPDATA%\CODY-Integrated` with separate native state and account storage. Acceptance used temporary profiles and unsaved Word documents.
- Reviewed `.github/workflows/checks.yml` and `release-windows.yml` before building. The latter publishes stable changes from selected paths on `main`. Local packaging used `--publish never`. No push, public release, updater distribution or host installation was performed.

## Findings and fixes

| ID | Impact | Reproduction, repair and verification |
| --- | --- | --- |
| P01 | P1 engine recovery | Before the fix, an oversized or invalid pipe message or shutdown could leave the interface waiting. `native-engine.js` limits requests and line size, rejects pending work on bad frames and exit, uses a private pipe per launch, and stops the owned child. Four named-pipe regression tests reproduce the earlier failures. The real packaged-engine fixture terminated the owned child, reconnected on a new pipe and confirmed a normal child exit in a fresh profile. |
| P02 | P1 voice/chat ownership | Failure events could finish a different turn. Duplicate voice release could finalize a session twice, and an in-flight transcript could reach a local utility after Stop. `native-ipc.js` scopes events to their turn, shares voice finalization and Stop, and clears a refused capture. `CodyEngineBridge.cs` invalidates delayed start work, scopes delayed stop failures and guards finalization. Controlled ordering tests cover old failure, double release, late transcript and a refused microphone. Live waveform, real transcription and Bluetooth recovery still require device and account checks. |
| P03 | P2 composer and history | A composing draft was cleared before dispatch. A rejected IPC call could lose it, switching chats could mix drafts, and rerendering pushed a reader back to the latest message. The renderer keeps the exact text and mention until acceptance, restores drafts per chat in the current session, preserves scroll intent, and places send failures beside the composer with an accessible status. Existing compact/expanded dimensions and accepted attachment clearing remain covered. |
| P04 | P1 stop/update ownership | Emergency Stop waited for the native permission write before switching off local control. It now disables local control immediately and asks the engine to stop and persist the change. Update restart also checks standalone dictation, native computer control and lock state. Native stop/permission, dictation and mocked updater tests passed. Actual updater installation remains an isolated-OS check. |
| P05 | P1 shipped dependency | The production audit reported a high-severity `ws` advisory. The compatible patch is locked at 8.23.0 and packaged via the existing dependency staging path. Production `npm audit --omit=dev` reported zero known findings on this run. Development/build transitive findings are tracked below. |
| P07 | P1 recording duration | Fixed in `2c1ad62`. Chromium buffered several seconds of captured frames before firing its start event, while the app started its timer after that event reached the main process. The recorder now reports elapsed time from the start, pause, resume and stop commands using a monotonic clock. The timer includes the buffered lead-in and excludes pauses and the encoder flush. Encoded frames and the MP4 timeline stay intact. Two continuous and two paused recordings passed after the change. |
| P06 | P0 drawing acceptance | A live scan counted blue Firefox chrome outside the ring footprint as leaked ink. Actual range geometry showed that the sampled pixels were outside the ring and its stroke margin. The fixture now samples the real ring footprint in physical coordinates and still verifies visible ink and zero leakage above the clip. Word gained a fixture that binds a real range, measures motion and zoom, checks offscreen restoration, and closes the owned Word instance. Required installed and display coverage keeps [issue #37](https://github.com/JNathan34/C.O.D.Y/issues/37) open. |

The full audit separately flagged the bundled Electron 38 runtime and the build-time `cross-spawn`. The candidate pins Electron 43.9.2 and updates `cross-spawn` to 7.1.2. Both findings cleared. The remaining 12 audit findings, including one high-severity entry, are in the build-time `tar` graph. Electron Builder 26.18.0 requires tar 7, and the npm audit reported no production dependency findings. [Electron 43.9.2 release](https://releases.electronjs.org/release/v43.9.2)

## Feature coverage

PASS applies to the named evidence. Fixture, simulated and unpacked runs describe the environment they exercised. The journey table lists what remains for installed acceptance.

| Feature and entry | Active route and classification | Result and evidence | Remaining coverage |
| --- | --- | --- | --- |
| Startup, tray, profile, exit | Electron `main`, `tray`, `native-layout` and `native-engine`. Implemented. | PASS, both unpacked packages 11 checks each. Real owned-engine crash and exit check. | Installed second launch, tray, lock/sleep and running-resource shutdown. |
| Compact island, pinned and expanded chat | `island/main.js`, renderer `ui.js`. Implemented. | PASS, focus/visibility tests and live offscreen Electron layout at three sizes. | Physical display changes, mixed DPI, system-level focus. |
| Mascot, idle, listening and motion | `ui.js`, `mascot-looks`, `idle-presence`. Implemented. | PASS, reduced-motion, sleeping-island and appearance-related fixture checks. | Manual keyboard, screen reader and longer live transitions. |
| Conversation, history, streaming and per-chat drafts | `assistant.js`, `native-ipc`, `store`. Implemented. | PASS, simulated rejection, scrolling, stale failure, draft and migration tests. | Live authenticated streamed response and follow-up. |
| Mentions, attachment pick/drop/paste, generated output | `inline-editor`, `mentions`, `attachments`, native attachments and task outputs. Implemented. | PASS, attachment batch/routing tests and Chromium drag/drop/send fixture. | Authenticated attachment response and opening a newly generated artifact. |
| Preferences, backup, retired-provider migration | `settings-backup`, `island/main`, `store`. Implemented. | PASS, portable allowlist and synthetic legacy chat/profile fixtures. | Two-version installed upgrade, real account retention and user-facing import/export dialogs. |
| Global shortcuts, stop and control modes | `voice/hotkey`, `ctrl-alt-listener.ps1`, `assistant-modes`, `CodyEscapeTakeBack`. Implemented. | PASS, Windows listener callback fixture, protected input, consent, routing and stop harnesses. | Physical chord overlap, lock/resume and foreground destination transitions. |
| Push-to-talk, mute, microphone and voice games | `native-ipc`, `CompanionSession`, `rps-voice`, settings microphone controls. Implemented. | PASS, simulated capture/refusal/mute/late finalization and Rock Paper Scissors fixtures. | Real authorized microphone, device loss and signed-in speech. |
| Wake phrases and dictation | `keyword-wake-listener`, `CodyKeywordListener`, `CodyDictationShortcuts`. Implemented. | PASS, model vocabulary, watchdog, pause/cancel and native shortcut state machine. | Live wake-to-turn, real focus change during transcription and Bluetooth recovery. |
| Speech output, preview and captions | `native-voice-ui`, native speech and `subtitles/overlay`. Implemented. | PASS, simulated cancellation and native subtitle timing harness. | Live synthesis/output change, preview arbitration and caption display on extra monitors. |
| Account, usage, Agent and task cards | `native-ipc`, `CodyAgentUsage`, `CodyJobReports`, `CodyTaskLibrary`. Implemented. | PASS, signed-out packaged startup, simulated task state/output, usage and native task persistence. | Live sign-in, revoke/account switch, authenticated background task and service outages. |
| Default/preferred browser, Firefox bridge and tab routing | `firefox-bridge`, `firefox-args`, native `CodyBrowserSetup`. Implemented. | PASS, simulated browser setup, reuse and guarded typing policy. Live Firefox drawing uses real tabs. | Browser-extension installation/reconnect and real command-driven tab reuse in a separate test browser profile. |
| Guarded desktop typing, windows, pin/split, cursor and permission decisions | `control/controller`, `app-layout`, native text target and overlay. Implemented. | PASS, routing/scope, window management, protected input and consent fixtures. | Native foreground typing into real applications and timing of physical Esc during sustained input. |
| Direct Word drafting, formatting, scoped edit and undo | `word-session`, `word-document.ps1`, `CodyWordPlan`. Implemented. | PASS, 34 live Word COM cases on disposable content plus native plan and text-target tests. | Installed, authenticated draft-to-follow-up journey and cross-document stress. |
| Proofread and rewrite | `proofread-command`, `word-text-edits`, `CodyProofread`. Implemented. | PASS, mocked selection/stale target and direct Word undo coverage. | Live suggestion provider and safe browser replacement. |
| File/terminal tools and openable output | `control/file-engine`, `dev-tools`, native task results and previews. Implemented. | PASS, covered scope, output and argument/routing fixtures. | Run a bounded local terminal failure and open a real generated file. |
| Screenshots, selected region, annotated and intentional self-capture | `screen-capture`, `screenshot-area`, capture IPC. Implemented. | PASS, simulated capture routing/selection and desktop pixel samples in the Firefox overlay fixture. | Installed screenshot/self-capture on mixed displays. |
| Recording, pause/resume and MP4 | `screen-capture`, `screen-recorder/finalize-mp4`. Implemented. | PASS PNG and live H.264 playback with and without pausing. The export matches the timer within 46 ms across six owned-window trials. | Verify installed full-display recording and quitting during finalization. |
| Persistent native ink, click-through, Clear, Firefox/Word tracking | `CodyDrawingFollow`, legacy/native/UIA targets, `CodyDrawingControls`. Implemented. | PASS, real Word and Firefox with packaged engine. Synthetic duplicate-target and P0 native clip/control/sampling tests. | Installed pixel and motion coverage, multiple displays, actual duplicate/quiz targets, native scrolling input and supported PDF viewer. |
| 3D and retained canvases, sticky notes, visual context | Native drawing and zoom, `visuals/manager`, `sticky-notes/manager`. Implemented. | PASS, live native model persistence/close/Clear, zoom, plus note and canvas fixtures. | Real simultaneous multi-canvas dragging/Clear and note persistence after OS restart. |
| Brightness, volume, CPU/RAM, focused FPS and status | `island-monitors`, `brightness-monitor`, `focused-fps`, native frame helpers. Implemented with sensor-dependent readings. | PASS, monitor, brightness and labelled desktop FPS fallback tests. | Actual supported external monitor, live system change and FPS readings. |
| Media source, mini-player, Spotify | `spotify`, `media-source`, media command routes. Implemented. | PASS, source and command routing fixtures. | Live source handoff, real metadata and playback on a test account. |
| Plex, Overseerr and Plezy | `integrations/self-hosted`, `plex-sign-in`, `overseerr-requests`, native Plezy. Implemented in part. | PASS, simulated sign-in/status, explicit season and uncertain-outcome cases. | Live test-server playback/revocation. Approval management and download progress remain partial. |
| WhatsApp draft/send and Discord voice actions | `whatsapp-drafts`, isolated `whatsapp-web`, `control/discord`, communication guards. Implemented in part. | PASS, simulated account/session/recipient and uncertain outcome, native communication harness. | Live test conversation/channel with authorization. Direct WhatsApp API/calling remains planned. |
| MCP and plugin connections | `plugin-catalog`, `native-ipc`, native plugin manager. Implemented. | PASS, simulated catalog, validated config and action routes. | Live connect, tool list/call, disable and disconnect on an authorized fixture server. |
| RGB, OpenRGB and iCUE | `rgb-lighting`, `openrgb-runtime`, native iCUE. Implemented. | PASS, simulated target and lifecycle tests and packaged OpenRGB dependency. | Real devices and hardware restoration. |
| Notifications, connectivity, timers, clocks and weather | `island-task-updates`, `timer`, `alarm`, `weather`, native status. Implemented. | PASS, bounded error, stale data, timer restore and display fixtures. | Actual outages, clock change, DST and resume. |
| Local memory and diagnostics | `store`, native account/task state, `control/action-audit`. Implemented. | PASS, action audit privacy, task persistence, retired-memory preference and network diagnosis tests. | Longer rotation/recovery and interrupted profile writes on disposable storage. |
| Updates, packages and signing | `updates`, NSIS builder, afterPack audit. Implemented. Candidates unsigned. | PASS, mocked update policy and both package structures/checksums. | Clean install, downgrade/update/restart, uninstall and data retention in isolated Windows. |
| Retired ChatGPT/Codex providers, continuous duplex, sync and roadmap integrations | Historical provider routes retired. Full duplex and cloud sync are roadmap items. | NOT APPLICABLE to supported workflow acceptance. Retired-provider absence and history migration tests passed. | Open requests are retained on GitHub. |

## Core journeys

| ID | Assessed result | Exact remaining test |
| --- | --- | --- |
| J01 | PASS unpacked clean-profile launch and exit. BLOCKED authenticated completion. | Sign in with a separate authorized HeyClicky test account, send a short prompt and relaunch. |
| J02 | PASS migration fixture. BLOCKED NSIS upgrade. | Upgrade v0.15.44 to RC in a disposable Windows install with sample history and an authorized account. |
| J03 | PASS draft, scroll and simulated stream. BLOCKED live request. | Complete an authenticated streaming request and follow-up. |
| J04 | PASS simulated capture routing and finalization. Live not tested. | Hold and release a physical PTT chord with real audio and an authorized provider. |
| J05 | PASS Windows keyboard-callback and chord fixtures. | Repeat with physical PTT, pin, clear and mute keys. |
| J06 | PASS native shortcut and target logic. Live not tested. | Dictate into a real harmless editor and switch focus pending transcription. |
| J07 | PASS native wake vocabulary and simulated wake flow. Live not tested. | Speak the selected wake phrase, issue a request, disable wake and verify silence. |
| J08 | PASS controlled late reply/transcript and engine recovery. | Time local silence on actual spoken output after Stop. |
| J09 | NOT TESTED. | Unplug/change the device during capture or playback and start the next session. |
| J10 | PASS mocked setup and target routing. End-to-end NOT TESTED. | Connect Firefox bridge in a test browser profile, reuse a tab and reconnect. |
| J11 | PASS protected-input and target harnesses. Real focus-loss run NOT TESTED. | Type into a disposable app using real input and switch destination mid-insertion. |
| J12 | PASS live direct Word helper and undo. BLOCKED authenticated plan. | Draft then revise the same range through the installed assistant and undo. |
| J13 | PASS real Chromium attachment staging and filename history with a simulated answer. | Ask about the file through the active provider and open the resulting artifact. |
| J14 | PASS simulated region routing and live ordinary capture of one owned window. Region and self-capture NOT TESTED live. | Select a region and capture C.O.D.Y. deliberately on an isolated desktop. |
| J15 | PASS live MP4 duration, playback and worker teardown for continuous and paused owned-window runs. | Test a full disposable desktop and quit while saving. |
| J16 | PASS packaged engine with installed Firefox, same-title tabs, navigation, scrolling, clipping and Clear. | Repeat the installed-app flow with actual wheel, duplicate/quiz controls and multiple displays. |
| J17 | PASS packaged engine and real Word range at 100%/115% Word zoom and 200% display scaling. | Verify the installed app with varied document reflow and visually sampled motion. |
| J18 | PASS native persistent model and Clear fixture. | Clear while an actively dragged 3D model and other retained layers coexist. |
| J19 | PASS representative negative-coordinate and mixed-scale fixture geometry. Live NOT TESTED. | Dock/undock a second screen and repeat at real 100%/150%/200%. |
| J20 | PASS mocked task ownership/status and native task-library persistence. | Run live background work alongside dictation and cancel only its task. |
| J21 | PASS real owned-engine loss/recovery and simulated uncertain remote outcomes. | Simulate provider/network loss with a dedicated test account. |
| J22 | PASS settings backup allowlist/migration fixtures. | Exercise actual export/import dialogs in the isolated installed profile. |
| J23 | PASS media-owner fixtures. | Switch between two real playback sources on the test machine. |
| J24 | PASS fake integration session/status paths. | Revoke and reconnect a dedicated account and verify subscription cleanup. |
| J25 | PASS simulated WhatsApp and communication guards. | A live send requires an explicitly authorized test recipient. |
| J26 | PASS catalog/configuration and execution-routing fixtures. | Complete the live MCP tool lifecycle using a test server. |
| J27 | NOT TESTED end-to-end. | Lock, suspend, resume, restore from tray and check wake remains as configured. |
| J28 | PASS simulated deferral and ready state. BLOCKED installer update. | Exercise a signed/authorized update channel on an isolated installation during active work. |
| J29 | PASS reduced-motion and focus automation. Manual pass NOT TESTED. | Run keyboard-only and Windows Narrator through dialogs and settings at larger text scale. |
| J30 | PASS unpacked exit and real child cleanup. Full simultaneous resource cleanup NOT TESTED. | Quit during a safe recording and check all owned audio, overlay, hook and recorder resources. |

## Reproduction and measured evidence

Commands in `CODY-App` unless noted.

- Baseline on `1101a03`. Source check passed. Node ran 627 tests, with 625 passes and two host-dependent skips on that invocation. The six native CI harnesses passed.
- Assessed `50fc978`. `npm run check` and `npm test` passed. The final test log reports 635 passes, zero failures and zero skips. Named-pipe and turn regressions use controlled local sockets and fake engine responses. Pure regression results are in `reports/master-polish-js-rc3.log`.
- Native Release harnesses ran via `dotnet run --project tools/<project>/<name>.csproj -c Release` with `-- --self-test` for the wheel patch. The six CI harnesses passed, as did communication, consent, control-speed, dictation-shortcut, escape, protected-input, subtitle, task-library, Word-plan and zoom. The optional action-routing harness initially failed to compile against stale fakes. It was relinked to current capability/result contracts and passed 27 checks on retry.
- `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File tools/test-word-capabilities.ps1` passed 34 live Word checks with disposable content. The helper exercised real Word formatting, scoped replacement, structured objects, successful undo and rollback of a failed new-document batch. It uses a fixture COM connection and no model account.
- Run the drawing and recovery fixtures using `node_modules\electron\dist\electron.exe tools\verify-firefox-drawing.cjs`, `verify-word-drawing.cjs` and `verify-engine-recovery.cjs` with `CODY_TEST_RUNTIME` pointed to the package's `resources\native-engine`. Set `CODY_DRAWING_MOTION_PROFILE=rc3` for the Firefox timing probe. See `reports/firefox-scroll-validation.json`, `word-drawing-validation.json`, `firefox-motion-rc3.json` and `engine-recovery-validation.json`. The retained model, expanded chat and attachment-drop fixtures also passed. The first RC Word attempt timed out starting the fixture. It passed on retry with a separate stderr log and a longer startup deadline. Electron 38 was the functional baseline, Electron 45 was an intermediate comparison, and Electron 43 is the assessed runtime.
- Single clean ARM64-host engine recovery sample. Owned-child termination was reported in 32 ms, the next request recovered in 2.11 s and a normal child quit completed in 2.11 s. These timings describe one local run. The baseline pipe tests reached their 4-second limit on malformed framing, oversized requests and shutdown. The repaired named-pipe tests completed without that wait.
- Firefox at 200% display scaling. One 2.4 s scripted animation without ink and one with ink ran at about 60 FPS, both with a 16.68 ms browser p95 frame interval. There were 151 observed native provider read intervals, mean provider work 0.91 ms, p95 2 ms and zero hidden state samples during that probe. This is bounded compositor and geometry evidence. Physical wheel frame alignment and full narration timing remain open.
- `Build-CODY-Standalone.bat` passed the package audits for 762 native runtime files and the GUI on both architectures. `npm run release:checksums` ran the same SHA-512 and blockmap validation used by the stable release checker and wrote SHA-256 for five assets. Independent `Get-FileHash` checks matched all five. Authenticode reported `NotSigned` for both installers. Application source hashes matched the staged candidate.
- Packaged smoke used `--verify-standalone --background` and temporary `CODY_PROFILE_DIR` values with automatic update checks disabled. Both packages passed 11 checks, including isolated native account and state paths, packaged CLR/WinUI, core drawing assets and task UI. Both exited with 0, leaving only the pre-existing installed-engine processes. Reports are `reports/master-polish-rc3-package-smoke-arm64.json` and `reports/master-polish-rc3-package-smoke-x64.json`.

### RC.4 recording follow-up

The live Windows ARM64 fixture captured a disposable animated window with Electron 43.9.2. Each trial saved and decoded an H.264 MP4 and confirmed recorder teardown. The paused trials inserted a 1.2-second pause and asserted that the timer stayed frozen. The automatic duration tolerance was 250 ms. The app and export both include the buffered lead-in. The fixture showed a brief freeze while Chromium initialized frame delivery.

| Trial | App timer | Decoded MP4 | Absolute difference |
| --- | ---: | ---: | ---: |
| Continuous 1 | 5.923 s | 5.899 s | 25 ms |
| Continuous 2 | 5.912 s | 5.866 s | 46 ms |
| Paused 1 | 5.920 s | 5.912 s | 8 ms |
| Paused 2 | 5.976 s | 5.960 s | 16 ms |
| Packaged continuous | 5.951 s | 5.949 s | 2 ms |
| Packaged paused | 5.941 s | 5.933 s | 7 ms |

Run `node_modules\electron\dist\electron.exe tools\verify-owned-window-capture.cjs` from `CODY-App` for pause and resume. Add `--continuous` for the uninterrupted case. The four source runs are in `CODY-App/reports/rc4-recording-*.log` and the two ARM64 ASAR runs are in `rc4-packaged-recording-*.log`. The automated timing regression delays the encoder start acknowledgement and final flush, and also exercises stopping while paused. `npm run check` passed 285 syntax checks and `npm test` passed 636 tests on RC.4. See `CODY-App/reports/rc4-js.log`.


`Build-CODY-Standalone.bat` rebuilt both unsigned NSIS installers. The package inventory audited 762 native engine files per architecture. The SHA-256 hashes matched all five release assets and both ASAR packages contained the reviewed recording code. Fresh-profile unpacked smoke tests passed 11 checks on each architecture. The x64 process ran under emulation on the same ARM64 host. See `CODY-App/reports/rc4-package.log` and `rc4-package-smoke-*.json`.

## Gates and continuation

| Gate | Disposition |
| --- | --- |
| A, scope and correctness | Review scope catalogued above. Real Firefox and Word native fixtures passed. RC.4 passed the recording-duration fixture. Required installed issue #37 and additional end-to-end journeys remain open. |
| B, data/actions and lifecycle | PASS for synthetic history migration and controlled cancellation/transport, routing and uncertain-outcome fixtures. BLOCKED for authenticated account transitions and installed upgrade data retention. |
| C, validation | PASS for source, Node and CI native harnesses, unpacked smoke and the named drawing fixtures. PASS RC.4 owned-window recording duration. BLOCKED for installed-candidate and additional hardware journeys. |
| D, distribution | PASS local package integrity. BLOCKED for safe on-device NSIS lifecycle and live update, with unsigned status recorded. No publishing actions occurred. |

The host has an installed 0.15.44 copy. Windows Sandbox and VMConnect executables were absent and no isolated Windows VM was supplied. Installing the candidate on the host would touch the existing NSIS identity, regardless of the profile override. Continue in a disposable Windows guest. Install the matching RC, run a clean launch, upgrade v0.15.44 with synthetic account/history data, exercise the Firefox/Word drawing and short daily-use sequences, and uninstall while checking data retention. Repeat x64 on a physical x64 host before making a hardware-specific claim.

Review paths are `CODY-App/dist/standalone-0.15.45-rc.4` for installers, manifests and checksums and `CODY-App/reports` for local evidence. An unpacked build can be started by setting `CODY_PROFILE_DIR` to a fresh directory and launching `win-arm64-unpacked/C.O.D.Y.exe` or `win-unpacked/C.O.D.Y.exe`. Keep the installed app's default profile out of fixtures. On resume, inspect `git status` in the review worktree and confirm the candidate still matches `2c1ad62`.

## Individual drawing exports

The v0.15.46 review build adds a local drawing picker. The Windows fixture at 200% scaling offered four native drawings, two overlapping canvases and an Electron annotation as seven separate choices. It verified Ctrl-click selection and deselection, separate PNG files with transparent ink backgrounds, a complete native canvas, a full Electron 3D window and cancellation. Rebuild the local engine and run `CODY-App/tools/verify-drawing-export.cjs` with Electron to reproduce.

## Update progress

The Updates card keeps download progress beside the update status. An isolated per-user Windows installer showed advancing progress with both the legacy silent arguments and the new visible handoff. The app launch check detected the Setup lock in both runs, and Setup released it and relaunched the fixture exactly once per run. The Electron UI fixture passed at 720 and 1200 px. The local x64 and ARM64 packages in `CODY-App/dist/update-progress-review` passed installer and updater metadata checks. The installed C.O.D.Y. profile and all-users upgrades were outside this verification.

## Microphone shortcut and chat follow-ups

A Windows fixture sent rapid Ctrl+Alt+M chords with another owned window in focus. The app accepted one toggle per press, and the native engine confirmed mute and unmute in an isolated profile. The desktop chat fixture used Enter and the Send button while a simulated native reply was speaking. The previous reply stopped, its visible text stayed in chat, and late output did not change the new reply. The native engine build and 639 JavaScript tests passed.
