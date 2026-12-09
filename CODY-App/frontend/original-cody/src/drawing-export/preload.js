'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('drawingPicker', {
  onItems: callback => ipcRenderer.once('drawing-picker:items', (_event, items) => callback(items)),
  finish: selection => ipcRenderer.send('drawing-picker:finish', selection),
});
