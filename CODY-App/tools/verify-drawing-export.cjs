'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, nativeImage, screen } = require('electron');
const { NativeEngine } = require('../frontend/original-cody/src/native-engine');
const { DrawingExport } = require('../frontend/original-cody/src/drawing-export');
const { ScreenCapture } = require('../frontend/original-cody/src/screen-capture');
const { AnnotationOverlay } = require('../frontend/original-cody/src/annotations/overlay');
const { SceneWindow } = require('../frontend/original-cody/src/visuals/window');
const { SceneManager } = require('../frontend/original-cody/src/visuals/manager');

async function picker() {
  for (let attempt = 0; attempt < 160; attempt++) {
    const window = BrowserWindow.getAllWindows().find(item => item.getTitle() === 'Save drawings' && item.isVisible());
    if (window && await window.webContents.executeJavaScript('Boolean(document.querySelector(".drawing"))')) return window;
    await wait(50);
  }
  throw Error('The drawing picker did not show a drawing.');
}

async function click(window, selector, ctrl = false) {
  const rect = await window.webContents.executeJavaScript(
    'document.querySelector(' + JSON.stringify(selector) + ').getBoundingClientRect().toJSON()'
  );
  const event = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2), button: 'left', clickCount: 1, modifiers: ctrl ? ['control'] : [] };
  window.webContents.sendInputEvent({ type: 'mouseDown', ...event });
  window.webContents.sendInputEvent({ type: 'mouseUp', ...event });
  await wait(70);
}

async function png(file) {
  const bytes = await fs.readFile(file);
  assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a');
  const image = nativeImage.createFromBuffer(bytes);
  const { width, height } = image.getSize();
  const rgba = image.toBitmap();
  const alpha = (x, y) => rgba[(y * width + x) * 4 + 3];
  assert.equal(alpha(0, 0), 0, 'the desktop behind the drawing stays transparent');
  assert.ok(rgba.some((value, i) => i % 4 === 3 && value > 160), 'the PNG contains visible drawing pixels');
  return { width, height, centerAlpha: alpha(Math.floor(width / 2), Math.floor(height / 2)) };
}

