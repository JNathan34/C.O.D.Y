'use strict';
const {parseWhatsAppDraft,WHATSAPP_DRAFTS_PLUGIN}=require('./integrations/whatsapp-drafts');
const {routeRequest,localAnswer,localCard}=require('./router');
const {parseDirectAction}=require('./control/parser');
const {commandText,repairSpeechCommand}=require('./command-text');
const {PLEX_PLUGIN_ID,parseMediaCommand,parsePlexAvailability,parsePlexAvailabilityFollowUp,
  isPlexSessionRequest,isOverseerrRequestList,isPlexRecentRequest}=require('./media-commands');
const {parseAppCommand}=require('./app-commands');
const {isProofreadCommand}=require('./proofread-command');
const {parseSystemCommand}=require('./control/system-settings');
const {parseSettingsCommand}=require('./settings-commands');
const {parseDiscordCommand}=require('./control/discord');
const {parseWordCommand}=require('./control/word-edit');
const {screenshotOptions}=require('./screen-capture');
const {parseNoteCommand,parseDrawingScope}=require('./sticky-notes/commands');
const {parseRgbCommand,RGB_PLUGIN_ID,RGB_DISABLED_MESSAGE}=require('./rgb-commands');

const APP_NAMES={calc:'Calculator',calculator:'Calculator',explorer:'File Explorer','file explorer':'File Explorer',notepad:'Notepad',paint:'Paint',edge:'Microsoft Edge',chrome:'Google Chrome',firefox:'Firefox',spotify:'Spotify',settings:'Settings',plezy:'Plezy',word:'Word',discord:'Discord',browser:'Browser'};
const APP_ALIASES={'google chrome':'chrome','microsoft edge':'edge','mozilla firefox':'firefox','windows explorer':'file explorer'};
const DISCORD_PROGRESS={
  mute:{on:'Muting…',off:'Unmuting…',toggle:'Toggle mute…'},
  deafen:{on:'Deafening…',off:'Undeafening…',toggle:'Toggle deafen…'}
};
const discordCard=(text,icon,tooltip)=>({kind:'utility',source:'discord',text,detail:'Discord',icon,tooltip});
const REQUEST_STATUS={1:'Pending approval',2:'Approved',3:'Declined',4:'Failed',5:'Completed'};
function brightnessCard(result,delta){
  const levels=(Array.isArray(result.levels)?result.levels:[result.level]).filter(Number.isInteger);
  const low=Math.min(...levels),high=Math.max(...levels);
  const text=levels.length?(low===high?`${low}%`:`${low}–${high}%`):'Brightness';
  const detail=result.changed&&delta?(delta>0?'Brightness up':'Brightness down'):'Brightness';
  return {kind:'brightness',text,detail,icon:'sun',level:levels.length&&low===high?low:null};
}
function requestedApp(input){
  const query=commandText(input,{preserveShow:true});
  const match=/^(?:open|launch|start)\s+(?:(?:the|my)\s+)?(.+?)(?:\s+(?:app|application))?(?:\s+for me)?$/i.exec(query);
  if(!match)return null;
  const name=match[1].trim();
  if(name.length>70||/\b(?:and|then)\b|[;&<>\\/:]/i.test(name))return null;
  return name;
}
function appLabel(name){return APP_NAMES[name.toLowerCase()]||name;}
function matchesApp(window,name){
  const normalize=value=>String(value||'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const target=normalize(name);
  const aliases={googlechrome:'chrome',microsoftedge:'msedge',edge:'msedge',firefox:'firefox',mozillafirefox:'firefox',visualstudiocode:'code',vscode:'code',microsoftword:'winword',word:'winword',calc:'calculator',fileexplorer:'explorer'};
  const process=normalize(window.process),expected=aliases[target]||target;
  if(process===expected||process===expected+'app')return true;
  const title=normalize(window.title);
  return title===target||title===normalize(appLabel(name));
}

class IslandUtilities {
  constructor({stickyNotes,drawingScope,selfHosted,overseerrRequests,whatsappDrafts,rgbLighting,openRgbPanel,textContext,modes,tasks,monitors,capture,rps,weather,timer,spotify,controller,appSettings,showCard,clearCard,refreshMedia,audioState,showCompact=()=>{},now=()=>new Date()}){Object.assign(this,{stickyNotes,drawingScope,selfHosted,overseerrRequests,whatsappDrafts,rgbLighting,openRgbPanel,textContext,modes,tasks,monitors,capture,rps,weather,timer,spotify,controller,appSettings,showCard,clearCard,refreshMedia,audioState,showCompact,now});}
  match(input,{spoken=false,capabilityId,plexContext=false,availabilityContext=false}={}){
    const note=this.stickyNotes&&parseNoteCommand(input);if(note)return {kind:'local',...note};
    const scope=this.drawingScope&&parseDrawingScope(input);if(scope)return {kind:'local',...scope};
    const draft=this.whatsappDrafts&&parseWhatsAppDraft(input,{selected:capabilityId===WHATSAPP_DRAFTS_PLUGIN});
    if(draft)return {kind:'local',action:'whatsapp-draft',args:draft};
    if(this.selfHosted&&isPlexSessionRequest(input,{spoken,plexContext,selected:capabilityId===PLEX_PLUGIN_ID}))return {kind:'local',action:'self-hosted-plex-sessions'};
    if(this.selfHosted&&isOverseerrRequestList(input,this.selfHosted.data?.overseerr))return {kind:'local',action:'self-hosted-overseerr-requests'};
    if(this.selfHosted&&isPlexRecentRequest(input,{spoken}))return {kind:'local',action:'self-hosted-plex-recent'};
    const availability=this.overseerrRequests&&parsePlexAvailability(input,{spoken,availabilityContext});
    if(availability)return {kind:'local',action:'overseerr-availability',args:availability};
    const lighting=this.rgbLighting&&parseRgbCommand(input,{selected:capabilityId===RGB_PLUGIN_ID});
    if(lighting)return {kind:'local',...lighting};
    if(this.textContext&&/^(?:what can you do (?:with|in) this (?:text ?box|field|text)|suggest (?:some )?(?:edits|actions) (?:for|in) this (?:text|field)|help me (?:edit|write) (?:this|the) (?:text|field))$/i.test(commandText(input,{preserveShow:true})))
      return {kind:'local',action:'text-context-help'};
    if(this.selfHosted){
      const text=commandText(input,{preserveShow:true}).toLowerCase();
      const search=/^(?:search|find) (?:on |in )?overseerr? (?:for )?(.+)$/.exec(text);
      if(search&&search[1].length>=2&&search[1].length<=100)return {kind:'local',action:'self-hosted-overseerr-search',query:search[1]};
    }
    if(this.modes){
      const text=commandText(input,{preserveShow:true}).toLowerCase();
      const switchMode=/^(?:switch to|activate|enable|use|set) (normal|focus|work|gaming) mode$|^(?:focus|work|gaming) mode(?: on)?$/.exec(text);
      if(switchMode)return {kind:'local',action:'assistant-mode',id:switchMode[1]||text.split(' ')[0]};
      const saveMode=/^save (?:my |the )?current (?:setup|settings) as (.+?) mode$/.exec(text);
      if(saveMode)return {kind:'local',action:'assistant-mode-save',name:saveMode[1]};
    }
    const forecast=/^(?:(?:show|check|tell me|what is|what's) (?:me )?(?:the )?)?(?:(?:seven|7)[ -]day|weekly|hourly)? ?(?:weather )?forecast(?: (?:for|in|at) (.+))?$/i.exec(commandText(input,{preserveShow:true}));
    if(forecast)return {kind:'local',action:'weather-forecast',location:(forecast[1]||'').trim()};
    const system=parseSystemCommand(input);if(system)return {kind:'direct',...system,text:input};
    if(this.appSettings){const setting=parseSettingsCommand(input);if(setting)return setting;}
    const discord=parseDiscordCommand(input,{spoken});if(discord)return {kind:discord.action==='discord.leave-clarify'?'local':'direct',...discord};
    if(/^(?:(?:show|open|view)(?: me)? (?:my |the )?(?:background )?tasks|background tasks)$/i.test(commandText(input,{preserveShow:true})))return {kind:'local',action:'background-tasks'};
    if(isProofreadCommand(input))return {kind:'direct',action:'text.proofread',args:{}};
    const word=parseWordCommand(input);if(word)return {kind:'direct',...word};
    const appLayout=parseAppCommand(input);if(appLayout)return {kind:appLayout.action==='window-choose'?'local':'direct',...appLayout,text:input};
    const monitor=this.monitors?.match(input);if(monitor)return {kind:'local',action:'island-monitors',monitor};
    const capture=this.capture?.match(input);if(capture)return {kind:'local',action:'screen-capture',command:capture,...(capture==='annotated-screenshot'?{captureOptions:screenshotOptions(input)}:{})};
    const game=this.rps?.parse(input);if(game)return {kind:"local",action:"rps",game};
    const media=parseMediaCommand(input);if(media)return {kind:'direct',...media,text:input};
    const text=repairSpeechCommand(input),route=routeRequest(text,'chat');
    if(route.kind==='local')return route;
    const app=requestedApp(text);
    const target=app&&(APP_ALIASES[app.toLowerCase()]||app.toLowerCase());
    const direct=target&&APP_NAMES[target]?parseDirectAction("open "+target):parseDirectAction(text);
    if(direct&&['audio.set','audio.mute','spotify.control','media.control','app.open'].includes(direct.action))return {kind:'direct',...direct,text};
    let query=commandText(text).toLowerCase().replace(/'/g,'').replace(/\b(?:music|sound|audio|system|computer) volume\b/g,'volume');
    query=query.replace(/^(?:turn|put) (up|down) (?:the )?(volume|music|sound)(.*)$/,'turn the $2 $1$3')
      .replace(/^(increase|raise|decrease|lower) (?:the )?(volume|music|sound)(.*)$/,(_,verb,item,tail)=>'turn the '+item+' '+(/increase|raise/.test(verb)?'up':'down')+tail)
      .replace(/^(volume|music|sound) (up|down)(.*)$/,'turn the $1 $2$3')
      .replace(/ (?:a little|a bit)$/,'');
    if(/^(?:(?:what(?:s| is)|show|check) (?:the |my |current )?)?(?:volume|volume level)$/.test(query))return {kind:'local',action:'volume-status'};
    const relative=/^(?:turn (?:the )?(?:volume|music|sound) (up|down)|(?:make (?:the )?(?:music|sound) )?(louder|quieter))(?: (?:by )?(\d{1,2})(?: percent|%)?)?$/.exec(query);
    if(relative)return {kind:'direct',action:'audio.adjust',delta:(/up|louder/.test(relative[1]||relative[2])?1:-1)*Number(relative[3]||10),text};
    const followUp=availabilityContext&&this.overseerrRequests&&parsePlexAvailabilityFollowUp(input,{spoken});
    if(followUp)return {kind:'local',action:'overseerr-availability',args:followUp};
    return null;
  }
  cancel(){
    const operation=this.discordOperation;
    const current=operation&&operation.generation===this.generation;
    this.generation=(this.generation||0)+1;
    operation?.abort.abort();
    if(current)this.showCard(discordCard('Cancelled','circle-help'));
  }
  volumeCard(state,generation=this.generation){if(generation!==this.generation)return "";const card={kind:'utility',text:state.muted?'Muted':state.level+'%',detail:'Volume',icon:state.muted?'volume-x':'volume-2'};this.showCard(card);return state.muted?'Sound is muted.':`Volume is ${state.level}%.`;}
  mediaCard(fallback){const media=this.spotify.snapshot();this.clearCard();this.refreshMedia();if(!media.available||!media.title)this.showCard({kind:'utility',text:fallback||'No track playing',detail:'Music',icon:'music'});return media;}
  async run(input,chatId,context={}){
    const route=context.route??this.match(input);if(!route)return {handled:false};
    const discord=route.action.startsWith('discord.');
    if(discord&&this.discordOperation)return {handled:true,error:true,reply:'A Discord command is already running. Try again when it finishes.'};
    const generation=this.generation=(this.generation||0)+1;
    const show=(card,duration)=>{if(generation===this.generation)this.showCard(card,duration);};
    try{
      let reply,confirmation;
      switch(route.action){
        case 'sticky-note.create':
          await this.stickyNotes.create(route.args);
          return {handled:true,reply:route.args.text?'Created your sticky note.':'Opened a blank sticky note. Type in it and drag its top edge to move it.'};
        case 'drawing.scope':
          await this.drawingScope(route.args);
          return {handled:true,reply:route.args.global?'This drawing will stay visible across apps.':'This drawing will only show on its original app.'};
        case 'whatsapp-draft':{
          if(context.hasAttachments)return {handled:true,error:true,reply:'Cody’s WhatsApp plugin supports text messages. Remove the attachments and try again.'};
          return {handled:true,...await this.whatsappDrafts.submit(route.args,{signal:context.signal})};
        }
        case 'overseerr-availability':return {handled:true,...await this.overseerrRequests.lookup(route.args)};
        case 'rgb.open':
          if(this.rgbLighting.pluginEnabled===false)return {handled:true,reply:RGB_DISABLED_MESSAGE};
          this.openRgbPanel();
          return {handled:true,reply:'Opened RGB controls.'};
        case 'rgb.color':{
          if(this.rgbLighting.pluginEnabled===false)return {handled:true,reply:RGB_DISABLED_MESSAGE};
          const result=await this.rgbLighting.setColor(route.args.color,undefined,{signal:context.signal});
          if(!result.applied)this.openRgbPanel({scan:false});
          return {handled:true,error:!result.applied,reply:result.message};
        }
        case 'window-choose':{
          reply='Which app should I bring to the front? Say “Switch to Word” or “List open windows”.';
          break;
        }
        case 'text-context-help':{
          // Only an explicit user request triggers native field detection.
          // No field value or selected text is displayed, logged, or sent to a model.
          const current=await this.textContext();
          reply=current?.protected?'That field appears protected. I won’t inspect, rewrite or fill it.':
            current?.editable?'This is an editable field. I can proofread its spelling, or type text you explicitly give me. I will not fill or replace anything automatically.':
            'Select an ordinary editable text field, then ask me again. No text has been changed.';
          show({kind:'utility',text:current?.protected?'Protected field':current?.editable?'Text tools':'No editable field',detail:'Only on request',icon:'pencil'});break;
        }
        case 'self-hosted-plex-sessions':{
          const {count,sessions}=await this.selfHosted.plexSessions({artwork:true});
          if(!count){
            reply='Nobody is watching Plex right now.';
            show({kind:'utility',source:'plex',chatId,text:'Nobody watching Plex',detail:'Your connected server',icon:'play'});
            break;
          }
          const label=count===1?'1 Plex viewing session':`${count} Plex viewing sessions`;
          reply=label+' right now.';
          const viewers=sessions.slice(0,5).map(({viewer,title,showTitle,state})=>
            state==='paused'?`${viewer} paused ${showTitle||title}.`:`${viewer} is watching ${showTitle||title}.`);
          const more=count>viewers.length?` And ${count-viewers.length} more.`:'';
          return {handled:true,reply,confirmation:[reply,...viewers].join(' ')+more,mediaLookup:{sessions,count}};
        }
        case 'self-hosted-plex-recent':{
          const items=await this.selfHosted.plexRecent();
          reply=items.length?'Recently added to Plex: '+items.slice(0,8).map(s=>s.title).join('; ')+'.':'No recently added Plex media found.';
          show({kind:'utility',text:'Recently added',detail:'Plex',icon:'film'});break;
        }
        case 'self-hosted-overseerr-requests':{
          const items=await this.selfHosted.overseerrRequests();
          const recent=items.slice(0,5).map(({title,status})=>'- '+title+' · '+(REQUEST_STATUS[status]||'Status unknown'));
          reply=recent.length?['Recent Overseerr requests',...recent].join('\n'):'No recent Overseerr requests found.';
          show({kind:'utility',text:recent.length+' recent requests',detail:'Overseerr',icon:'list'});break;
        }
        case 'self-hosted-overseerr-search':{
          const items=await this.selfHosted.overseerrSearch(route.query);
          reply=items.length?'Overseerr results: '+items.slice(0,5).map(x=>x.title+' ('+x.type+')').join('; ')+'.':'No matching movies or TV shows found.';
          show({kind:'utility',text:items.length+' results',detail:'Overseerr',icon:'search'});break;
        }
        case 'app-settings.open':
          this.appSettings.show({tab:route.destination,query:route.query});
          reply=route.query?`Showing Settings results for ${route.query}.`:'Opened C.O.D.Y. settings.';
          break;
        case 'app-settings.change':
          if(route.value!==undefined){
            const saved=this.appSettings.update({[route.key]:route.value});
            if(saved[route.key]!==route.value)throw Error('That value could not be saved.');
          }
          reply=route.reply;
          break;
        case 'assistant-mode':{const result=this.modes.activate(route.id);reply=result.message;show({kind:'utility',text:route.id+' mode',detail:'Assistant mode',icon:'settings'});break;}
        case 'assistant-mode-save':{this.modes.save(route.name);reply=route.name+' mode saved locally.';show({kind:'utility',text:'Mode saved',detail:route.name,icon:'check'});break;}
        case 'background-tasks':if(!this.tasks)throw Error('Background tasks are unavailable.');this.tasks.open();reply='Here are your background tasks.';confirmation='Here are your tasks.';break;
        case 'island-monitors':{const result=await this.monitors.execute(route.monitor);reply=result.reply;confirmation=result.confirmation;this.clearCard();break;}
        case 'screen-capture':{
          const options=route.command==='save-drawings'?{signal:context.signal}:route.captureOptions;
          const result=await this.capture.execute(route.command,options);reply=result.reply;confirmation=result.confirmation;
          if(route.command==='save-drawings'&&result.cancelled){
            this.clearCard();
            return {handled:true,cancelled:true,reply};
          }
          if(result.path){
            const captureKind=route.command==='save-drawings'?'drawing':['screenshot','annotated-screenshot'].includes(route.command)?'screenshot':'recording';
            const text=captureKind==='drawing'?(result.paths.length>1?'Drawings saved':'Drawing saved'):captureKind==='screenshot'?'Screenshot saved':'Recording saved';
            show({kind:'utility',text,detail:'Show in folder',icon:'camera',captureKind});
          }
          else this.clearCard();break;
        }
        case 'rps':{const state=this.rps.act(route.game);reply=state.message;confirmation=this.rps.confirmation(state);this.clearCard();break;}
        case 'time':case 'date':reply=localAnswer(route.action,this.now());show(localCard(route.action,this.now()));break;
        case 'weather':{const result=await this.weather.current(route.weather.location);reply=result.reply;show(result.card);break;}
        case 'weather-forecast':{const result=await this.weather.forecast(route.location);reply=result.reply;show(result.card);break;}
        case 'maths':reply=route.maths.text;show({kind:'utility',text:reply,detail:'Calculator',icon:'calculator'});break;
        case 'timer':reply=this.timer.execute(route.timer,chatId);if(['start','cancel'].includes(route.timer.action))this.clearCard();this.refreshMedia();confirmation=route.timer.action==='start'?'Timer set.':route.timer.action==='cancel'?'Timer stopped.':undefined;break;
        case 'spotify-status':{const media=this.mediaCard();reply=media.available?`${media.playing?'Playing':'Paused'}: ${media.title||'Music'}${media.artist?' — '+media.artist:''}.`:'Open a music player and start a track to show it in the Island.';break;}
        case 'volume-status':reply=this.volumeCard(await this.audioState(),generation);break;
        case 'discord.leave-clarify':{
          reply='Did you mean to leave your Discord call? Say “disconnect from Discord” to leave.';
          show(discordCard('Leave Discord call?','circle-help',reply));
          break;
        }
        case 'discord.voice':case 'discord.share':case 'discord.stop-share':case 'discord.leave':{
          const sharing=route.action==='discord.share';
          const stopping=route.action==='discord.stop-share';
          const leaving=route.action==='discord.leave';
          const {feature,state,picker}=route.args;
          const icon=sharing||stopping||leaving?'external-link':feature==='deafen'?'audio-lines':'mic';
          const progress=stopping?'Stopping share…':leaving?'Disconnecting…':sharing?(picker?'Opening…':'Starting share…'):DISCORD_PROGRESS[feature][state];
          const abort=new AbortController();
          const operation=this.discordOperation={abort,generation};
          const cancelled={handled:true,cancelled:true,reply:'Action cancelled.'};
          try{
            show(discordCard(progress,icon),35000);
            const result=await this.controller.execute(route.action,route.args,{origin:'chat',signal:abort.signal});
            if(abort.signal.aborted||result.cancelled){show(discordCard('Cancelled','circle-help'));return cancelled;}
            if(!result.ok)throw Error(result.error||'Discord did not confirm the action.');
            reply=result.result.reply;
            const {card,micMuted,micChanged}=result.result;
            show({...discordCard(card,icon,reply),micMuted,micChanged});
          }catch(error){
            if(abort.signal.aborted)return cancelled;
            throw error;
          }finally{if(this.discordOperation===operation)this.discordOperation=null;}
          break;
        }
        default:{
          let action=route.action,args=route.args;
          if(action==='text.proofread'){args=context.proofreadTarget?{target:context.proofreadTarget}:{};show({kind:'utility',text:'Checking spelling…',detail:'Keeping your wording',icon:'pencil'});}
          if(action==='audio.adjust'){const state=await this.audioState();const level=Math.max(0,Math.min(100,state.level+route.delta));if(level===state.level)return {handled:true,reply:this.volumeCard(state,generation)};action='audio.set';args={level};}
          if(action==='spotify.control'&&!/\bspotify\b/i.test(route.text)){const media=this.spotify.snapshot();if(media.available&&media.source){action='media.control';args={...args,source:media.source};}}
          if(generation!==this.generation)return {handled:true,cancelled:true,reply:"Action cancelled."};
          const result=await this.controller.execute(action,args,{origin:'chat'});
          if(result.cancelled)return {handled:true,cancelled:true,reply:'Action cancelled.'};
          if(!result.ok)throw Error(result.error||'The action did not complete.');
          if(action.startsWith('system.')){
            reply=result.result.message;confirmation=reply;
            show(action.startsWith('system.brightness.')?brightnessCard(result.result,args.delta):{kind:'utility',text:action==='system.settings.open'?'Settings opened':reply,detail:action==='system.settings.open'?'Windows':'System control',icon:'settings'});
          }
          else if(action.startsWith('audio.')){reply=this.volumeCard(typeof result.result?.level==='number'?result.result:await this.audioState(),generation);confirmation=route.action==='audio.adjust'?(route.delta>0?"Volume up.":"Volume down."):action==='audio.mute'?(args.muted?"Muted.":"Unmuted."):"Volume set.";}
          else if(action==='spotify.control'||action==='media.control'){this.mediaCard(({play:'Playing',pause:'Paused',next:'Next track',previous:'Previous track',toggle:'Playback changed',seek:'Seeked'})[args.command]);reply=args.command==='seek'?`Skipped ${args.seconds<0?'back':'forward'} ${Math.abs(args.seconds)} seconds.`:({play:'Playing.',pause:'Paused.',next:'Skipping to the next track.',previous:'Playing the previous track.',toggle:'Playback changed.'})[args.command];confirmation=({play:'Playing.',pause:'Paused.',next:'Next track.',previous:'Previous track.',toggle:'Done.',seek:'Done.'})[args.command];}
          else if(action==='plezy.play'){reply=`Playing ${result.result?.title||args.title} on Plezy.`;confirmation='Playing.';show({kind:'utility',text:'Playing',detail:result.result?.title||args.title,icon:'play'});this.refreshMedia();}
          else if(action==='app.split'){
            const names=(result.result?.windows?.map(window=>window.app)??args.apps).map(appLabel);
            reply=names.length===2?`Placed ${names[0]} on the left and ${names[1]} on the right.`:`Arranged ${names.join(', ')} in a grid.`;
            confirmation='Done.';this.showCompact();show({kind:'utility',text:'Split screen',detail:names.join(' + '),icon:'external-link'});
          }
          else if(action==='window.manage'){
            const {app,operation,display,windows}=result.result,name=appLabel(app);
            if(operation==='inspect'){
              reply=windows.length?`${name} has ${windows.length} open ${windows.length===1?'window':'windows'}. ${windows.map(window=>window.title+(window.minimized?' (minimised)':'')).join(', ')}`
                :result.result.running?`${name} is running without an open window.`:`${name} isn't open.`;
            }else if(operation==='move')reply=`Moved ${name} to monitor ${display}.`;
            else reply=`${{focus:'Focused',restore:'Restored',minimize:'Minimised',maximize:'Maximised',resize:'Resized'}[operation]} ${name}.`;
            confirmation=reply;show({kind:'utility',text:operation==='inspect'?'Window status':'Window updated',detail:name,icon:'external-link'});
          }
          else if(action==='window.list'){
            const titles=Array.isArray(result.result)?result.result.map(window=>window.title).filter(Boolean).slice(0,12):[];
            reply=titles.length?'Open windows: '+titles.join(', ')+'.':'No open windows found.';
            confirmation=titles.length?'The open windows are listed in chat.':reply;
            show({kind:'utility',text:'Open windows',detail:titles.length+' shown',icon:'external-link'});
          }
          else if(action==='window.pin'){const name=appLabel(args.app);reply=result.result?.wasOpen===false?`${name} isn't open.`:args.pinned?`${name} pinned on top.`:`${name} unpinned.`;confirmation=reply;this.showCompact();show({kind:'utility',text:result.result?.wasOpen===false?'Not open':args.pinned?'Pinned on top':'Unpinned',detail:name,icon:'external-link'});}
          else if(action==='word.edit'){reply=result.result.message;confirmation=reply;show({kind:'utility',text:'Word updated',detail:result.result.document||'Active document',icon:'file-text'});}
          else if(action==='text.proofread'){reply=result.result.changed?'Spelling fixed.':'No spelling mistakes found.';confirmation=reply;this.showCompact();show({kind:'utility',text:result.result.changed?'Spelling fixed':'Spelling checked',detail:result.result.app||'',icon:'check'});}
          else{reply=action==='app.open'&&result.result?.reused?`Focused the existing ${appLabel(args.app)} window.`:action==='app.open'&&result.result?.focused===true?`Opened ${appLabel(args.app)}.`:`Opening ${appLabel(args.app)}.`;confirmation=reply;show({kind:'utility',text:action==='app.open'&&result.result?.reused?'Focused':result.result?.focused===true?'Opened':'Opening',detail:appLabel(args.app),icon:'external-link'});}
        }
      }
      return {handled:true,reply,confirmation};
    }catch(error){
      const reply=error.message||'That utility is unavailable.';
      const weather=['weather','weather-forecast'].includes(route.action),brightness=route.action.startsWith('system.brightness.');
      const plex=route.action==='self-hosted-plex-sessions';
      show(discord?discordCard('Failed','shield-alert',reply):{kind:weather?'weather':brightness?'brightness':'utility',...(plex?{source:'plex',chatId}:{}),text:plex?'Plex activity unavailable':'Unavailable',detail:weather?'Weather':brightness?'Brightness':plex?'Open chat':'C.O.D.Y.',icon:weather?'cloud-off':'circle-alert',tooltip:reply});
      return {handled:true,reply,error:true};
    }
  }
  // Spoken requests are performed by HeyClicky. Mirror the outcome without
  // replaying actions (especially Next track, volume changes or app launches).
  async observe(input){
    const query=commandText(input).toLowerCase();
    const fallback=/^(?:turn|set|increase|decrease|raise|lower|adjust|make)\b.*\b(?:volume|sound|audio|music)\b/.test(query)?{action:'volume-status'}:/^(?:play|pause|resume|stop|skip|next|previous)\b.*\b(?:music|song|track|spotify)\b/.test(query)?{action:'spotify-status'}:null;
    const target=requestedApp(input);
    const route=this.match(input)||fallback||(target?{action:"app.open",args:{app:target}}:null);if(!route)return;
    const generation=this.generation=(this.generation||0)+1;
    try{
      if(route.action==='volume-status')this.volumeCard(await this.audioState(),generation);
      else if(route.action==='spotify-status')this.mediaCard();
      else if(['time','date','weather','weather-forecast','maths'].includes(route.action))await this.run(input);
      else if(route.action.startsWith('audio.'))this.volumeCard(await this.audioState());
      else if(['spotify.control','media.control'].includes(route.action))this.mediaCard();
      else if(route.action==='app.open'){
        const result=await this.controller.execute('app.list',{}, {origin:'chat'});
        if(generation!==this.generation)return;
        if(result.ok&&Array.isArray(result.result)&&result.result.some(window=>matchesApp(window,route.args.app)))this.showCard({kind:'utility',text:'Opened',detail:appLabel(route.args.app),icon:'external-link'});
      }
      
    }catch{}
  }
}
module.exports={IslandUtilities};
