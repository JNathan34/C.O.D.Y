'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {KeywordWakeListener,stripWakeText,isListeningCancellation,endPauseMs}=require('../src/voice/keyword-wake-listener');
const prefs={wakeWordEnabled:true,wakeHeyCody:true,wakeOkayCody:true,wakeCody:true};
const flush=()=>new Promise(r=>setImmediate(r));
function fixture({streaming=false}={}){let now=10000,reason=null,captureReason=null;const calls=[],children=[];
 const listener=new KeywordWakeListener({launch:phrases=>({command:'native',args:phrases}),now:()=>now,canListen:()=>reason,canCapture:()=>captureReason,
 beginVoice:async options=>{calls.push(['begin',options]);return {listening:true};},forwardAudio:async pcm=>{calls.push(['audio',pcm]);return {accepted:true};},endVoice:async()=>calls.push(['end']),cancelVoice:async()=>calls.push(['cancel']),onWake:async()=>calls.push(['cue']),
 spawnProcess:()=>{const child=new EventEmitter();child.stdout=new EventEmitter();child.stdout.setEncoding=()=>{};child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.writes=[];child.stdin.write=line=>{const command=JSON.parse(line);child.writes.push(command);queueMicrotask(()=>listener.receive({type:'state',mode:{listen:'listening',pause:'paused',capture:'capturing'}[command.mode],epoch:command.epoch,audioPrefix:command.mode==='listen'?null:'AAA='}));};child.stdin.end=()=>{};child.kill=()=>child.killed=true;children.push(child);return child;}});
 return {listener,calls,children,start:async()=>{listener.configure(prefs);listener.receive({type:'ready',streamingCapture:streaming});await flush();},advance:n=>now+=n,block:value=>{reason=value;listener.update();},captureBlock:value=>{captureReason=value;listener.update();},wake:()=>listener.receive({type:'wake',phrase:'hey cody',epoch:listener.epoch}),audio:(pcm,epoch=listener.epoch)=>listener.receive({type:'audio',pcm,epoch})};
}
test('wake addresses are removed without changing the actual request',()=>{for(const s of ['Hey Cody, what is the time?','OK Cody what is the time?','Okay, Cody: what is the time?','Cody what is the time?','Hey C.O.D.Y., what is the time?','HeyCody what is the time?'])assert.equal(stripWakeText(s),'what is the time?');assert.equal(stripWakeText('tell Cody the time'),'tell Cody the time');assert.equal(stripWakeText('Hey Cody'),'');});

test('wake diagnostics report the acknowledged microphone without exposing standby audio',async()=>{
 const f=fixture();await f.start();
 f.listener.receive({type:'state',mode:'listening',epoch:f.listener.epoch-1,microphone:'Stale device'});
 assert.equal(f.listener.snapshot().microphone,null);
 f.listener.receive({type:'state',mode:'listening',epoch:f.listener.epoch,microphone:'USB microphone',audioPrefix:'PRIVATE'});
 assert.equal(f.listener.snapshot().microphone,'USB microphone');
 assert.ok(!JSON.stringify(f.listener.snapshot()).includes('PRIVATE'));
 f.listener.stop();assert.equal(f.listener.snapshot().microphone,null);f.listener.close();
});

test('a relaxed wake address is stripped without dropping command words',()=>{
 for(const text of ['Ay Cody, what is the time?','Ey Codey what is the time?'])assert.equal(stripWakeText(text),'what is the time?');
 assert.equal(stripWakeText('say hey Cody'),'say hey Cody');
});

