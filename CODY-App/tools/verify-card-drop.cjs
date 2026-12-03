'use strict';
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {NativeEngine}=require('../frontend/original-cody/src/native-engine');
const profile=path.resolve(__dirname,'../reports/card-drop-profile-'+process.pid);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
const engine=new NativeEngine(),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let fixture=false;
app.whenReady().then(async()=>{
  let code=0;
  try{
    await engine.refresh();await engine.request('drawing-controls-test-card');fixture=true;
    let state;
    for(let i=0;i<100;i++){state=await engine.request('drawing-controls-state');if(state.shown>0&&state.renderedUnits>0)break;await wait(100);}
    assert.ok(state.shown>0,'native drawing card is visible');
    await engine.request('drawing-controls-test-finish');await wait(1800);
    let previous=await engine.request('drawing-controls-test-drop');
    assert.ok(previous.origins.length>0,'real composition nodes are measured');
    for(const [dx,dy]of [[90,65],[-35,25]]){
      const dropped=await engine.request('drawing-controls-test-drop',{dx,dy});
      const before=new Map(previous.origins.map(node=>[node.unit,node]));
      let checked=0;
      for(const node of dropped.origins){const old=before.get(node.unit);if(!old)continue;checked++;assert.ok(Math.abs(node.x-old.x-dx)<.5&&Math.abs(node.y-old.y-dy)<.5,'drop applies the move once: '+JSON.stringify({old,node,dx,dy}));}
      assert.ok(checked>0,'same rendered nodes survive the drop');
      await wait(450);
      const settled=await engine.request('drawing-controls-test-drop');
      assert.deepEqual(settled,dropped,'refresh does not reset the saved drop');
      previous=dropped;
    }
    console.log('PASS: native drawing-card drops move once and stay put across refreshes and repeated drags');
  }catch(error){console.error(error);code=1;}
  finally{if(fixture)await engine.request('model-zoom-demo-clear').catch(()=>{});engine.close();await wait(600);app.exit(code);}
});
