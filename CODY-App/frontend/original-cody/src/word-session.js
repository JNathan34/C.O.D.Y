'use strict';
const path=require('node:path');
const {wordIntent,directPlan,requestedPaths,validatePlan,referenceLayout}=require('./control/word-document');
const {WORD_TARGET,parseWordCommand,parseWordInsertion}=require('./control/word-edit');
const {isImageAttachment}=require('./attachments');
const {commandText}=require('./command-text');
const {revisionTarget,bulletRequest,bulletText}=require('./control/word-text-edits');
const {naturalWordRequest}=require('./word-language');

const DraftWithoutTopic=/^(?:put|add|insert) (?:some )?(?:pictures|photos|images) and (?:some )?(?:words|text) (?:in|into) (?:this|the|my) (?:Word )?document(?:[,.]?\s+(?:and )?make it look like a (?:proper|professional) document)?[.!]?$/i;
const TargetPhrase='(?:in|into|inside|to|for)\\s+'+WORD_TARGET;
const WordDestination=new RegExp('(?:^'+TargetPhrase+'\\s*,\\s*|\\s+'+TargetPhrase+'(?=$|[,;]|\\s+(?:about|on|and|then)\\s))','i');
const AboutCody=/^(?:about\s+)?(?:yourself|you|c\.?o\.?d\.?y\.?)$/i;
const Proceed=/^(?:(?:yes|ok|okay)[, ]+)?(?:please )?(?:just )?(?:do (?:it|that)|go ahead)$/i;
const Retry=/^(?:please )?try(?: it)? again$/i;
const DefaultDraft=/^(?:introduce yourself|(?:write|draft|compose|type|add|insert) (?:something|some (?:stuff|text|words)|(?:a |an )?(?:brief |short )?introduction)(?: (?:introducing yourself|about (?:yourself|you|c\.?o\.?d\.?y\.?)))?)$/i;
const TopicRequest=/^(?:tell me (?:more )?about|describe(?: to me)?|explain(?: to me)?|say something about|(?:write|draft|compose)(?: me)? about)\s+(.+)$/i;
const CompoundEdit=/(?:\b(?:and|then)\s+|[,;]\s*)(?:then\s+)?(?:please\s+)?(?:save|export|format|replace|revise|insert|add|bold|underline|delete|move|open|make|use)\b|\b(?:instead of|replace|rewrite|revise|at the end|at the top|heading|page break|attached|bullet points)\b/i;
const InlineWordDraft=/^(?:write|type|put|add|insert)\s+(?:in|into|inside|on|onto)\s+(?:(?:this|the|my|a)\s+)?(?:Word\s+)?(?:document|doc)\s+(.+)$/i;
const Introduction='Hi, I’m C.O.D.Y., a Windows desktop assistant. You can talk to me or type a request. I can help you draft text, explain what’s on your screen, and point out details with drawings.';

function titleRequest(text){
  return /^(?:add|insert|create|give|put)(?: me)? (?:some |suitable |appropriate |a |the )?(?:titles?|headings?|section headings|titles and headings|headings and titles)(?: (?:to|in|into|for|on) (?:this|the|my|current|open) (?:Word )?doc(?:ument)?)?[.!?]*$/i.test(commandText(text,{imperativeOnly:true}));
}
function titlePlan(plan,paragraphs){
  const groups=[],available=new Set(paragraphs.map(p=>p.number));
  for(let i=0;i<plan.steps.length;i++){
    const step=plan.steps[i];
    if(!available.has(step.paragraph)||step.through!==undefined)throw Error('The heading plan targeted a paragraph outside the document context. No change was made.');
    if(step.type==='format'&&step.scope==='paragraph'&&/^(?:title|heading[1-9])$/.test(step.style))groups.push({paragraph:step.paragraph,steps:[step]});
    else if(step.type==='select'&&step.scope==='paragraph'){
      const heading=plan.steps[++i];
      if(!heading||heading.type!=='paragraph'||!heading.text?.trim()||/[\r\n]/.test(heading.text)||!/^(?:title|heading[1-9])$/.test(heading.style))throw Error('Word did not return a complete heading insertion. No change was made.');
      groups.push({paragraph:step.paragraph,steps:[step,heading]});
    }else throw Error('The heading plan would change more than titles and headings. No change was made.');
  }
  if(new Set(groups.map(g=>g.paragraph)).size!==groups.length)throw Error('Word returned overlapping heading targets. No change was made.');
  // Apply from the end so insertions never shift a later original target.
  return {steps:groups.sort((a,b)=>b.paragraph-a.paragraph).flatMap(g=>g.steps)};
}

