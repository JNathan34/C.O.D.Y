'use strict';
const path=require('node:path');
async function captureFrame(sourceId,width,height,crop){
 let stream,video;
 try{
  stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{mandatory:{chromeMediaSource:'desktop',chromeMediaSourceId:sourceId,maxWidth:width,maxHeight:height,maxFrameRate:1}}});
  video=document.createElement('video');video.muted=true;video.srcObject=stream;
  await video.play();
  await new Promise((resolve,reject)=>{video.onerror=()=>reject(Error('The screen frame could not be decoded.'));video.requestVideoFrameCallback(resolve);});
  if(!video.videoWidth||!video.videoHeight)throw Error('Windows returned an empty screenshot.');
  const area=crop?{x:Math.round(crop.x*video.videoWidth),y:Math.round(crop.y*video.videoHeight),width:Math.round(crop.width*video.videoWidth),height:Math.round(crop.height*video.videoHeight)}:{x:0,y:0,width:video.videoWidth,height:video.videoHeight};
  if(area.width<1||area.height<1||area.x<0||area.y<0||area.x+area.width>video.videoWidth+1||area.y+area.height>video.videoHeight+1)throw Error('The screenshot area is outside this monitor.');
  const canvas=document.createElement('canvas');canvas.width=area.width;canvas.height=area.height;
  // Drawing the decoded frame converts its colour space and video range to sRGB,
  // rather than saving a display-capture thumbnail as if it were ordinary RGB.
  const context=canvas.getContext('2d',{alpha:false,colorSpace:'srgb'});if(!context)throw Error('Screenshot colour conversion is unavailable.');
  context.drawImage(video,area.x,area.y,area.width,area.height,0,0,area.width,area.height);
  const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!png)throw Error('The screenshot could not be encoded.');
  return await png.arrayBuffer();
 }finally{stream?.getTracks().forEach(track=>track.stop());if(video){video.pause();video.srcObject=null;}}
}
async function captureScreenshot({BrowserWindow,sourceId,width,height,crop,timeoutMs=15000}){
 const window=new BrowserWindow({show:false,width:1,height:1,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,partition:'cody-screenshot'}});
 const pageUrl=require('node:url').pathToFileURL(path.join(__dirname,'screenshot.html')).href;
 window.webContents.session.setPermissionRequestHandler((contents,permission,callback)=>callback(permission==='media'&&contents.getURL()===pageUrl));
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));window.webContents.on('will-navigate',event=>event.preventDefault());
 let timer;
 try{
  const operation=(async()=>{await window.loadFile(path.join(__dirname,'screenshot.html'));return window.webContents.executeJavaScript('('+captureFrame.toString()+')('+[sourceId,width,height,crop||null].map(value=>JSON.stringify(value)).join(',')+')');})();
  const bytes=await Promise.race([operation,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Screenshot capture timed out.')),timeoutMs);})]);
  return Buffer.from(bytes);
 }finally{clearTimeout(timer);if(!window.isDestroyed())window.destroy();}
}
async function compositeFrames(frames,width,height){
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const context=canvas.getContext('2d',{alpha:true,colorSpace:'srgb'});
 for(const frame of frames){const image=new Image();image.src=frame.url;await image.decode();const d=frame.destination;context.drawImage(image,d.x,d.y,d.width,d.height);}
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)throw Error('The screenshot could not be encoded.');return blob.arrayBuffer();
}
async function composeScreenshot({BrowserWindow,frames,width,height}){
 const window=new BrowserWindow({show:false,width:1,height:1,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});let timer;
 try{
  await window.loadFile(path.join(__dirname,'screenshot.html'));
  const values=frames.map(f=>({url:'data:image/png;base64,'+f.png.toString('base64'),destination:f.destination}));
  return Buffer.from(await Promise.race([window.webContents.executeJavaScript('('+compositeFrames.toString()+')('+[values,width,height].map(v=>JSON.stringify(v)).join(',')+')'),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Screenshot composition timed out.')),15000))]));
 }finally{clearTimeout(timer);if(!window.isDestroyed())window.destroy();}
}
module.exports={captureScreenshot,captureFrame,composeScreenshot,compositeFrames};
