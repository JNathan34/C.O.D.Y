'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events'),fs=require('node:fs'),path=require('node:path');
const {installNativeIpc}=require('../src/native-ipc');
const {parseSettingsCommand}=require('../src/settings-commands');
test('the local memory page, preload APIs and storage modules are removed',()=>{
  const root=path.join(__dirname,'../src');
  const html=fs.readFileSync(path.join(root,'island/renderer/index.html'),'utf8');
  const preload=fs.readFileSync(path.join(root,'island/preload.js'),'utf8');
  assert.doesNotMatch(html,/data-(?:tab|content)="memory"|memory-settings\.js|memory-save-form/);
  assert.doesNotMatch(preload,/localMemory:|\bmemory:|memory-mode|memory-local-/);
  assert.equal(fs.existsSync(path.join(root,'memory/service.js')),false);
  assert.equal(parseSettingsCommand('open memory'),null);
});
function fixture(){
  const handlers=new Map(),engine=new EventEmitter(),calls=[],messages=[{id:'old',role:'user',text:'Existing chat history'}];
  const webContents={mainFrame:{}};
  engine.connected=true;engine.status={state:'Idle'};
  engine.refresh=async()=>({signedIn:true,state:'Idle'});
  engine.request=async(command,args)=>{calls.push({command,args});return command==='submit'?{text:'Normal reply'}:{};};
  const store={data:{settings:{voiceAutoSpeak:false},activeChatId:'one'},chat:()=>({messages}),save(){},publicState:()=>({messages}),
    addMessage:(_chat,role,text)=>{const message={id:String(messages.length),role,text};messages.push(message);return message;},
    updateMessage:(_chat,id,text)=>{messages.find(message=>message.id===id).text=text;}};
  installNativeIpc({ipcMain:{removeHandler(){},handle:(name,fn)=>handlers.set(name,fn)},engine,store,getWindow:()=>({webContents}),getState:()=>({}),sendUI(){},utilities:{match:()=>null,observe(){}},
    // Stale callers/configuration cannot re-enable the removed feature or gate AI.
    localMemoryOnly:()=>assert.fail('Removed memory mode must never be queried'),
    saveLocalMemory:()=>assert.fail('Removed memory storage must never be written')});
  return {handlers,engine,calls,messages,invoke:(name,...args)=>handlers.get(name)({sender:webContents,senderFrame:webContents.mainFrame},...args)};
}
test('normal chat continues without memory-mode gates and preserves existing history',async()=>{
  const f=fixture();
  for(const name of ['memory-mode-state','memory-mode-configure','memory-local-save','memory-status'])assert.equal(f.handlers.has(name),false,name);
  const result=await f.invoke('send-message',{chatId:'one',text:'Hello Cody'});
  assert.equal(result.started,true);await new Promise(setImmediate);
  assert.equal(f.calls.find(call=>call.command==='submit').args.text,'Hello Cody');
  assert.equal(f.messages[0].text,'Existing chat history');
  assert.equal(f.messages.at(-1).text,'Normal reply');
});
test('voice classification and transcription do not pass through the removed local memory router',async()=>{
  const f=fixture();await f.invoke('native-begin');
  const begin=f.calls.find(call=>call.command==='begin').args;
  assert.equal(begin.utilityOnly,undefined);
  f.engine.emit('transcript',{turn:begin.turn,text:'Hello Cody'});
  f.engine.emit('classify-utility',{turn:begin.turn,text:'Hello Cody'});
  assert.equal(f.calls.find(call=>call.command==='utility-route').args.handled,false);
  assert.equal(f.messages.at(-1).text,'Hello Cody');
  await f.invoke('native-end');
});
