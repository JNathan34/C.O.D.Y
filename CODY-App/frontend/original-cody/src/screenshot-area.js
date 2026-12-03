'use strict';
const path=require('node:path');
const intersect=(a,b)=>{const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y),right=Math.min(a.x+a.width,b.x+b.width),bottom=Math.min(a.y+a.height,b.y+b.height);return right>x&&bottom>y?{x,y,width:right-x,height:bottom-y}:null;};
function captureParts(rect,displays){
 if(!rect||!['x','y','width','height'].every(k=>Number.isFinite(rect[k]))||rect.width<=0||rect.height<=0)throw Error('Choose a visible screenshot area.');
 const parts=displays.map(({display,bounds})=>({display,bounds,area:intersect(rect,bounds)})).filter(p=>p.area);
 if(!parts.length)throw Error('The screenshot area is no longer on a connected monitor.');
 const left=Math.min(...parts.map(p=>p.area.x)),top=Math.min(...parts.map(p=>p.area.y)),right=Math.max(...parts.map(p=>p.area.x+p.area.width)),bottom=Math.max(...parts.map(p=>p.area.y+p.area.height));
 const output={x:left,y:top,width:right-left,height:bottom-top};
 if(output.width*output.height>100000000)throw Error('Choose a smaller screenshot area.');
 return {output,parts:parts.map(p=>({...p,crop:{x:(p.area.x-p.bounds.x)/p.bounds.width,y:(p.area.y-p.bounds.y)/p.bounds.height,width:p.area.width/p.bounds.width,height:p.area.height/p.bounds.height},destination:{x:p.area.x-left,y:p.area.y-top,width:p.area.width,height:p.area.height}}))};
}
// The picker captures no pixels. Each transparent window belongs to one allowed
// display, so a drag cannot accidentally include a neighbouring monitor.
async function selectRegion({BrowserWindow,ipcMain,displays,neutralWindow=async()=>{},timeoutMs=120000}){
 if(!displays.length)throw Error('No permitted monitor is available for region selection.');
 const windows=[];const channel='screenshot-region';let finish,timer;
 const result=new Promise(resolve=>finish=resolve);
 const listener=(event,value)=>{
  const entry=windows.find(e=>!e.window.isDestroyed()&&e.window.webContents===event.sender&&event.senderFrame===event.sender.mainFrame);
  if(!entry)return;
  if(value?.cancel)return finish(null);
  const r=value?.rect,b=entry.display.bounds;
  if(!r||!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.x<0||r.y<0||r.width<2||r.height<2||r.x+r.width>b.width||r.y+r.height>b.height)return;
  finish({displayId:entry.display.id,rect:{x:r.x/b.width,y:r.y/b.height,width:r.width/b.width,height:r.height/b.height}});
 };
 ipcMain.on(channel,listener);
 try{
  for(const display of displays){
   const window=new BrowserWindow({...display.bounds,show:false,frame:false,transparent:true,hasShadow:false,skipTaskbar:true,resizable:false,movable:false,fullscreenable:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'screen-recorder/region-preload.js')}});
   windows.push({window,display});window.setAlwaysOnTop(true,'screen-saver');window.on('closed',()=>finish(null));
   window.webContents.setWindowOpenHandler(()=>({action:'deny'}));window.webContents.on('will-navigate',e=>e.preventDefault());
   await window.loadFile(path.join(__dirname,'screen-recorder/region.html'));window.setBounds(display.bounds,false);await neutralWindow(window,true);window.show();
  }
  timer=setTimeout(()=>finish(null),timeoutMs);return await result;
 }finally{clearTimeout(timer);ipcMain.removeListener(channel,listener);for(const {window}of windows)if(!window.isDestroyed()){await neutralWindow(window,false).catch(()=>{});window.destroy();}}
}
module.exports={captureParts,selectRegion,intersect};
