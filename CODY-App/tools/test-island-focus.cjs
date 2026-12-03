'use strict';
// Run with Electron; uses two isolated windows, no live Word document or account.
const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {focusIslandWindow}=require('../frontend/original-cody/src/island/focus-window');
const profile=path.join(__dirname,'../reports/island-focus-profile-'+process.pid);
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);app.setPath('sessionData',profile);
setTimeout(()=>{console.error('Island focus test timed out');app.exit(1);},20000).unref();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
  let documentWindow,island;
  try{
    documentWindow=new BrowserWindow({width:500,height:300,show:false,webPreferences:{contextIsolation:true}});
    await documentWindow.loadURL('data:text/html,<textarea id="document">Document draft</textarea><script>document.querySelector("textarea").focus()</script>');
    island=new BrowserWindow({width:940,height:750,show:false,frame:false,transparent:true,skipTaskbar:true,webPreferences:{contextIsolation:true,backgroundThrottling:false}});
    await island.loadFile(path.join(__dirname,'../frontend/original-cody/src/island/renderer/index.html'),{query:{demo:'1'}});
    focusIslandWindow(documentWindow);
    focusIslandWindow(island);
    // No animation wait before checking the destination of the first characters.
    assert.equal(await island.webContents.executeJavaScript('window.CODYIsland.togglePanel(true);document.activeElement.id'),'quick-input');
    for(let i=0;i<25&&!island.isFocused();i++)await wait(20);
    assert.equal(island.isFocused(),true);assert.equal(island.webContents.isFocused(),true);
    await island.webContents.insertText('Typing into Cody');
    assert.equal(await island.webContents.executeJavaScript('document.getElementById("quick-input").textContent'),'Typing into Cody');
    assert.equal(await documentWindow.webContents.executeJavaScript('document.getElementById("document").value'),'Document draft');
    console.log('PASS: opening immediately directs typing to Cody and leaves the document intact');
    await island.webContents.executeJavaScript('document.getElementById("chat-expand").focus()');
    await wait(350);
    assert.equal(await island.webContents.executeJavaScript('document.activeElement.id'),'chat-expand');
    console.log('PASS: animation completion does not steal focus from a later click');
    await island.webContents.executeJavaScript('window.CODYIsland.togglePanel(false);window.CODYIsland.togglePanel(true);window.CODYIsland.setActiveView("settings");document.getElementById("settings-search-input").focus()');
    await wait(350);
    assert.notEqual(await island.webContents.executeJavaScript('document.activeElement.id'),'quick-input');
    console.log('PASS: Settings retains focus after opening chat');
  }catch(error){console.error(error);process.exitCode=1;}
  finally{island?.destroy();documentWindow?.destroy();app.quit();}
});
