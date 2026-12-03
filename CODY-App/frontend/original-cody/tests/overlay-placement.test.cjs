'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {SceneWindow}=require('../src/visuals/window');
const {SceneManager}=require('../src/visuals/manager');
test('routine 3D refreshes preserve manual window placement but explicit moves still apply',async()=>{
  const adapter=new SceneWindow({ipcMain:new EventEmitter()}),writes=[];
  const original={displayId:'1',x:400,y:100,width:440,height:380};
  let bounds={...original};delete bounds.displayId;
  const window={isDestroyed:()=>false,setBounds:value=>{bounds={...value};writes.push({...value});},showInactive(){},moveTop(){},webContents:{send:(_channel,state)=>{
    const pending=adapter.pending.get(state.revision);clearTimeout(pending.timer);adapter.pending.delete(state.revision);pending.resolve({rendered:true,meshes:1});
  }}};
  adapter.create=async()=>window;
  const scene={viewport:original,viewportRevision:0,models:[{id:'box'}]};
  await adapter.render(scene);bounds={x:820,y:340,width:500,height:420};
  await adapter.render({...scene,speechPhase:'playing'});
  assert.deepEqual(bounds,{x:820,y:340,width:500,height:420});assert.equal(writes.length,1);
  await adapter.render({...scene,viewportRevision:1});assert.equal(writes.length,2);assert.equal(bounds.x,400);
});
test('manual viewport changes survive model edits and speech updates without becoming forced moves',async()=>{
  const adapter=new EventEmitter();adapter.render=async()=>({rendered:true,meshes:1});adapter.reset=()=>{};adapter.close=()=>{};
  const display={id:1,bounds:{x:0,y:0,width:1600,height:900},workArea:{x:0,y:0,width:1600,height:900},scaleFactor:1};
  const manager=new SceneManager({adapter,screen:{getAllDisplays:()=>[display],getPrimaryDisplay:()=>display,getDisplayMatching:()=>display}});
  await manager.execute('model.createPrimitive',{id:'box',primitive:'box'});
  const revision=manager.snapshot().viewportRevision;
  const dropped={x:670,y:210,width:440,height:380};adapter.emit('changed',{type:'viewport',bounds:dropped});
  await manager.execute('model.setMaterial',{id:'box',color:'#FF0000'});
  manager.speech('playing');await manager.serial;
  assert.equal(manager.snapshot().viewportRevision,revision);assert.equal(manager.viewport.x,670);
  await manager.execute('scene.move',{x:100,y:100});assert.equal(manager.snapshot().viewportRevision,revision+1);assert.equal(manager.viewport.x,100);
  manager.close();
});
