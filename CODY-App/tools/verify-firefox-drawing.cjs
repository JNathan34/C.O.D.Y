'use strict';

// Run against a separate Firefox profile and a page served by this fixture.
const {app,BrowserWindow,screen,desktopCapturer}=require('electron');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const {createServer}=require('node:http');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {NativeEngine}=require('../frontend/original-cody/src/native-engine');
const {runPowerShell}=require('../frontend/original-cody/src/control/windows');

const profile=fs.mkdtempSync(path.join(os.tmpdir(),'cody-firefox-drawing-'));
app.setPath('userData',profile);
app.on('window-all-closed',()=>{});
fs.mkdirSync(path.join(profile,'native-account'));
fs.writeFileSync(path.join(profile,'native-account','settings.json'),JSON.stringify({drawing_sounds_enabled:false}));
const browserProfile=path.join(profile,'firefox');
fs.mkdirSync(browserProfile);
fs.writeFileSync(path.join(browserProfile,'user.js'),[
 'user_pref("browser.aboutwelcome.enabled", false);',
 'user_pref("browser.shell.checkDefaultBrowser", false);',
 'user_pref("browser.startup.homepage_override.mstone", "ignore");',
 'user_pref("browser.startup.upgradeDialog.enabled", false);',
 'user_pref("termsofuse.bypassNotification", true);',
 'user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);',
 'user_pref("dom.disable_open_during_load", false);',
].join('\n'));

const title='CODY Firefox drawing fixture '+process.pid;
let report,action={id:0},browser,engine,otherApp;const pages=new Map();
const server=createServer((request,response)=>{
 if(request.url.startsWith('/report?')){
  report=JSON.parse(new URL(request.url,'http://127.0.0.1').searchParams.get('state'));
  report.receivedAt=Date.now();
  pages.set(report.page,report);
  response.setHeader('Content-Type','application/json');response.end(JSON.stringify(action));return;
 }
 const second=request.url==='/second';
 response.setHeader('Content-Type','text/html; charset=utf-8');
 response.end(`<!doctype html><title>${title}${request.url==='/different-title'?' (new page)':''}</title>
 <body style="margin:0;height:1800px;background:white">
 <h1 style="margin:32px">${second?'Different document':'Firefox drawing test'}</h1>
 <header style="position:fixed;left:0;right:0;top:0;height:90px;background:#111;color:white;z-index:1000">Fixed site header</header>
 <button id="focus-target" autofocus style="margin-left:32px">Fixture focus</button>
 <svg xmlns="http://www.w3.org/2000/svg" id="speaker" role="img" aria-label="Test speaker" viewBox="0 0 180 100" style="position:absolute;left:140px;top:280px;width:180px;height:100px"><rect fill="#b00070" x="5" y="5" width="170" height="90" rx="8"/></svg>
 <script>
 let previous=0,motion;
 function animate(id,duration=2200){
  const times=[];let first;motion={id,active:true};
  function frame(now){
   if(first===undefined)first=now;times.push(now);
   scrollTo(0,100+70*Math.sin((now-first)/260));
   if(now-first<duration){requestAnimationFrame(frame);return;}
   scrollTo(0,0);
   const intervals=times.slice(1).map((time,i)=>time-times[i]).sort((a,b)=>a-b);
   motion={id,active:false,fps:(times.length-1)*1000/(now-first),p95FrameMs:intervals[Math.floor(intervals.length*.95)]};
  }
  requestAnimationFrame(frame);
 }
 setInterval(async()=>{
  const box=document.querySelector('#speaker').getBoundingClientRect();
  const state={x:mozInnerScreenX+box.x,y:mozInnerScreenY+box.y,width:box.width,height:box.height,scroll:scrollY,page:location.pathname,title:document.title,visibility:document.visibilityState,motion};
  const next=await (await fetch('/report?state='+encodeURIComponent(JSON.stringify(state)),{cache:'no-store'})).json();
  if(document.visibilityState!=='visible'||next.id===previous)return;
  previous=next.id;
  if(next.scroll!==undefined)scrollTo(0,next.scroll);
  if(next.navigate&&location.pathname!==next.navigate)location.href=next.navigate;
  if(next.openTab&&location.pathname==='/first')window.open('/second','_blank');
  if(next.animate)animate(next.id,next.duration);
  if(next.header!==undefined)document.querySelector('header').style.display=next.header?'':'none';
 },80);
 </script>`);
});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(label,read,predicate,timeout=12000){
 let value;
 for(const deadline=Date.now()+timeout; Date.now()<deadline;){
  value=await read();
  if(predicate(value)){console.log('PASS: '+label);return value;}
  await wait(100);
 }
 throw Error(label+': '+JSON.stringify(value));
}
const state=()=>engine.request('drawing-controls-state');
async function focusFixture(prefix=title,switchTab=false){
 await runPowerShell(`Add-Type -TypeDefinition @'
using System;using System.Text;using System.Runtime.InteropServices;using System.Threading;
public static class CodyFirefoxFixtureFocus {
 delegate bool EnumProc(IntPtr w,IntPtr p);
 [DllImport("user32.dll")]static extern bool EnumWindows(EnumProc p,IntPtr data);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr w,StringBuilder s,int n);
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr w,out uint p);
 [DllImport("kernel32.dll")]static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")]static extern bool AttachThreadInput(uint a,uint b,bool attach);
 [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr w);
 [DllImport("user32.dll")]static extern bool ShowWindow(IntPtr w,int command);
 [DllImport("user32.dll")]static extern bool SetWindowPos(IntPtr w,IntPtr after,int x,int y,int cx,int cy,uint flags);
 public static void Focus(string prefix){
  IntPtr target=IntPtr.Zero;EnumWindows((w,p)=>{var text=new StringBuilder(300);GetWindowText(w,text,300);if(text.ToString().StartsWith(prefix,StringComparison.Ordinal)){target=w;return false;}return true;},IntPtr.Zero);
  if(target==IntPtr.Zero)throw new Exception("Owned Firefox fixture was not found");
  uint unused,current=GetCurrentThreadId(),front=GetWindowThreadProcessId(GetForegroundWindow(),out unused),owner=GetWindowThreadProcessId(target,out unused);
  try{if(front!=current)AttachThreadInput(current,front,true);if(owner!=current&&owner!=front)AttachThreadInput(current,owner,true);ShowWindow(target,9);SetWindowPos(target,new IntPtr(-1),0,0,0,0,0x13);SetForegroundWindow(target);Thread.Sleep(180);if(GetForegroundWindow()!=target)throw new Exception("Owned Firefox fixture could not take foreground");}
  finally{if(owner!=current&&owner!=front)AttachThreadInput(current,owner,false);if(front!=current)AttachThreadInput(current,front,false);SetWindowPos(target,new IntPtr(-2),0,0,0,0,0x13);}
 }
}
'@
[CodyFirefoxFixtureFocus]::Focus('${prefix}')
${switchTab?"Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^+{TAB}')":''}`);
}

