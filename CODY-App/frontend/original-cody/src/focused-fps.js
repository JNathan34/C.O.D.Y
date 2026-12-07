'use strict';
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');

function csv(line){
  const values=[];let value='',quoted=false;
  for(let i=0;i<line.length;i++){
    const c=line[i];
    if(c==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){values.push(value);value='';}else value+=c;
  }
  values.push(value);return values;
}

class FocusedFps {
  constructor({executable,readTarget,spawnProcess=spawn,now=Date.now}={}){
    Object.assign(this,{executable,readTarget,spawnProcess,now});
    this.chains=new Map();this.processIds=new Set();this.retryAt=0;this.generation=0;
  }
  start(){
    if(this.child||this.now()<this.retryAt)return;
    this.error=null;this.header=null;this.buffer='';this.chains.clear();
    this.sessionName='CODY.FPS.'+randomUUID();
    const child=this.spawnProcess(this.executable,['--output_stdout','--no_console_stats',
      '--no_track_gpu','--no_track_input','--v2_metrics','--qpc_time_ms',
      '--session_name',this.sessionName],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    this.child=child;let diagnostic='';
    child.stdout.on('data',data=>{
      if(this.child!==child)return;
      this.buffer+=data.toString();
      let end;while((end=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,end).trim();this.buffer=this.buffer.slice(end+1);this.ingest(line);}
      if(this.buffer.length>65536)this.buffer='';
    });
    child.stderr.on('data',data=>{diagnostic=(diagnostic+data.toString()).slice(-4000);});
    const failed=code=>{
      if(this.child!==child)return;
      this.child=null;this.chains.clear();this.retryAt=this.now()+30000;
      this.error=code===6||/access denied|administrative privileges|Performance Log Users/i.test(diagnostic)
        ?'Windows frame-tracking permission is required. See the FPS setup guide.'
        :'Frame tracking could not start. Retry after checking the bundled PresentMon runtime.';
    };
    child.once('error',()=>failed(-1));child.once('exit',failed);
  }
  ingest(line){
    const row=csv(line);
    if(row.includes('ProcessID')&&row.includes('SwapChainAddress')){
      this.header=Object.fromEntries(row.map((key,index)=>[key,index]));return;
    }
    const h=this.header;if(!h)return;
    const pid=Number(row[h.ProcessID]);if(!this.processIds.has(pid))return;
    const raw=row[h.DisplayedTime],duration=Number(raw),time=Number(row[h.CPUStartQPCTime]);
    if(!raw||!Number.isFinite(duration)||duration<=0||!Number.isFinite(time))return;
    const key=pid+':'+row[h.SwapChainAddress];
    const chain=this.chains.get(key)||{samples:[]};
    // Ignore duplicates and out-of-order trace output. Never add swap chains
    // together: overlays and auxiliary surfaces would inflate the game's FPS.
    if(chain.time!==undefined&&time<=chain.time)return;
    chain.time=time;chain.received=this.now();chain.samples.push({time,duration});
    chain.samples=chain.samples.filter(sample=>time-sample.time<=1500).slice(-2000);
    this.chains.set(key,chain);
  }
  async sample(){
    const generation=this.generation;
    const target=await this.readTarget();
    if(generation!==this.generation)return null;
    if(!target?.identity||!Array.isArray(target.processIds))throw Error('No focused window');
    if(target.identity!==this.target?.identity)this.chains.clear();
    this.target=target;this.processIds=new Set(target.processIds);
    this.start();
    const detail=target.name||'Focused window';
    if(this.error)return {fps:null,detail:'Enable FPS tracking',tooltip:this.error};
    const chains=[...this.chains.values()].filter(chain=>this.now()-chain.received<2000&&chain.samples.length>=2);
    // Prefer the main active presentation stream, not a sum of independent
    // windows. DisplayedTime excludes dropped/non-displayed game frames.
    chains.sort((a,b)=>b.samples.length-a.samples.length);
    const chain=chains[0];
    if(!chain)return {fps:this.chains.size?0:null,detail,tooltip:this.chains.size?'No new displayed frames from '+detail:'Waiting for displayed frames from '+detail};
    const fps=1000*chain.samples.length/chain.samples.reduce((sum,sample)=>sum+sample.duration,0);
    return {fps,detail,tooltip:'Displayed FPS · '+detail+' · focused app presentation stream'};
  }
  stop(){
    this.generation++;const child=this.child;this.child=null;
    if(child){
      // Stop our uniquely named ETW session too; killing only the consumer can
      // leave a system-wide capture session running after the widget is hidden.
      const cleanup=this.spawnProcess(this.executable,['--session_name',this.sessionName,'--terminate_existing_session'],{windowsHide:true,stdio:'ignore'});
      cleanup.on('error',()=>{});
      const timeout=setTimeout(()=>{child.kill();cleanup.kill();},2000);timeout.unref();
      child.once('exit',()=>clearTimeout(timeout));
    }
    this.chains.clear();this.target=null;this.processIds.clear();this.retryAt=0;this.error=null;
  }
}
module.exports={FocusedFps,csv};
