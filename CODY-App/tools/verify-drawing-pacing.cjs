'use strict';
// Owned Electron fixture and isolated native profile. Scripted motion measures
// this fixture's renderer and native tracking, not Firefox or physical gestures.
const {app,BrowserWindow,screen}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {NativeEngine}=require('../frontend/original-cody/src/native-engine');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'cody-drawing-pacing-'));
app.setPath('userData',profile);app.commandLine.appendSwitch('force-renderer-accessibility');
app.on('window-all-closed',()=>{});
fs.mkdirSync(path.join(profile,'native-account'));
fs.writeFileSync(path.join(profile,'native-account/settings.json'),JSON.stringify({drawing_sounds_enabled:false}));
const reportPath=path.resolve(__dirname,'../reports/drawing-pacing-live.json');
let engine,fixture,other;
const report={kind:'Owned Electron fixture; scripted scrolling, not Firefox or a physical touchpad'};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(label,read,predicate,timeout=15000){
 let value;
 for(const end=Date.now()+timeout;Date.now()<end;){value=await read();if(predicate(value))return value;await wait(120);}
 throw Error(label+' failed: '+JSON.stringify(value));
}
const state=()=>engine.request('drawing-controls-state');
async function animate(duration){
 return fixture.webContents.executeJavaScript(`new Promise(resolve=>{
  const times=[];let first;
  function frame(now){
   if(first===undefined)first=now;times.push(now);
   scrollTo(0,65+60*Math.sin((now-first)/320));
   if(now-first<${duration}){requestAnimationFrame(frame);return;}
   scrollTo(0,0);
   const gaps=times.slice(1).map((v,i)=>v-times[i]).sort((a,b)=>a-b);
   resolve({fps:(times.length-1)*1000/(now-first),p95FrameMs:gaps[Math.floor(gaps.length*.95)],frames:times.length});
  } requestAnimationFrame(frame);
 })`);
}
app.whenReady().then(async()=>{
 try{
  engine=new NativeEngine({runtimeDirectory:process.env.CODY_TEST_RUNTIME});await engine.refresh();
  const title='Cody isolated drawing pacing '+process.pid;
  fixture=new BrowserWindow({title,width:920,height:720,x:60,y:90,webPreferences:{backgroundThrottling:false}});
  await fixture.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(`<!doctype html><title>${title}</title>
   <body style="margin:0;height:2200px;background:#fafafa;color:#152a36;font:20px Arial">
   <h1 style="margin:24px">Cody isolated drawing test</h1><p style="margin:24px">Checking scroll tracking and Clear controls.</p>
   <svg role="img" aria-label="Pacing test target" style="position:absolute;left:180px;top:300px;width:180px;height:100px" viewBox="0 0 180 100"><rect x="2" y="2" width="176" height="96" rx="12" fill="#d13683"/></svg>`));
  fixture.show();fixture.focus();await wait(500);
  report.before=await animate(2200);
  const display=screen.getPrimaryDisplay(),bounds=fixture.getContentBounds();
  await engine.request('drawing-controls-test-highlight',{windowTitlePrefix:title,marks:[{
   x:(bounds.x+170)/display.bounds.width,y:(bounds.y+290)/display.bounds.height,
   width:200/display.bounds.width,height:120/display.bounds.height,
  }]});
  const first=await until('initial anchored ink and Clear',state,s=>s.follow?.ownerForeground&&s.follow.marks.some(m=>m.visible&&m.anchored)&&s.clearVisible);
  report.initial={clearVisible:first.clearVisible,provider:first.follow.provider,marks:first.follow.marks};
  report.after=await animate(6500);
  const restored=await until('same ink returns after scripted motion',state,s=>s.follow?.marks.some(m=>m.visible&&m.anchored&&Math.abs(m.y)<5)&&s.clearVisible);
  report.afterState={clearVisible:restored.clearVisible,follow:restored.follow};
  other=new BrowserWindow({title:'Cody isolated scope check',width:500,height:300,webPreferences:{backgroundThrottling:false}});
  await other.loadURL('data:text/html,<title>Cody isolated scope check</title><h1>Drawing scope check</h1>');other.show();other.focus();
  await until('switching away hides ink',state,s=>s.follow?.ownerForeground===false&&!s.follow.marks.some(m=>m.visible));
  fixture.focus();
  await until('return restores ink and Clear',state,s=>s.follow?.ownerForeground&&s.follow.marks.some(m=>m.visible)&&s.clearVisible);
  await engine.request('clear');
  await until('Clear removes ink controls',state,s=>!s.clearVisible);
  assert.ok(report.after.fps>=report.before.fps*.8,'fixture frame rate regressed by more than 20%');
  report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;console.error(error);process.exitCode=1;}
 finally{
  fs.writeFileSync(reportPath,JSON.stringify(report,null,2));
  await engine?.request('clear').catch(()=>{});engine?.close();fixture?.destroy();other?.destroy();await wait(400);app.exit(process.exitCode||0);
 }
});