function answerTransfer(text,wordSelected=false){
  const command=commandText(text,{imperativeOnly:true});
  const destination=new RegExp('\\s+(?:in|into|to|inside|onto)\\s+'+WORD_TARGET+'(?:\\s*,?\\s*please)?[.!?]*$','i');
  if(!destination.test(command)&&!wordSelected)return null;
  const request=command.replace(destination,'').replace(/[.!?]+$/,'').trim();
  const match=/^(?:put|place|add|insert|copy|transfer|send|move|write|type|include)\s+(.+)$/i.exec(request);
  if(!match||/["“”]/.test(match[1]))return null;
  const subject=match[1].replace(/what you (?:just )?(?:said|told me|explained|showed me)/i,'the answer');
  if(!/\b(?:it|that|this|everything|answer|response|explanation|text|words|drawings?|diagrams?|illustrations?|pictures?|photos?|images?)\b/i.test(subject))return null;
  if(!/^(?:(?:it|that|this|everything|all|of|the|your|previous|last|whole|full|entire|just|given|above|answer|response|explanation|text|words|drawing|drawings|diagram|diagrams|illustration|illustrations|picture|pictures|photo|photos|image|images|sources|references|and|with|including|too|also|as|well|only|without|no)\s*)+$/i.test(subject))return null;
  const visual=/\b(?:drawings?|diagrams?|illustrations?|pictures?|photos?|images?)\b/i.test(subject);
  const words=/\b(?:answer|response|explanation|text|words)\b/i.test(subject);
  const textOnly=/\b(?:without|no)\b/i.test(subject)||/\b(?:only|just)\b/i.test(subject)&&words||
    /\b(?:text|words)\b/i.test(subject)&&!visual;
  return {text:!visual||words||/\b(?:it|that|this|everything)\b/i.test(subject),visuals:!textOnly};
}

function simpleDraft(text,{explicitWord=false}={}){
  const command=commandText(text,{imperativeOnly:true});
  const request=command.replace(WordDestination,' ').replace(/ +/g,' ').trim();
  // Destination-first requests such as “type in the document the difference
  // between …” are prose drafts, not ambiguous document-edit plans.
  const inline=InlineWordDraft.exec(request);
  if(inline?.[1]?.trim())return 'prose';
  if(explicitWord&&request===command)return null;
  if(/^(?:write|draft|compose)$/i.test(request))return 'needs-topic';
  if(/^type$/i.test(request))return 'needs-text';
  if(DefaultDraft.test(request))return 'introduction';
  const topic=TopicRequest.exec(request);
  if(topic&&!/^(?:what(?:'s|\s+is|\s+was)\b|the contents?\b)/i.test(topic[1])){
    if(AboutCody.test(topic[1]))return 'introduction';
    return CompoundEdit.test(request)?'plan':'prose';
  }
  // Restrict the prose-only route to requests for new writing. Compound edits,
  // formatting, saving and revisions still use the existing Word planner.
  if(!CompoundEdit.test(request)&&
     /^(?:write|draft|compose|type|add) (?:me )?(?:something|some (?:text|words)|(?:a |an |one |two |three |\d+ )?(?:(?:brief|short|long|detailed) )?(?:sentences?|paragraphs?|introduction|note|report|essay|story|poem|letter|summary|description)) (?:about|on) .+/i.test(request))
    return 'prose';
  return null;
}

class WordSession {
  natural(text,messages,currentMessageId){return this.controller?naturalWordRequest(text,messages,currentMessageId):null;}
  constructor({controller,engine,canDraft=()=>true,readReferenceLayout=referenceLayout,prepareImages=async images=>images}){
    Object.assign(this,{controller,engine,canDraft,readReferenceLayout,prepareImages});
    this.pending=new Map();
  }
  matches(text,chatId,capabilityId,localRoute){
    if(!this.controller||capabilityId&&capabilityId!=='plugin:word')return false;
    if(capabilityId==='plugin:word'&&parseWordCommand(text))return false;
    if(localRoute)return false;
    if(answerTransfer(text,capabilityId==='plugin:word'))return true;
    if(parseWordInsertion(text,{wordSelected:false}))return true;
    if(simpleDraft(text,{explicitWord:true}))return true;
    if(directPlan(text))return true;
    return wordIntent(text,capabilityId==='plugin:word',this.pending.has(chatId));
  }
  transfer(text,messages,currentMessageId,wordSelected=false){
    if(!this.controller)return null;
    const requested=answerTransfer(text,wordSelected);
    if(!requested)return null;
    const history=Array.isArray(messages)?messages:[];
    const currentIndex=currentMessageId?history.findIndex(message=>message.id===currentMessageId):-1;
    const recent=history.slice(0,currentIndex<0?history.length:currentIndex);
    let answer;
    for(let index=recent.length-1;index>=0;index--){
      const message=recent[index];
      if(message.role!=='assistant'||!message.text?.trim())continue;
      if(message.wordTransferSourceId){
        answer=recent.find(source=>source.id===message.wordTransferSourceId);
        break;
      }
      const request=recent.slice(0,index).findLast(item=>item.role==='user');
      if(request&&answerTransfer(request.text,request.mention?.id==='plugin:word'))continue;
      answer=message;
      break;
    }
    if(!answer)return {reply:'Ask me a question first, then tell me to put the answer in Word.'};
    return {...requested,source:answer};
  }
  bulletFollowUp(text,messages,currentMessageId,wordSelected=false){
    if(!this.controller)return null;
    const request=bulletRequest(text);
    if(!request)return null;
    if(!request.previous)return {target:request};
    const history=Array.isArray(messages)?messages:[];
    const current=currentMessageId?history.findIndex(message=>message.id===currentMessageId):-1;
    const recent=history.slice(0,current<0?history.length:current).slice(-8);
    const previous=recent.findLast(message=>message.role==='user'&&!bulletRequest(message.text));
    const source=recent.findLast(message=>message.role==='assistant'&&message.wordEdit);
    if(!wordSelected&&!wordIntent(text)&&previous&&!wordIntent(previous.text)&&
       !/\b(?:answer|write|type|put)\b.*\bin (?:the |my |this )?Word\b/i.test(previous.text)&&
       !/^(?:help|ok|okay|yes|do it|go ahead|thanks)[.!?]*$/i.test(previous.text)&&
       (!source||recent.indexOf(previous)>recent.indexOf(source)))return null;
    const wordContext=source||wordIntent(previous?.text||'')||recent.some(message=>
      (message.role==='user'&&/\b(?:answer|write|type|put)\b.*\bin (?:the |my |this )?Word\b/i.test(message.text))||
      (message.role==='assistant'&&/\bI(?:['’]ll| will| can) (?:type|write|replace|put)\b.*\bin Word\b/i.test(message.text)));
    if(!wordSelected&&!wordContext&&!wordIntent(text))return null;
    return {source:source?.wordEdit};
  }
  followUp(text,messages,currentMessageId){
    if(!this.controller||!Array.isArray(messages))return null;
    const command=commandText(text,{imperativeOnly:true});
    if(!Proceed.test(command)&&!Retry.test(command))return null;
    const currentIndex=currentMessageId?messages.findIndex(message=>message.id===currentMessageId):-1;
    const recent=messages.slice(0,currentIndex<0?messages.length:currentIndex).slice(-8);
    let original=-1;
    for(let index=recent.length-1;index>=0;index--){
      const message=recent[index];
      if(message.role!=='user')continue;
      const priorCommand=commandText(message.text,{imperativeOnly:true});
      if(Proceed.test(priorCommand)||Retry.test(priorCommand))continue;
      original=index;break;
    }
    if(original<0)return null;
    const prior=recent[original];
    if(prior.attachments?.length||prior.mention&&prior.mention.id!=='plugin:word'||
       !['introduction','prose'].includes(simpleDraft(prior.text,{explicitWord:true})))return null;
    const replies=recent.slice(original+1).filter(message=>message.role==='assistant').map(message=>message.text);
    if(replies.some(reply=>/^Updated .+ using local Word commands\./i.test(reply)))
      return {reply:'I already updated the Word document. Tell me what else you’d like me to write or change.'};
    const last=replies.at(-1)||'';
    if(/^(?:Open Microsoft Word and choose a document first|Choose an open Word document|Choose an editable, unprotected Word document|C\.O\.D\.Y\. did not return a complete (?:Word editing plan|draft for Word))\b/i.test(last))
      return {text:prior.text};
    if(replies.some(reply=>/^I didn.t fill that in, that field didn.t look safe to type into\./i.test(reply)||
                            /^C\.O\.D\.Y\.[’']s chat box has focus/i.test(reply)))
      return {text:prior.text,requireEmpty:true};
    return {reply:'Check Word for any text from the earlier attempt, then resend what you want me to write.'};
  }
  ask(chatId,question,text,target,files,kind){
    if(!this.pending.has(chatId)&&this.pending.size>=30)this.pending.delete(this.pending.keys().next().value);
    this.pending.set(chatId,{text,target,files,kind});
    return {reply:question,question:true};
  }
  async run({chatId,text,files=[],signal,wordSelected=false,retry=null,transfer=null,bullets=null,natural=null,onProgress=()=>{}}){
    if(/^\s*(?:cancel|never mind|stop)\s*[.!]?$/i.test(text)){
      this.pending.delete(chatId);
      return {reply:'Word request cancelled.',cancelled:true};
    }
    if(signal?.aborted)return {cancelled:true,reply:'Word request cancelled.'};
    if(natural?.reply)return {reply:natural.reply};
    if(bullets){
      const snapshot=await this.controller.readWord();
      let target=bullets.target,original;
      if(!target&&bullets.source){
        const source=bullets.source;
        if(source.fullName!==snapshot.target.fullName||source.window!==snapshot.target.window||source.fingerprint!==snapshot.target.fingerprint)
          return {reply:'The Word document changed since I wrote that answer. Select the answer in Word, then ask me to put the selected text in bullet points.'};
        target={scope:'range',start:source.start,end:source.end,expectedText:source.text};original=source.text;
      }
      target??={scope:'selection'};
      if(target.scope==='selection'){
        if(snapshot.target.start===snapshot.target.end)return {reply:'Select the answer text in Word, then ask me to put the selected text in bullet points. I can do this with direct Word commands.'};
        if(snapshot.context.selectionTruncated)throw Error('Select a shorter answer to put in bullet points.');
        original=snapshot.context.selectedText;
      }else if(target.scope==='paragraph'){
        const first=target.paragraph??snapshot.context.currentParagraph,parts=[];
        if(!Number.isInteger(first))throw Error('Select the answer paragraphs in Word first.');
        for(let number=first;number<=(target.through??first);number++){
          const paragraph=snapshot.context.paragraphs.find(item=>item.number===number);
          if(!paragraph||paragraph.truncated)throw Error('Select a shorter answer to put in bullet points.');
          parts.push(paragraph.text);
        }
        original=parts.join('\r');
      }
      const plan=validatePlan({steps:[{type:'replace',...target,text:bulletText(original),list:'bullet'}]});
      if(signal?.aborted)return {cancelled:true,reply:'Word request cancelled.'};
      onProgress('Replacing the answer with bullet points in Word…');
      const result=await this.controller.execute('word.document',{plan,target:snapshot.target,images:[],paths:[],allowSave:false},{origin:'chat',signal,humanTask:text});
      if(result.cancelled)return {cancelled:true,reply:'Word edits cancelled.'};
      this.pending.delete(chatId);
      return {reply:`Replaced the answer with bullet points in ${result.result.document} using direct Word commands.`,result:result.result};
    }
    if(retry?.reply)return {reply:retry.reply};
    if(transfer){
      if(transfer.reply)return {reply:transfer.reply};
      if(files.length)throw Error('Remove attached files before copying the previous answer to Word.');
      if(transfer.visuals&&transfer.source.wordImages===null)
        throw Error('The drawings from that answer could not be saved. Ask Cody to redraw them before inserting the answer with its images.');
      const images=transfer.visuals?await this.prepareImages(transfer.source.wordImages||[]):[];
      if(!transfer.text&&!images.length)return {reply:'That answer has no saved drawings or images to insert. Ask me to include its text instead.'};
      const steps=[];
      if(transfer.text)steps.push({type:'paragraph',text:transfer.source.text,style:'normal'});
      for(let image=0;image<images.length;image++){
        if(image>0)steps.push({type:'paragraph',text:'',style:'normal'});
        steps.push({type:'picture',image,wrap:'inline',align:'left',width:432});
      }
      const plan={steps};
      validatePlan(plan,{images});
      const snapshot=await this.controller.readWord();
      if(signal?.aborted)return {cancelled:true,reply:'Word request cancelled.'};
      onProgress('Inserting the answer in Word…');
      const result=await this.controller.execute('word.document',{plan,target:snapshot.target,images,paths:[],allowSave:false},
        {origin:'chat',signal,humanTask:text});
      if(result.cancelled)return {cancelled:true,reply:'Word edits cancelled.'};
      this.pending.delete(chatId);
      return {reply:`Added ${transfer.text?'the answer':''}${transfer.text&&images.length?' and ':''}${images.length?`${images.length} ${images.length===1?'image':'images'}`:''} to ${result.result.document}.`,
        result:result.result,sourceId:transfer.source.id};
    }
    if(retry?.text)text=retry.text;
    const literal=parseWordInsertion(text,{wordSelected});
    if(literal){
      if(files.length)throw Error('Remove attached files before typing exact text in Word.');
      onProgress('Inserting text in Word…');
      const result=await this.controller.execute(literal.action,literal.args,{origin:'chat',signal,humanTask:text});
      if(result.cancelled)return {cancelled:true,reply:'Word edits cancelled.'};
      this.pending.delete(chatId);
      return {reply:result.result.message,result:result.result};
    }
    const direct=natural?.plan||directPlan(text,files);
    const creating=direct?.steps[0].type==='new-document'||/\b(?:create|make|start|open|write|draft)\b.*\b(?:new|blank)(?: Word)? document\b/i.test(text);
    const pending=this.pending.get(chatId);
    const newRequest=wordIntent(text)||simpleDraft(text,{explicitWord:true});
    const previous=direct||creating||pending?.kind==='topic'&&newRequest?null:pending;
    const snapshot=creating&&!direct?{target:null,context:{document:'New document',paragraphs:[],paragraphCount:0,selectedText:'',pictureCount:0,inlinePictureCount:0,creatingNewDocument:true}}:
      ['open','new-document'].includes(direct?.steps[0].type)?null:await this.controller.readWord();
    let focus;
    if(natural){
      if(natural.context.fullName!==snapshot.target.fullName||natural.context.window!==snapshot.target.window)
        return {reply:'Choose the Word document we were editing, or tell me the change you want in the current document.'};
      if(['focus','revision'].includes(natural.kind)){
        if(snapshot.target.start!==snapshot.target.end){
          if(snapshot.context.selectionTruncated)throw Error('Select a shorter section for this change.');
          focus={scope:'selection'};
        }else if(natural.source){
          const source=natural.source;
          if(source.fingerprint!==snapshot.target.fingerprint)return {reply:'The answer changed since my last edit. Select the text you mean in Word, then ask again.'};
          focus={scope:'range',start:source.start,end:source.end,expectedText:source.text};
        }else return {reply:'Select the text you mean in Word, then ask for the change. I can apply it directly.'};
      }
    }
    if(retry?.requireEmpty&&(snapshot.context.truncated||!Array.isArray(snapshot.context.paragraphs)||
       snapshot.context.paragraphs.some(paragraph=>paragraph.text.trim())||snapshot.context.pictureCount||snapshot.context.inlinePictureCount))
      return {reply:'The Word document already has content. Check the earlier attempt, then resend what you want added.'};
    if(/^(?:read|show)(?: me)? (?:(?:the|my|this|current) )?(?:Word )?(?:document|selected text)[.!]?$/i.test(text)){
      const reply=/selected text/i.test(text)?snapshot.context.selectedText:snapshot.context.paragraphs.map(paragraph=>paragraph.text).join('');
      return {reply:reply||'The selected document text is empty.',context:snapshot.target};
    }
    if(previous&&snapshot&&
      (previous.target.window!==snapshot.target.window||previous.target.fullName!==snapshot.target.fullName||
       previous.target.fingerprint!==snapshot.target.fingerprint||previous.target.start!==snapshot.target.start||
       previous.target.end!==snapshot.target.end)){
      this.pending.delete(chatId);
      throw Error('The Word document changed since the previous request. Send the complete request for the intended document.');
    }
    const request=previous?previous.text+'\nFollow-up from the user\n'+text:text;
    const addingTitles=titleRequest(text);
    if(addingTitles&&!snapshot.context.paragraphs?.some(p=>p.text?.trim()))
      return this.ask(chatId,'The document is empty. What should it be about?',request,snapshot.target,files,'topic');
    const revision=natural?.kind==='revision'?focus:revisionTarget(request);
    if(!direct&&revision?.scope==='selection'){
      if(snapshot.target.start===snapshot.target.end)return {reply:'Select the text you want rewritten in Word, then ask again.'};
      if(snapshot.context.selectionTruncated)throw Error('Select a shorter section to rewrite; the selected text exceeds the document context limit.');
    }
    if(!direct&&revision?.scope==='paragraph'){
      const first=revision.paragraph??snapshot.context.currentParagraph;
      if(!Number.isInteger(first))throw Error('The current paragraph is outside the document context. Select the text in Word and ask to rewrite the selection.');
      for(let number=first;number<=(revision.through??first);number++){
        const source=snapshot.context.paragraphs?.find(item=>(item.number??item.paragraph)===number);
        if(!source||source.truncated)throw Error('That paragraph is outside the complete document context. Select a shorter section in Word to rewrite.');
      }
    }
    if(request.length>25000)throw Error('Use a shorter document request.');
    const attachments=[...new Set([...(previous?.files||[]),...files])];
    const images=requestedPaths(request,attachments).filter(isImageAttachment);
    let plan=direct,note='';
    let draftingRequest=request;
    if(addingTitles)draftingRequest='Add suitable titles and section headings to the existing Word document using the numbered paragraphs in context. Infer concise wording from the existing content; choose the titles yourself. This is the complete requested change. Preserve every existing body paragraph, question, answer and image. Use format steps with scope paragraph and explicit paragraph number to style an existing heading. To insert a new heading, use select with scope paragraph and its ORIGINAL paragraph number, then one paragraph step with the generated title text and style title or heading1/heading2. Use title for the main title. Do not return a generic question asking what to change or asking for the titles. Do not delete or replace body text. User request: '+text;
    let draftKind=!previous&&!attachments.length&&!images.length?simpleDraft(request):null;
    if(previous?.kind==='topic'&&!attachments.length){
      const followUp=commandText(text,{imperativeOnly:true});
      if(Retry.test(followUp))return {reply:'What should I write about in the Word document?',question:true};
      draftKind=AboutCody.test(followUp)||Proceed.test(followUp)?'introduction':'prose';
      draftingRequest='Write a short draft for the open Word document. Topic supplied by the user: '+text;
    }
    if(!plan&&draftKind==='needs-topic')
      return this.ask(chatId,'What should I write about in the Word document?',request,snapshot.target,attachments,'topic');
    if(!plan&&draftKind==='needs-text')
      return {reply:'Send the exact text in quotes, for example: Type “Hello world” in Word.'};
    if(!plan&&draftKind==='introduction')plan={steps:[{type:'paragraph',text:Introduction,style:'normal'}]};
    if(!plan){
      if(!this.canDraft())throw Error('Choose C.O.D.Y.’s built-in AI connection to draft Word content.');
      const context={...snapshot.context,...(revision?{revisionTarget:revision}:{}),...(natural?{followUp:{request:natural.request,focusTarget:focus||null}}:{})};
      const references=attachments.filter(file=>/\.(?:docx?|rtf|odt|pdf|txt|md)$/i.test(file));
      if(!previous&&!references.length&&DraftWithoutTopic.test(text.trim())&&context.paragraphs?.every(paragraph=>!paragraph.text.trim())&&
        !context.pictureCount&&!context.inlinePictureCount){
        return this.ask(chatId,'What should the document be about?',request,snapshot.target,attachments);
      }
      onProgress('Drafting content for Word…');
      if(references.length){
        if(!this.controller.permissions().filesRead)throw Error("Permission 'filesRead' is disabled");
        const layouts=[];
        for(const file of references.filter(file=>/\.docx$/i.test(file)).slice(0,3)){
          try{layouts.push(await this.readReferenceLayout(file));}
          catch{throw Error(`Could not read the layout in ${path.basename(file)}. Attach a readable .docx reference or describe the formatting you want.`);}
        }
        if(layouts.length&&JSON.stringify({...context,referenceLayouts:layouts}).length<=55000)context.referenceLayouts=layouts;
        const reference=await this.engine.request('attachments-text',{files:references});
        const available=Math.max(0,55000-JSON.stringify(context).length);
        let excerpt=String(reference.context||'').slice(0,available);
        while(excerpt&&JSON.stringify(excerpt).length>available)excerpt=excerpt.slice(0,Math.floor(excerpt.length/2));
        context.reference=excerpt;
      }
      if(signal?.aborted)return {cancelled:true,reply:'Word request cancelled.'};
      let generated=await this.engine.request('word-plan',{
        text:draftingRequest,context:JSON.stringify(context),
        assets:JSON.stringify(images.map((file,index)=>({index,name:path.basename(file)}))),
        insertOnly:draftKind==='prose'
      });
      if(signal?.aborted)return {cancelled:true,reply:'Word request cancelled.'};
      if(addingTitles&&!Array.isArray(generated.steps)){
        generated=await this.engine.request('word-plan',{text:draftingRequest+' Return the supported steps now. The existing document supplies the topic and targets.',context:JSON.stringify(context),assets:'[]',insertOnly:false});
        if(signal?.aborted)return {cancelled:true,reply:'Word request cancelled.'};
        if(!Array.isArray(generated.steps))throw Error('C.O.D.Y. could not generate a heading plan for this document. No change was made.');
      }
      if(typeof generated.question==='string'&&!generated.steps){
        if(!generated.question.trim()||generated.question.length>1000)throw Error('Word returned an invalid clarification.');
        return this.ask(chatId,generated.question,request,snapshot.target,attachments);
      }
      if(typeof generated.answer==='string'&&!generated.steps){
        this.pending.delete(chatId);
        return {reply:generated.answer.slice(0,16000),context:snapshot.target};
      }
      if(typeof generated.unsupported==='string'&&!generated.steps){
        this.pending.delete(chatId);
        return {reply:'The direct Word editor could not apply this request. '+generated.unsupported.trim().slice(0,600)+' Tell me which text or part of the document you want changed.',context:snapshot.target};
      }
      plan=addingTitles?titlePlan(generated,snapshot.context.paragraphs):generated;
      if(revision&&Array.isArray(plan.steps)){
        const writes=plan.steps.filter(step=>['save','save-as','export-pdf'].includes(step.type));
        const edits=plan.steps.filter(step=>!writes.includes(step));
        if(edits.length!==1||!['replace','paragraph'].includes(edits[0].type))
          throw Error('The Word rewrite did not target a single existing section. Nothing was changed; try a more specific rewrite request.');
        const step=edits[0];
        if(typeof step.text!=='string'||!step.text.trim())
          throw Error('The rewrite returned no revised text. Your Word document was left unchanged.');
        if(!natural&&(step.paragraph!==undefined&&step.paragraph!==revision.paragraph||
           step.through!==undefined&&step.through!==revision.through||
           step.scope!==undefined&&step.scope!==revision.scope))
          throw Error('The rewrite targeted different text. Your Word document was left unchanged.');
        // A prose-only response must revise the requested range, never append a
        // new paragraph or reset the existing paragraph style to Normal.
        plan={...plan,steps:[{...(step.type==='replace'?step:{text:step.text}),type:'replace',...revision},...writes]};
      }
      note=typeof generated.note==='string'?generated.note.slice(0,1000):'';
    }
    const paths=requestedPaths(request,attachments);
    if(creating&&plan.steps[0]?.type!=='new-document')plan={...plan,steps:[{type:'new-document'},...plan.steps]};
    if(!creating&&plan.steps.some(step=>step.type==='new-document'))throw Error('Ask for a new Word document before creating one.');
    if(focus&&natural?.kind==='focus'){
      const writes=plan.steps.filter(step=>['save','save-as','export-pdf'].includes(step.type));
      const steps=plan.steps.filter(step=>step.type!=='select'&&!writes.includes(step));
      if(!steps.length||steps.some(step=>!(natural.deleting?['delete']:['format','replace','table','comment','footnote','endnote']).includes(step.type)))
        throw Error('That plan would change more than the text you referred to. Select the intended text and describe the change.');
      plan={steps:[...steps.map(step=>{const {paragraph,through,start,end,expectedText,...rest}=step;return {...rest,...focus,...(step.type==='table'?{replaceSource:true}:{})};}),...writes]};
    }
    if(/\b(?:and|then) save(?: it| that| this| the document)?[.!?]*$/i.test(request)&&!plan.steps.some(step=>['save','save-as','export-pdf'].includes(step.type)))plan.steps.push({type:'save'});
    const allowSave=/\b(?:save|export)\b/i.test(request);
    // Validate model output before asking the controller to apply its own checks.
    validatePlan(plan,{images,paths,allowSave});
    if(signal?.aborted)return {cancelled:true,reply:'Word request cancelled.'};
    onProgress('Applying edits in Word…');
    const result=await this.controller.execute('word.document',{
      plan,target:snapshot?.target,images,paths,allowSave
    },{origin:'chat',signal,humanTask:request});
    if(result.cancelled)return {cancelled:true,reply:'Word edits cancelled.'};
    this.pending.delete(chatId);
    return {reply:`Updated ${result.result.document} using local Word commands.`+(note?' '+note:''),result:result.result};
  }
}
module.exports={WordSession};
