'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {isProofreadCommand}=require('../src/proofread-command');
const {IslandUtilities}=require('../src/island-utilities');
const {ComputerController}=require('../src/control/controller');
test('minimal proofreading phrases route locally without swallowing larger requests',()=>{
  for(const text of ['Proof read this.','proofread this','spell check this','spellcheck this','check my spelling','fix the spelling','could you proofread my text please','correct my spelling'])assert.equal(isProofreadCommand(text),true,text);
  for(const text of ['proofread this and send it','what does spell check mean','proofread this: hello','rewrite this to sound professional'])assert.equal(isProofreadCommand(text),false,text);
});

test('message, draft and highlighted-text requests replace through the captured-field path',async()=>{
  const phrases=['Spell check this message.','Spell check that message for me.','Could you please spellcheck my draft for me?','proofread the highlighted text','fix typos in this message','correct the spelling of that draft','check my spelling for me'];
  const calls=[],target='1988199e-7d3f-407a-b34c-14b27fe81234';
  const utilities=new IslandUtilities({controller:{execute:async(...args)=>{calls.push(args);return {ok:true,result:{changed:true}};}},showCard(){},showCompact(){}});
  for(const phrase of phrases){
    assert.equal(isProofreadCommand(phrase),true,phrase);
    await utilities.run(phrase,'chat',{proofreadTarget:target});
    assert.deepEqual(calls.at(-1),['text.proofread',{target},{origin:'chat'}]);
  }
  for(const phrase of ['spell check this message and send it','spell check this message: hello','do not spell check this message','spell check every message','spell check this message for me and press enter'])assert.equal(isProofreadCommand(phrase),false,phrase);
});
test('proofreading uses the voice-captured target and reports only a short acknowledgement',async()=>{
  const calls=[],cards=[],target='1988199e-7d3f-407a-b34c-14b27fe81234';
  const utilities=new IslandUtilities({controller:{execute:async(...args)=>{calls.push(args);return {ok:true,result:{changed:true,app:'firefox'}};}},showCard:card=>cards.push(card),showCompact(){}});
  const result=await utilities.run('spell check this','one',{proofreadTarget:target});assert.equal(result.reply,'Spelling fixed.');assert.deepEqual(calls[0],['text.proofread',{target},{origin:'chat'}]);assert.equal(cards.at(-1).text,'Spelling fixed');
});

test('natural spelling variants use the same captured-field replacement action',async()=>{
  const phrases=[
    'Check this for spelling mistakes','check that message for any spelling errors',
    'Can you fix the typos in my draft?','Could you correct the highlighted message for spelling',
    'correct any spelling mistakes in this message','remove the typos from my reply',
    'fix typos here','correct the misspellings in the selected paragraph',
    'check my email for typos','run a spell check on this','do a spellcheck on my draft',
    'perform a spell check','spell-check this message','proof-read the current text',
    'Would you mind checking this for spelling mistakes?','could you just check my spelling',
    'please quickly fix all the spelling mistakes in this text for me',
    'check the spelling of what I wrote','spell check what I have typed',
    "spell check the text I've highlighted",'proofread my selected text',
    'make sure this message is spelt correctly','check that reply is spelled correctly',
    'go through my draft and correct the spelling','look through this text and fix any typos',
    'fix the spelling in this sentence','spellcheck the text box','check this for misspellings',
    "check this message's spelling",'give this a spell check','spell this correctly',
    'check whether this is spelled correctly','check this over for typos',
    'fix the spelling on this message','check spelling for this reply',
    'spell check what I just wrote','fix the typo in this message'
  ];
  // Correction requests with a different purpose remain with the general agent.
  const rejected=[
    'check this','correct this message','fix my grammar','check this for grammar and spelling',
    'spell check this message and send it','check this for typos then send it',
    'fix the spelling in this message and make it more formal','proofread this: helo',
    'do not fix the spelling','can you explain spelling mistakes',
    'check every message for spelling mistakes','check my email for typos tomorrow',
    'check this for typos and translate it','run a spell check on all my files'
  ];
  const calls=[],target='1988199e-7d3f-407a-b34c-14b27fe81234';
  const utilities=new IslandUtilities({controller:{execute:async(...args)=>{calls.push(args);return {ok:true,result:{changed:true}};}},showCard(){},showCompact(){}});
  for(const phrase of phrases){
    assert.equal(isProofreadCommand(phrase),true,phrase);
    await utilities.run(phrase,'chat',{proofreadTarget:target});
    assert.deepEqual(calls.at(-1),['text.proofread',{target},{origin:'chat'}],phrase);
  }
  for(const phrase of rejected)assert.equal(isProofreadCommand(phrase),false,phrase);
});
test('proofreading respects input and accessibility permissions, and approval denial',async()=>{
  let ran=false;
  for(const permission of ['keyboardMouse','uiAutomation']){const controller=new ComputerController({readPermissions:()=>({enabled:true,level:'approve-safe',keyboardMouse:true,uiAutomation:true,[permission]:false})});controller.proofread=()=>ran=true;await assert.rejects(controller.execute('text.proofread',{}, {origin:'chat'}),new RegExp(permission));}
  const controller=new ComputerController({readPermissions:()=>({enabled:true,level:'ask',keyboardMouse:true,uiAutomation:true}),confirm:async()=>false});controller.proofread=()=>ran=true;assert.equal((await controller.execute('text.proofread',{}, {origin:'chat'})).cancelled,true);assert.equal(ran,false);
});
