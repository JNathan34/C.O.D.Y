# Saving annotated screenshots

An annotated screenshot is a separate local PNG containing the visible screen
content and C.O.D.Y's visible drawings. Saving leaves the drawings active and
does not edit the original document or upload the image.

- **“Save that drawing”** saves the screen containing the last external app.
- **“Save this annotated window”** crops to that app's visible window.
- **“Take a screenshot of what you've drawn on this document”** also uses the window crop.
- **“Save that drawing in a selected region”** opens a drag-to-select overlay on permitted monitors. Press Escape to cancel.

The Save dialog lets you choose the folder and PNG filename. The suggested name
includes the capture time. Choose a new filename to keep existing files intact.
The completion message includes the saved path; the screenshot card reveals the
file in Explorer. The image is also copied to the clipboard when available.

Window crops include only visible portions on connected monitors. A window
touching a blocked monitor cannot be captured; choose a smaller region on an
allowed monitor. Multi-monitor pieces use physical pixel coordinates, with
transparent gaps where no monitor exists. Moving a window or changing the
monitor layout during capture causes the operation to stop for a retry.

The PNG contains rendered pixels, not editable drawing objects. Clearing the
live overlays later does not change the saved file.

Development checks: `tests/screenshot-area.test.cjs` covers crop geometry,
permissions, cancellation and file protection. `tools/verify-annotated-screenshot.cjs`
checks real native ink over a disposable document, PNG reopening and compositor
pixels. `tools/verify-region-picker.cjs` exercises the actual picker UI.