app.whenReady().then(async()=>{
 try{
  const executable=process.env.CODY_FIREFOX_BINARY || execFileSync('powershell.exe',['-NoProfile','-Command',
   '$found=(Get-Process firefox -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1).Path; if(!$found){$package=Get-AppxPackage Mozilla.Firefox; if($package){$candidate=Join-Path $package.InstallLocation "VFS/ProgramFiles/Firefox Package Root/firefox.exe"; if(Test-Path -LiteralPath $candidate){$found=$candidate}}}; $found'],{encoding:'utf8',windowsHide:true}).trim();
  if(!executable)throw Error('Set CODY_FIREFOX_BINARY to the Firefox executable.');
  server.listen(0,'127.0.0.1');await once(server,'listening');
  engine=new NativeEngine({runtimeDirectory:process.env.CODY_TEST_RUNTIME});await engine.refresh();
  browser=spawn(executable,['-no-remote','-profile',browserProfile,
   `http://127.0.0.1:${server.address().port}/first`],{windowsHide:false,stdio:'ignore'});
  let failure;browser.on('error',error=>{failure=error;});
  const original=await until('isolated Firefox rendered the local test page',()=>{
   if(failure)throw failure;return report;
  },value=>value?.page==='/first',45000);
  await focusFixture();
  await wait(250);
  let baselineMotion;
  if(process.env.CODY_DRAWING_MOTION_PROFILE){
   action={id:80,animate:true};
   baselineMotion=(await until('Firefox baseline animated scroll completes',()=>pages.get('/first'),value=>value?.motion?.id===80&&!value.motion.active)).motion;
  }
  const primary=screen.getPrimaryDisplay(),scale=primary.scaleFactor;
  const monitor=screen.dipToScreenPoint(primary.bounds);
  const {x,y}=screen.dipToScreenPoint({x:Math.round(original.x),y:Math.round(original.y)});
  const area={width:Math.round(primary.bounds.width*scale),height:Math.round(primary.bounds.height*scale)};
  const box={x:x-monitor.x,y:y-monitor.y,width:original.width*scale,height:original.height*scale};
  await engine.request('drawing-controls-test-highlight',{windowTitlePrefix:title,marks:[{
   x:box.x/area.width,y:box.y/area.height,width:box.width/area.width,height:box.height/area.height,
  }]});
  const drawing=await until('Firefox displays the ring and Clear control',state,value=>
   value.follow?.ownerForeground&&value.follow.marks.some(mark=>mark.visible)&&value.clearVisible);
  const originalMark=drawing.follow.marks[0];
  if(process.env.CODY_DRAWING_FIXTURE_SCREENSHOT==='1'){
   const diagnosticScreen=(await desktopCapturer.getSources({types:['screen'],thumbnailSize:area})).find(source=>source.display_id===String(primary.id));
   fs.writeFileSync(path.resolve(__dirname,'../reports/firefox-tracking-screen.png'),diagnosticScreen.thumbnail.toPNG());
  }
  let anchored=false;
  for(let attempt=0;attempt<35;attempt++){
   if((await state()).follow?.marks[0]?.anchored){anchored=true;break;}
   await wait(100);
  }
  if(!anchored){
   console.log('Firefox tracking diagnostic:',JSON.stringify((await state()).follow));
   if(!process.env.CODY_FIREFOX_ALLOW_SAFE_FALLBACK)throw Error('Firefox did not bind the page target; hiding ink on scroll is not a follow pass.');
   action={id:1,scroll:120};
   await until('Firefox scrolled without an accessible content anchor',()=>report,value=>value?.scroll===120);
   await engine.request('drawing-controls-test-screen-change',{reason:'scroll'});
   await until('unavailable Firefox anchors hide stale ink on scroll',state,value=>
    value.follow?.marks.every(mark=>!mark.visible)&&value.renderedUnits===0&&!value.clearVisible);
   assert.equal((await engine.request('drawing-controls-test-continuation')).allowed,false);
   fs.writeFileSync(path.resolve(__dirname,'../reports/firefox-scroll-validation.json'),JSON.stringify({
    passed:true,scrollTracking:false,fallback:'Unavailable content anchors: stale marks hide on scroll.',
   },null,2));
   console.log('LIMITATION: this Firefox build exposes no usable content anchor; verified safe scroll fallback.');
   return;
  }
  console.log('PASS: Firefox binds the drawing to the original image');
  if(process.env.CODY_DRAWING_MOTION_PROFILE){
   await wait(1600);
   async function pixels(){
    const source=(await desktopCapturer.getSources({types:['screen'],thumbnailSize:area})).find(item=>item.display_id===String(primary.id));
    const image=source.thumbnail,data=image.toBitmap(),size=image.getSize();
    let inkTop=Infinity,inkBottom=-Infinity,targetTop=Infinity,targetBottom=-Infinity;
    for(let y=Math.max(0,Math.floor(box.y-400));y<Math.min(size.height,box.y+box.height+30);y++)
     for(let x=Math.max(0,Math.floor(box.x-24));x<Math.min(size.width,box.x+box.width+24);x++){
      const i=(y*size.width+x)*4,b=data[i],g=data[i+1],r=data[i+2];
      if(b>150&&g>75&&b>r*1.35&&b>g*1.05){inkTop=Math.min(inkTop,y);inkBottom=Math.max(inkBottom,y);}
      if(r>120&&g<40&&b>65&&b<150){targetTop=Math.min(targetTop,y);targetBottom=Math.max(targetBottom,y);}
     }
    return Number.isFinite(inkTop)&&Number.isFinite(targetTop)?{ink:(inkTop+inkBottom)/2,target:(targetTop+targetBottom)/2}:null;
   }
   const baselinePixels=process.env.CODY_DRAWING_SYNC_PROFILE?await pixels():null,syncFrames=[];
   let missingPixelFrames=0;
   const motionDuration=process.env.CODY_DRAWING_SYNC_PROFILE?5200:2400;
   action={id:81,animate:true,duration:motionDuration-200};
   await until('Firefox animated scroll starts with ink',()=>pages.get('/first'),value=>value?.motion?.id===81&&value.motion.active);
   const motion=await require('./drawing-motion-probe.cjs')(engine,motionDuration,baselinePixels?async()=>{
    const frame=await pixels();if(frame)syncFrames.push({...frame,error:Math.abs(frame.ink-frame.target-(baselinePixels.ink-baselinePixels.target))});else missingPixelFrames++;
   }:null);
   if(baselinePixels){
    const errors=syncFrames.map(frame=>frame.error).sort((a,b)=>a-b);
    motion.visibleInk={samples:errors.length,missingPixelFrames,meanErrorPixels:errors.reduce((a,b)=>a+b,0)/errors.length,p95ErrorPixels:errors[Math.floor(errors.length*.95)],maxErrorPixels:errors.at(-1),frames:syncFrames};
   }
   motion.browserBefore=baselineMotion;
   motion.browserWithInk=(await until('Firefox animated scroll completes with ink',()=>pages.get('/first'),value=>value?.motion?.id===81&&!value.motion.active)).motion;
   assert.ok(motion.browserWithInk.fps>=motion.browserBefore.fps*.9,'animated Firefox scrolling retains at least 90% of its baseline frame rate');
   await until('animated Firefox scrolling restores the original ring',state,value=>value.follow?.marks[0]?.visible&&Math.abs(value.follow.marks[0].y)<5);
   fs.writeFileSync(path.resolve(__dirname,'../reports/firefox-motion-'+process.env.CODY_DRAWING_MOTION_PROFILE+'.json'),JSON.stringify(motion,null,2));
   console.log('Firefox motion profile:',JSON.stringify(motion));
   if(process.env.CODY_DRAWING_SYNC_ASSERT){
    assert.ok(motion.visibleInk?.samples>=10,'pixel sync validation must capture at least ten actual desktop frames');
    assert.equal(motion.visibleInk.missingPixelFrames,0,'ink and target must both be visible in every captured motion frame');
    assert.ok(motion.visibleInk.meanErrorPixels<5,'visible ink must stay within five physical pixels on average');
    assert.ok(motion.visibleInk.p95ErrorPixels<12,'95% of visible ink samples must stay within twelve physical pixels');
    const wheelFrames=[];let missingWheelPixels=0;
    const input=require('./wheel-drawing-fixture.cjs')({window:drawing.follow.owner,title,x:box.x+box.width/2,y:box.y+box.height/2});
    // Attach a rejection handler immediately; the awaited result below still
    // fails the check if the user takes focus away during the owned input.
    input.catch(()=>{});
    const wheelTracking=await require('./drawing-motion-probe.cjs')(engine,5600,async()=>{
     const frame=await pixels();if(frame)wheelFrames.push({...frame,error:Math.abs(frame.ink-frame.target-(baselinePixels.ink-baselinePixels.target))});else missingWheelPixels++;
    },false);
    await input;
    const wheelErrors=wheelFrames.map(frame=>frame.error).sort((a,b)=>a-b);
    const wheel={samples:wheelErrors.length,missingPixelFrames:missingWheelPixels,meanErrorPixels:wheelErrors.reduce((a,b)=>a+b,0)/wheelErrors.length,p95ErrorPixels:wheelErrors[Math.floor(wheelErrors.length*.95)],maxErrorPixels:wheelErrors.at(-1),tracking:wheelTracking,frames:wheelFrames};
    fs.writeFileSync(path.resolve(__dirname,'../reports/firefox-wheel-sync.json'),JSON.stringify(wheel,null,2));
    console.log('Firefox real-wheel pixel alignment:',JSON.stringify(wheel));
    assert.ok(!wheel.tracking.screenChangeReasons.includes('click'),'wheel events must not be decoded as clicks');
    assert.ok(wheel.samples>=10&&wheel.missingPixelFrames===0,'real wheel input keeps ink and target visible');
    assert.ok(wheel.meanErrorPixels<6&&wheel.p95ErrorPixels<14,'real wheel scrolling keeps the visible ring aligned');
    await until('Firefox settles after real wheel scrolling',()=>pages.get('/first'),value=>Math.abs(value.scroll)<2);
    await until('the original ring restores after real wheel scrolling',state,value=>value.follow?.marks[0]?.visible&&Math.abs(value.follow.marks[0].y)<5);
   }
  }
  action={id:100,openTab:true};
  await until('a same-title Firefox tab opened',()=>pages.get('/second'),value=>value?.visibility==='visible');
  await until('switching Firefox tabs hides the original ring',state,value=>value.follow?.marks.every(mark=>!mark.visible));
  const returningAt=Date.now();
  await focusFixture(title,true);
  await until('the original Firefox tab regained visibility',()=>pages.get('/first'),value=>value?.visibility==='visible'&&value.receivedAt>=returningAt);
  await until('returning to the original Firefox tab restores the same ring',state,value=>value.follow?.marks[0]?.id===originalMark.id&&value.follow.marks[0].visible);
  await wait(1600);
  const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:area});
  const image=sources.find(source=>source.display_id===String(primary.id)).thumbnail,pixels=image.toBitmap();
  const size=image.getSize();let ink=0;
  for(let row=Math.max(0,box.y-16);row<Math.min(size.height,box.y+box.height+16);row++)
   for(let col=Math.max(0,box.x-16);col<Math.min(size.width,box.x+box.width+16);col++){
    const i=(row*size.width+col)*4,b=pixels[i],g=pixels[i+1],r=pixels[i+2];
    if(b>150&&g>75&&b>r*1.35&&b>g*1.05)ink++;
   }
  assert.ok(ink>200,`Firefox ink must remain on the desktop after animation, found ${ink} pixels`);
  console.log(`PASS: finished ink is visible over Firefox (${ink} pixels)`);
  action={id:1,scroll:120};
  await until('Firefox scrolled the test page',()=>report,value=>value?.scroll===120);
  await engine.request('drawing-controls-test-screen-change',{reason:'scroll'});
  const scrolled=await until('Firefox ring follows the image during scroll',state,value=>
   value.follow?.marks[0]?.anchored&&value.follow.marks[0].visible&&
   Math.abs(value.follow.marks[0].y+120*scale)<5);
  assert.ok(scrolled.follow.sampleCount>0);
  assert.equal(scrolled.follow.marks[0].id,originalMark.id);
  action={id:91,scroll:210};
  const partiallyClipped=await until('a partly covered Firefox ring retains its visible portion',state,value=>
   report.scroll===210&&value.follow?.marks[0]?.anchored&&value.follow.marks[0].visible);
  async function clippedPixels(clipTop,markBox){
   const source=(await desktopCapturer.getSources({types:['screen'],thumbnailSize:area})).find(item=>item.display_id===String(primary.id));
   const image=source.thumbnail,data=image.toBitmap(),size=image.getSize();let above=0,below=0;
   // Sample the expected ink and its outer edge. The rest of the browser chrome
   // can contain blue pixels from toolbar controls unrelated to this circle.
   const margin=5*scale;
   const top=markBox.Y-monitor.y,bottom=markBox.Bottom-monitor.y;
   const left=markBox.X-monitor.x,right=markBox.Right-monitor.x;
   for(let y=Math.max(0,Math.floor(top-margin));y<Math.min(size.height,bottom+margin);y++)
    for(let x=Math.max(0,Math.floor(left-margin));x<Math.min(size.width,right+margin);x++){
     const i=(y*size.width+x)*4,b=data[i],g=data[i+1],r=data[i+2];
     if(b>150&&g>75&&b>r*1.35&&b>g*1.05){if(y<clipTop-monitor.y-1)above++;else below++;}
    }
   return {above,below};
  }
  await wait(250);
  const headerPixels=await clippedPixels(partiallyClipped.follow.documentViewport.Y,partiallyClipped.follow.marks[0].box);
  assert.equal(headerPixels.above,0,'partly visible ink must not paint over the site header');
  assert.ok(headerPixels.below>150,'the visible part of the circle must remain on the actual desktop');
  console.log('PASS: actual circle pixels remain below the header without drawing over it');
  action={id:92,scroll:330};
  await until('Firefox ink cannot cross above the page viewport into browser chrome',state,value=>
   report.scroll===330&&value.follow?.marks[0]?.anchored&&!value.follow.marks[0].visible&&!value.clearVisible);
  action={id:94,scroll:280,header:false};
  const edge=await until('removing a header restores the partially off-page circle',state,value=>
   report.scroll===280&&value.follow?.marks[0]?.anchored&&value.follow.marks[0].visible&&
   value.follow.documentViewport.Y<partiallyClipped.follow.documentViewport.Y-50*scale);
  await wait(250);
  const edgePixels=await clippedPixels(edge.follow.documentViewport.Y,edge.follow.marks[0].box);
  assert.equal(edgePixels.above,0,'clipped ink must never paint into browser chrome');
  assert.ok(edgePixels.below>150,'a partially off-page ring keeps its visible desktop pixels');
  console.log('PASS: actual edge-clipped ink remains visible without crossing into browser chrome');
  action={id:95,header:true,scroll:330};
  await until('restoring a header hides ink that is completely covered again',state,value=>
   report.scroll===330&&value.follow?.marks[0]?.anchored&&!value.follow.marks[0].visible);
  action={id:93,scroll:120};
  await until('scrolling below the fixed header restores the same Firefox ring',state,value=>
   report.scroll===120&&value.follow?.marks[0]?.id===originalMark.id&&value.follow.marks[0].visible);
  assert.equal((await engine.request('drawing-controls-test-continuation')).allowed,false);

  const hidden=value=>value.follow?.marks.length===1&&value.follow.marks.every(mark=>!mark.visible)&&
   value.renderedUnits===0&&!value.clearVisible;
  action={id:2,navigate:'/different-title'};
  await until('a different page in the same Firefox window hides the ring',state,value=>
   report.page==='/different-title'&&value.follow?.ownerForeground&&hidden(value));
  assert.equal((await engine.request('drawing-controls-test-continuation')).allowed,false);
  action={id:3,navigate:'/first'};
  await until('returning to a reloaded page does not attach old ink to new content',state,value=>
   report.page==='/first'&&hidden(value));
  // A new document needs a fresh annotation, even when its URL/title match.
  const reset=report;
  const resetPoint=screen.dipToScreenPoint({x:Math.round(reset.x),y:Math.round(reset.y)});
  await engine.request('drawing-controls-test-highlight',{windowTitlePrefix:title,marks:[{
   x:(resetPoint.x-monitor.x)/area.width,y:(resetPoint.y-monitor.y)/area.height,
   width:reset.width*scale/area.width,height:reset.height*scale/area.height,
  }]});
  await until('fresh Firefox annotation follows the reloaded document',state,value=>value.follow?.marks[0]?.anchored&&value.follow.marks[0].visible);

  otherApp=new BrowserWindow({show:false,width:780,height:640,backgroundColor:'#eee'});
  const otherTitle='Other app fixture '+process.pid;
  await otherApp.loadURL('data:text/html,<title>'+otherTitle+'</title><h1>Another app</h1>');
  otherApp.show();otherApp.focus();
  await focusFixture(otherTitle);
  await until('switching from Firefox to another app hides the ring',state,value=>
   otherApp.isFocused()&&!value.follow?.ownerForeground&&hidden(value));
  await focusFixture();
  await until('returning to the original Firefox window restores the ring',state,value=>
   value.follow?.ownerForeground&&value.follow.marks.some(mark=>mark.visible)&&value.clearVisible);
  await engine.request('clear');
  await until('Clear removes the ring',state,value=>!value.showing);
  fs.writeFileSync(path.resolve(__dirname,'../reports/firefox-scroll-validation.json'),JSON.stringify({testedAt:new Date().toISOString(),passed:true,scrollTracking:true,sameTitleTabs:true,displayScale:scale,inkPixels:ink},null,2));
 }catch(error){
  console.error(error);process.exitCode=1;
  fs.writeFileSync(path.resolve(__dirname,'../reports/firefox-scroll-validation.json'),JSON.stringify({testedAt:new Date().toISOString(),passed:false,scrollTracking:false,error:error.stack},null,2));
 }
 finally{
  if(engine?.connected)await engine.request('clear').catch(()=>{});
  await engine?.close();browser?.kill();otherApp?.destroy();
  // Store installations can start a separate browser process from the launcher.
  // Match this run's exact profile path before closing any of its processes.
  try {
   execFileSync('powershell.exe',['-NoProfile','-Command',
    'Get-CimInstance Win32_Process -Filter "Name=\'firefox.exe\'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:CODY_FIXTURE_PROFILE) } | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }'],
    {env:{...process.env,CODY_FIXTURE_PROFILE:browserProfile},windowsHide:true,stdio:'ignore'});
  }catch{}
  server.close();await wait(800);app.exit(process.exitCode||0);
 }
});
