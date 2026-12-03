'use strict';
// Real desktop capture, native ink and PNG decode. Uses an isolated engine/profile
// and a disposable local document; never opens or edits the user's documents.
const {app,BrowserWindow,desktopCapturer,screen,nativeImage,ipcMain}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {NativeEngine}=require('../frontend/original-cody/src/native-engine');
const {ScreenCapture}=require('../frontend/original-cody/src/screen-capture');
const {composeScreenshot}=require('../frontend/original-cody/src/screen-recorder/screenshot');
const profile=path.resolve(__dirname,'../reports/annotated-screenshot-profile-'+process.pid);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
const engine=new NativeEngine(),wait=ms=>new Promise(r=>setTimeout(r,ms));let fixture,ink=false;
app.whenReady().then(async()=>{
 let code=0;const checks=[];
 const check=(name,condition)=>{assert.ok(condition,name);checks.push(name);};
 try{
  const display=screen.getPrimaryDisplay(),b=display.bounds;
  fixture=new BrowserWindow({...b,frame:false,show:false,backgroundColor:'#246040',webPreferences:{sandbox:true}});
  await fixture.loadURL('data:text/html,'+encodeURIComponent('<!doctype html><title>Annotated capture fixture</title><body style="margin:0;background:#246040;color:white;font:28px Arial"><div style="padding:30px">Readable original document context — save a separate PNG</div><div style="position:absolute;left:45%;top:45%;padding:30px;border:4px solid white">ORIGINAL DOCUMENT</div></body>'));
  await engine.refresh();fixture.show();await wait(150);fixture.show();fixture.focus();await wait(700);console.log('Fixture visible/focused',fixture.isVisible(),fixture.isFocused(),fixture.getNativeWindowHandle().readBigUInt64LE().toString());
  const capture=new ScreenCapture({BrowserWindow,ipcMain,desktopCapturer,screen,nativeImage,pictures:profile,captureContext:()=>engine.request('screenshot-context')});
  const context=await engine.request('screenshot-context');console.log('Fixture context',JSON.stringify(context));check('native context resolves the foreground document',context.window?.handle===fixture.getNativeWindowHandle().readBigUInt64LE().toString());
  const baseline=await capture.screenshot({annotated:true,area:'window'});
  await engine.request('drawing-controls-test-highlight',{window:context.window.handle,x:.22,y:.22,width:.22,height:.22});ink=true;
  for(let i=0;i<100;i++){const state=await engine.request('drawing-controls-state');if(state.showing&&state.renderedUnits>0)break;await wait(100);}
  await wait(600);
  const result=await capture.screenshot({annotated:true,area:'window'}),image=nativeImage.createFromPath(result.path),before=nativeImage.createFromPath(baseline.path);
  check('saved PNG reopens at native document resolution',!image.isEmpty()&&image.getSize().width===before.getSize().width&&image.getSize().height===before.getSize().height);
  const pixels=image.toBitmap(),old=before.toBitmap();let changed=0,contextPixels=0;
  for(let i=0;i<pixels.length;i+=4){if(Math.abs(pixels[i]-old[i])+Math.abs(pixels[i+1]-old[i+1])+Math.abs(pixels[i+2]-old[i+2])>50)changed++;if(Math.abs(pixels[i]-64)<5&&Math.abs(pixels[i+1]-96)<5&&Math.abs(pixels[i+2]-36)<5)contextPixels++;}
  check('native ink is composited into the saved pixels',changed>250);
  check('the original document remains visible behind the ink',contextPixels>pixels.length/8);
  const stillActive=await engine.request('drawing-controls-state');check('saving leaves native drawings active',stillActive.showing&&stillActive.renderedUnits>0);
  // The same canvas compositor used for spanning windows also preserves alpha in
  // gaps between monitors. Verify real decoded pixels, including transparent gaps.
  const tile=nativeImage.createFromBitmap(Buffer.from([0,0,255,255,0,255,0,255]),{width:2,height:1}).toPNG();
  const joined=await composeScreenshot({BrowserWindow,width:6,height:2,frames:[{png:tile,destination:{x:0,y:0,width:2,height:1}},{png:tile,destination:{x:4,y:1,width:2,height:1}}]});
  const bitmap=nativeImage.createFromBuffer(joined).toBitmap();check('multi-monitor composition preserves placement and transparent gaps',bitmap[2]===255&&bitmap[3]===255&&bitmap[3*4+3]===0&&bitmap[(1*6+5)*4+1]===255);
  const savedBytes=fs.readFileSync(result.path);await engine.request('model-zoom-demo-clear');ink=false;
  check('clearing overlays cannot change the independent saved PNG',fs.readFileSync(result.path).equals(savedBytes));
  fs.writeFileSync(path.resolve(__dirname,'../reports/annotated-screenshot-live.json'),JSON.stringify({passed:true,checks,path:result.path,changedPixels:changed,contextPixels},null,2));
  console.log('PASS: '+checks.join('; '));
 }catch(error){console.error(error);code=1;fs.writeFileSync(path.resolve(__dirname,'../reports/annotated-screenshot-live.json'),JSON.stringify({passed:false,checks,error:error.stack},null,2));}
 finally{if(ink)await engine.request('model-zoom-demo-clear').catch(()=>{});fixture?.destroy();engine.close();await wait(600);app.exit(code);}
});
