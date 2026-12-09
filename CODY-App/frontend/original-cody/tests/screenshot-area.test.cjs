'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {captureParts}=require('../src/screenshot-area');
const {captureCommand,screenshotOptions,ScreenCapture}=require('../src/screen-capture');
const {captureFrame}=require('../src/screen-recorder/screenshot');
const displays=[{id:1,bounds:{x:-1000,y:0,width:1000,height:800},size:{width:1000,height:800},scaleFactor:1},{id:2,bounds:{x:0,y:0,width:1000,height:800},size:{width:1000,height:800},scaleFactor:1.5}];
const mapped=displays.map((display,i)=>({display,bounds:i?{x:0,y:0,width:1500,height:1200}:display.bounds}));
test('annotated save language selects a screen, document or region without swallowing compound requests',()=>{
 for(const [text,area]of [['Cody, save this annotated screen','screen'],['save this annotated window','window'],["take a screenshot of what you've drawn on this document",'window'],['save that drawing in a selected area','region'],['save this annotated region as a PNG','region'],['save that drawing on the full screen','screen']]){assert.equal(captureCommand(text),'annotated-screenshot',text);assert.equal(screenshotOptions(text).area,area);}
 for(const text of ['save that drawing and email it','delete that drawing','why did you save the drawing?','take a screenshot of my drawing and clear it'])assert.equal(captureCommand(text),null,text);
});
test('mixed DPI and negative monitor origins crop a spanning window in physical pixels',()=>{
 const plan=captureParts({x:-100,y:200,width:400,height:500},mapped);
 assert.deepEqual(plan.output,{x:-100,y:200,width:400,height:500});
 assert.deepEqual(plan.parts.map(p=>p.destination),[{x:0,y:0,width:100,height:500},{x:100,y:0,width:300,height:500}]);
 assert.deepEqual(plan.parts[0].crop,{x:.9,y:.25,width:.1,height:.625});
 assert.equal(plan.parts[1].crop.width,.2);assert.equal(plan.parts[1].crop.height,500/1200);
 assert.deepEqual(captureParts({x:-1100,y:0,width:200,height:100},mapped).output,{x:-1000,y:0,width:100,height:100});
 assert.throws(()=>captureParts({x:6000,y:0,width:10,height:10},mapped),/connected monitor/);
});
async function fixture(t,extra={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'cody-area-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const calls=[],window={x:-100,y:200,width:400,height:500,handle:'123',processId:45};
 const capture=new ScreenCapture({ipcMain:{handle(){},on(){}},pictures:root,screen:{getAllDisplays:()=>displays,dipToScreenRect:(_w,r)=>mapped.find(p=>p.display.bounds===r).bounds},captureContext:async()=>({window}),captureImage:async o=>{calls.push(o);return Buffer.from('png');},composeImage:async o=>{calls.push(o);return Buffer.from('joined-png');},nativeImage:{createFromBuffer:()=>({isEmpty:()=>false})},...extra});
 capture.source=async id=>({source:{id:'screen:'+id},display:displays.find(d=>d.id===id)||displays[0]});return {capture,calls,root,window};
}
test('window saves join only intersecting crops, report the destination and leave drawings active',async t=>{
 let active=true;const f=await fixture(t,{annotations:{serial:Promise.resolve(),overlay:{withoutAnnotations:async(fn,o)=>{assert.equal(o.includeAnnotations,true);assert.equal(active,true);return fn();}}}});
 const result=await f.capture.execute('annotated-screenshot',{area:'window'});
 assert.equal(f.calls.length,3);assert.equal(f.calls[0].crop.x,.9);assert.equal(f.calls[1].width,1500);assert.equal(f.calls[2].width,400);assert.match(result.reply,new RegExp(result.path.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));assert.equal(active,true);assert.equal((await fs.readFile(result.path)).toString(),'joined-png');
});
test('a blocked monitor in a spanning crop prevents every pixel capture',async t=>{
 const f=await fixture(t,{monitorAccess:{refresh:async()=>({}),requireDisplay:id=>{if(id===2)throw Error('blocked monitor');}}});
 await assert.rejects(f.capture.screenshot({annotated:true,area:'window'}),/blocked/);assert.equal(f.calls.length,0);
});
test('region selection is converted using the chosen monitor physical bounds',async t=>{
 const f=await fixture(t,{pickRegion:async()=>({displayId:2,rect:{x:.1,y:.2,width:.5,height:.25}})});
 await f.capture.screenshot({annotated:true,area:'region'});assert.equal(f.calls.length,1);assert.deepEqual(f.calls[0].crop,{x:.1,y:.2,width:.5,height:.25});
});
test('region cancellation produces no capture or file',async t=>{
 const f=await fixture(t,{pickRegion:async()=>null});assert.equal((await f.capture.screenshot({annotated:true,area:'region'})).cancelled,true);assert.equal(f.calls.length,0);assert.deepEqual(await fs.readdir(f.root),[]);
});
test('save chooser cancellation and existing destination never overwrite an image',async t=>{
 let chosen;const f=await fixture(t,{dialog:{showSaveDialog:async()=>chosen}});
 chosen={canceled:true};assert.equal((await f.capture.screenshot({annotated:true,area:'window'})).cancelled,true);assert.deepEqual(await fs.readdir(f.root),[]);
 chosen={filePath:path.join(f.root,'Keep.png')};await fs.writeFile(chosen.filePath,'original');await assert.rejects(f.capture.screenshot({annotated:true,area:'window'}),/EEXIST/);assert.equal(await fs.readFile(chosen.filePath,'utf8'),'original');
 chosen={filePath:path.join(f.root,'Chosen name')};const result=await f.capture.screenshot({annotated:true,area:'window'});assert.equal(result.path,chosen.filePath+'.png');
});
test('moving the document during capture fails and always restores the Island',async t=>{
 let reads=0,hidden=false,restored=false;const f=await fixture(t,{getWindow:()=>({isDestroyed:()=>false,isVisible:()=>true,hide(){hidden=true;},showInactive(){restored=true;}}),captureContext:async()=>({window:{x:++reads,y:0,width:100,height:100}})});
 await assert.rejects(f.capture.screenshot({annotated:true,area:'window'}),/window changed/);assert.equal(hidden,true);assert.equal(restored,true);assert.equal(f.calls.length,0);
});
test('renderer crops the decoded frame at its measured size before PNG encoding',async()=>{
 let drawn,canvas,stopped=false;const video={videoWidth:3000,videoHeight:1800,play:async()=>{},pause(){},requestVideoFrameCallback:fn=>queueMicrotask(fn)};
 const context=vm.createContext({queueMicrotask,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){stopped=true;}}]})}},document:{createElement:kind=>kind==='video'?video:(canvas={getContext:()=>({drawImage:(...args)=>drawn=args}),toBlob:fn=>fn({arrayBuffer:async()=>new ArrayBuffer(1)})})}});
 await vm.runInContext('('+captureFrame.toString()+')("screen:2",3000,1800,{x:.1,y:.2,width:.5,height:.25})',context);
 assert.deepEqual(drawn.slice(1),[300,360,1500,450,0,0,1500,450]);assert.equal(canvas.width,1500);assert.equal(canvas.height,450);assert.equal(stopped,true);
});
