'use strict';
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawn,execFile}=require('node:child_process'),{promisify}=require('node:util');
const {NativeEngine}=require('../frontend/original-cody/src/native-engine');
const {nativeLayout}=require('../frontend/original-cody/src/native-layout');
const branding=require('../frontend/original-cody/src/branding');
app.setName('C.O.D.Y. process identity check');app.setAppUserModelId(branding.appId);
let engine,window;
app.whenReady().then(async()=>{
 const checks=[],report=path.resolve(__dirname,'../reports/process-identity-live.json');
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),'cody-process-identity-'));app.setPath('userData',profile);
 try{
  const layout=nativeLayout({userData:profile});
  for(const role of ['--cody-engine','--cody-wake']){
   const {stdout}=await promisify(execFile)(layout.executable,['--cody-process-identity-test',role],{env:layout.environment,windowsHide:true,encoding:'utf8'});
   const state=JSON.parse(stdout.trim());assert.equal(state.result,0);assert.equal(state.appId,branding.appId);
   checks.push({name:role+' uses the shared app identity before worker startup',passed:true,appId:state.appId});
  }
  window=new BrowserWindow({title:'C.O.D.Y. process identity check',width:400,height:180,x:950,y:600,show:false,webPreferences:{sandbox:true}});
  await window.loadURL('data:text/plain,C.O.D.Y. process identity verification');
  engine=new NativeEngine();const status=await engine.refresh();
  assert.equal(status.appUserModelId,branding.appId);
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-Command',`Get-CimInstance Win32_Process -Filter 'ProcessId = ${status.processId}' | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress`],{windowsHide:true});
  const processInfo=JSON.parse(stdout);assert.equal(processInfo.ParentProcessId,process.pid);
  checks.push({name:'running engine retains shared app identity after WinUI startup',passed:true,appId:status.appUserModelId});
  checks.push({name:'engine is a direct child of the desktop shell',passed:true,shellPid:process.pid,enginePid:status.processId});
  await fs.mkdir(path.dirname(report),{recursive:true});await fs.writeFile(report,JSON.stringify({passed:true,checks,taskManagerGroupingVerified:false},null,2));
  console.log('PROCESS_IDENTITY_CHECK '+JSON.stringify(checks));
  if(process.argv.includes('--inspect-task-manager')){
   window.showInactive();await new Promise(resolve=>setTimeout(resolve,45000));
  }
 }catch(error){console.error(error);await fs.writeFile(report,JSON.stringify({passed:false,checks,error:error.stack},null,2));process.exitCode=1;}
 finally{engine?.close();window?.destroy();app.quit();}
});
