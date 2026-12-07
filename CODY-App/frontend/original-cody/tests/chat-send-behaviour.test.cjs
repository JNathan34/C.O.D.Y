'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const renderer=file=>fs.readFileSync(path.join(__dirname,'../src/island/renderer',file),'utf8');

test('only an accepted message applies the chat preference, including quick messages',async()=>{
 const source=renderer('assistant.js');
 for(const result of [{started:true},{error:'Offline'},{blocked:true},{cancelled:true},undefined]){
  for(const quick of [false,true]){
   let applied=0;
   const input={value:'Hello'},context=vm.createContext({app:{busy:false,mode:'heyclicky',data:{activeChatId:'chat'}},
    $:()=>input,window:{},voice:null,api:{sendMessage:async()=>result},note(){},
    island:{messageSent:()=>applied++,updateInput(){}}});
   vm.runInContext(source.slice(source.indexOf('  let sendingMessage=false;'),source.indexOf('  island.onQuickMessage=')),context);
   await context.send(quick?{quickMessage:'Hello'}:{});
   assert.equal(applied,result?.started?1:0);
   if(result?.error||result?.blocked)assert.equal(input.value,'Hello');
  }
 }
});

test('sending only minimises an open chat when selected, leaving other panels alone',()=>{
 const source=renderer('ui.js');
 for(const preference of ['stay-open','minimise'])for(const view of ['chat','settings','tasks'])for(const open of [true,false]){
  const calls=[],context=vm.createContext({settings:{chatAfterSend:preference},panelOpen:open,activeView:view,togglePanel:value=>calls.push(value)});
  vm.runInContext(source.slice(source.indexOf('  function messageSent('),source.indexOf('  async function sendPrompt(')),context);
  context.messageSent();assert.deepEqual(calls,preference==='minimise'&&view==='chat'&&open?[false]:[]);
 }
});
