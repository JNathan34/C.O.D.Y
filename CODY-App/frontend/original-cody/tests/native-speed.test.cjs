'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');
const {installNativeIpc}=require('../src/native-ipc');
function setup(){
  const handlers=new Map(),calls=[],runs=[];const engine=new EventEmitter();engine.connected=true;engine.status={state:'Idle'};engine.refresh=async()=>({signedIn:true});engine.request=async(command,args)=>{calls.push({command,args});if(command==='speak')return new Promise(()=>{});if(command==='end')return {utilityText:'turn the volume up'};return {};};
  const settings={voiceAutoSpeak:true};const messages=[];const store={data:{settings,activeChatId:'chat'},chat:()=>({messages}),addMessage:(_id,role,text)=>{const m={id:String(messages.length),role,text};messages.push(m);return m;},updateMessage:(_id,id,text)=>{messages.find(message=>message.id===id).text=text;},save:()=>{},publicState:()=>({settings})};
  const utilities={match:text=>text==='turn the volume up'?{action:'audio.adjust'}:null,run:async text=>{runs.push(text);return {reply:'Volume is 51%.',confirmation:"Volume up."};},cancel(){},observe:async()=>{}};
  const webContents={mainFrame:{}};installNativeIpc({ipcMain:{removeHandler(){},handle:(n,fn)=>handlers.set(n,fn)},engine,store,sendUI:()=>{},getState:()=>({}),getWindow:()=>({webContents}),utilities});
  const invoke=(name,...args)=>handlers.get(name)({sender:webContents,senderFrame:webContents.mainFrame},...args);
  return {engine,calls,runs,invoke,messages};
}
test('utility result unlocks the interface while speech is still pending',async()=>{const s=setup();await s.invoke('send-message',{chatId:'chat',text:'turn the volume up'});await new Promise(r=>setImmediate(r));assert.equal(s.invoke('state').busy,false);assert.ok(s.calls.some(c=>c.command==='speak'&&c.args.text==="Volume up."));assert.equal(s.calls.some(c=>c.command==='submit'),false);});
test('recognised voice utility runs locally once and avoids an AI submission',async()=>{const s=setup();await s.invoke('native-begin');const turn=s.calls.find(c=>c.command==='begin').args.turn;s.engine.emit('classify-utility',{turn,text:'turn the volume up'});await new Promise(r=>setImmediate(r));assert.equal(s.calls.find(c=>c.command==='utility-route').args.handled,true);await s.invoke('native-end');assert.deepEqual(s.runs,['turn the volume up']);assert.equal(s.calls.some(c=>c.command==='submit'),false);assert.equal(s.invoke('state').busy,false);});
test('compound or unfamiliar spoken requests remain with the native AI',async()=>{const s=setup();await s.invoke('native-begin');const turn=s.calls.find(c=>c.command==='begin').args.turn;s.engine.emit('classify-utility',{turn,text:'turn the volume up and explain how speakers work'});await new Promise(r=>setImmediate(r));assert.equal(s.calls.find(c=>c.command==='utility-route').args.handled,false);});

test('voice capture leaves active computer control running for Escape',async()=>{
 const s=setup();await s.invoke('native-begin');
 s.engine.request=async(command,args)=>{s.calls.push({command,args});if(command==='drive-state')return{active:true};return{};};
 await assert.rejects(s.invoke('native-begin'),/Press Esc to stop computer use first/);
 assert.equal(s.calls.some(c=>c.command==='drive-stop'),false);
 assert.equal(s.calls.filter(c=>c.command==='begin').length,1);
 assert.equal(s.invoke('state').busy,true);
});

