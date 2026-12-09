'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { mkdtempSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { setTimeout: wait } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, screen, desktopCapturer, nativeImage } = require('electron');
const { ScreenCapture } = require('../frontend/original-cody/src/screen-capture');

app.setPath('userData', mkdtempSync(path.join(os.tmpdir(), 'cody-window-capture-profile-')));
app.on('window-all-closed',()=>{});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cody-window-capture-'));
  const title = 'CODY capture fixture ' + process.pid;
  const target = new BrowserWindow({ width: 480, height: 320, show: false, webPreferences: { sandbox: true } });
  const capture = new ScreenCapture({
    BrowserWindow, ipcMain, desktopCapturer, screen, nativeImage, pictures: directory, videos: directory,
  });
  try {
    await target.loadURL('data:text/html,' + encodeURIComponent(
      '<title>' + title + '</title><style>body{background:#3eb572;margin:0}b{display:block;width:32px;height:32px;background:#26294c;animation:move 1s linear infinite alternate}@keyframes move{to{transform:translate(220px,140px)}}</style><b></b>'
    ));
    target.setAlwaysOnTop(true);
    target.show();
    await wait(250);
    const windows = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
    const source = windows.find(window => window.name === title);
    assert.ok(source, 'only the uniquely owned window may be captured');
    // Use the regular capture workers with an owned window as their source.
    // All media files stay in the temp fixture and no clipboard is configured.
    capture.source = async () => ({ source, display: screen.getPrimaryDisplay() });
    const screenshot = await capture.execute('screenshot');
    const image = nativeImage.createFromBuffer(await fs.readFile(screenshot.path));
    assert.equal(image.isEmpty(), false);
    const { width, height } = image.getSize();
    const center = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
    const pixel = image.toBitmap();
    assert.ok(pixel[center + 1] > pixel[center] + 40 && pixel[center + 1] > pixel[center + 2] + 40,
      'the screenshot shows the owned green fixture window');

    await capture.execute('start');
    await wait(1100);
    const paused = !process.argv.includes('--continuous');
    if(paused){
      await capture.execute('pause');
      const elapsed = capture.snapshot().elapsedMs;
      await wait(1200);
      assert.equal(capture.snapshot().elapsedMs, elapsed);
      await capture.execute('resume');
    }
    await wait(900);
    const recording = await capture.execute('stop');
    assert.equal(capture.snapshot().status, 'saved');
    assert.equal(capture.worker, null);
    const video = await fs.readFile(recording.path);
    assert.equal(video.toString('ascii', 4, 8), 'ftyp');
    assert.ok(video.includes(Buffer.from('avc1')), 'recording contains H.264 video');

    const player = JSON.stringify(pathToFileURL(recording.path).href);
    // Load media from a local file page so the normal file origin can decode it.
    const playbackPage = path.join(directory, 'playback.html');
    await fs.writeFile(playbackPage, '<title>Owned C.O.D.Y. capture playback</title>', { flag: 'wx' });
    await target.loadFile(playbackPage);
    const decoded = await target.webContents.executeJavaScript(
      'new Promise((resolve,reject)=>{const v=document.createElement("video");v.muted=true;v.src=' + player +
      ';const timeout=setTimeout(()=>reject(Error("MP4 decode timed out")),8000);' +
      'v.onloadeddata=()=>{clearTimeout(timeout);resolve({width:v.videoWidth,height:v.videoHeight,duration:v.duration});};' +
      'v.onerror=()=>{clearTimeout(timeout);reject(Error(v.error.message));};v.load();})'
    );
    assert.ok(decoded.width > 0 && decoded.height > 0 && decoded.duration > 1);
    const elapsedMs = capture.snapshot().elapsedMs;
    const driftMs = Math.round(decoded.duration*1000-elapsedMs);
    assert.ok(Math.abs(driftMs)<250,
      'saved playback duration ('+decoded.duration+' seconds) must agree with the recording timer ('+elapsedMs+' ms)');
    console.log(JSON.stringify({ passed: true, paused, screenshot: { width, height }, recording: decoded, elapsedMs, driftMs, bytes: video.length }));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (capture.active) await capture.execute('stop').catch(() => {});
    target.destroy();
    // Output paths were created only below this exact mkdtemp result.
    await fs.rm(directory, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
  }
});