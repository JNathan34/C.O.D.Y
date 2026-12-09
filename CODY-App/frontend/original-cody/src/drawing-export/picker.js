'use strict';
const path = require('node:path');

async function pickDrawings({ BrowserWindow, ipcMain, drawings, signal, neutralWindow = async () => {} }) {
  if (signal?.aborted) return null;
  const window = new BrowserWindow({
    title: 'Save drawings', width: 680, height: 510, minWidth: 340, minHeight: 320,
    autoHideMenuBar: true, show: false, backgroundColor: '#171923', skipTaskbar: true,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  const channel = 'drawing-picker:finish';
  let finish, fail;
  const result = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  result.catch(() => {});
  const cancel = () => finish(null);
  signal?.addEventListener('abort', cancel, { once: true });
  const allowed = new Set(drawings.map(drawing => drawing.id));
  const listener = (event, selection) => {
    if (window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
    if (selection === null) finish(null);
    else if (Array.isArray(selection) && selection.length && selection.length <= allowed.size && selection.every(id => allowed.has(id))) {
      finish([...new Set(selection)]);
    }
  };
  ipcMain.on(channel, listener);
  window.once('closed', cancel);
  window.webContents.once('render-process-gone', () => fail(Error('The drawing picker closed unexpectedly.')));
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  let registered = false, handle;
  try {
    await window.loadFile(path.join(__dirname, 'picker.html'));
    if (window.isDestroyed() || signal?.aborted) return null;
    handle = window.getNativeWindowHandle().readBigUInt64LE().toString();
    await neutralWindow(window, true, handle);
    registered = true;
    if (window.isDestroyed() || signal?.aborted) return null;
    window.webContents.send('drawing-picker:items', drawings);
    window.setAlwaysOnTop(true, 'floating');
    window.show();
    window.focus();
    return await result;
  } finally {
    ipcMain.removeListener(channel, listener);
    signal?.removeEventListener('abort', cancel);
    if (registered) await neutralWindow(window, false, handle).catch(() => {});
    if (!window.isDestroyed()) window.destroy();
  }
}

module.exports = { pickDrawings };
