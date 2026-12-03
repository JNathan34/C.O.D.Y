'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('regionPicker',{finish:value=>ipcRenderer.send('screenshot-region',value)});
