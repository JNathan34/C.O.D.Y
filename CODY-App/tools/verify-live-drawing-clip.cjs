'use strict';
// Explicit, local-only probe for an already visible target. It neither moves
// focus nor sends app input. Computer Use supplies/observes those actions.
const {app,screen}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {NativeEngine}=require('../frontend/original-cody/src/native-engine');
const spec=JSON.parse(fs.readFileSync(process.env.CODY_LIVE_DRAWING_SPEC,'utf8'));
if(!spec.prefix||!spec.box||!spec.output||!spec.stop)throw Error('An explicit observed window, box and report paths are required.');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'cody-live-drawing-clip-'));
app.setPath('userData',profile);app.on('window-all-closed',()=>{});
fs.mkdirSync(path.join(profile,'native-account'));
fs.writeFileSync(path.join(profile,'native-account/settings.json'),JSON.stringify({drawing_sounds_enabled:false}));
let engine;
const history=[];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
 try{
  engine=new NativeEngine({runtimeDirectory:process.env.CODY_TEST_RUNTIME});await engine.refresh();
  const display=screen.getPrimaryDisplay(),size=display.bounds,box=spec.box;
  await engine.request('drawing-controls-test-highlight',{windowTitlePrefix:spec.prefix,marks:[{
   x:box.x/size.width,y:box.y/size.height,width:box.width/size.width,height:box.height/size.height,
  }]});
  const probeStarted=Date.now();let previousCount,reported=0,wakeAt=Date.now()+(spec.wakeDelayMs||0),quietReported=false;
  for(const end=Date.now()+(spec.durationMs||150000);Date.now()<end&&!fs.existsSync(spec.stop);){
   const elapsed=Date.now()-probeStarted;
   if(spec.quietForMs&&elapsed>=spec.quietFromMs&&elapsed<spec.quietFromMs+spec.quietForMs){
    if(!quietReported){fs.writeFileSync(spec.output+'.quiet.json',JSON.stringify({started:Date.now(),ends:probeStarted+spec.quietFromMs+spec.quietForMs}));quietReported=true;}
    await wait(50);continue;
   }
   if(spec.syntheticMotionWake&&Date.now()>=wakeAt){await engine.request('drawing-controls-test-screen-change',{reason:'scroll'});wakeAt=Date.now()+100;}
   const state=await engine.request('drawing-controls-state');
   const now=Date.now(),follow=state.follow;
   if(spec.history&&follow?.sampleCount!==previousCount){
    history.push({at:now,count:follow?.sampleCount,age:follow?.lastReadAgeMs,providerMs:follow?.providerReadMs,
     fast:follow?.fastSampling,phases:follow?.readPhases,motionTiming:follow?.motionTiming,
     visible:follow?.marks?.[0]?.visible,y:follow?.marks?.[0]?.y});previousCount=follow?.sampleCount;
   }
   if(now-reported>=100){fs.writeFileSync(spec.output,JSON.stringify({at:new Date().toISOString(),state},null,2));reported=now;}
   await wait(spec.pollMs||100);
  }
 }catch(error){console.error(error);process.exitCode=1;}
 finally{if(spec.history)fs.writeFileSync(spec.output+'.history.json',JSON.stringify(history));await engine?.request('clear').catch(()=>{});engine?.close();await wait(400);app.exit(process.exitCode||0);}
});
