'use strict';
// Check acknowledged capture startup without saving or sending microphone PCM.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const profile=path.join(process.env.APPDATA,'CODY-Integrated','native-account');
const child=spawn(path.join(root,'run/current/CODYEngine.exe'),['--cody-wake','--phrases','hey cody'],{
  env:{...process.env,HEYCLICKY_DATA_DIR:profile},windowsHide:true,stdio:['pipe','pipe','pipe']});
let buffer='',finished=false,currentEpoch=1;
const result={testedAt:new Date().toISOString(),ready:false,listening:false,audioSaved:false,checks:[]};
const timeout=setTimeout(()=>finish('Wake microphone did not acknowledge capture within 15 seconds.'),15000);
function finish(error){
  if(finished)return;finished=true;clearTimeout(timeout);
  result.passed=!error&&result.ready&&result.listening;if(error)result.error=error;
  fs.writeFileSync(path.join(root,'reports/wake-input-validation.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));child.stdin.end(JSON.stringify({mode:'quit',epoch:2})+'\n');
  const fallback=setTimeout(()=>child.kill(),2000);fallback.unref();child.once('exit',()=>clearTimeout(fallback));
  if(!result.passed)process.exitCode=1;
}
child.stdout.on('data',chunk=>{
  buffer+=chunk.toString();let end;
  while((end=buffer.indexOf('\n'))>=0){
    const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
    let value;try{value=JSON.parse(line);}catch{continue;}
    if(value.type==='ready'){result.ready=true;child.stdin.write(JSON.stringify({mode:'listen',epoch:1})+'\n');}
    if(value.type==='error')finish(value.message);
    if(value.type==='state'&&value.mode==='listening'&&value.epoch===currentEpoch){
      result.listening=true;result.microphone=value.microphone||null;
      setTimeout(()=>{if(!finished)child.stdin.write(JSON.stringify({mode:'status',epoch:currentEpoch})+'\n');},1500);
    }
    if(value.type==='health'&&value.epoch===currentEpoch){
      result.checks.push({epoch:currentEpoch,frames:value.frames});
      if(value.frames<25){finish('The microphone acknowledged startup but did not keep delivering audio.');continue;}
      if(currentEpoch===3){finish();continue;}
      child.stdin.write(JSON.stringify({mode:'pause',epoch:2})+'\n');
    }
    if(value.type==='state'&&value.mode==='paused'&&value.epoch===2){
      currentEpoch=3;child.stdin.write(JSON.stringify({mode:'listen',epoch:3})+'\n');
    }
  }
});
child.stderr.on('data',()=>{});
child.on('error',error=>finish(error.message));child.on('exit',()=>{if(!finished)finish('Wake worker exited before its microphone was ready.');});