test('a stale native failure cannot finish the current conversation turn',async()=>{
  const s=setup();
  let resolveReply;
  s.engine.request=async(command,args)=>{
    s.calls.push({command,args});
    if(command==='submit')return new Promise(resolve=>{resolveReply=resolve;});
    return {};
  };
  await s.invoke('send-message',{chatId:'chat',text:'A new question'});
  s.engine.emit('failure',{turn:'previous-turn',Message:'Previous request failed'});
  assert.equal(s.invoke('state').busy,true);
  resolveReply({text:'New answer'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.invoke('state').busy,false);
  assert.equal(s.messages.at(-1).text,'New answer');
});

test('a sent follow-up stops a streaming reply before starting its replacement',async()=>{
  const s=setup(),requests=[];
  let confirmStop;
  s.engine.request=async(command,args)=>{
    s.calls.push({command,args});
    if(command==='cancel')return new Promise(resolve=>{confirmStop=resolve;});
    if(command==='submit')return new Promise(resolve=>requests.push({turn:args.turn,resolve}));
    return {};
  };
  await s.invoke('send-message',{chatId:'chat',text:'First question'});
  const old=requests[0];
  s.engine.status.state='Responding';
  s.engine.emit('response',{turn:old.turn,text:'Partial answer'});
  const submit=s.invoke('send-message',{chatId:'chat',text:'New question',interrupt:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,1);
  assert.equal(s.calls.filter(call=>call.command==='cancel').length,1);
  const duplicate=await s.invoke('send-message',{chatId:'chat',text:'Duplicate',interrupt:true});
  assert.match(duplicate.error,/already being sent/);
  s.engine.emit('response',{turn:old.turn,text:'Late part of old answer'});
  confirmStop({cancelled:true});
  assert.equal((await submit).started,true);
  assert.equal(requests.length,2);
  const next=requests[1];
  s.engine.emit('response',{turn:old.turn,text:'A stale answer'});
  s.engine.emit('failure',{turn:old.turn,Message:'Cancelled old request'});
  old.resolve({text:'Old final answer'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.invoke('state').busy,true);
  next.resolve({text:'New answer'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(s.messages.map(message=>message.text),['First question','Partial answer','New question','New answer']);
  assert.equal(s.invoke('state').busy,false);
});

test('an invalid follow-up leaves the current reply running',async()=>{
  const s=setup();
  s.engine.request=async(command,args)=>{
    s.calls.push({command,args});
    if(command==='submit')return new Promise(()=>{});
    return {};
  };
  await s.invoke('send-message',{chatId:'chat',text:'First question'});
  const result=await s.invoke('send-message',{chatId:'chat',text:'   ',interrupt:true});
  assert.match(result.error,/Enter a message/);
  assert.equal(s.invoke('state').busy,true);
  assert.equal(s.calls.some(call=>call.command==='cancel'),false);
});

test('new messages also stop spoken confirmations after their text has finished',async()=>{
  const s=setup();
  await s.invoke('send-message',{chatId:'chat',text:'turn the volume up'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.invoke('state').busy,false);
  await s.invoke('send-message',{chatId:'chat',text:'New question',interrupt:true});
  assert.deepEqual(s.calls.map(call=>call.command),['speak','cancel','submit']);
});

test('double release shares one finalization and cancellation drops the late transcript',async()=>{
  const s=setup();
  let resolveEnd,resolveCancel;
  s.engine.request=async(command,args)=>{
    s.calls.push({command,args});
    if(command==='begin')return {listening:true};
    if(command==='end')return new Promise(resolve=>{resolveEnd=resolve;});
    if(command==='cancel')return new Promise(resolve=>{resolveCancel=resolve;});
    return {};
  };
  await s.invoke('native-begin');
  const first=s.invoke('native-end'),second=s.invoke('native-end');
  assert.equal(s.calls.filter(call=>call.command==='end').length,1);
  const cancel=s.invoke('voice-cancel'),again=s.invoke('stop-turn');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.calls.filter(call=>call.command==='cancel').length,1);
  resolveEnd({utilityText:'turn the volume up'});
  assert.deepEqual(await first,{cancelled:true});
  assert.deepEqual(await second,{cancelled:true});
  resolveCancel({cancelled:true});
  await Promise.all([cancel,again]);
  assert.deepEqual(s.runs,[]);
  assert.equal(s.invoke('state').busy,false);
  assert.deepEqual(await s.invoke('native-begin'),{listening:true});
});

test('a refused microphone start releases the turn',async()=>{
  const s=setup();
  s.engine.request=async command=>command==='begin'?{listening:false}:{};
  assert.deepEqual(await s.invoke('native-begin'),{listening:false});
  assert.equal(s.invoke('state').busy,false);
});