test('a stalled native microphone leaves standby and schedules a fresh listener',async()=>{
 const f=fixture();await f.start();const child=f.children[0];
 f.listener.receive({type:'error',message:'Wake microphone stopped delivering audio. Reconnecting the wake listener.'});
 assert.equal(child.killed,true);assert.equal(f.listener.mode,'error');
 assert.equal(f.listener.ready,false);assert.ok(f.listener.retry);assert.deepEqual(f.calls,[]);
 f.listener.close();
});
test('standby never begins a voice request from partial guesses or generic speech',async()=>{const f=fixture();await f.start();for(const type of ['activity','speech'])f.listener.receive({type,phrase:'hey cody',text:'Hey Cody',epoch:f.listener.epoch});assert.equal(f.listener.mode,'listening');assert.deepEqual(f.calls,[]);f.listener.close();});
test('older wake helpers can still hand off their buffered speech',async()=>{const f=fixture();await f.start();f.wake();await flush();assert.equal(f.listener.capture,true);assert.equal(f.listener.mode,'armed');assert.deepEqual(f.calls.map(c=>c[0]),['begin','cue']);assert.deepEqual(f.calls[0][1],{wake:true,audioPrefix:'AAA='});assert.equal(f.listener.wire,'pause');f.listener.close();});
test('streamed wake keeps the microphone open and forwards speech captured during startup in order',async()=>{
 const f=fixture({streaming:true});
 await f.start();
 let ready;
 f.listener.beginVoice=options=>{f.calls.push(['begin',options]);return new Promise(resolve=>ready=resolve);};
 f.wake();
 await flush();
 assert.equal(f.listener.mode,'armed');
 assert.deepEqual(f.calls,[['begin',{wake:true,audioPrefix:'AAA=',streamedAudio:true}]]);
 assert.deepEqual(f.children[0].writes.map(({mode})=>mode),['listen','capture']);
 f.audio('AQI=');
 f.audio('AwQ=');
 f.audio('AAE=',f.listener.epoch-1);
 assert.equal(f.calls.length,1);
 ready({listening:true});
 await flush();
 f.audio('BQY=');
 assert.deepEqual(f.calls.filter(([action])=>action==='audio'),[['audio','AQI='],['audio','AwQ='],['audio','BQY=']]);
 f.listener.meter({state:'Listening',voiceActive:false,wakeSpeechHeard:true});
 f.advance(1800);
 f.listener.update();
 await flush();
 f.audio('Bwg=');
 assert.equal(f.calls.filter(([action])=>action==='end').length,1);
 assert.equal(f.calls.filter(([action])=>action==='audio').length,3);
 assert.equal(f.children[0].writes.at(-1).mode,'pause');
 f.listener.close();
});
test('locking during streamed startup discards audio and cancels the pending capture',async()=>{
 const f=fixture({streaming:true});
 await f.start();
 let ready;
 f.listener.beginVoice=()=>new Promise(resolve=>ready=resolve);
 f.wake();
 await flush();
 f.audio('AQI=');
 f.captureBlock('Paused while this PC is locked.');
 ready({listening:true});
 await flush();
 assert.deepEqual(f.calls,[['cancel']]);
 assert.equal(f.listener.capture,false);
 assert.equal(f.children[0].writes.at(-1).mode,'pause');
 f.listener.close();
});
test('a wake received before the listening acknowledgement survives until handoff',async()=>{
 const f=fixture();
 const starting=f.start();
 assert.equal(f.listener.confirmed,null);
 f.wake();
 assert.equal(f.calls.length,0);
 await starting;
 assert.equal(f.listener.capture,true);
 assert.equal(f.calls.filter(([action])=>action==='begin').length,1);
 f.listener.close();
});
test('a transient busy result resets the latched detector even if the next poll is idle',async()=>{
 const f=fixture();await f.start();
 let first=true;
 f.listener.canListen=()=>{if(!first)return null;first=false;return 'C.O.D.Y. is busy.';};
 f.wake();await flush();
 assert.deepEqual(f.children[0].writes.map(({mode})=>mode),['listen','pause','listen']);
 assert.equal(f.listener.mode,'listening');
 f.wake();await flush();
 assert.equal(f.calls.filter(([action])=>action==='begin').length,1);
 f.listener.close();
});
test('stale results and disabled wake aliases cannot open the microphone',async()=>{const f=fixture();await f.start();f.listener.receive({type:'wake',phrase:'hey cody',epoch:f.listener.epoch-1});f.listener.receive({type:'wake',phrase:'hello cody',epoch:f.listener.epoch});await flush();assert.deepEqual(f.calls,[]);f.listener.close();});
test('ordinary ambient audio and the wake address alone time out without submitting',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.heard('Hey Cody');for(let i=0;i<8;i++){f.advance(1000);f.listener.meter({state:'Listening',level:.01});f.listener.update();}await flush();assert.equal(f.calls.filter(c=>c[0]==='end').length,0);assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);f.listener.close();});
test('request ends after speech and a quiet pause without needing a keybind',async()=>{const f=fixture();await f.start();f.wake();await flush();f.advance(500);f.listener.meter({state:'Listening',level:.4});f.advance(100);f.listener.meter({state:'Listening',level:.4});f.advance(1799);f.listener.update();assert.equal(f.calls.filter(c=>c[0]==='end').length,0);f.advance(1);f.listener.update();await flush();assert.equal(f.calls.filter(c=>c[0]==='end').length,1);f.listener.close();});
test('buffered one-sentence commands still submit when speech has ended before handoff',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.heard('Hey Cody what is the time');f.advance(1400);f.listener.update();await flush();assert.equal(f.calls.filter(c=>c[0]==='end').length,1);f.listener.close();});
test('brief noise and the acknowledgement cue do not count as a request',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.meter({state:'Listening',level:1});f.advance(500);f.listener.meter({state:'Listening',level:.5});f.advance(100);f.listener.meter({state:'Listening',level:0});assert.equal(f.listener.heardSpeech,false);f.listener.close();});
test('repeated detector events cannot start overlapping captures',async()=>{const f=fixture();await f.start();f.wake();f.wake();await flush();f.wake();await flush();assert.equal(f.calls.filter(c=>c[0]==='begin').length,1);f.listener.close();});
test('lock or dictation interrupts only the active wake capture',async()=>{const f=fixture();await f.start();f.wake();await flush();f.captureBlock('Paused during dictation.');await flush();assert.equal(f.listener.capture,false);assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);f.listener.close();});
test('turning off releases the detector and microphone and ignores late wake events',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.configure({...prefs,wakeWordEnabled:false});await flush();assert.equal(f.listener.mode,'off');assert.equal(f.children[0].killed,true);assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);f.wake();await flush();assert.equal(f.calls.filter(c=>c[0]==='begin').length,1);f.listener.close();});
test('own request capture continues while the backend reports busy',async()=>{const f=fixture();await f.start();f.wake();await flush();f.block('Backend is listening.');assert.equal(f.listener.capture,true);f.listener.heard('tell me the date');f.advance(1400);f.listener.update();await flush();assert.equal(f.calls.filter(c=>c[0]==='end').length,1);f.listener.close();});
test('failed voice startup restores standby without leaving the microphone armed',async()=>{const f=fixture();await f.start();f.listener.beginVoice=async()=>({listening:false});f.wake();await flush();assert.equal(f.listener.capture,false);assert.equal(f.listener.opening,false);assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);f.advance(1600);f.listener.update();await flush();assert.equal(f.listener.mode,'listening');f.listener.close();});

