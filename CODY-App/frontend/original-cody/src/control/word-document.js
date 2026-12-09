'use strict';
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {runPowerShell,psQuote}=require('./windows');
const {parseTextEdit,revisionTarget,validateTextTarget}=require('./word-text-edits');

const STYLES=new Set(['normal','title','subtitle','heading1','heading2','heading3','heading4','heading5','heading6','heading7','heading8','heading9','label']);
const ALIGNMENTS=new Set(['left','center','right','justify']);
const SCOPES=new Set(['cursor','selection','paragraph','document','append','range']);
const bounded=(value,min,max,label)=>{if(!Number.isFinite(value)||value<min||value>max)throw Error('Invalid Word '+label+'.');return value;};
const index=(value,max=120)=>{if(!Number.isInteger(value))throw Error('Choose a whole Word index.');return bounded(value,1,max,'index');};
const textValue=(value,max=25000)=>{if(typeof value!=='string'||value.length>max||/[\u0000\u0001\u0007]/.test(value))throw Error('Invalid Word text.');return value;};
function scopeTarget(step,fallback='cursor'){
  const scope=step.scope??fallback;
  if(!SCOPES.has(scope))throw Error('Choose the Word text to edit.');
  const result={scope};
  if(scope==='range')return {...result,...validateTextTarget({...step,scope})};
  if(step.paragraph!==undefined)result.paragraph=index(step.paragraph);
  if(step.through!==undefined){result.through=index(step.through);if(!result.paragraph||result.through<result.paragraph)throw Error('Choose an ordered paragraph range.');}
  return result;
}
// PowerShell cannot read Electron's virtual ASAR filesystem.
const SCRIPT=path.join(__dirname,'../../windows/word-document.ps1').replace('app.asar'+path.sep,'app.asar.unpacked'+path.sep);

function wordIntent(text,selected=false,pending=false){
  if(selected||pending)return true;
  if(parseTextEdit(text)||revisionTarget(text))return true;
  if(/\b(?:this|my|the current|the open) (?:Word )?doc(?:ument)?\b/i.test(text)&&
     !/^(?:what can|how (?:do|can|does|would)|explain how|tell me how)\b/i.test(text))return true;
  if(/\b(?:picture|photo|image)\b.*\b(?:wrap|top right|right side)\b|\b(?:move|put)\b.*\b(?:new|next) page\b|\bformat\b.*\b(?:explanations|paragraphs|labels|spacing)\b/i.test(text))return true;
  return /\b(?:Word (?:doc(?:ument)?|file|window|app)|(?:in|into|using|with|Microsoft) Word|(?:edit|format|save|open) Word|(?:this|my|the|current|open) doc(?:ument)?)\b/i.test(text)&&
    /\b(?:make|create|write|type|draft|compose|introduce|revise|rewrite|rephrase|reword|shorten|expand|simplify|delete|remove|erase|clear|replace|edit|format|read|show|summarise|summarize|answer|fill|finish|complete|correct|fix|check|improve|organise|organize|put|insert|add|append|layout|lay out|picture|photo|wrap|export|save|open|undo|change|set|turn|switch|number|update)\b/i.test(text);
}

