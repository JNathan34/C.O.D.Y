'use strict';
const { app, BrowserWindow, BrowserView, desktopCapturer, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash}=require('node:crypto');
const { NativeEngine } = require('../frontend/original-cody/src/native-engine');
const {runPowerShell}=require('../frontend/original-cody/src/control/windows');
app.commandLine.appendSwitch('force-renderer-accessibility');

const profile=fs.mkdtempSync(path.join(os.tmpdir(), 'cody-drawing-follow-'));
app.setPath('userData',profile);
// Geometry checks do not depend on audio devices or pen sound playback.
fs.mkdirSync(path.join(profile,'native-account'));
fs.writeFileSync(path.join(profile,'native-account','settings.json'),JSON.stringify({drawing_sounds_enabled:false}));
app.on('window-all-closed', () => {});
const engine = new NativeEngine({runtimeDirectory:process.env.CODY_TEST_RUNTIME});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let firstFocus = true;
const passedChecks=[];

async function clickFixture(window,x,y){
  const hwnd=window.getNativeWindowHandle().readBigUInt64LE().toString();
  // Exercise the real Windows input watcher, not the test-only Press endpoint.
  // Refuse input if another window has taken focus or covers the fixture point.
  await runPowerShell(`Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;using System.Threading;
public static class CodyDrawingClickFixture {
 [StructLayout(LayoutKind.Sequential)]struct Point {public int X,Y;}
 [StructLayout(LayoutKind.Sequential)]struct Mouse {public int X,Y;public uint Data,Flags,Time;public UIntPtr Extra;}
 [StructLayout(LayoutKind.Sequential)]struct Input {public uint Type;public Mouse Mouse;}
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]static extern IntPtr WindowFromPoint(Point point);
 [DllImport("user32.dll")]static extern IntPtr GetAncestor(IntPtr window,uint kind);
 [DllImport("user32.dll")]static extern bool GetCursorPos(out Point point);
 [DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll")]static extern uint SendInput(uint count,Input[] inputs,int size);
 public static void Click(IntPtr window,int x,int y){
  var dpi=SetThreadDpiAwarenessContext(new IntPtr(-4));Point previous;GetCursorPos(out previous);
  try{
   if(GetForegroundWindow()!=window||GetAncestor(WindowFromPoint(new Point{X=x,Y=y}),2)!=window)throw new Exception("Fixture click target is covered or inactive");
   SetCursorPos(x,y);Thread.Sleep(40);
   var inputs=new[]{new Input{Mouse=new Mouse{Flags=2}},new Input{Mouse=new Mouse{Flags=4}}};
   if(SendInput(2,inputs,Marshal.SizeOf(typeof(Input)))!=2)throw new Exception("Windows refused fixture click");
   Thread.Sleep(100);
  }finally{SetCursorPos(previous.X,previous.Y);SetThreadDpiAwarenessContext(dpi);}
 }
}
'@
[CodyDrawingClickFixture]::Click([IntPtr]${hwnd},${Math.round(x)},${Math.round(y)})`);
}

async function focusFixture(window) {
  window.setAlwaysOnTop(true);
  window.show();
  window.moveTop();
  window.focus();
  window.webContents.focus();
  if(!process.env.CODY_DRAWING_FIXTURE_MANUAL)await require('./focus-drawing-fixture.cjs')(window);
  if (process.env.CODY_DRAWING_FIXTURE_MANUAL) {
    console.log('Focus fixture window: ' + window.getTitle());
    if (firstFocus) await wait(20000);
  }
  firstFocus = false;
  assert.equal(window.isVisible(), true, 'the fixture must be visible; launch Electron without windowsHide');
  assert.equal(window.isFocused(), true, 'the requested drawing fixture owns the foreground');
  return window.getNativeWindowHandle().readBigUInt64LE().toString();
}

async function restoreFixture(window) {
  const restored=new Promise(resolve=>window.once('restore',resolve));
  window.restore();
  await Promise.race([restored,wait(1500)]);
  await wait(200); // Let Chromium process WasShown before requesting focus.
  assert.equal(window.isMinimized(),false,'the fixture actually restored');
  await focusFixture(window);
  console.log('Restored fixture:',await window.webContents.executeJavaScript(
    '({visibility:document.visibilityState,focused:document.hasFocus()})'));
}

