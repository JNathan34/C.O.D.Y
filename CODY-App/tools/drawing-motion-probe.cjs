'use strict';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
module.exports=async function motionProbe(engine,milliseconds=1800,observe,wake=true){
 const reads=[],intervals=[];let previousCount,previousTime,wakeAt=0,smoothedPlacements=0,nativeCollectionView=false,hiddenSamples=0;
 const started=Date.now(),screenChangeReasons=new Set(),viewports=new Set();let initialCount,lastCount;
 while(Date.now()-started<milliseconds){
  if(wake&&Date.now()>=wakeAt){await engine.request('drawing-controls-test-screen-change',{reason:'scroll'});wakeAt=Date.now()+180;}
  const state=await engine.request('drawing-controls-state'),follow=state.follow;
  smoothedPlacements=Math.max(smoothedPlacements,follow?.smoothedPlacements||0);
  nativeCollectionView ||= follow?.nativeCollectionView===true;
  if(follow?.lastScreenChange)screenChangeReasons.add(follow.lastScreenChange);
  if(follow?.documentViewport)viewports.add(JSON.stringify(follow.documentViewport));
  if(follow?.sampleCount!==undefined){initialCount??=follow.sampleCount;lastCount=follow.sampleCount;}
  if(!follow?.marks?.length||follow.marks.some(mark=>!mark.visible))hiddenSamples++;
  if(observe)await observe(state);
  if(follow?.sampleCount!==previousCount&&follow?.sampleCount>0){
   const time=Date.now()-follow.lastReadAgeMs;
   if(previousTime!==undefined)intervals.push(time-previousTime);
   reads.push(follow.providerReadMs);previousCount=follow.sampleCount;previousTime=time;
  }
  await wait(5);
 }
 const mean=a=>a.length?a.reduce((sum,n)=>sum+n,0)/a.length:null;
 const percentile=(a,p)=>a.length?[...a].sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(a.length*p))]:null;
 return {milliseconds:Date.now()-started,nativeReads:lastCount-initialCount,observedReads:reads.length,meanProviderMs:mean(reads),p95ProviderMs:percentile(reads,.95),meanReadIntervalMs:mean(intervals),p95ReadIntervalMs:percentile(intervals,.95),smoothedPlacements,nativeCollectionView,hiddenSamples,screenChangeReasons:[...screenChangeReasons],viewports:[...viewports].map(value=>JSON.parse(value))};
};
