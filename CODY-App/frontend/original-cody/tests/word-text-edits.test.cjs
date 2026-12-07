'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {directPlan,validatePlan,wordIntent}=require('../src/control/word-document');
const {revisionTarget,bulletRequest,bulletText}=require('../src/control/word-text-edits');
const {WordSession}=require('../src/word-session');
const {ComputerController}=require('../src/control/controller');
test('direct text deletion and literal replacement retain exact Word targets and wording',()=>{
  const cases=[
    ['delete the selected text',{type:'delete',scope:'selection'}],
    ['Could you please remove the highlighted paragraph in Word?',{type:'delete',scope:'selection'}],
    ['erase this paragraph',{type:'delete',scope:'paragraph'}],
    ['delete paragraph 2',{type:'delete',scope:'paragraph',paragraph:2}],
    ['remove paragraphs 2 through 4',{type:'delete',scope:'paragraph',paragraph:2,through:4}],
    ['clear this',{type:'delete',scope:'selection'}],
    ['replace selected text with "Hello,  Jacob!\nKeep THIS."',{type:'replace',scope:'selection',text:'Hello,  Jacob!\nKeep THIS.'}],
    ['change paragraph 3 to “Revised wording.”',{type:'replace',scope:'paragraph',paragraph:3,text:'Revised wording.'}],
    ['replace paragraphs 2-3 with "One concise paragraph." in Word',{type:'replace',scope:'paragraph',paragraph:2,through:3,text:'One concise paragraph.'}]
  ];
  for(const [input,step]of cases){assert.deepEqual(directPlan(input),{steps:[step]},input);assert.equal(wordIntent(input),true,input);}
  for(const input of ['delete all files','delete all text','remove paragraph 2 and send an email','do not delete selected text','rewrite this paragraph more clearly','replace selected text with something better'])assert.equal(directPlan(input),null,input);
});
test('delete/replace plan validation preserves scope and rejects unbounded or conflicting targets',()=>{
  assert.deepEqual(validatePlan({steps:[{type:'replace',scope:'paragraph',text:'New text'}]}).steps[0],{type:'replace',scope:'paragraph',text:'New text'});
  for(const step of [
    {type:'delete'},{type:'delete',scope:'document'},{type:'replace',scope:'cursor',text:'oops'},
    {type:'delete',scope:'selection',paragraph:2},{type:'delete',scope:'paragraph',paragraph:0},
    {type:'delete',paragraph:4,through:2},{type:'delete',through:3},{type:'delete',paragraph:2,through:121}
  ])assert.throws(()=>validatePlan({steps:[step]}));
});
test('natural rewrite requests identify the existing section to revise',()=>{
  for(const [input,target]of [
    ['rewrite paragraph 3 to sound more professional',{scope:'paragraph',paragraph:3}],
    ['rephrase the highlighted text',{scope:'selection'}],
    ['shorten paragraphs 2 to 4',{scope:'paragraph',paragraph:2,through:4}],
    ['make this paragraph clearer',{scope:'paragraph'}],
    ['simplify this section in Word',{scope:'selection'}]
  ]){assert.deepEqual(revisionTarget(input),target);assert.equal(wordIntent(input),true);}
  for(const input of ['write a new paragraph about gardens','what does rewrite mean','do not rewrite this paragraph'])assert.equal(revisionTarget(input),null);
});
function session(generated,{start=4,end=8,selectionTruncated=false,paragraphs=[{number:2,text:'Original paragraph',truncated:false}]}={}){
  const edits=[],requests=[];
  const target={document:'Notes.docx',fullName:'Notes.docx',window:'123',fingerprint:'original',start,end};
  const controller={readWord:async()=>({target,context:{selectedText:'old text',selectionTruncated,currentParagraph:2,paragraphs}}),execute:async(action,args)=>{edits.push({action,args});return {result:{document:'Notes.docx'}};}};
  const word=new WordSession({controller,engine:{request:async(name,args)=>{requests.push(args);return generated;}}});
  return {word,edits,requests};
}
test('a rewrite replaces its original range even if the planner emits a new prose paragraph',async()=>{
  const f=session({steps:[{type:'paragraph',style:'normal',text:'A clearer paragraph.'}]});
  await f.word.run({chatId:'one',text:'rewrite this paragraph to be clearer'});
  assert.deepEqual(f.edits[0].args.plan.steps,[{type:'replace',scope:'paragraph',text:'A clearer paragraph.'}]);
  assert.deepEqual(JSON.parse(f.requests[0].context).revisionTarget,{scope:'paragraph'});
});
test('rewrite refuses another target, a missing selection or truncated selected text',async()=>{
  const wrong=session({steps:[{type:'replace',paragraph:3,text:'Oops'}]});
  await assert.rejects(wrong.word.run({chatId:'one',text:'rewrite paragraph 2'}),/different text/);assert.equal(wrong.edits.length,0);
  const missing=session({}, {start:4,end:4});
  assert.match((await missing.word.run({chatId:'one',text:'rewrite selected text'})).reply,/Select the text/);assert.equal(missing.requests.length,0);
  const truncated=session({}, {selectionTruncated:true});
  await assert.rejects(truncated.word.run({chatId:'one',text:'shorten the highlighted text'}),/shorter section/);assert.equal(truncated.requests.length,0);
  const unseen=session({}, {paragraphs:[]});
  await assert.rejects(unseen.word.run({chatId:'one',text:'rewrite paragraph 2'}),/complete document context/);assert.equal(unseen.requests.length,0);
  const empty=session({steps:[{type:'replace',text:''}]});
  await assert.rejects(empty.word.run({chatId:'one',text:'rewrite the selected text'}),/no revised text/);assert.equal(empty.edits.length,0);
});
test('Word deletion approval names the exact paragraph range and denial prevents any write',async()=>{
  const controller=new ComputerController({
    readPermissions:()=>({enabled:true,level:'ask',keyboardMouse:true,uiAutomation:true,applications:true}),
    runner:async()=>assert.fail('Denied deletion must not reach Word'),
    confirm:async({summary})=>{assert.match(summary,/paragraph 2 through 4/);return false;}
  });
  const result=await controller.execute('word.document',{plan:{steps:[{type:'delete',scope:'paragraph',paragraph:2,through:4}]},target:{document:'Notes.docx',fullName:'Notes.docx',window:'123',fingerprint:'original',start:0,end:0}},{origin:'chat'});
  assert.equal(result.cancelled,true);
});
test('direct deletion uses local Word commands without contacting a model',async()=>{
  const f=session(null);
  assert.equal(f.word.matches('delete paragraph 2','one'),true);
  await f.word.run({chatId:'one',text:'delete paragraph 2'});
  assert.equal(f.requests.length,0);assert.deepEqual(f.edits[0].args.plan.steps,[{type:'delete',scope:'paragraph',paragraph:2}]);
});

