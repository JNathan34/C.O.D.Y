'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {focusIslandWindow}=require('../src/island/focus-window');
const read=file=>fs.readFileSync(path.join(__dirname,'../src/island',file),'utf8');
test('explicit opening enables interaction and focuses both the native window and its contents',()=>{
  const calls=[];
  const window={isDestroyed:()=>false,setIgnoreMouseEvents:value=>calls.push(['ignore',value]),show:()=>calls.push('show'),focus:()=>calls.push('window'),webContents:{focus:()=>calls.push('contents')}};
  assert.equal(focusIslandWindow(window),true);
  assert.deepEqual(calls,[['ignore',false],'show','window','contents']);
  assert.equal(focusIslandWindow(null),false);assert.equal(focusIslandWindow({isDestroyed:()=>true}),false);
});
test('the composer receives focus synchronously when opening, without an animation timer',()=>{
  const source=read('renderer/ui.js');let focus=0;
  const log={scrollHeight:400,scrollTop:80,clientHeight:100};
  const element={setAttribute(){}};
  const context=vm.createContext({conversation:log,atLatestMessage:()=>log.scrollHeight-log.scrollTop-log.clientHeight<72,panelOpen:false,chatExpanded:false,activeView:'chat',input:{disabled:false,focus:()=>focus++},body:{classList:{toggle(){}}},island:element,panel:element,api:null,wakeUp(){},setActiveView:view=>context.activeView=view,document:{getElementById:id=>id==='conversation'?log:null,dispatchEvent(){}},CustomEvent:class{},setTimeout(){throw Error('Opening must not delay keyboard focus');},stopMicTest(){},speechSynthesis:{cancel(){}}});
  vm.runInContext(source.slice(source.indexOf('  function focusChatInput('),source.indexOf('  function togglePanel(')),context);
  context.setPanelOpen(true,false);assert.equal(focus,1);assert.equal(log.scrollTop,80,'reopening preserves the position of someone reading older messages');
  context.setPanelOpen(false,false);assert.equal(focus,1);
  context.activeView='settings';context.panelOpen=true;context.focusChatInput();assert.equal(focus,1);
  context.activeView='chat';context.input.disabled=true;context.focusChatInput();assert.equal(focus,1);
  context.input.disabled=false;context.document.getElementById=()=>({hidden:false});context.focusChatInput();assert.equal(focus,1);
});
test('passive visibility recovery keeps the keyboard in the external application',()=>{
  const source=read('main.js'),calls=[];
  const context=vm.createContext({isQuitting:false,captureUIBusy:()=>false,shouldShow:()=>true,positionWindow:()=>calls.push('position'),updateVisibility:()=>calls.push('visibility'),islandWindow:{isDestroyed:()=>false,isAlwaysOnTop:()=>true,moveTop:()=>calls.push('stack'),focus(){throw Error('Passive recovery stole focus');}}});
  vm.runInContext(source.slice(source.indexOf('function recoverVisibility('),source.indexOf('function scheduleHide(')),context);
  context.recoverVisibility();assert.deepEqual(calls,['stack','position','visibility']);
});