function formatting(step){
  const result={};
  if(step.style!==undefined){
    if(!STYLES.has(step.style))throw Error('Unsupported Word paragraph style.');
    result.style=step.style;
  }
  if(step.align!==undefined){
    if(!ALIGNMENTS.has(step.align))throw Error('Unsupported Word alignment.');
    result.align=step.align;
  }
  for(const key of ['bold','italic','underline','strike','superscript','subscript','keepWithNext','pageBreakBefore']){
    if(step[key]!==undefined){
      if(typeof step[key]!=='boolean')throw Error('Invalid Word text formatting.');
      result[key]=step[key];
    }
  }
  for(const [key,min,max] of [['fontSize',6,72],['spaceBefore',0,72],['spaceAfter',0,72],['lineSpacing',1,3],['leftIndent',0,144],['rightIndent',0,144],['firstLineIndent',-72,72]]){
    if(step[key]!==undefined){
      if(!Number.isFinite(step[key])||step[key]<min||step[key]>max)throw Error('Invalid Word spacing or font size.');
      result[key]=step[key];
    }
  }
  if(step.fontName!==undefined){if(!/^[\p{L}\p{N} ._-]{1,80}$/u.test(step.fontName))throw Error('Invalid Word font name.');result.fontName=step.fontName;}
  if(step.color!==undefined){if(!/^#[\da-f]{6}$/i.test(step.color))throw Error('Use a six-digit Word text colour.');result.color=step.color;}
  if(step.highlight!==undefined){if(!['none','yellow','green','cyan','pink','blue','red','grey'].includes(step.highlight))throw Error('Unsupported Word highlight.');result.highlight=step.highlight;}
  if(step.superscript&&step.subscript)throw Error('Choose superscript or subscript.');
  if(step.list!==undefined){
    if(!['none','bullet','number'].includes(step.list))throw Error('Unsupported Word list.');
    result.list=step.list;
  }
  return result;
}

function validatePlan(plan,{images=[],paths=[],allowSave=false}={}){
  if(!plan||typeof plan!=='object'||!Array.isArray(plan.steps)||!plan.steps.length||plan.steps.length>120)
    throw Error('Word returned an unsupported document plan.');
  let characters=0;
  const steps=plan.steps.map(step=>{
    if(!step||typeof step!=='object')throw Error('Invalid Word document step.');
    const output={type:step.type};
    switch(step.type){
      case 'paragraph':case 'replace':
        if(typeof step.text!=='string'||step.text.includes('\0'))throw Error('Invalid document text.');
        characters+=step.text.length;
        output.text=step.text;
        if(step.type==='paragraph')output.style=step.style??'normal';
        Object.assign(output,formatting(step));
        if(step.type==='replace'){
          Object.assign(output,validateTextTarget(step));
        }
        break;
      case 'delete':
        Object.assign(output,validateTextTarget(step));
        break;
      case 'format':case 'select':
        if(!SCOPES.has(step.scope))throw Error('Choose the Word text to format.');
        Object.assign(output,scopeTarget(step));
        if(step.type==='format')Object.assign(output,formatting(step));
        break;
      case 'picture':case 'picture-format':
        if(step.type==='picture'){
          if(!Number.isInteger(step.image)||!images[step.image])throw Error('Attach the picture you want to insert.');
          output.path=images[step.image];
        }
        if(step.index!==undefined){
          if(!Number.isInteger(step.index)||step.index<1||step.index>100)throw Error('Invalid picture number.');
          output.index=step.index;
        }
        if(step.paragraph!==undefined){
          if(!Number.isInteger(step.paragraph)||step.paragraph<1||step.paragraph>120)throw Error('Invalid picture anchor.');
          output.paragraph=step.paragraph;
        }
        output.align=step.align??'right';
        output.wrap=step.wrap??'square';
        if(!['left','center','right'].includes(output.align)||!['square','tight','inline','top-bottom'].includes(output.wrap))
          throw Error('Unsupported picture position or wrapping.');
        for(const [key,min,max]of [['width',36,500],['cropLeft',0,500],['cropRight',0,500],['cropTop',0,500],['cropBottom',0,500],['top',0,500]]){
          if(step[key]!==undefined){
            if(!Number.isFinite(step[key])||step[key]<min||step[key]>max)throw Error('Invalid picture dimensions.');
            output[key]=step[key];
          }
        }
        break;
      case 'table':{
        if(!Array.isArray(step.data)||!step.data.length||step.data.length>50||!Array.isArray(step.data[0])||!step.data[0].length||step.data[0].length>12)throw Error('Use a table of up to 50 rows and 12 columns.');
        const columns=step.data[0].length;
        output.data=step.data.map(row=>{if(!Array.isArray(row)||row.length!==columns)throw Error('Each table row needs the same number of cells.');return row.map(cell=>{const value=textValue(cell,2000);characters+=value.length;return value;});});
        Object.assign(output,scopeTarget(step));
        if(step.replaceSource!==undefined){if(typeof step.replaceSource!=='boolean'||step.replaceSource&&!['selection','paragraph','range'].includes(output.scope))throw Error('Choose the exact text to convert to a table.');output.replaceSource=step.replaceSource;}
        if(step.header!==undefined){if(typeof step.header!=='boolean')throw Error('Invalid table heading.');output.header=step.header;}
        break;
      }
      case 'table-cell':
        output.table=index(step.table,50);output.row=index(step.row,500);output.column=index(step.column,50);output.text=textValue(step.text,2000);characters+=output.text.length;break;
      case 'table-row':
        output.table=index(step.table,50);output.row=index(step.row,500);
        if(!['before','after','delete'].includes(step.action))throw Error('Choose where to add or remove a table row.');output.action=step.action;
        if(step.cells!==undefined){if(step.action==='delete'||!Array.isArray(step.cells)||step.cells.length>50)throw Error('Invalid table row cells.');output.cells=step.cells.map(cell=>{const value=textValue(cell,2000);characters+=value.length;return value;});}break;
      case 'table-column':
        output.table=index(step.table,50);output.column=index(step.column,50);
        if(!['before','after','delete'].includes(step.action))throw Error('Choose where to add or remove a table column.');output.action=step.action;
        if(step.cells!==undefined){if(step.action==='delete'||!Array.isArray(step.cells)||step.cells.length>500)throw Error('Invalid table column cells.');output.cells=step.cells.map(cell=>{const value=textValue(cell,2000);characters+=value.length;return value;});}break;
      case 'table-delete':output.table=index(step.table,50);break;
      case 'table-format':
        output.table=index(step.table,50);
        Object.assign(output,formatting(step));
        if(step.shading!==undefined){if(!/^#[\da-f]{6}$/i.test(step.shading))throw Error('Use a six-digit table shading colour.');output.shading=step.shading;}
        for(const key of ['header','borders'])if(step[key]!==undefined){if(typeof step[key]!=='boolean')throw Error('Invalid table formatting.');output[key]=step[key];}
        if(step.autoFit!==undefined){if(!['contents','window','fixed'].includes(step.autoFit))throw Error('Invalid table width.');output.autoFit=step.autoFit;}break;
      case 'header':case 'footer':
        output.text=textValue(step.text,4000);characters+=output.text.length;
        if(step.section!==undefined)output.section=index(step.section,50);
        Object.assign(output,formatting(step));break;
      case 'page-numbers':
        output.location=step.location??'footer';output.align=step.align??'right';
        if(!['header','footer'].includes(output.location)||!['left','center','right'].includes(output.align))throw Error('Invalid page number position.');
        if(step.start!==undefined)output.start=index(step.start,9999);break;
      case 'comment':case 'footnote':case 'endnote':
        output.text=textValue(step.text,4000);if(!output.text.trim())throw Error('Enter the note text.');characters+=output.text.length;
        Object.assign(output,scopeTarget(step,step.type==='comment'?'selection':'cursor'));break;
      case 'page-layout':
        if(step.orientation!==undefined){if(!['portrait','landscape'].includes(step.orientation))throw Error('Invalid page orientation.');output.orientation=step.orientation;}
        if(step.paper!==undefined){if(!['a4','letter','legal'].includes(step.paper))throw Error('Invalid paper size.');output.paper=step.paper;}
        if(step.columns!==undefined)output.columns=index(step.columns,3);
        for(const key of ['topMargin','bottomMargin','leftMargin','rightMargin'])if(step[key]!==undefined)output[key]=bounded(step[key],18,144,'margin');break;
      case 'track-changes':if(typeof step.enabled!=='boolean')throw Error('Choose whether to track changes.');output.enabled=step.enabled;break;
      case 'find-replace':
        output.find=textValue(step.find,1000);output.replace=textValue(step.replace,2000);if(!output.find.trim())throw Error('Enter the text to find.');
        output.scope=step.scope??'selection';if(!['selection','document'].includes(output.scope))throw Error('Choose a selection or the document for find and replace.');
        for(const key of ['all','matchCase','wholeWord']){if(step[key]!==undefined&&typeof step[key]!=='boolean')throw Error('Invalid find and replace option.');output[key]=step[key]??false;}break;
      case 'hyperlink':
        output.text=textValue(step.text,2000);if(!output.text.trim()||typeof step.address!=='string'||step.address.length>2000||! /^(?:https?:\/\/|mailto:)[^\s]+$/i.test(step.address))throw Error('Choose a web or email link.');output.address=step.address;break;
      case 'table-of-contents':output.from=index(step.from??1,9);output.to=index(step.to??3,9);if(output.to<output.from)throw Error('Choose ordered heading levels.');break;
      case 'undo':
        for(const key of ['expectedFingerprint','undoFingerprint']){if(typeof step[key]!=='string'||!step[key])throw Error('Only the last verified C.O.D.Y. edit can be undone.');output[key]=step[key];}break;
      case 'new-document':case 'update-fields':case 'page-break':case 'save':break;
      case 'open':case 'save-as':case 'export-pdf':
        if(typeof step.path!=='string'||!paths.includes(step.path))throw Error('Specify the file path for this document operation.');
        output.path=path.resolve(step.path);
        if(step.type==='open'&&!/\.(?:docx?|rtf|odt)$/i.test(step.path))throw Error('Choose a Word document.');
        if(step.type==='save-as'&&!/\.docx$/i.test(step.path))throw Error('Save editable documents as .docx.');
        if(step.type==='export-pdf'&&!/\.pdf$/i.test(step.path))throw Error('Choose a .pdf output path.');
        break;
      default:throw Error('This Word operation needs a more specific request. Use the document controls or describe the change.');
    }
    if(['save','save-as','export-pdf'].includes(step.type)&&!allowSave)throw Error('Ask to save or export the document before writing a file.');
    return output;
  });
  if(characters>25000)throw Error('Edit up to 25,000 characters in one Word request.');
  if(steps.some((step,i)=>['open','undo'].includes(step.type)&&(i!==0||steps.length!==1)))throw Error('Open or undo the document first, then request its edits.');
  if(steps.some((step,i)=>step.type==='new-document'&&i!==0))throw Error('Create a new document before adding its contents.');
  // File writes come last so a failed layout can be undone before it is saved.
  const firstWrite=steps.findIndex(step=>['save','save-as','export-pdf'].includes(step.type));
  if(firstWrite>=0&&steps.slice(firstWrite).some(step=>!['save','save-as','export-pdf'].includes(step.type)))
    throw Error('Save and export must follow the document edits.');
  return {steps};
}

function requestedPaths(text,files=[]){
  const quoted=[...text.matchAll(/["“]((?:[a-z]:[\\/]|\\\\)[^"”\r\n]+)["”]/gi)].map(match=>match[1]);
  return [...new Set([...files,...quoted])];
}

function directPlan(text,files=[]){
  const textEdit=parseTextEdit(text);
  if(textEdit)return validatePlan(textEdit);
  text=text.trim().replace(/^(?:(?:hey\s+)?cody[,\s]+|(?:can|could|would) you\s+|please\s+)+/i,'');
  const selection=/\b(?:whole|entire|all)\b.*\b(?:document|text)\b/i.test(text)?'document':/\b(?:selected|selection|highlighted)\b/i.test(text)?'selection':'paragraph';
  let match;
  const subject='(?:(?:this|the|my|current|selected|highlighted|whole|entire) )?(?:text|selection|paragraph|document|title)';
  const styleMatch=new RegExp('^(?:make|format|turn|set|change) '+subject+' (?:as |into |to )?(?:a |the )?(title|subtitle|normal(?: text)?|heading(?: [1-9])?|subheading)[.!]?$', 'i').exec(text);
  if(styleMatch){const name=styleMatch[1].toLowerCase();return {steps:[{type:'format',scope:selection,style:name==='heading'?'heading1':name==='subheading'?'heading2':name.startsWith('normal')?'normal':name.replace(' ','')}]};}
  if((match=new RegExp('^(?:set|change) (?:'+subject+"(?:'s)? )?font(?! size\\b)(?: name)? (?:to )?[\"“]?([\\p{L}\\p{N} ._-]+?)[\"”]?[.!]?$",'iu').exec(text)))return validatePlan({steps:[{type:'format',scope:selection,fontName:match[1].trim()}]});
  if((match=new RegExp('^(?:highlight '+subject+'(?: in)?|set '+subject+' highlight(?: to)?) (none|yellow|green|cyan|pink|blue|red|grey)[.!]?$','i').exec(text)))return {steps:[{type:'format',scope:selection,highlight:match[1].toLowerCase()}]};
  if(new RegExp('^(?:remove|clear) (?:the )?highlight(?:ing)? (?:from|on) '+subject+'[.!]?$','i').test(text))return {steps:[{type:'format',scope:selection,highlight:'none'}]};
  if((match=/^(?:add|insert) (?:a )?(row|column) (before|after) (?:row|column) (\d+) in table (\d+)[.!]?$/i.exec(text)))return validatePlan({steps:[{type:'table-'+match[1].toLowerCase(),action:match[2].toLowerCase(),[match[1].toLowerCase()]:Number(match[3]),table:Number(match[4])}]});
  if((match=/^(?:delete|remove) (row|column) (\d+) (?:from|in) table (\d+)[.!]?$/i.exec(text)))return validatePlan({steps:[{type:'table-'+match[1].toLowerCase(),action:'delete',[match[1].toLowerCase()]:Number(match[2]),table:Number(match[3])}]});
  if((match=/^(?:set|change) (?:the )?font size (?:of|for) (?:the )?(whole|entire|selected|highlighted) (?:document|text)(?: to)? (\d+(?:\.\d+)?)(?: points?|pt)?[.!]?$/i.exec(text)))return validatePlan({steps:[{type:'format',scope:/whole|entire/i.test(match[1])?'document':'selection',fontSize:Number(match[2])}]});
  if(/^(?:create|make|open|start)(?: me)? (?:a )?(?:new|blank)(?: Word)? document[.!]?$/i.test(text))return {steps:[{type:'new-document'}]};
  if(/^(?:turn|switch) (on|off) (?:track changes|change tracking)(?: in Word)?[.!]?$/i.test(text))return {steps:[{type:'track-changes',enabled:/\bon\b/i.test(text)}]};
  if(/^(?:add|insert) page numbers(?: in Word)?[.!]?$/i.test(text))return {steps:[{type:'page-numbers',location:'footer',align:'right'}]};
  if((match=/^(?:make|set|change|switch) (?:this |the |my )?(?:page|document)(?: orientation)?(?: to)? (landscape|portrait)[.!]?$/i.exec(text)))return {steps:[{type:'page-layout',orientation:match[1].toLowerCase()}]};
  if((match=/^(?:add|insert|set|change)(?: the)? (header|footer)(?: to)? ["“]([^"”]+)["”][.!]?$/i.exec(text)))return validatePlan({steps:[{type:match[1].toLowerCase(),text:match[2]}]});
  if((match=/^(?:add|insert|create)(?: a)? (\d+) (?:by|x|×) (\d+) table[.!]?$/i.exec(text))){
    const rows=index(Number(match[1]),50),columns=index(Number(match[2]),12);
    return {steps:[{type:'table',scope:'cursor',data:Array.from({length:rows},()=>Array(columns).fill(''))}]};
  }
  if((match=/^select paragraph (\d+)\s*[.!]?$/i.exec(text)))
    return {steps:[{type:'select',scope:'paragraph',paragraph:Number(match[1])}]};
  if(/^underline (?:this|the|selected|current) (?:text|selection|paragraph)[.!]?$/i.test(text))
    return {steps:[{type:'format',scope:selection,underline:true}]};
  if((match=/^(?:align (?:this|the|selected|current) (?:paragraph|text|selection) (?:to )?(?:the )?(left|center|centre|right)|(?:align )?(center|centre|justify) (?:this|the|selected|current) (?:paragraph|text|selection))[.!]?$/i.exec(text))){
    const align=(match[1]||match[2]).toLowerCase().replace('centre','center');
    return {steps:[{type:'format',scope:selection,align}]};
  }
  if((match=/^(?:set|change) (?:(?:this|the|selected|current) (?:paragraph|text|selection)(?:'s)? )?(?:the )?font size (?:to )?(\d+(?:\.\d+)?)(?:\s*(?:pt|points?))?[.!]?$/i.exec(text)))
    return {steps:[{type:'format',scope:selection,fontSize:Number(match[1])}]};
  if((match=/^(?:make|format|turn) (?:this|the|selected|current) (?:text|paragraphs?|selection) (?:as |into )?(?:a )?(bullet|numbered) list[.!]?$/i.exec(text)))
    return {steps:[{type:'format',scope:selection,list:match[1].toLowerCase()==='bullet'?'bullet':'number'}]};
  if((match=/^(?:set|change) (?:the )?(?:paragraph )?spacing (before|after) (?:to )?(\d+(?:\.\d+)?)(?: points?)?[.!]?$/i.exec(text)))
    return {steps:[{type:'format',scope:selection,[match[1].toLowerCase()==='before'?'spaceBefore':'spaceAfter']:Number(match[2])}]};
  if((match=/^(?:set|change) (?:the )?line spacing (?:to )?(\d+(?:\.\d+)?)[.!]?$/i.exec(text)))
    return {steps:[{type:'format',scope:selection,lineSpacing:Number(match[1])}]};
  if(/^(?:(?:put|place|insert|add) (?:this |the |my )?(?:picture|photo|image) (?:at |on )?(?:the )?(?:top )?right(?: and (?:make )?(?:the )?text wrap(?: around it)?)?|wrap (?:the )?text around (?:this|the) (?:picture|photo|image))[.!]?$/i.test(text)){
    const pictures=files.filter(file=>/\.(?:png|jpe?g|gif|webp|bmp|tiff?)$/i.test(file));
    if(pictures.length>1)throw Error('Choose one picture to place, or describe which attachment to use.');
    return {steps:[{type:pictures.length?'picture':'picture-format',...(pictures.length?{image:0}:{}),align:'right',wrap:'square',width:180}]};
  }
  const quotedPaths=requestedPaths(text,files);
  if(/^\s*(?:please\s+)?open (?:this|the|my) (?:Word )?(?:document|file)\s*[.!]?$/i.test(text)){
    const documents=files.filter(file=>/\.(?:docx?|rtf|odt)$/i.test(file));
    if(documents.length===1)return validatePlan({steps:[{type:'open',path:documents[0]}]},{paths:documents});
  }
  match=/^\s*(?:please\s+)?(open(?: (?:the |my )?(?:Word )?document)?|save as|save (?:this |the )?document as|export(?: (?:this|the) document)?(?: as| to)?(?: pdf)?)\s+["“]((?:[a-z]:[\\/]|\\\\)[^"”\r\n]+)["”]\s*[.!]?$/i.exec(text);
  if(!match)return null;
  const type=/^open/i.test(match[1])?'open':/^export/i.test(match[1])?'export-pdf':'save-as';
  return validatePlan({steps:[{type,path:match[2]}]},{paths:quotedPaths,allowSave:true});
}

function script(){
  return "[Console]::InputEncoding=[Text.Encoding]::UTF8\n"+
    "try { $payload=[Console]::In.ReadToEnd()|ConvertFrom-Json\n. "+psQuote(SCRIPT)+
    " } catch { [Console]::Error.Write($_.Exception.Message); exit 1 }";
}

function decode(raw){
  let result;
  try{result=typeof raw==='string'?JSON.parse(raw):raw;}catch{throw Error('Word did not return a verified document result.');}
  if(!result||typeof result!=='object')throw Error('Word did not return a document result.');
  return result;
}

async function snapshot({runner=runPowerShell}={}){
  const result=decode(await runner(script(),{timeout:18000,input:JSON.stringify({mode:'snapshot'})}));
  if(result.ok!==true||typeof result.target?.fingerprint!=='string'||!/^-?\d+$/.test(result.target.window))
    throw Error('Could not identify the active Word document.');
  return result;
}

async function referenceLayout(file,{runner=runPowerShell}={}){
  const result=decode(await runner(script(),{timeout:12000,input:JSON.stringify({mode:'reference-layout',path:file})}));
  if(result.ok!==true||!Array.isArray(result.paragraphs))throw Error('Word did not return a formatting reference.');
  return {name:path.basename(file),paragraphs:result.paragraphs};
}

async function execute(plan,target,{runner=runPowerShell,signal,overwrite=[],typingSpeed=1}={}){
  if(signal?.aborted)return {cancelled:true};
  const directory=signal?fs.mkdtempSync(path.join(os.tmpdir(),'cody-word-edit-')):null;
  const cancelPath=directory?path.join(directory,'cancel'):null;
  // Signal the Word helper and let it verify its own undo record before returning.
  const abort=()=>{try{fs.writeFileSync(cancelPath,'');}catch{}};
  signal?.addEventListener('abort',abort,{once:true});
  try{
    const result=decode(await runner(script(),{timeout:0,input:JSON.stringify({mode:'execute',plan,target,overwrite,cancelPath,typingSpeed:Math.min(10,Math.max(1,Number(typingSpeed)||1))})}));
    if(result.ok===true&&result.cancelled===true)return {cancelled:true};
    if(result.ok!==true||result.completed!==plan.steps.length||typeof result.document!=='string')
      throw Error('Word did not verify every requested document operation.');
    return result;
  }finally{
    signal?.removeEventListener('abort',abort);
    if(directory){
      try{fs.unlinkSync(cancelPath);}catch{}
      try{fs.rmdirSync(directory);}catch{}
    }
  }
}

module.exports={wordIntent,formatting,validatePlan,requestedPaths,directPlan,script,snapshot,referenceLayout,execute};