test('stop phrases are distinct from requests about cancellation',()=>{for(const text of ['cancel','Hey Cody cancel','cancel that','please stop listening','never mind','forget it','open Firefox cancel','open Firefox, actually cancel','can you cancel please'])assert.equal(isListeningCancellation(text),true,text);for(const text of ['how do I cancel','explain how to cancel','click cancel','type the word cancel','do not cancel','cancel my alarm','what does never mind mean','write "cancel"'])assert.equal(isListeningCancellation(text),false,text);});
test('cancel stops the listening session quickly and never submits a request',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.heard('Hey Cody cancel');f.advance(250);f.listener.update();await flush();assert.equal(f.listener.capture,false);assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);assert.equal(f.calls.filter(c=>c[0]==='end').length,0);assert.equal(f.listener.message,'Cancelled. Say a wake phrase when ready.');f.advance(1000);f.listener.update();await flush();assert.equal(f.listener.mode,'listening');assert.equal(f.calls.filter(c=>c[0]==='begin').length,1);f.listener.close();});
test('cancel appended to a request discards that request',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.heard('Hey Cody open Firefox');f.advance(400);f.listener.heard('Hey Cody open Firefox cancel');f.advance(250);f.listener.update();await flush();assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);assert.equal(f.calls.filter(c=>c[0]==='end').length,0);f.listener.close();});
test('an interim cancel that continues into an actual command does not cancel',async()=>{const f=fixture();await f.start();f.wake();await flush();f.advance(500);f.listener.heard('cancel');f.listener.meter({state:'Listening',voiceActive:true});f.advance(100);f.listener.heard('cancel my alarm');f.advance(1400);f.listener.update();await flush();assert.equal(f.calls.filter(c=>c[0]==='cancel').length,0);assert.equal(f.calls.filter(c=>c[0]==='end').length,1);f.listener.close();});
test('unfinished clauses and thinking words get a longer pause',()=>{assert.equal(endPauseMs('what time is it?'),1050);assert.equal(endPauseMs('open Firefox'),1400);assert.equal(endPauseMs('open Firefox and then'),2600);assert.equal(endPauseMs('I would like to'),2600);assert.equal(endPauseMs('let me think'),3200);});
test('pausing mid sentence allows continuation and adapts to the speaker',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.heard('open Firefox and then');f.advance(1800);f.listener.update();assert.equal(f.calls.some(c=>c[0]==='end'),false);f.listener.heard('open Firefox and then find a video');assert.ok(f.listener.pauseTolerance>=2100);f.advance(1400);f.listener.update();assert.equal(f.calls.some(c=>c[0]==='end'),false);f.advance(800);f.listener.update();await flush();assert.equal(f.calls.filter(c=>c[0]==='end').length,1);f.listener.close();});
test('local speech detection keeps active speech open and ignores loud non-speech',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.heard('tell me a story');for(let i=0;i<20;i++){f.advance(500);f.listener.meter({state:'Listening',level:.01,voiceActive:true});f.listener.update();}assert.equal(f.calls.some(c=>c[0]==='end'),false);for(let i=0;i<3;i++){f.advance(500);f.listener.meter({state:'Listening',level:1,voiceActive:false});f.listener.update();}await flush();assert.equal(f.calls.filter(c=>c[0]==='end').length,1);f.listener.close();});
test('requests longer than thirty seconds are not cut off while speech continues',async()=>{const f=fixture();await f.start();f.wake();await flush();f.listener.heard('here is what I would like');for(let i=0;i<70;i++){f.advance(500);f.listener.meter({state:'Listening',voiceActive:true});f.listener.update();}assert.equal(f.listener.capture,true);assert.equal(f.calls.some(c=>c[0]==='end'),false);f.listener.close();});
test('cancel can still stop a request while the final transcript is settling',async()=>{const f=fixture();await f.start();let release;f.listener.endVoice=()=>new Promise(r=>release=r);f.wake();await flush();f.listener.heard('open Firefox');f.advance(1400);f.listener.update();assert.equal(f.listener.finishing,true);f.listener.heard('open Firefox actually cancel');f.advance(250);f.listener.update();await flush();assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);release();await flush();assert.equal(f.listener.capture,false);assert.equal(f.listener.finishing,false);assert.equal(f.listener.message,'Cancelled. Say a wake phrase when ready.');f.listener.close();});