async function until(label, predicate) {
  let state;
  for (let attempt = 0; attempt < 100; attempt++) {
    state = await request('drawing-controls-state');
    if (state.error) throw Error(state.error);
    const marks = state.follow?.marks || [];
    if (predicate(marks, state)) {
      console.log('PASS: ' + label);
      passedChecks.push(label);
      return marks;
    }
    await wait(100);
  }
  throw Error(label + ' timed out: ' + JSON.stringify(state));
}

async function request(command, args) {
  let timer;
  try {
    return await Promise.race([engine.request(command, args), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(command + ' timed out')), 12000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

app.whenReady().then(async () => {
  let page, other, otherTab, fixture = false;
  try {
    app.setAccessibilitySupportEnabled(true);
    await engine.refresh();
    const primary = screen.getPrimaryDisplay();
    const { x, y, width, height } = primary.workArea;
    page = new BrowserWindow({ x: x + 12, y: y + 12, width: Math.min(width - 24, 900),
      height: Math.min(height - 24, 750), show: false, backgroundColor: '#fff',
      webPreferences:{backgroundThrottling:false} });
    const speakerImage = 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="260" height="160"><rect width="260" height="160" fill="white"/><rect x="20" y="35" width="220" height="70" rx="12" fill="#222"/><text x="130" y="77" text-anchor="middle" font-size="17" fill="#aaa">SPEAKER</text></svg>`).toString('base64');
    const html = `<!doctype html><title>Drawing test question one</title>
      <style>
        body{font:24px Arial;margin:0;padding:140px 30px;min-height:1500px;background:white}
        button,label,p{position:relative;display:block;margin:35px 0;width:94%;box-sizing:border-box;padding:14px;
          font:700 25px Arial;text-align:center;border:1px solid #333;background:#fafafa;color:#111}
        input{position:absolute;left:4%;top:50%;transform:translate(-50%,-50%);margin:0;width:18px;height:18px}
        img{display:block;margin:35px 0;width:260px;height:160px}
      </style>
      <label id="first"><input type="radio" name="question">Quartz minerals fracture across uneven layers</label>
      <button id="second">Amphibians migrate between ponds every spring</button>
      <img id="sketch" src="${speakerImage}" alt="Speaker photograph with white padding">`;
    await page.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const pageHandle = await focusFixture(page);
    await wait(300);
    const bounds = page.getContentBounds();
    const monitor = screen.dipToScreenPoint(primary.bounds);
    const area = { width: primary.bounds.width * primary.scaleFactor,
      height: primary.bounds.height * primary.scaleFactor };
    async function verifyUnanchoredInk() {
      const content = page.getContentBounds();
      const point = screen.dipToScreenPoint({x:content.x+480,y:content.y+420});
      const box = {x:point.x-monitor.x,y:point.y-monitor.y,width:96*primary.scaleFactor,height:70*primary.scaleFactor};
      await request('drawing-controls-test-highlight',{window:pageHandle,marks:[{
        x:box.x/area.width,y:box.y/area.height,width:box.width/area.width,height:box.height/area.height,
      }]});
      fixture = true;
      await until('a ring over empty space stays visible without an element anchor',(marks,state)=>
        state.clearVisible && state.renderedUnits>0 && marks.length===1 && marks[0].visible && !marks[0].anchored);
      for (let i=0;i<18;i++) {
        const state=await request('drawing-controls-state');
        assert.ok(state.clearVisible && state.renderedUnits>0 && state.follow.marks[0].visible,
          'ink and Clear must survive the end of the pen animation');
        await wait(100);
      }
      const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:area});
      const image=sources.find(source=>source.display_id===String(primary.id)).thumbnail;
      const pixels=image.toBitmap(), size=image.getSize();
      let blue=0;
      for(let y=Math.max(0,Math.floor(box.y-20)); y<Math.min(size.height,box.y+box.height+20); y++)
        for(let x=Math.max(0,Math.floor(box.x-20)); x<Math.min(size.width,box.x+box.width+20); x++) {
          const i=(y*size.width+x)*4;
          const b=pixels[i],g=pixels[i+1],r=pixels[i+2];
          if(b>150 && g>75 && b>r*1.35 && b>g*1.05) blue++;
        }
      assert.ok(blue>=200,`the finished ring must be visible on the desktop, found ${blue} ink pixels`);
      console.log(`PASS: finished ring remains on the desktop (${blue} ink pixels)`);
      await page.webContents.executeJavaScript('scrollTo(0,150)');
      await request('drawing-controls-test-screen-change',{reason:'scroll'});
      await until('scroll hides the old screenshot position', (marks,state)=>
        marks.length===1 && !marks[0].visible && state.renderedUnits===0 && !state.clearVisible);
      await request('model-zoom-demo-clear');
      fixture = false;
    }
    if (process.argv.includes('--unanchored-only')) {
      await verifyUnanchoredInk();
      return;
    }
    const boxes = await page.webContents.executeJavaScript(`['first','second','sketch'].map(id=>{
      const r=document.getElementById(id).getBoundingClientRect();
      return id==='sketch'?{x:r.x+20,y:r.y+35,width:220,height:70}:
        {x:r.x,y:r.y,width:r.width,height:r.height};
    })`);
    const physical = boxes.map(box => {
      const start = screen.dipToScreenPoint({ x: Math.round(bounds.x + box.x), y: Math.round(bounds.y + box.y) });
      return { ...start, width: box.width * primary.scaleFactor, height: box.height * primary.scaleFactor };
    });
    await focusFixture(page);
    const measureFrames = () => page.webContents.executeJavaScript(`new Promise(resolve=>{
      const intervals=[];let start,previous,handle;
      const timeout=setTimeout(()=>{cancelAnimationFrame(handle);resolve({fps:null,frames:intervals.length,unavailable:'Chromium did not deliver frames while occluded'});},5000);
      function frame(now){
        if(start===undefined)start=now;
        if(previous!==undefined)intervals.push(now-previous);
        previous=now;
        if(now-start<2000){handle=requestAnimationFrame(frame);return;}
        clearTimeout(timeout);
        resolve({fps:intervals.length*1000/(now-start),frames:intervals.length});
      }
      handle=requestAnimationFrame(frame);
    })`);
    const baselineFrames = await measureFrames();
    await focusFixture(page);
    await request('drawing-controls-test-highlight', { window:pageHandle, marks: physical.map(box => ({
      x: (box.x - monitor.x) / area.width, y: (box.y - monitor.y) / area.height,
      width: box.width / area.width, height: box.height / area.height,
    })) });
    fixture = true;
    const initial = await until('recognising two controls and a tight ring around a padded speaker image', (marks, state) => {
      if (state.follow?.owner) assert.equal(state.follow.owner, pageHandle, 'captured the fixture window');
      return marks.length === 3 && marks.every(mark => mark.anchored && mark.visible) &&
        marks.filter(mark => mark.control).length === 2;
    });
    assert.equal(initial[2].control, false);
    await until('the Clear control appears with the real drawing',(_,state)=>state.clearVisible);
    assert.equal((await request('drawing-controls-test-continuation')).allowed,true,
      'an unchanged view can continue its existing drawing');
    await wait(600);
    const inkFrames = await measureFrames();
    const idleStart = (await request('drawing-controls-state')).follow.sampleCount;
    await wait(2000);
    const idleReads = (await request('drawing-controls-state')).follow.sampleCount-idleStart;
    assert.ok(idleReads<=10, `settled ink must stop frame-rate accessibility polling; got ${idleReads} reads in two seconds`);
    console.log('PASS: settled ink provider reads:',idleReads,'baseline frames:',baselineFrames,'ink frames:',inkFrames);
    passedChecks.push('settled ink uses at most four provider reads per second (with scheduling tolerance)');

    const duringScroll=[];
    const scrollErrors=[],providerTimes=[],actualPositions=new Set();
    let missingClear=0,missingInk=0;
    let lastFollow;
    const scrollStart=Date.now();
    while(Date.now()-scrollStart<2200){
      // Drive the owned fixture even when Windows occlusion throttles its RAF.
      const y=55+45*Math.sin((Date.now()-scrollStart)/300);
      const actual=await page.webContents.executeJavaScript(`scrollTo(0,${y});scrollY`);
      actualPositions.add(Math.round(actual));
      await request('drawing-controls-test-screen-change',{reason:'scroll'});
      const state=await request('drawing-controls-state');
      duringScroll.push(state.follow?.marks);
      lastFollow=state.follow;
      if(!state.clearVisible)missingClear++;
      if(state.renderedUnits<3)missingInk++;
      scrollErrors.push(state.follow?.marks?.length===3 ?
        Math.max(...state.follow.marks.map(mark=>Math.abs(mark.y+actual*primary.scaleFactor))) : 1e6);
      providerTimes.push(state.follow?.providerReadMs);
      await wait(12);
    }
    await page.webContents.executeJavaScript('scrollTo(0,0)');
    const positions=new Set(duringScroll.filter(marks=>marks?.length===3&&marks.every(mark=>mark.visible))
      .map(marks=>Math.round(marks[1].y/3)));
    console.log('Continuous scroll samples:',duringScroll.length,'positions:',positions.size,
      'hidden frames:',duringScroll.filter(marks=>!marks?.every(mark=>mark.visible)).length,
      'mean error px:',Math.round(scrollErrors.reduce((sum,n)=>sum+n,0)/scrollErrors.length),
      'max provider ms:',Math.max(...providerTimes),'page positions:',actualPositions.size,
      'provider samples:',lastFollow.sampleCount,'discarded:',lastFollow.discardedSamples,
      'age ms:',lastFollow.lastReadAgeMs,'provider:',lastFollow.provider);
    assert.ok(positions.size>=15,'drawings keep receiving positions during continuous scroll');
    assert.ok(duringScroll.every(marks=>marks?.length===3&&marks.every(mark=>mark.visible)),
      'in-view drawings do not blink out during continuous scroll');
    assert.equal(missingInk,0,'real native render units remain visible throughout continuous scrolling');
    assert.equal(missingClear,0,'Clear stays visible throughout in-view continuous scrolling');
    assert.ok(scrollErrors.reduce((sum,n)=>sum+n,0)/scrollErrors.length<30,
      'continuous scrolling stays close to the target rather than following only after scrolling stops');
    await until('returning from continuous scroll',marks=>marks.every(mark=>mark.visible&&Math.abs(mark.y)<4));
    assert.equal((await request('drawing-controls-test-continuation')).allowed,false,
      'a fresh request after scrolling uses a new capture basis while old ink is retained');

    // Let the browser animate independently of the test's IPC/sample cadence.
    await page.webContents.executeJavaScript(`(()=>{
      const start=performance.now();window.__codyScrolling=true;
      function step(now){if(now-start>1800){window.__codyScrolling=false;return;}
        scrollTo(0,70+35*Math.sin((now-start)/220));requestAnimationFrame(step);}
      requestAnimationFrame(step);
    })()`);
    const animatedErrors=[],animatedTiming=[];let animatedMissing=0;
    const animatedStart=Date.now();
    while(Date.now()-animatedStart<1900){
      const before=await page.webContents.executeJavaScript('scrollY');
      const state=await request('drawing-controls-state');
      const after=await page.webContents.executeJavaScript('scrollY');
      if(state.renderedUnits<3||state.follow.marks.some(mark=>!mark.visible))animatedMissing++;
      const lo=Math.min(before,after)*primary.scaleFactor,hi=Math.max(before,after)*primary.scaleFactor;
      animatedErrors.push(Math.max(...state.follow.marks.map(mark=>Math.max(0,lo+mark.y,-mark.y-hi))));
      animatedTiming.push({ms:Date.now()-animatedStart,before,after,offset:state.follow.marks[0]?.y,
        error:animatedErrors.at(-1),age:state.follow.lastReadAgeMs,provider:state.follow.providerReadMs,
        fast:state.follow.fastSampling,next:state.follow.nextReadInMs,reading:state.follow.sampling,events:state.follow.eventUpdates});
      await wait(8);
    }
    assert.equal(animatedMissing,0,'browser animation keeps native ink visible on every sample');
    const animatedMean=animatedErrors.reduce((a,b)=>a+b,0)/animatedErrors.length;
    fs.writeFileSync(path.resolve(__dirname,'../reports/drawing-scroll-timing.json'),JSON.stringify(animatedTiming,null,2));
    assert.ok(animatedMean<15,`independent browser animation stays within 15 physical pixels on average (measured ${animatedMean.toFixed(2)})`);
    console.log('PASS: independent animation samples:',animatedErrors.length,'mean error px:',animatedMean.toFixed(2),'missing ink:',animatedMissing);
    passedChecks.push('independently animated scrolling keeps ink visible and tracks within 15 physical pixels');
    await page.webContents.executeJavaScript('scrollTo(0,0)');
    await until('animated scrolling returns to the original geometry',marks=>marks.every(mark=>mark.visible&&Math.abs(mark.y)<4));

    for (const position of [120,30,100,0,50,95]) {
      await page.webContents.executeJavaScript(`scrollTo(0,${position})`);
      await request('drawing-controls-test-screen-change',{reason:'scroll'});
      await until('no accumulated offset at scroll '+position,marks=>marks.length===3&&
        marks.every(mark=>mark.visible&&Math.abs(mark.y+position*primary.scaleFactor)<4));
    }

    await page.webContents.executeJavaScript('scrollTo(0, 95)');
    await request('drawing-controls-test-screen-change', { reason: 'scroll' });
    const expectedY = -95 * primary.scaleFactor;
    const aligned = mark => mark.visible && Math.abs(mark.x) <= 4 && Math.abs(mark.y - expectedY) <= 4;
    const shifted = await until('following all three marks after scroll', marks =>
      marks.length === 3 && marks.every(aligned));

    const press = async index => {
      const box = physical[index];
      await request('drawing-controls-test-press', {
        x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2 - 95 * primary.scaleFactor),
      });
    };
    await press(2);
    await wait(350);
    await until('speaker image remains after a press', marks =>
      marks.length === 3 && marks.some(mark => mark.id === shifted[2].id && mark.visible && !mark.removed));
    if (process.env.CODY_DRAWING_FIXTURE_REAL_CLICK) {
      console.log('Click the first quiz option in the fixture.');
      let pressed = false;
      for (let attempt = 0; attempt < 240 && !pressed; attempt++) {
        await wait(500);
        pressed = await page.webContents.executeJavaScript("document.querySelector('input').checked");
      }
      assert.equal(pressed, true, 'the mouse press reached the page through the overlay');
    } else {
      await page.webContents.executeJavaScript('scrollTo(0,800)');
      await request('drawing-controls-test-screen-change',{reason:'scroll'});
      await until('all three targets hide when scrolled offscreen before clicking',marks=>marks.length===3&&marks.every(mark=>!mark.visible));
      await page.webContents.executeJavaScript('scrollTo(0,95)');
      await request('drawing-controls-test-screen-change',{reason:'scroll'});
      await until('scrolling back restores the original button before clicking',marks=>marks.length===3&&marks.every(aligned));
      const box=physical[0];
      await clickFixture(page,box.x+box.width/2,box.y+box.height/2-95*primary.scaleFactor);
      assert.equal(await page.webContents.executeJavaScript("document.querySelector('input').checked"),true,
        'the real click reaches and activates the circled control through the overlay');
    }
    await wait(500);
    await until('only the selected control is dismissed', marks =>
      marks.length === 2 && marks.every(mark => mark.id !== shifted[0].id && aligned(mark)));
    await page.webContents.executeJavaScript('scrollTo(0,0)');
    await request('drawing-controls-test-screen-change',{reason:'scroll'});
    await until('a clicked button highlight cannot return after scrolling back',marks=>marks.length===2&&marks.every(mark=>mark.id!==shifted[0].id&&mark.visible));
    await page.webContents.executeJavaScript('scrollTo(0,95)');
    await request('drawing-controls-test-screen-change',{reason:'scroll'});
    await until('remaining marks still follow after selective click dismissal',marks=>marks.length===2&&marks.every(aligned));

    other = new BrowserWindow({ width: 340, height: 260, show: false });
    await other.loadURL('data:text/html,<title>Other drawing test window</title>');
    await focusFixture(other);
    await until('screen marks hide in another window', marks =>
      marks.length === 2 && marks.every(mark => !mark.visible));
    other.hide();
    await focusFixture(page);
    await until('marks restore in the original window', marks =>
      marks.length === 2 && marks.every(mark => mark.visible));
    const eventUpdates=(await request('drawing-controls-state')).follow.eventUpdates;
    assert.ok(eventUpdates>0,'real foreground changes reach the native drawing event watcher');
    passedChecks.push('native focus events wake the drawing tracker');

    page.minimize();
    await until('minimising hides drawings without removing their IDs',marks=>
      marks.length===2&&marks.every(mark=>!mark.visible));
    await restoreFixture(page);
    await until('restoring the window restores both retained marks',marks=>
      marks.length===2&&marks.every(mark=>mark.visible));
    await page.webContents.executeJavaScript('scrollTo(0,800)');
    await request('drawing-controls-test-screen-change',{reason:'scroll'});
    await until('scrolling the targets fully out of view hides their drawings',marks=>
      marks.length===2&&marks.every(mark=>!mark.visible));
    await page.webContents.executeJavaScript('scrollTo(0,95)');
    await request('drawing-controls-test-screen-change',{reason:'scroll'});
    await until('scrolling back restores only the same target IDs',marks=>marks.length===2&&
      marks.every(mark=>mark.visible&&shifted.some(original=>original.id===mark.id)&&aligned(mark)));

    otherTab=new BrowserView({webPreferences:{backgroundThrottling:false}});
    await otherTab.webContents.loadURL('data:text/html,<title>Drawing test question one</title><h1>A different tab with the same title</h1>');
    const [tabWidth,tabHeight]=page.getContentSize();
    page.setBrowserView(otherTab);
    otherTab.setBounds({x:0,y:0,width:tabWidth,height:tabHeight});
    otherTab.webContents.focus();
    await until('same-window same-title tab replacement hides old marks',marks=>
      marks.length===2&&marks.every(mark=>!mark.visible));
    page.setBrowserView(null);
    otherTab.webContents.destroy();otherTab=null;
    page.webContents.focus();
    await until('returning to the original tab restores the same marks',marks=>
      marks.length===2&&marks.every(mark=>mark.visible));

    const originalWindow = page.getBounds();
    const beforeMove = await until('recording the original window geometry', marks =>
      marks.length === 2 && marks.every(aligned));
    page.setPosition(originalWindow.x + 36, originalWindow.y + 24);
    const movedWindow = page.getBounds();
    assert.notEqual(movedWindow.x, originalWindow.x, 'the fixture window actually moved');
    const moved = await until('marks follow the window move', marks => marks.length === 2 &&
      marks.every((mark, index) => mark.id === beforeMove[index].id && mark.visible &&
        Math.abs(mark.box.X - beforeMove[index].box.X - (movedWindow.x - originalWindow.x) * primary.scaleFactor) < 5 &&
        Math.abs(mark.box.Y - beforeMove[index].box.Y - (movedWindow.y - originalWindow.y) * primary.scaleFactor) < 5));
    page.setSize(movedWindow.width - 80, movedWindow.height);
    await until('the circled button resizes with its target', marks => marks.length === 2 &&
      marks[0].visible && marks[0].id === moved[0].id && marks[1].id === moved[1].id && !marks[1].removed &&
      marks[0].box.Width < moved[0].box.Width - 30 * primary.scaleFactor);
    page.setSize(movedWindow.width, movedWindow.height);
    await until('the original marks restore at the previous window size', marks => marks.length === 2 &&
      marks.every((mark, index) => mark.id === moved[index].id && mark.visible &&
        Math.abs(mark.box.X - moved[index].box.X) < 5 && Math.abs(mark.box.Width - moved[index].box.Width) < 5));

    await page.webContents.executeJavaScript("document.title='Drawing test question two'");
    await wait(400);
    await until('a title update preserves marks on the same content', marks => marks.length === 2 &&
      marks.every((mark, index) => mark.id === moved[index].id && mark.visible));
    await page.webContents.executeJavaScript(`document.querySelector('#second').textContent='Completely different question content and layout';
      document.querySelector('#sketch').remove();`);
    await until('same-title content replacement hides old marks', marks =>
      marks.length === 2 && marks.every(mark => !mark.visible));
    await request('model-zoom-demo-clear');fixture=false;
    await until('explicit Clear removes rendered ink and the Clear control',(_,state)=>
      !state.showing&&state.renderedUnits===0&&!state.clearVisible);
    await page.webContents.executeJavaScript('scrollTo(0,0)');
    page.minimize();await wait(200);await restoreFixture(page);
    await wait(400);
    await until('cleared drawings do not return after scroll and restore',(_,state)=>
      !state.showing&&state.renderedUnits===0&&!state.clearVisible);
    await page.loadURL('data:text/html,'+encodeURIComponent('<title>Nested scroll test</title><body style="margin:0;background:white;min-height:1600px"></body>'));
    await focusFixture(page);
    await page.webContents.executeJavaScript(`(()=>{
      const pane=document.createElement('div');pane.id='nested-scroll';
      pane.style='position:fixed;left:40px;top:80px;width:500px;height:320px;overflow:auto;background:white;z-index:99';
      pane.innerHTML='<div style="height:1200px;padding-top:150px"><button id="nested-target" style="margin:0;width:380px;height:70px">Nested scroll target</button></div>';
      document.body.append(pane);document.getElementById('nested-target').focus();
    })()`);
    const nestedBox=await page.webContents.executeJavaScript(`(()=>{const r=document.getElementById('nested-target').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()`);
    const nestedOrigin=page.getContentBounds();
    const nestedPoint=screen.dipToScreenPoint({x:Math.round(nestedOrigin.x+nestedBox.x),y:Math.round(nestedOrigin.y+nestedBox.y)});
    await request('drawing-controls-test-highlight',{window:pageHandle,marks:[{
      x:(nestedPoint.x-monitor.x)/area.width,y:(nestedPoint.y-monitor.y)/area.height,
      width:nestedBox.width*primary.scaleFactor/area.width,height:nestedBox.height*primary.scaleFactor/area.height,
    }]});fixture=true;
    await until('a nested scroll-pane control receives its own anchor',marks=>marks.length===1&&marks[0].anchored&&marks[0].visible);
    await page.webContents.executeJavaScript("document.getElementById('nested-scroll').scrollTop=80");
    await request('drawing-controls-test-screen-change',{reason:'scroll'});
    await until('nested scrolling moves ink without scrolling the outer page',marks=>marks.length===1&&marks[0].visible&&Math.abs(marks[0].y+80*primary.scaleFactor)<4);
    assert.equal(await page.webContents.executeJavaScript('scrollY'),0);
    await page.webContents.executeJavaScript("document.getElementById('nested-scroll').scrollTop=0");
    await until('nested scrolling back restores exact ink geometry',marks=>marks[0]?.visible&&Math.abs(marks[0].y)<4);
    await request('model-zoom-demo-clear');fixture=false;
    await page.webContents.executeJavaScript("document.getElementById('nested-scroll').remove()");
    await verifyUnanchoredInk();
    const report={testedAt:new Date().toISOString(),mode:'owned Electron page with real native engine',
      eventDrivenUpdates:eventUpdates,
      stationaryInk:{baselineFrames,inkFrames,providerReadsInTwoSeconds:idleReads},
      displayScale:primary.scaleFactor,realPointerClick:true,
      continuousScroll:{samples:duringScroll.length,distinctPositions:positions.size,
        hiddenFrames:duringScroll.filter(marks=>marks?.length!==3||!marks.every(mark=>mark.visible)).length,
        missingRenderedInkFrames:missingInk,
        missingClearFrames:missingClear,meanMaxTargetErrorPhysicalPixels:scrollErrors.reduce((sum,n)=>sum+n,0)/scrollErrors.length,
        maxProviderMilliseconds:Math.max(...providerTimes)},
      animatedScroll:{samples:animatedErrors.length,missingInkFrames:animatedMissing,meanErrorPhysicalPixels:animatedMean},checks:passedChecks,
      engineSha256:createHash('sha256').update(fs.readFileSync(path.resolve(process.env.CODY_TEST_RUNTIME||path.resolve(__dirname,'../run/current'),'HeyClicky.dll'))).digest('hex'),
      runtimeSha256:createHash('sha256').update(fs.readFileSync(path.resolve(process.env.CODY_TEST_RUNTIME||path.resolve(__dirname,'../run/current'),'Assets/Engine/clicky-draw-engine.js'))).digest('hex'),
      notCovered:['Firefox and Explorer (validated by separate real-app fixtures)','Word/PDF scrolling','multiple monitors and 100%/150% DPI']};
    fs.writeFileSync(path.resolve(__dirname,'../reports/drawing-follow-validation.json'),JSON.stringify(report,null,2));
    console.log('PASS: independent native tracking, scroll, selective dismissal, window switching and content replacement.');
  } catch (error) {
    console.error(error);
    fs.writeFileSync(path.resolve(__dirname,'../reports/drawing-follow-validation.json'),JSON.stringify({testedAt:new Date().toISOString(),passed:false,error:error.stack,checks:passedChecks},null,2));
    app.exitCode = 1;
  } finally {
    if (fixture) await request('model-zoom-demo-clear').catch(() => {});
    otherTab?.webContents.destroy();
    other?.destroy();
    page?.destroy();
    engine.close();
    await wait(600);
    app.exit(app.exitCode || 0);
  }
});
