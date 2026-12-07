'use strict';
const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {NativeEngine}=require('../frontend/original-cody/src/native-engine');
const {FocusedFps}=require('../frontend/original-cody/src/focused-fps');
const {IslandMonitors,monitorCommand}=require('../frontend/original-cody/src/island-monitors');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'cody-focused-fps-')));
app.on('window-all-closed',()=>{});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
  const engine=new NativeEngine();let first,second,monitors;
  try{
    await engine.refresh();
    first=new BrowserWindow({width:550,height:350,show:false,webPreferences:{backgroundThrottling:false}});
    await first.loadURL('data:text/html,<title>FPS fixture one</title><canvas id="c" width="500" height="300"></canvas><script>const ctx=c.getContext("2d");function draw(t){ctx.fillStyle=`hsl(${t/20} 80%25 50%25)`;ctx.fillRect(0,0,500,300);requestAnimationFrame(draw);}requestAnimationFrame(draw);</script>');
    first.show();first.focus();first.webContents.focus();await wait(300);
    const initial=await engine.request('foreground-frame-target');
    assert.equal(initial.window,first.getNativeWindowHandle().readBigUInt64LE().toString());
    assert.equal(initial.processId,process.pid);assert.ok(initial.processIds.length>1,'foreground app includes its GPU/renderer descendants');
    const counter=new FocusedFps({executable:path.resolve(__dirname,'../run/current/Tools/PresentMon/PresentMon.exe'),readTarget:()=>engine.request('foreground-frame-target')});
    monitors=new IslandMonitors({fpsCounter:counter});
    await monitors.execute(monitorCommand('show FPS'));
    await wait(4000);const firstReading=monitors.snapshot();
    assert.equal(firstReading.active,true);assert.ok(!/N\/A/.test(firstReading.items[0].text));
    const permissionBlocked=firstReading.items[0].detail==='Enable FPS tracking';
    if(!permissionBlocked)assert.match(firstReading.items[0].text,/^FPS \d+$/,'supported animated fixture supplies measured frames');
    second=new BrowserWindow({width:400,height:250,show:false});
    await second.loadURL('data:text/html,<title>FPS fixture two</title>Second window');second.show();second.focus();second.webContents.focus();await wait(300);
    const switched=await engine.request('foreground-frame-target');
    assert.equal(switched.window,second.getNativeWindowHandle().readBigUInt64LE().toString());
    assert.notEqual(switched.identity,initial.identity);
    await monitors.execute(monitorCommand('hide FPS'));assert.equal(monitors.snapshot().active,false);
    const result={testedAt:new Date().toISOString(),passed:true,foregroundTarget:initial,switchedTarget:switched,firstReading,permissionBlocked,
      numericLiveAcceptance:permissionBlocked?'Blocked by Windows ETW permission':'Passed for animated Electron fixture'};
    fs.writeFileSync(path.resolve(__dirname,'../reports/focused-fps-validation.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify(result,null,2));
  }catch(error){console.error(error);app.exitCode=1;}
  finally{monitors?.close();first?.destroy();second?.destroy();engine.close();await wait(2200);app.exit(app.exitCode||0);}
});
