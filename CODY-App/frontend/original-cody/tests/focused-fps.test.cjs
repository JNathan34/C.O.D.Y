'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {FocusedFps,csv}=require('../src/focused-fps');
const header='Application,ProcessID,SwapChainAddress,CPUStartQPCTime,DisplayedTime';
function fixture(){
  let time=1000,target={identity:'window1:10:start1',processIds:[10,11],name:'Game'};
  const children=[],calls=[];
  const counter=new FocusedFps({executable:'PresentMon.exe',now:()=>time,readTarget:async()=>target,spawnProcess:(exe,args)=>{
    const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{child.killed=true;child.emit('exit',0);};
    calls.push(args);children.push(child);return child;
  }});
  return {counter,calls,children,setTime:value=>{time=value;},setTarget:value=>{target=value;},
    frame:(pid,chain,t,duration)=>counter.ingest(`game.exe,${pid},${chain},${t},${duration}`)};
}

test('focused FPS counts displayed frames, ignores other apps and does not add swap chains',async()=>{
  const f=fixture();await f.counter.sample();f.counter.ingest(header);
  for(let i=0;i<60;i++){
    f.frame(11,'main',i*1000/60,1000/60); // GPU child of foreground app.
    f.frame(11,'overlay',i*1000/60,1000/60);
    f.frame(99,'other-game',i*3,3); // unrelated 333 FPS must not leak in.
    f.frame(11,'main',i*1000/60+1,'NA'); // dropped frames must not inflate FPS.
  }
  const sample=await f.counter.sample();assert.ok(Math.abs(sample.fps-60)<.01);assert.equal(sample.detail,'Game');
  assert.ok(!f.calls[0].includes('--restart_as_admin'));assert.ok(f.calls[0].includes('--no_track_gpu'));
  f.counter.stop();assert.ok(f.calls[1].includes('--terminate_existing_session'));f.children[0].kill();
});

test('switching focused windows or reusing a PID clears the old reading',async()=>{
  const f=fixture();await f.counter.sample();f.counter.ingest(header);
  f.frame(10,'main',1,20);f.frame(10,'main',21,20);assert.equal((await f.counter.sample()).fps,50);
  f.setTarget({identity:'window2:20:start2',processIds:[20],name:'Editor'});
  assert.equal((await f.counter.sample()).fps,null);
  f.frame(10,'main',41,20);assert.equal((await f.counter.sample()).fps,null);
  f.frame(20,'main',50,40);f.frame(20,'main',90,40);assert.equal((await f.counter.sample()).fps,25);
  f.setTarget({identity:'window2:20:restarted',processIds:[20],name:'Editor'});assert.equal((await f.counter.sample()).fps,null);
  f.counter.stop();f.children[0].kill();
});

test('stalled observed frames become zero; an unobserved app remains waiting',async()=>{
  const f=fixture();assert.equal((await f.counter.sample()).fps,null);f.counter.ingest(header);
  f.frame(10,'main',1,20);f.frame(10,'main',21,20);f.setTime(3100);
  assert.equal((await f.counter.sample()).fps,0);f.counter.stop();f.children[0].kill();
});

test('permission denial clears values and backs off without repeated prompts',async()=>{
  const f=fixture();await f.counter.sample();const child=f.children[0];
  child.stderr.emit('data',Buffer.from('access denied'));child.emit('exit',6);
  const sample=await f.counter.sample();assert.equal(sample.fps,null);assert.equal(sample.detail,'Enable FPS tracking');
  assert.match(sample.tooltip,/permission/);assert.equal(f.calls.length,1);
  f.setTime(32000);await f.counter.sample();assert.equal(f.calls.length,2);f.counter.stop();f.children[1].kill();
});

test('stopping while focus lookup is pending cannot restart the collector',async()=>{
  let finish,calls=0;const counter=new FocusedFps({readTarget:()=>new Promise(resolve=>{finish=resolve;}),spawnProcess:()=>{calls++;}});
  const pending=counter.sample();counter.stop();finish({identity:'game',processIds:[10]});
  assert.equal(await pending,null);assert.equal(calls,0);
});

test('CSV parsing accepts quoted names and partial stdout chunks',async()=>{
  assert.deepEqual(csv('"game, deluxe.exe",10,"a""b",1,20'),['game, deluxe.exe','10','a"b','1','20']);
  const f=fixture();await f.counter.sample();const stdout=f.children[0].stdout;
  stdout.emit('data',Buffer.from(header+'\r\n"game, deluxe.exe",10,main,1,'));
  stdout.emit('data',Buffer.from('20\r\n"game, deluxe.exe",10,main,21,20\n'));
  assert.equal((await f.counter.sample()).fps,50);f.counter.stop();f.children[0].kill();
});
