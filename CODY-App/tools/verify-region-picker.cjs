'use strict';
const {app,BrowserWindow,screen,ipcMain}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {selectRegion}=require('../frontend/original-cody/src/screenshot-area');
app.setPath('userData',path.resolve(__dirname,'../reports/region-picker-profile-'+process.pid));
app.on('window-all-closed',()=>{});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 let code=0;const windows=[];
 class PickerWindow{constructor(options){const window=new BrowserWindow(options);windows.push(window);return window;}}
 const begin=()=>selectRegion({BrowserWindow:PickerWindow,ipcMain,displays:[screen.getPrimaryDisplay()],timeoutMs:5000});
 const ready=async()=>{for(let i=0;i<100;i++){const window=windows.at(-1);if(window&&!window.isDestroyed()&&window.isVisible())return window;await wait(25);}throw Error('Picker did not open');};
 try{
  const pending=begin(),window=await ready(),b=window.getBounds();assert.deepEqual(b,screen.getPrimaryDisplay().bounds,'picker covers the complete display including the taskbar');
  for(const event of [{type:'mouseDown',x:320,y:240,button:'left',clickCount:1},{type:'mouseMove',x:120,y:80,button:'left'},{type:'mouseUp',x:120,y:80,button:'left',clickCount:1}])window.webContents.sendInputEvent(event);
  const selected=await pending;assert.equal(selected.displayId,screen.getPrimaryDisplay().id);assert.deepEqual(selected.rect,{x:120/b.width,y:80/b.height,width:200/b.width,height:160/b.height});assert.equal(window.isDestroyed(),true);
  const cancelled=begin(),second=await ready();second.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});assert.equal(await cancelled,null);assert.equal(second.isDestroyed(),true);
  assert.equal(ipcMain.listenerCount('screenshot-region'),0);
  console.log('PASS: real region picker accepts reverse drags, normalizes the chosen display area, cancels with Escape, and removes windows/listeners');
 }catch(error){console.error(error);code=1;}
 finally{for(const window of windows)if(!window.isDestroyed())window.destroy();app.exit(code);}
});
