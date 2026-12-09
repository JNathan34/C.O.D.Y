'use strict';
const {EventEmitter}=require('node:events');
const fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {commandText}=require('./command-text');
const {finalizeMp4}=require('./screen-recorder/finalize-mp4');
const {captureScreenshot,composeScreenshot}=require('./screen-recorder/screenshot');
const {captureParts,selectRegion}=require('./screenshot-area');
function screenshotOptions(input){
 const text=commandText(input).toLowerCase();
 return {area:/\b(?:region|selected area|choose an area|select an area)\b/.test(text)?'region':/\b(?:window|document|pdf)\b/.test(text)?'window':'screen'};
}
function captureCommand(input,{recording=false}={}){
  const text=commandText(input).toLowerCase().replace(/[’']/g,'').replace(/[-,]/g,' ').replace(/\s+/g,' ').trim();
  if(/^(?:(?:save|export) (?:(?:all (?:of )?|each ))?(?:this |that |these |the |my )?(?:drawings?|annotations?|(?:drawing )?canva(?:s|ses)|pop ?ups?(?: windows?)?)|take (?:a )?screenshot of (?:(?:what youve|what you have) drawn|(?:this |that |the |my )?drawings?))(?: on (?:my |the )?screen)?(?: as (?:a )?(?:transparent )?(?:pictures?|pngs?|images?))?$/.test(text))return 'save-drawings';
  if(/^(?:save|capture|take|grab)\b/.test(text)&&/\b(?:annotated|drawing|annotations|drawn)\b/.test(text)){
    if(/^(?:save|capture|grab) (?:this |the |my )?annotated (?:window|document|pdf|region|selected area)(?: as (?:a )?(?:picture|png|image))?$/.test(text))return 'annotated-screenshot';
    const stripped=text.replace(/\b(?:of |on |from |in )?(?:this |that |the |my |a )?(?:current |active )?(?:window|document|pdf|selected area|(?:selected )?region|full screen)\b/g,'').replace(/\s+/g,' ').trim();
    if(/^(?:save (?:that|this|the|my) (?:drawing|annotations?)(?: as (?:a )?(?:picture|png|image))?|(?:save|capture|grab) (?:this |the |my )?annotated (?:screen|screenshot|picture)(?: as (?:a )?(?:picture|png|image))?|take (?:a )?screenshot of (?:(?:what youve|what you have) drawn|(?:that|this|the|my) drawing))$/.test(stripped))return 'annotated-screenshot';
  }
  if(/^(?:(?:take|capture|save|grab|make) )?(?:a |the )?(?:screenshot|screen shot|screen capture)(?: (?:of )?(?:my |the )?screen)?$/.test(text)||/^(?:take|capture|save|grab) (?:a )?(?:picture|photo) of (?:my |the )?screen$/.test(text))return 'screenshot';
  if(/^(?:capture|screenshot) (?:my|the) screen$/.test(text))return 'screenshot';
  if(/^(?:(?:start|begin) (?:a |the )?)?(?:screen recording|recording (?:my |the )?screen)$/.test(text)||/^record (?:my |the )?screen$/.test(text))return 'start';
  if(/^(?:start|begin) (?:a |the )?recording$/.test(text))return 'start';
  const match=/^(pause|resume|continue|stop|end|finish) (?:the |my )?(screen recording|screen capture|recording)$/.exec(text);
  if(match)return ({continue:'resume',end:'stop',finish:'stop'})[match[1]]||match[1];
  return null;
}
class ScreenCapture extends EventEmitter{
  constructor({BrowserWindow,ipcMain,desktopCapturer,screen,clipboard,nativeImage,shell,pictures,videos,annotations,monitorAccess,dialog,getWindow=()=>null,captureContext,neutralWindow,drawingExport,withCaptureUI=action=>action(),now=Date.now,clock=()=>performance.now(),captureImage=captureScreenshot,composeImage=composeScreenshot,pickRegion=selectRegion}){
    super();Object.assign(this,{BrowserWindow,ipcMain,desktopCapturer,screen,clipboard,nativeImage,shell,pictures,videos,annotations,monitorAccess,dialog,getWindow,captureContext,neutralWindow,drawingExport,withCaptureUI,now,clock,captureImage,composeImage,pickRegion});
    this.status='idle';this.elapsed=0;this.bytes=0;this.pending=new Map();this.tail=Promise.resolve();
    const authorize=event=>{if(event.sender!==this.worker?.webContents||event.senderFrame!==event.sender.mainFrame)throw Error('Untrusted screen recorder');};
    ipcMain.handle('screen-recorder-chunk',async(event,value)=>{
      authorize(event);if(value.session!==this.session||!this.file||value.sequence!==this.sequence++)throw Error('Invalid recording chunk');
      if(!(value.bytes instanceof ArrayBuffer)||value.bytes.byteLength>16*1024*1024)throw Error('Invalid recording data');
      await this.file.writeFile(Buffer.from(value.bytes));this.bytes+=value.bytes.byteLength;return true;
    });
    ipcMain.on('screen-recorder-response',(event,value)=>{try{authorize(event);}catch{return;}
      const request=this.pending.get(value.id);if(!request)return;this.pending.delete(value.id);clearTimeout(request.timer);
      value.error?request.reject(Error(value.error)):request.resolve(value.result);
    });
    ipcMain.on('screen-recorder-failure',(event,message)=>{try{authorize(event);}catch{return;}void this.fail(Error(String(message).slice(0,500)));});
  }
  get active(){return ['starting','recording','paused','stopping'].includes(this.status);}
  elapsedTime(){return this.elapsed+(this.status==='recording'?this.clock()-this.segment:0);}
  syncTimer({elapsedMs}={}){
    if(!Number.isFinite(elapsedMs)||elapsedMs<0)throw Error('Screen recorder returned an invalid elapsed time.');
    this.elapsed=elapsedMs;
    this.segment=this.clock();
  }
  snapshot(){return {status:this.status,elapsedMs:this.elapsedTime(),capturedAt:this.now(),bytes:this.bytes,savedPath:this.lastSaved||null,screenshotPath:this.lastScreenshot||null,error:this.error||null};}
  publish(){const state=this.snapshot();this.emit('change',state);return state;}
  match(text){return captureCommand(text,{recording:this.active});}
  async source(displayId){
    const state=await this.monitorAccess?.refresh();
    const display=this.monitorAccess?this.monitorAccess.requireDisplay(displayId,state):displayId===undefined?this.screen.getPrimaryDisplay():this.screen.getAllDisplays().find(d=>String(d.id)===String(displayId));
    if(!display)throw Error('The selected monitor is unavailable.');
    const sources=await this.desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:0,height:0}});
    const source=sources.find(item=>String(item.display_id)===String(display.id))||(!this.monitorAccess?.restricted&&displayId===undefined&&sources.length===1?sources[0]:null);
    if(!source)throw Error('The selected monitor is unavailable.');
    const key=this.monitorAccess?.mapped(state).find(item=>item.display?.id===display.id)?.monitor.id;
    return {source,display,key};
  }
  async validateSource({display,key}){
    const current=this.screen?.getAllDisplays?.().find(d=>String(d.id)===String(display.id));
    if(display.bounds&&(!current||JSON.stringify(current.bounds)!==JSON.stringify(display.bounds)||current.scaleFactor!==display.scaleFactor))throw Error('The monitor layout changed during screen capture. Please try again.');
    if(!this.monitorAccess)return;
    const state=await this.monitorAccess.refresh();
    this.monitorAccess.requireDisplay(display.id,state);
    if(key&&!this.monitorAccess.mapped(state).some(item=>item.monitor.id===key&&item.display?.id===display.id))throw Error('The selected monitor changed during screen capture.');
  }
  async recordingDisplayChanged(){
    const selection=this.recordingSource;
    if(!this.active||!selection)return;
    try{await this.validateSource(selection);}
    catch(error){if(this.active&&this.recordingSource===selection)await this.fail(error,{discard:true});}
  }
  async frameSource(displayId){
    const selection=await this.source(displayId),{source,display}=selection,scale=display.scaleFactor||1;
    const factor=Math.min(scale,1600/display.size.width,900/display.size.height);
    const png=await this.captureImage({BrowserWindow:this.BrowserWindow,sourceId:source.id,width:Math.round(display.size.width*factor),height:Math.round(display.size.height*factor)});
    await this.validateSource(selection);
    const thumbnail=this.nativeImage.createFromBuffer(png);
    if(thumbnail.isEmpty())throw Error('Windows returned an empty screenshot.');
    return {name:source.name,display_id:String(display.id),thumbnail};
  }
  filename(prefix,extension){return `${prefix} ${new Date(this.now()).toISOString().replace(/[:.]/g,'-')} ${randomUUID().slice(0,6)}.${extension}`;}
  async screenshot({annotated=false,area='screen'}={}){
    const context=annotated&&this.captureContext?await this.captureContext():null;
    let plan;
    if(area!=='screen'){
      const state=await this.monitorAccess?.refresh();
      const displays=this.screen.getAllDisplays();
      const mapped=displays.map(display=>({display,bounds:this.screen.dipToScreenRect(null,display.bounds)}));
      let rect=context?.window;
      if(area==='region'){
        const chosen=await this.pickRegion({BrowserWindow:this.BrowserWindow,ipcMain:this.ipcMain,displays:this.monitorAccess?this.monitorAccess.all(state):displays,neutralWindow:this.neutralWindow});
        if(!chosen)return {cancelled:true,reply:'Screenshot cancelled.'};
        const target=mapped.find(p=>String(p.display.id)===String(chosen.displayId));
        if(!target)throw Error('The selected monitor disconnected.');
        const b=target.bounds,r=chosen.rect,x=Math.round(b.x+r.x*b.width),y=Math.round(b.y+r.y*b.height);rect={x,y,width:Math.round(b.x+(r.x+r.width)*b.width)-x,height:Math.round(b.y+(r.y+r.height)*b.height)-y};
      }
      if(!rect)throw Error('Click the document or window you want to capture, then ask again, or choose a region.');
      // Include every intersecting display in permission validation. Never silently
      // truncate a window onto an allowed monitor when it also touches a blocked one.
      plan=captureParts(rect,mapped);
      for(const part of plan.parts)if(this.monitorAccess)this.monitorAccess.requireDisplay(part.display.id,state);
    }
    let displayId;
    if(!plan&&annotated&&context?.window){const r=context.window,point=this.screen.screenToDipPoint({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)});displayId=this.screen.getDisplayNearestPoint(point).id;}
    const selection=plan?null:await this.source(displayId);
    // The overlay's render queue must finish before capturing the live screen.
    // A normal screenshot hides the Electron annotations; explicit annotated
    // capture keeps the overlays visible and never alters the source document.
    await this.annotations?.serial;
    const selections=[];
    const capture=async()=>{
      // The interface is intentionally captureable by Windows screenshot and
      // snipping tools. For a C.O.D.Y-initiated screenshot, hide it only for
      // the duration of the desktop capture so the assistant still sees the
      // underlying document rather than its own chat window.
      const window=this.getWindow(),visible=window&&!window.isDestroyed()&&window.isVisible();
      try{
        if(visible){window.hide();await new Promise(resolve=>setTimeout(resolve,150));}
        if(annotated&&this.captureContext){const current=await this.captureContext();if(area==='window'&&JSON.stringify(current?.window)!==JSON.stringify(context?.window))throw Error('The document window changed. Please try the screenshot again.');}
        const frames=[];
        for(const part of plan?.parts||[{selection}]){
          const selected=part.selection||await this.source(part.display.id),{source,display}=selected,scale=display.scaleFactor||1;selections.push(selected);
          const png=await this.captureImage({BrowserWindow:this.BrowserWindow,sourceId:source.id,width:Math.round(display.size.width*scale),height:Math.round(display.size.height*scale),crop:part.crop});
          frames.push({png,destination:part.destination});
        }
        return plan&&frames.length>1?this.composeImage({BrowserWindow:this.BrowserWindow,frames,width:plan.output.width,height:plan.output.height}):frames[0].png;
      }finally{if(visible&&!window.isDestroyed())window.showInactive();}
    };
    const png=this.annotations?.overlay?await this.annotations.overlay.withoutAnnotations(capture,{includeAnnotations:annotated}):await capture();
    for(const selected of selections)await this.validateSource(selected);
    const image=this.nativeImage.createFromBuffer(png);if(image.isEmpty())throw Error('Windows returned an empty screenshot.');
    await fs.mkdir(this.pictures,{recursive:true});let file=path.join(this.pictures,this.filename(annotated?'Annotated Screenshot':'Screenshot','png'));
    if(annotated&&this.dialog){const owner=this.getWindow(),options={title:'Save annotated screenshot',defaultPath:file,filters:[{name:'PNG image',extensions:['png']}],properties:['createDirectory','showOverwriteConfirmation']};const chosen=await (owner&&!owner.isDestroyed()?this.dialog.showSaveDialog(owner,options):this.dialog.showSaveDialog(options));if(chosen.canceled||!chosen.filePath)return {cancelled:true,reply:'Screenshot cancelled. Your drawing is still active.'};file=chosen.filePath;if(!/\.png$/i.test(file))file+='.png';}
    await fs.writeFile(file,png,{flag:'wx'});this.lastScreenshot=file;
    let copied=false;try{if(this.clipboard){this.clipboard.writeImage(image);copied=true;}}catch{}
    this.publish();return {path:file,reply:`${annotated?'Annotated screenshot':'Screenshot'} saved${copied?' and copied to the clipboard':''}: ${file}`,confirmation:'Done.',annotated};
  }
  execute(action,options={}){
    if(action==='screenshot')return this.screenshot();
    if(action==='save-drawings')return this.saveDrawings(options.signal);
    if(action==='annotated-screenshot'){const operation=this.tail.then(()=>this.withCaptureUI(()=>this.screenshot({...options,annotated:true})));this.tail=operation.catch(()=>{});return operation;}
    const operation=this.tail.then(()=>this.perform(action));this.tail=operation.catch(()=>{});return operation;
  }
  async request(action,args={}){
    const id=randomUUID();return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(Error(`Screen recorder ${action} timed out.`));},30000);
      this.pending.set(id,{resolve,reject,timer});this.worker.webContents.send('screen-recorder-command',{id,action,session:this.session,...args});
    });
  }
  async makeWorker(){
    this.worker=new this.BrowserWindow({show:false,width:320,height:180,webPreferences:{preload:path.join(__dirname,'screen-recorder','preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,partition:'cody-screen-recorder'}});
    this.worker.webContents.session.setPermissionRequestHandler((wc,permission,callback)=>callback(wc===this.worker?.webContents&&permission==='media'));
    this.worker.webContents.session.setPermissionCheckHandler((wc,permission)=>wc===this.worker?.webContents&&permission==='media');
    this.worker.webContents.setWindowOpenHandler(()=>({action:'deny'}));this.worker.webContents.on('will-navigate',event=>event.preventDefault());
    this.worker.webContents.on('render-process-gone',()=>{if(this.active)void this.fail(Error('Screen recorder stopped unexpectedly.'));});
    await this.worker.loadFile(path.join(__dirname,'screen-recorder','index.html'));
  }
  async perform(action){
    if(action==='start'){
      if(this.active)return {reply:'Screen recording is already active.',state:this.snapshot()};
      this.status='starting';this.error=null;this.elapsed=0;this.bytes=0;this.sequence=0;this.session=randomUUID();this.publish();
      try{
        const selection=await this.source(),{source,display}=selection;this.recordingSource=selection;
        await fs.mkdir(this.videos,{recursive:true});
        this.output=path.join(this.videos,this.filename('Screen recording','mp4'));this.partial=this.output+'.partial';
        this.file=await fs.open(this.partial,'wx');await this.makeWorker();
        this.syncTimer(await this.request('start',{sourceId:source.id,width:Math.round(display.size.width*(display.scaleFactor||1)),height:Math.round(display.size.height*(display.scaleFactor||1))}));
        await this.validateSource(selection);
        this.status='recording';this.publish();return {reply:'Screen recording started.',confirmation:'Done.'};
      }catch(error){await this.fail(error);throw error;}
    }
    if(action==='pause'||action==='resume'){
      if(!['recording','paused'].includes(this.status))return {reply:'No screen recording is active.'};
      const desired=action==='pause'?'paused':'recording';if(this.status===desired)return {reply:action==='pause'?'Screen recording is already paused.':'Screen recording is already running.'};
      try{this.syncTimer(await this.request(action));this.status=desired;this.publish();return {reply:action==='pause'?'Screen recording paused.':'Screen recording resumed.',confirmation:action==='pause'?'Paused.':'Done.'};}
      catch(error){await this.fail(error);throw error;}
    }
    if(action==='stop'){
      if(!['recording','paused'].includes(this.status))return {reply:'No screen recording is active.'};
      this.elapsed=this.elapsedTime();this.status='stopping';this.publish();
      try{
        const timing=await this.request('stop');await this.file.sync();await this.file.close();this.file=null;
        if(!this.bytes)throw Error('The recording contained no video.');
        this.syncTimer(timing);
        await finalizeMp4(this.partial);
        await fs.rename(this.partial,this.output);this.lastSaved=this.output;this.status='saved';this.destroyWorker();this.publish();
        return {path:this.lastSaved,reply:'Screen recording saved.',confirmation:'Done.'};
      }catch(error){await this.fail(error);throw error;}
    }
    throw Error('Unknown screen capture action.');
  }
  destroyWorker(){const worker=this.worker;this.worker=null;this.recordingSource=null;if(worker&&!worker.isDestroyed())worker.destroy();}
  async fail(error,{discard=false}={}){
    if(this.status==='error')return;
    this.status='error';this.error=error.message;
    for(const request of this.pending.values()){clearTimeout(request.timer);request.reject(error);}this.pending.clear();
    this.destroyWorker();const file=this.file;this.file=null;if(file)await file.close().catch(()=>{});
    if(this.partial){if(this.bytes&&!discard)await fs.rename(this.partial,this.output.replace(/\.mp4$/i,'.partial.mp4')).catch(()=>{});else await fs.unlink(this.partial).catch(()=>{});}
    this.publish();
  }
  async saveDrawings(signal){
    if(!this.drawingExport)throw Error('Drawing export is unavailable.');
    const result=await this.drawingExport.run(signal);
    if(result.path)this.lastDrawing=result.path;
    return result;
  }
  reveal(kind){const file=kind==='drawing'?this.lastDrawing:kind==='screenshot'?this.lastScreenshot:this.lastSaved;if(!file)return false;this.shell.showItemInFolder(file);return true;}
}
module.exports={ScreenCapture,captureCommand,screenshotOptions};
