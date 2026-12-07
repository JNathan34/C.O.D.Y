'use strict';
const {app,BrowserWindow,screen,desktopCapturer}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const run=promisify(execFile),{NativeEngine}=require('../frontend/original-cody/src/native-engine');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'cody-explorer-drawing-'));
for(let i=0;i<120;i++)fs.mkdirSync(path.join(folder,'Follow item '+String(i).padStart(3,'0')));
app.setPath('userData',path.join(folder,'profile'));app.on('window-all-closed',()=>{});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),checks=[];
let engine,other;
async function explorer(action,percent=0){
 const {stdout}=await run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'explorer-drawing-fixture.ps1'),'-Folder',folder,'-Action',action,'-Percent',String(percent)],{windowsHide:true,timeout:18000});
 return stdout.trim()?JSON.parse(stdout.trim()):null;
}
async function until(label,test){
 let state;
 for(let i=0;i<100;i++){
  state=await engine.request('drawing-controls-state');if(test(state)){checks.push(label);console.log('PASS:',label);return state;}
  await wait(100);
 }
 throw Error(label+': '+JSON.stringify(state));
}
app.whenReady().then(async()=>{
 try{
  engine=new NativeEngine({runtimeDirectory:process.env.CODY_TEST_RUNTIME});await engine.refresh();
  const original=await explorer('open');assert.ok(original.target&&!original.target.offscreen);
  const primary=screen.getPrimaryDisplay(),area={width:primary.bounds.width*primary.scaleFactor,height:primary.bounds.height*primary.scaleFactor};
  const origin=screen.dipToScreenPoint(primary.bounds),b=original.target;
  await engine.request('drawing-controls-test-highlight',{window:original.window,marks:[{x:(b.x-origin.x)/area.width,y:(b.y-origin.y)/area.height,width:Math.min(b.width,260)/area.width,height:b.height/area.height}]});
  const bound=await until('Explorer circle binds to the actual file item',s=>s.follow?.marks[0]?.anchored&&s.follow.marks[0].visible);
  if(process.env.CODY_DRAWING_MOTION_PROFILE){
   const motion=await require('./drawing-motion-probe.cjs')(engine);
   fs.writeFileSync(path.resolve(__dirname,'../reports/explorer-motion-'+process.env.CODY_DRAWING_MOTION_PROFILE+'.json'),JSON.stringify(motion,null,2));
   console.log('Explorer motion profile:',JSON.stringify(motion));
  }
  await wait(1600);
  const source=(await desktopCapturer.getSources({types:['screen'],thumbnailSize:area})).find(s=>s.display_id===String(primary.id));
  const image=source.thumbnail,pixels=image.toBitmap(),size=image.getSize(),ring=bound.follow.marks[0].box;
  let ink=0;
  for(let y=Math.max(0,Math.floor(ring.Y-origin.y-6));y<Math.min(size.height,ring.Y-origin.y+ring.Height+6);y++)
   for(let x=Math.max(0,Math.floor(ring.X-origin.x-6));x<Math.min(size.width,ring.X-origin.x+ring.Width+6);x++){
    const p=(y*size.width+x)*4,b=pixels[p],g=pixels[p+1],r=pixels[p+2];
    if(b>150&&g>75&&b>r*1.35&&b>g*1.05)ink++;
   }
  assert.ok(ink>200,`finished Explorer annotation must be visible on the desktop (${ink} blue pixels)`);
  checks.push('finished ink remains visible over real Explorer');
  const id=bound.follow.marks[0].id;
  const moved=await explorer('scroll',2);
  assert.ok(moved.target&&!moved.target.offscreen);assert.ok(moved.target.y<original.target.y);
  const expectedY=bound.follow.marks[0].box.Y+moved.target.y-original.target.y;
  await until('Explorer circle follows item geometry during scroll',s=>s.follow?.marks[0]?.id===id&&s.follow.marks[0].visible&&Math.abs(s.follow.marks[0].box.Y-expectedY)<5);
  await explorer('scroll',90);
  await until('offscreen Explorer items hide their circles',s=>s.follow?.marks[0]?.id===id&&!s.follow.marks[0].visible);
  await explorer('scroll',0);
  await until('scrolling back restores the original Explorer item',s=>s.follow?.marks[0]?.id===id&&s.follow.marks[0].visible&&Math.abs(s.follow.marks[0].box.Y-bound.follow.marks[0].box.Y)<5);
  other=new BrowserWindow({width:400,height:300,show:false});await other.loadURL('data:text/html,<title>Explorer drawing other app</title>');other.show();other.focus();
  await until('switching apps hides Explorer annotations',s=>!s.follow?.marks[0]?.visible);
  other.hide();await explorer('focus');
  await until('returning to Explorer restores its original annotation',s=>s.follow?.marks[0]?.id===id&&s.follow.marks[0].visible);
  fs.writeFileSync(path.resolve(__dirname,'../reports/explorer-drawing-validation.json'),JSON.stringify({testedAt:new Date().toISOString(),passed:true,checks,inkPixels:ink,displayScale:primary.scaleFactor},null,2));
 }catch(error){console.error(error);app.exitCode=1;fs.writeFileSync(path.resolve(__dirname,'../reports/explorer-drawing-validation.json'),JSON.stringify({passed:false,error:error.stack,checks},null,2));}
 finally{await engine?.request('clear').catch(()=>{});engine?.close();other?.destroy();await explorer('close').catch(()=>{});await wait(600);app.exit(app.exitCode||0);}
});
