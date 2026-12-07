'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {app,screen}=require('electron');
module.exports=async({win,island,capture,store})=>{
 const results=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),evaluate=code=>win.webContents.executeJavaScript(code);
 const previous=island.preferences(),speak=store.data.settings.voiceAutoSpeak;
 const check=(name,passed,detail)=>{results.push({name,passed,detail});assert.ok(passed,name);};
 async function until(fn){const end=Date.now()+30000;while(Date.now()<end){if(await fn())return;await wait(100);}throw Error('Chat verification timed out');}
 async function select(value){
  await evaluate(`(()=>{window.CODYIsland.setActiveView('settings');document.querySelector('[data-tab="general"]').click();const choice=document.querySelector('[data-pref="chatAfterSend"]');choice.value=${JSON.stringify(value)};choice.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(()=>island.preferences().chatAfterSend===value);
 }
 async function send(){
  await evaluate(`window.CODYIsland.setActiveView('chat');window.CODYIsland.togglePanel(true);document.getElementById('quick-input').value='what time is it';window.CODYIsland.updateInput();document.getElementById('panel-send').click();`);
  await until(()=>evaluate(`document.getElementById('quick-input').value===''&&!window.CODYIsland.backendBusy`));
  await wait(500);
 }
 try{
  await until(()=>evaluate('Boolean(window.CODYIsland?.integrationReady)'));
  store.data.settings.voiceAutoSpeak=false;
  island.show();
  await evaluate(`window.CODYIsland.togglePanel(true);if(document.getElementById('chat-pin').getAttribute('aria-pressed')!=='true')document.getElementById('chat-pin').click();void 0`);
  await wait(500);
  const rect=await evaluate(`(()=>{const r=document.getElementById('island').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+160};})()`),bounds=win.getBounds();
  const point={x:Math.round(bounds.x+rect.x),y:Math.round(bounds.y+rect.y)},display=screen.getDisplayNearestPoint(point);
  const pixel=async()=>{
   await wait(350);
   const image=(await capture.frameSource(display.id)).thumbnail,size=image.getSize(),bytes=image.toBitmap();
   const x=Math.floor((point.x-display.bounds.x)*size.width/display.bounds.width),y=Math.floor((point.y-display.bounds.y)*size.height/display.bounds.height),offset=(y*size.width+x)*4;
   return [bytes[offset+2],bytes[offset+1],bytes[offset]];
  };
  island.hide();const baseline=await pixel();island.show();
  win.setContentProtection(false);const covered=await pixel();
  win.setContentProtection(true);const through=await pixel();
  const matches=rgb=>rgb.every((channel,index)=>Math.abs(channel-baseline[index])<5);
  check('capture sees the same desktop pixels as hidden chat while chat stays visible',!matches(covered)&&matches(through)&&win.isVisible(),{baseline,covered,through});
  await select('stay-open');await send();
  check('Keep chat open leaves the sent conversation visible',await evaluate(`document.body.classList.contains('panel-open')`));
  await select('minimise');
  const saved=JSON.parse(await fs.readFile(path.join(app.getPath('userData'),'island-settings.json'),'utf8'));
  check('after-send choice is persisted',saved.chatAfterSend==='minimise');
  await wait(600);
  await evaluate(`document.querySelector('[data-pref="chatAfterSend"]').scrollIntoView({block:'center'});`);
  await wait(100);
  win.webContents.invalidate();
  await fs.writeFile(path.resolve(__dirname,'../reports/chat-after-send-settings.png'),(await win.webContents.capturePage()).toPNG());
  await send();
  check('Minimise chat collapses after sending',!await evaluate(`document.body.classList.contains('panel-open')`));
  await evaluate(`window.CODYIsland.togglePanel(true)`);
  check('minimised conversation can be reopened',await evaluate(`document.body.classList.contains('panel-open')&&document.querySelectorAll('#chat-messages .message').length>0`));
 }catch(error){results.push({name:'verification error',passed:false,error:error.stack});}
 finally{
  win.setContentProtection(true);store.data.settings.voiceAutoSpeak=speak;
  island.updatePreferences({chatAfterSend:previous.chatAfterSend});
  await fs.mkdir(path.resolve(__dirname,'../reports'),{recursive:true});
  await fs.writeFile(path.resolve(__dirname,'../reports/chat-capture-live.json'),JSON.stringify({passed:results.every(result=>result.passed),results},null,2));
  console.log('CHAT_CAPTURE_VERIFICATION '+JSON.stringify(results));app.quit();
 }
};
