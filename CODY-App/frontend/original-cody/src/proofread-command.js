'use strict';
const {commandText}=require('./command-text');
const noun=String.raw`(?:text|message|draft|field|(?:text\s*)?box|selection|sentence|paragraph|email|reply)`;
const target=String.raw`(?:this|that|it|here|(?:my|this|that|the|these) (?:(?:currently )?(?:selected|highlighted|current) )?${noun}|(?:selected|highlighted) ${noun}|(?:the )?${noun} (?:I(?:'ve| have)? (?:just )?(?:selected|highlighted|typed|written)|I (?:just )?wrote)|what I(?:'ve| have)? (?:just )?(?:typed|written)|what I (?:just )?wrote|my spelling)`;
const issue=String.raw`(?:(?:(?:any|the|my|all|all the) )?(?:spelling(?: (?:errors?|mistakes?))?|typos?|misspellings?))`;
const patterns=[
  String.raw`(?:proof[\s-]*read(?:ing)?|spell[\s-]*check(?:ing)?)(?: (?:in |on )?${target})?`,
  String.raw`(?:run|do|perform) (?:a |the )?spell[\s-]*check(?: (?:on|of) ${target})?`,
  String.raw`(?:check(?:ing)?|fix(?:ing)?|correct(?:ing)?|repair|remove) ${issue}(?: (?:in|of|from|on|for) ${target})?`,
  String.raw`(?:check(?:ing)?|fix(?:ing)?|correct(?:ing)?|repair|remove) ${issue} ${target}`,
  String.raw`(?:check(?:ing)?|correct(?:ing)?|fix(?:ing)?) ${target} (?:over )?for ${issue}`,
  String.raw`(?:check|correct|fix) ${target}'s spelling`,
  String.raw`(?:check(?: (?:if|whether))?|make sure) ${target} is (?:spelled|spelt) correctly`,
  String.raw`spell ${target} correctly`,
  String.raw`give ${target} a spell[\s-]*check`,
  String.raw`(?:go through|look through) ${target} and (?:fix|correct) ${issue}`
].map(pattern=>new RegExp('^(?:'+pattern+')$','i'));
function isProofreadCommand(input){
  const text=commandText(input,{preserveShow:true,imperativeOnly:true})
    .replace(/^(?:(?:just|quickly)\s+)+/i,'').replace(/ for me$/i,'');
  // Match the complete request: never turn a spelling request plus sending,
  // rewriting, translation or inline replacement text into a spelling-only edit.
  return patterns.some(pattern=>pattern.test(text));
}
module.exports={isProofreadCommand};
