'use strict';
const {commandText}=require('../command-text');
const TARGET=String.raw`(?:paragraphs? (?:number )?\d+(?:\s*(?:to|through|-)\s*\d+)?|(?:(?:the|my|this|that) )?(?:selected|highlighted) (?:text|selection|section|paragraphs?)|(?:(?:this|the|my|current) )?(?:current )?paragraph|(?:this|that|the|my) (?:text|selection|section)|(?:the )?selection|this|that)`;
function clean(input,literal=false){
  const text=literal?String(input||'').trim()
    .replace(/^(?:(?:(?:hey[, ]+)?cody[, ]+|(?:can|could|would) you\s+|please\s+))+/i,'')
    .replace(/(?:,?\s+(?:please|for me))[.!?]*$/i,'').replace(/[.!?]+$/,''):
    commandText(input,{imperativeOnly:true,preserveShow:true});
  return text
    .replace(/\s+in (?:(?:the|my|this|current|open) )?(?:Word(?: document)?|Word doc|document)$/i,'');
}
function targetFrom(text){
  const numbered=/^paragraphs? (?:number )?(\d+)(?:\s*(?:to|through|-)\s*(\d+))?$/i.exec(text);
  if(numbered)return {scope:'paragraph',paragraph:Number(numbered[1]),...(numbered[2]?{through:Number(numbered[2])}:{})};
  return {scope:/^(?:(?:this|the|my|current) )?(?:current )?paragraph$/i.test(text)?'paragraph':'selection'};
}
function parseTextEdit(input){
  const text=clean(input,true);
  const deletion=new RegExp('^(?:delete|remove|erase|clear) ('+TARGET+')$','i').exec(text);
  if(deletion)return {steps:[{type:'delete',...targetFrom(deletion[1])}]};
  const replacement=new RegExp('^(?:replace|change|overwrite) ('+TARGET+') (?:with|to) (?:"([\\s\\S]*)"|“([\\s\\S]*)”)$','i').exec(text);
  if(replacement)return {steps:[{type:'replace',...targetFrom(replacement[1]),text:replacement[2]??replacement[3]}]};
  return null;
}
function revisionTarget(input){
  const text=clean(input);
  const match=new RegExp('^(?:(?:rewrite|revise|rephrase|reword|polish|shorten|expand|simplify|proofread) ('+TARGET+')(?=$|[ ,:]|\\s)|make ('+TARGET+') (?=shorter|longer|clearer|simpler|more |less ))','i').exec(text);
  return match?targetFrom(match[1]||match[2]):null;
}
function bulletRequest(input){
  const text=clean(input);
  const match=new RegExp('^(?:put|make|turn|convert|write|re-?write|reformat|format|change) ('+TARGET+'|it|the answer|your answer|the response|what you (?:just )?wrote) (?:(?:in|into|as|to|using) )?(?:a )?(?:bullet ?points?|bullets|bulleted list|bullet list)$','i').exec(text);
  if(!match)return null;
  return /^(?:it|this|that|the answer|your answer|the response|what you (?:just )?wrote)$/i.test(match[1])?{previous:true}:targetFrom(match[1]);
}
function bulletText(input){
  const text=String(input||'').trim();
  if(!text||text.length>25000||/[\u0000-\u0008\u000b\u000c]/.test(text))throw Error('Choose plain answer text to put in bullet points.');
  const lines=text.split(/\r\n|\r|\n/).map(line=>line.trim().replace(/^(?:[•●▪*-]|\d+[.)])\s+/,'')).filter(Boolean);
  const segmenter=new Intl.Segmenter('en-GB',{granularity:'sentence'});
  const points=lines.flatMap(line=>[...segmenter.segment(line)].map(item=>item.segment.trim()).filter(Boolean));
  if(points.length>120)throw Error('Choose a shorter answer to put in bullet points.');
  return points.join('\r');
}
function validateTextTarget(step){
  const result={};
  if(step.scope!==undefined){
    if(!['selection','paragraph','range'].includes(step.scope))throw Error('Choose selected text or a paragraph to edit.');
    result.scope=step.scope;
  }
  if(step.paragraph!==undefined){
    if(!Number.isInteger(step.paragraph)||step.paragraph<1||step.paragraph>120)throw Error('Invalid paragraph number.');
    if(step.scope!==undefined&&step.scope!=='paragraph')throw Error('A numbered paragraph must use paragraph scope.');
    result.paragraph=step.paragraph;
  }
  if(step.through!==undefined){
    if(!Number.isInteger(step.through)||!step.paragraph||step.through<step.paragraph||step.through>120)throw Error('Choose an ordered paragraph range within paragraphs 1–120.');
    result.through=step.through;
  }
  if(step.type==='delete'&&!result.scope&&!result.paragraph)throw Error('Choose the text to delete.');
  if(step.scope==='range'){
    if(!['replace','delete','format','select','table','comment','footnote','endnote'].includes(step.type)||step.type==='delete'&&step.text!==undefined||!Number.isInteger(step.start)||step.start<0||!Number.isInteger(step.end)||step.end<=step.start||
       typeof step.expectedText!=='string'||!step.expectedText||step.expectedText.length>25000||step.end-step.start!==step.expectedText.length)
      throw Error('Choose a verified answer range to rewrite.');
    Object.assign(result,{start:step.start,end:step.end,expectedText:step.expectedText});
  }else if(['start','end','expectedText'].some(key=>step[key]!==undefined))throw Error('Exact text positions require a verified answer range.');
  return result;
}
module.exports={parseTextEdit,revisionTarget,validateTextTarget,bulletRequest,bulletText};