async function verify() {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'cody-verify-drawing-export-'));
  app.setPath('userData', temporary);
  app.on('window-all-closed', () => {});
  await app.whenReady();
  const owned = new BrowserWindow({ show: false, width: 820, height: 650, webPreferences: { sandbox: true } });
  const engine = new NativeEngine({ runtimeDirectory: process.env.CODY_TEST_RUNTIME });
  const overlay = new AnnotationOverlay({ BrowserWindow, ipcMain, screen });
  const sceneWindow = new SceneWindow({ BrowserWindow, ipcMain });
  const scene = new SceneManager({ adapter: sceneWindow, screen });
  const output = path.join(temporary, 'exports');
  const neutralWindow = async (_window, enabled, handle) => {
    if (enabled) await engine.request('text-client', { clientPid: process.pid, islandWindow: handle });
    await engine.request('drawing-neutral-window', { window: handle, enabled });
  };
  const drawingExport = new DrawingExport({
    BrowserWindow, ipcMain, nativeImage, pictures: output, neutralWindow,
    dialog: {
      showOpenDialog: async () => ({ filePaths: [output] }),
      showSaveDialog: async () => ({ filePath: path.join(output, 'One popup.png') }),
    },
    stageDrawings: token => engine.request('drawing-export', { token }),
    stageAdditionalDrawings: async (directory, index) => {
      const snapshots = await overlay.drawingSnapshots();
      for (const [offset, { png }] of snapshots.entries()) await fs.writeFile(path.join(directory, (index + offset) + '.png'), png);
      return snapshots;
    },
  });
  try {
    await owned.loadURL('data:text/html,' + encodeURIComponent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\'"><title>Owned drawing export fixture</title><body style="background:#ee00bb">'));
    await engine.start();
    owned.show();
    owned.maximize();
    owned.setAlwaysOnTop(true);
    owned.moveTop();
    owned.focus();
    await wait(300);
    let foreground = await engine.request('screenshot-context');
    const handle = owned.getNativeWindowHandle().readBigUInt64LE().toString();
    for (let attempt = 0; attempt < 10 && foreground.window?.handle !== handle; attempt++) {
      owned.show();
      owned.focus();
      await wait(120);
      foreground = await engine.request('screenshot-context');
    }
    assert.equal(foreground.window?.handle, handle, 'only the fixture window may receive test drawings');
    const marks = [0.08, 0.32, 0.56, 0.80].map((x, i) => ({ x, y: 0.65, width: 0.055 + 0.018 * i, height: 0.08 }));
    await engine.request('drawing-controls-test-highlight', { marks, windowTitlePrefix: 'Owned drawing export fixture' });
    await wait(1800);
    await engine.request('drawing-controls-test-card', { append: true, overlap: true });
    await engine.request('drawing-controls-test-finish');
    await wait(1200);
    const display = screen.getPrimaryDisplay();
    const { x, y } = display.bounds;
    await overlay.render([{
      id: 'export-fixture-circle', kind: 'circle', x: x + 200, y: y + 100, radius: 24,
      color: '#32ff80', strokeWidth: 4, opacity: 1, glowIntensity: 0.5, animationMs: 20,
    }], [display]);

    const capture = new ScreenCapture({ BrowserWindow, ipcMain, drawingExport, shell: { showItemInFolder: file => assert.ok(file.endsWith('.png')) } });
    const multi = capture.execute(capture.match('save my drawings'));
    multi.catch(() => {});
    let window = await picker();
    const labels = await window.webContents.executeJavaScript('[...document.querySelectorAll(".title")].map(node=>node.textContent)');
    assert.equal(labels.length, 7, 'four separate native drawings, two popups and one Electron annotation: ' + labels.join(', '));
    assert.equal(labels.filter(label => label.startsWith('Canvas - ')).length, 2, 'overlapping popups are offered as separate items');

    await click(window, '.drawing:nth-child(1)');
    await click(window, '.drawing:nth-child(3)', true);
    await click(window, '.drawing:nth-child(4)', true);
    await click(window, '.drawing:nth-child(3)', true);
    await click(window, '.drawing:nth-child(7)', true);
    assert.equal(await window.webContents.executeJavaScript('document.querySelector("#count").textContent'), '3 selected');
    await click(window, '#save');
    const batch = await multi;
    assert.equal(batch.paths.length, 3);
    assert.equal(capture.reveal('drawing'), true);
    const loose = await Promise.all(batch.paths.map(png));
    assert.ok(loose.every(item => item.centerAlpha === 0), 'each exported ring has a transparent interior');
    assert.notEqual(loose[0].width, loose[1].width, 'separate selections produce different crops');

    owned.focus();
    const single = capture.execute('save-drawings');
    single.catch(() => {});
    window = await picker();
    const popupIndex = labels.findIndex(label => label.includes('Drawing control test')) + 1;
    await click(window, '.drawing:nth-child(' + popupIndex + ')');
    await click(window, '#save');
    const popup = await png((await single).path);
    assert.ok(popup.width > loose[1].width && popup.height > loose[1].height && popup.centerAlpha > 160,
      'the popup export includes its full painted background');

    owned.focus();
    const cancel = capture.execute('save-drawings');
    cancel.catch(() => {});
    window = await picker();
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    assert.equal((await cancel).cancelled, true);
    assert.equal((await fs.readdir(output)).length, 4);

    await scene.execute('model.createPrimitive', { id: 'test-box', primitive: 'box' });
    const sceneBytes = await sceneWindow.drawingSnapshot();
    assert.equal(sceneBytes.toString('hex', 0, 8), '89504e470d0a1a0a');
    const scenePng = nativeImage.createFromBuffer(sceneBytes).getSize();
    const sceneBounds = sceneWindow.window.getContentBounds();
    assert.ok(Math.abs(scenePng.width / scenePng.height - sceneBounds.width / sceneBounds.height) < 0.01,
      'the 3D PNG includes the full app-owned window');
    console.log(JSON.stringify({ passed: true, displayScale: display.scaleFactor, labels, loose, popup, scenePng }));
  } finally {
    sceneWindow.close();
    overlay.close();
    await engine.close().catch(() => {});
    for (const window of BrowserWindow.getAllWindows()) window.destroy();
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

verify().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
