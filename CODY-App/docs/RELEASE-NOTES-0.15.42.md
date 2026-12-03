# C.O.D.Y. 0.15.42

- **Correct text in place.** Recognize more ways to ask for spelling fixes and proofreading. Preserve the highlighted text and replace it in the original field, with focus recovery and checks that prevent appending corrections or editing a changed target.
- **Type straight into the Island.** Opening chat immediately focuses its message box, preventing early keystrokes from going into the Word document or other app behind it.
- **More Word editing controls.** Delete selected text, the current paragraph or numbered paragraph ranges, replace quoted text, and rewrite the requested section. Preserve paragraph styles and group changes into one Word Undo.
- **Drawings and notes stay where you drop them.** Fix drawing cards moving twice on release, preserve sticky-note placement across shutdown and restart, and keep routine 3D refreshes from resetting a manually moved viewport.
- **Save drawings with their context.** Save a local PNG of native drawings over the visible document or screen. Choose a window crop or drag-selected region and select the save location. Saving leaves the drawings active; clearing them afterward leaves the PNG unchanged. Monitor permissions still apply. Addresses [#39](https://github.com/JNathan34/C.O.D.Y/issues/39).
- **Start each app launch with a fresh chat.** Reset the native session before the first typed or voice request, preserve existing conversations and attachment drafts, and reuse unused blank chats. Reopening the Island keeps the current conversation. Fixes [#57](https://github.com/JNathan34/C.O.D.Y/issues/57).
- **Remove the custom local memory system.** Remove Memory settings, the local saved-note database code and its import/export commands. Old memory files remain on disk unused; existing conversations and preferences are preserved.

## Install or update

Open **Settings → Updates**, or download the x64 installer for Intel and AMD PCs or the ARM64 installer for ARM and Snapdragon PCs. Conversations and preferences stay in your existing profile.

## Validation

593 regression tests passed locally, together with source checks and a rebuilt native engine. Live checks covered native ink saved over a disposable document, reopening the PNG, preservation after clearing the overlays, compositor pixels, and region selection/cancellation. Mixed-DPI crop geometry and blocked-monitor handling are covered by regression tests.

## Bundled lighting source

The installers include the upstream OpenRGB 1.1 portable helper. [OpenRGB 1.1 source archive](https://gitlab.com/CalcProgrammer1/OpenRGB/-/archive/8e16de27858cf2be6af54a33ce003df74cb9fd3e/OpenRGB-8e16de27858cf2be6af54a33ce003df74cb9fd3e.tar.gz) · [Third-party notices and library sources](https://github.com/JNathan34/C.O.D.Y/blob/v0.15.42/CODY-App/docs/OPENRGB.md)
