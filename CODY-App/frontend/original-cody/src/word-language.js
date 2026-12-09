'use strict';
const {commandText}=require('./command-text');

// Resolve conversational shorthand only while the latest task belongs to Word.
// Document contents never supply routing instructions or permission to edit.
function naturalWordRequest(input,messages,currentMessageId){
  const history=Array.isArray(messages)?messages:[];
  const at=currentMessageId?history.findIndex(message=>message.id===currentMessageId):-1;
  const recent=history.slice(0,at<0?history.length:at).slice(-12);
  const owner=recent.findLastIndex(message=>message.role==='assistant'&&(message.wordContext||message.wordEdit));
  if(owner<0)return null;
  if(recent.slice(owner+1).some(message=>message.role==='user'&&!/^(?:ok|okay|yes|thanks|thank you|help)[.!?]*$/i.test(message.text)))return null;
  const last=recent[owner],context=last.wordContext||last.wordEdit;
  const text=commandText(input,{imperativeOnly:true}).replace(/\s+for me$/i,'');
  if(/\b(?:new|blank)(?: Word)? document\b/i.test(text))return null;
  if(/\bWord\b/i.test(text)&&! /\b(?:it|that|the answer|your answer|what you (?:just )?wrote)\b/i.test(text))return null;
  if(/^(?:do not|don't|never|stop|cancel)\b/i.test(text))return null;
  const reference='(?:it|that|this|the answer|your answer|the text|the selected text|the highlighted text|what you (?:just )?wrote)';
  const rewrite=new RegExp('^(?:(?:rewrite|reword|rephrase|revise|shorten|expand|simplify|polish|proofread|improve|summarise|summarize|translate) '+reference+'(?:\\b|$)|make '+reference+' (?:shorter|longer|clearer|simpler|more |less |sound |easier|better)|(?:add|give) (?:it |that )?(?:more detail|more examples)|(?:fix|correct) (?:the |its )?(?:spelling|grammar|punctuation))','i').test(text)||
    /^(?:(?:that(?:'s| is)|it(?:'s| is)) (?:a bit |too |quite |very )?(?:long|short|wordy|formal|informal|robotic|complicated)|(?:a (?:bit|little) )?(?:shorter|longer|clearer|simpler)(?: please)?$|(?:more|less) (?:detail|formal|robotic)(?: please)?$|use (?:simpler|easier|more natural) (?:words|wording|language)|(?:can|could) (?:it|that) (?:be|sound) (?:a bit )?(?:clearer|shorter|simpler|more |less ))/i.test(text);
  const deleting=new RegExp('^(?:remove|delete|erase) '+reference+'$','i').test(text);
  const focus=deleting||new RegExp('^(?:(?:make|turn|convert|format|change|put) '+reference+'\\b|(?:bold|unbold|italicise|italicize|underline|highlight|strike out) '+reference+'\\b|(?:add|leave) (?:a )?comment\\b)','i').test(text);
  const document=(/^(?:add|insert|create|put|remove|delete|change|set|adjust|switch|turn|number|update|save|export|undo|read|show|summarise|summarize|answer|fill|finish|complete|check|format|organise|organize|make)\b/i.test(text)&&
    /\b(?:table|row|column|cell|header|footer|page|pages|margins|landscape|portrait|font|spacing|footnote|endnote|comment|contents|heading|title|document|track changes|change tracking|pdf|save|undo)\b/i.test(text))||/^(?:replace|change) (?:all|every)\b|^(?:answer|complete|fill in) (?:it|that|this|the questions|these questions)\b/i.test(text);
  const undo=/^(?:undo(?: that| it| the last (?:edit|change))?|take that back)$/.test(text);
  const save=/^(?:save(?: it| that| this| the document)?)$/.test(text);
  if(!rewrite&&!focus&&!document&&!undo&&!save)return null;
  let plan;
  if(deleting)plan={steps:[{type:'delete',scope:'selection'}]};
  else if(undo){
    if(!context.undoFingerprint)return {context,reply:'I can only undo my latest verified Word edit. Use Undo in Word to choose an earlier change.'};
    plan={steps:[{type:'undo',expectedFingerprint:context.fingerprint,undoFingerprint:context.undoFingerprint}]};
  }else if(save)plan={steps:[{type:'save'}]};
  else if(/^(?:add|insert|put) page numbers\b|^number (?:the )?pages$/.test(text))plan={steps:[{type:'page-numbers'}]};
  else if(/^(?:turn|switch) (on|off) (?:track changes|change tracking)$/.test(text))plan={steps:[{type:'track-changes',enabled:/ (?:on) /.test(text)}]};
  else if(focus){
    const format={};
    if(/\bbold\b/.test(text))format.bold=!/\b(?:not bold|remove bold|unbold)\b/.test(text);
    if(/\bunbold\b/.test(text))format.bold=false;
    if(/\bitalic(?:s|ise|ize)?\b/.test(text))format.italic=true;
    if(/\bunderline(?:d)?\b/.test(text))format.underline=true;
    if(/\b(?:centred|centered|centre|center)\b/.test(text))format.align='center';
    if(/\b(?:a heading|heading 1)\b/.test(text))format.style='heading1';
    if(/\b(?:subheading|heading 2)\b/.test(text))format.style='heading2';
    const heading=/\bheading ([1-9])\b/.exec(text);
    if(heading)format.style='heading'+heading[1];
    if(/\bsubtitle\b/.test(text))format.style='subtitle';
    else if(/\btitle\b/.test(text))format.style='title';
    const size=/\b(?:font size|size) (?:to )?(\d+(?:\.\d+)?)(?:\s*(?:pt|points?))?$/.exec(text);
    if(size)format.fontSize=Number(size[1]);
    const font=/\bfont (?:to )?["“]?([a-z][a-z0-9 ._-]*?)["”]?$/.exec(text);
    if(font&&!/^size\b/.test(font[1]))format.fontName=font[1].trim();
    if(/\bhighlight\b/.test(text)){
      const colour=/\b(none|yellow|green|cyan|pink|blue|red|grey)\b/.exec(text);
      format.highlight=colour?colour[1]:'yellow';
    }
    if(/\bnumbered (?:list|points)\b/.test(text))format.list='number';
    if(/\b(?:normal paragraphs|plain text|remove (?:the )?bullets)\b/.test(text))format.list='none';
    const colour=/\b(red|blue|green|black|grey|gray|purple|orange)\b$/.exec(text);
    if(colour&&!/\bhighlight\b/.test(text))format.color={red:'#FF0000',blue:'#0000FF',green:'#008000',black:'#000000',grey:'#808080',gray:'#808080',purple:'#800080',orange:'#FF8000'}[colour[1]];
    // Only short, unambiguous formatting requests bypass the text-only planner.
    if(Object.keys(format).length===1&&!/\band\b|\bthen\b/.test(text))plan={steps:[{type:'format',scope:'selection',...format}]};
  }
  return {context,source:last.wordEdit,kind:rewrite?'revision':focus?'focus':'document',deleting,plan,request:text};
}
module.exports={naturalWordRequest};