test('bullet requests recognise conversational follow-ups and explicit answer selections',()=>{
 assert.deepEqual(bulletRequest('can you put it in bullet points'),{previous:true});
 assert.deepEqual(bulletRequest('Rewrite the answer as bullets in Word'),{previous:true});
 assert.deepEqual(bulletRequest('put the selected text into bullet points'),{scope:'selection'});
 assert.deepEqual(bulletRequest('turn paragraphs 2 to 3 into a bulleted list'),{scope:'paragraph',paragraph:2,through:3});
 for(const text of ['what are bullet points','do not put it in bullet points','put it in bullet points and email it','write a report about bullet points'])assert.equal(bulletRequest(text),null);
 assert.equal(bulletText('First fact. Second fact.\r\nThird fact.'),'First fact.\rSecond fact.\rThird fact.');
 assert.equal(bulletText('• Costs £12.50 per month.\r• Works in the U.K.'),'Costs £12.50 per month.\rWorks in the U.K.');
});

test('exact answer ranges require matching text and cannot become unbounded deletions',()=>{
 const step={type:'replace',scope:'range',start:10,end:15,expectedText:'Hello',text:'Revised',list:'bullet'};
 assert.deepEqual(validatePlan({steps:[step]}).steps[0],step);
 for(const change of [{start:-1},{end:14},{expectedText:''},{type:'delete'},{paragraph:2},{scope:'selection'}])
  assert.throws(()=>validatePlan({steps:[{...step,...change}]}));
});
