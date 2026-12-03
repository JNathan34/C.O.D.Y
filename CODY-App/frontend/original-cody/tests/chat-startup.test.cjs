'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{EventEmitter}=require('node:events');
const {StateStore}=require('../src/store');
const {beginApplicationConversation}=require('../src/chat-startup');
const {installNativeIpc}=require('../src/native-ipc');
function profile(t){const folder=fs.mkdtempSync(path.join(os.tmpdir(),'cody-chat-startup-'));t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));return folder;}
test('a launch starts blank, preserves history/settings/accounts and does not reset again in the same process',t=>{
  const folder=profile(t),store=new StateStore(folder);
  const previous=store.newChat();store.addMessage(previous.id,'user','Keep this old conversation');
  const history=structuredClone(previous),settings=structuredClone(store.data.settings);
  const account=path.join(folder,'account.dat');fs.writeFileSync(account,'Saved account connection');
  const chat=store.beginSession();assert.notEqual(chat.id,previous.id);assert.deepEqual(chat.messages,[]);
  assert.equal(store.data.activeChatId,chat.id);assert.deepEqual(store.chat(previous.id),history);assert.deepEqual(store.data.settings,settings);
  assert.equal(fs.readFileSync(account,'utf8'),'Saved account connection');
  store.addMessage(chat.id,'user','Current session');
  store.beginSession();assert.equal(store.data.activeChatId,chat.id);assert.equal(store.data.chats.length,2);
  store.select(previous.id);store.beginSession();assert.equal(store.data.activeChatId,previous.id,'manually reopening history stays selected');
});
test('repeated empty launches reuse an empty chat without growing duplicate entries',t=>{
  const folder=profile(t);let id;
  for(let i=0;i<5;i++){
    const store=new StateStore(folder),chat=store.beginSession();
    id??=chat.id;assert.equal(chat.id,id);assert.equal(store.data.chats.length,1);assert.deepEqual(chat.messages,[]);
  }
});
test('launch reuses an unused empty chat but preserves attachment drafts and named empty chats',t=>{
  const store=new StateStore(profile(t)),blank=store.newChat(),draft=store.newChat();
  draft.attachments=[{id:'file',path:'C:\\Drafts\\draft.txt'}];
  const named=store.newChat();named.title='My draft';store.save();
  assert.equal(store.beginSession().id,blank.id);assert.equal(store.data.chats.length,3);
  assert.equal(store.chat(draft.id).attachments.length,1);assert.equal(store.chat(named.id).title,'My draft');
});
test('startup retains conversations beyond the previous 150-chat load cutoff',t=>{
  const folder=profile(t),store=new StateStore(folder);
  store.data.chats=Array.from({length:170},(_,i)=>({id:'chat-'+i,title:'Conversation '+i,messages:[{role:'user',text:'History '+i}]}));
  store.data.activeChatId='chat-0';store.save();
  for(let i=0;i<3;i++){
    const reopened=new StateStore(folder);reopened.beginSession();assert.equal(reopened.data.chats.length,171);
    assert.equal(reopened.chat('chat-169').messages[0].text,'History 169');
  }
});
test('a failed startup save restores the previous active conversation and allows a retry',t=>{
  const store=new StateStore(profile(t)),old=store.newChat();store.addMessage(old.id,'user','Existing history');
  const save=store.save;store.save=()=>{throw Error('Disk unavailable');};
  assert.throws(()=>store.beginSession(),/Disk unavailable/);assert.equal(store.data.activeChatId,old.id);assert.equal(store.data.chats.length,1);
  store.save=save;assert.notEqual(store.beginSession().id,old.id);
});
test('the native startup reset is verified, shared by concurrent callers and retried after failure',async t=>{
  const store=new StateStore(profile(t));let calls=0,finish;
  const startup=beginApplicationConversation(store,{request:async command=>{assert.equal(command,'fresh');calls++;return new Promise(resolve=>finish=resolve);}});
  const first=startup.ensureReady(),second=startup.ensureReady();assert.equal(first,second);await Promise.resolve();assert.equal(calls,1);
  finish({fresh:false});await assert.rejects(first,/fresh conversation/);
  const retry=startup.ensureReady();await Promise.resolve();assert.equal(calls,2);finish({fresh:true});await retry;
  await startup.ensureReady();assert.equal(calls,2);assert.equal(store.data.chats.length,1);
});
function ipcFixture(t){
  const store=new StateStore(profile(t)),old=store.newChat();store.addMessage(old.id,'user','Old conversation');
  const engine=new EventEmitter(),handlers=new Map(),calls=[];let release;
  engine.connected=true;engine.status={state:'Idle'};engine.refresh=async()=>({signedIn:true});
  engine.request=async(command,args)=>{calls.push({command,args});if(command==='fresh')return new Promise(resolve=>release=()=>resolve({fresh:true}));return command==='submit'?{text:'New reply'}:{};};
  const startup=beginApplicationConversation(store,engine),webContents={mainFrame:{}};
  installNativeIpc({ipcMain:{removeHandler(){},handle:(name,fn)=>handlers.set(name,fn)},engine,store,getState:()=>({}),getWindow:()=>({webContents}),sendUI(){},readyConversation:startup.ensureReady,utilities:{match:()=>null,observe(){}}});
  return {store,old,startup,engine,calls,release:()=>release(),invoke:(name,...args)=>handlers.get(name)({sender:webContents,senderFrame:webContents.mainFrame},...args)};
}
test('the first typed request waits for native reset and writes only to the startup chat',async t=>{
  const f=ipcFixture(t),chatId=f.store.data.activeChatId;
  const request=f.invoke('send-message',{chatId,text:'First typed message'});
  await new Promise(setImmediate);assert.deepEqual(f.calls.map(call=>call.command),['fresh']);
  f.release();assert.equal((await request).started,true);await new Promise(setImmediate);
  assert.deepEqual(f.calls.map(call=>call.command),['fresh','submit']);assert.equal(f.store.chat(f.old.id).messages.length,1);
  assert.deepEqual(f.store.chat(chatId).messages.map(message=>message.text),['First typed message','New reply']);
  f.startup.ensureReady();assert.equal(f.calls.filter(call=>call.command==='fresh').length,1);
});
test('the first voice request waits for native reset and routes transcription to the startup chat',async t=>{
  const f=ipcFixture(t),chatId=f.store.data.activeChatId;
  const request=f.invoke('native-begin');await new Promise(setImmediate);assert.deepEqual(f.calls.map(call=>call.command),['fresh']);
  f.release();await request;assert.deepEqual(f.calls.map(call=>call.command),['fresh','begin']);
  const turn=f.calls.at(-1).args.turn;f.engine.emit('transcript',{turn,text:'First voice message'});f.engine.emit('response',{turn,text:'Voice reply'});
  await f.invoke('native-end');assert.equal(f.store.chat(f.old.id).messages.length,1);
  assert.deepEqual(f.store.chat(chatId).messages.map(message=>message.text),['First voice message','Voice reply']);
});
