'use strict';
const {app,BrowserWindow,ipcMain,screen}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {StickyNotes}=require('../frontend/original-cody/src/sticky-notes/manager');
const profile=path.resolve(__dirname,'../reports/sticky-placement-profile-'+process.pid);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);app.setPath('sessionData',profile);
app.on('window-all-closed',()=>{});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
  let notes,code=0;
  const file=path.join(profile,'notes.json');
  const options={BrowserWindow,ipcMain,file,displays:()=>screen.getAllDisplays(),primary:()=>screen.getPrimaryDisplay()};
  try{
    notes=new StickyNotes(options);const {id}=await notes.create({text:'Placement test'});
    const entry=notes.windows.get(id),area=screen.getPrimaryDisplay().workArea;
    const dropped={x:area.x+80,y:area.y+110,width:300,height:280};
    entry.window.setBounds(dropped,false);await wait(350);entry.window.emit('moved');
    assert.deepEqual(entry.window.getBounds(),dropped);
    await notes.reconcile();assert.deepEqual(entry.window.getBounds(),dropped);
    notes.close();assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).notes[0].bounds,dropped);
    notes=new StickyNotes(options);await notes.restore();
    assert.deepEqual(notes.windows.get(id).window.getBounds(),dropped);
    assert.equal(notes.notes.get(id).text,'Placement test');
    console.log('PASS: real sticky-note windows retain their drop through reconciliation, save and restart');
  }catch(error){console.error(error);code=1;}
  finally{notes?.close();app.exit(code);}
});
