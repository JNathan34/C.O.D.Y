'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {validatePlan,wordIntent,directPlan}=require('../src/control/word-document');
const {naturalWordRequest}=require('../src/word-language');

test('expanded Word formatting keeps exact scopes and table indices',()=>{
 for(const [input,expected] of [
  ['highlight selected text in yellow',{type:'format',scope:'selection',highlight:'yellow'}],
  ['make the paragraph a heading 4',{type:'format',scope:'paragraph',style:'heading4'}],
  ['set font to Times New Roman',{type:'format',scope:'paragraph',fontName:'Times New Roman'}],
  ['set font size to 12',{type:'format',scope:'paragraph',fontSize:12}],
  ['set font size for the whole document to 16',{type:'format',scope:'document',fontSize:16}],
  ['add a row after row 2 in table 1',{type:'table-row',table:1,row:2,action:'after'}]
 ])assert.deepEqual(directPlan(input).steps[0],expected,input);
 assert.equal(validatePlan({steps:[{type:'format',scope:'selection',style:'heading9'}]}).steps[0].style,'heading9');
 const table=validatePlan({steps:[{type:'table-format',table:1,fontName:'Arial',fontSize:14,shading:'#FFFF00'}]}).steps[0];
 assert.equal(table.fontSize,14);assert.equal(table.shading,'#FFFF00');
 assert.throws(()=>validatePlan({steps:[{type:'table-format',table:1,shading:'yellow'}]}),/shading/);
});
const {WordSession}=require('../src/word-session');
const target={document:'Notes.docx',fullName:'C:\\Notes.docx',window:'123',fingerprint:'current',start:60,end:60};
const source={...target,start:20,end:40,text:'An answer to revise.'};
const context={...target,undoFingerprint:'before'};
const history=[{role:'user',text:'Write an explanation in Word'},{role:'assistant',text:'Updated Word.',wordEdit:source,wordContext:context}];

test('extended Word schema accepts supported data and refuses invalid operations',()=>{
 for(const step of [
  {type:'table',data:[['A','B'],['C','D']],header:true},
  {type:'table-cell',table:1,row:2,column:1,text:'New'},
  {type:'table-row',table:1,row:1,action:'after',cells:['One','Two']},
  {type:'table-column',table:1,column:1,action:'after',cells:['One','Two']},
  {type:'table-format',table:1,borders:true,header:true,autoFit:'window'},
  {type:'table-delete',table:1},{type:'header',text:'Report'},{type:'footer',text:'Footer',align:'center'},
  {type:'page-numbers',start:1},{type:'comment',text:'Review',scope:'paragraph',paragraph:2},
  {type:'footnote',text:'Source'},{type:'endnote',text:'Details'},
  {type:'page-layout',paper:'a4',orientation:'landscape',leftMargin:36,columns:2},
  {type:'track-changes',enabled:true},{type:'find-replace',find:'old',replace:'new',scope:'document',all:true},
  {type:'hyperlink',text:'Link',address:'https://example.com'},
  {type:'table-of-contents',from:1,to:3},{type:'update-fields'},{type:'new-document'},
  {type:'format',scope:'paragraph',fontName:'Calibri',color:'#2266AA',highlight:'yellow',strike:true,leftIndent:18}
 ])assert.equal(validatePlan({steps:[step]}).steps[0].type,step.type);
 for(const step of [
  {type:'table',data:[['One'],['Two','Three']]},{type:'table',data:Array(51).fill(['x'])},
  {type:'table-cell',table:0,row:1,column:1,text:'x'},{type:'table-row',table:1,row:1,action:'run'},
  {type:'page-layout',leftMargin:-1},{type:'page-layout',columns:20},
  {type:'track-changes',enabled:'yes'},{type:'find-replace',find:'',replace:'x'},
  {type:'hyperlink',text:'Run',address:'javascript:run()'},
  {type:'format',scope:'document',color:'red'},{type:'format',scope:'document',fontName:'x;run'},
  {type:'undo'},{type:'run-code',code:'anything'}
 ])assert.throws(()=>validatePlan({steps:[step]}),JSON.stringify(step));
 assert.equal(validatePlan({steps:[{type:'new-document'},{type:'paragraph',text:'x'}]}).steps.length,2);
 assert.throws(()=>validatePlan({steps:[{type:'paragraph',text:'x'},{type:'new-document'}]}));
 assert.throws(()=>validatePlan({steps:[{type:'table',data:[['x'.repeat(2001)]]}]}));
});

test('natural Word context covers follow-ups while unrelated requests leave the document alone',()=>{
 for(const input of ['make that shorter','make it sound more human','add more examples','put it in a table',
  'make it bold','put it in the centre','add a table comparing the two options','add a footer with my name',
  'number the pages','turn on track changes','undo that','save it','remove that','make it blue','answer these questions',
  "that's a bit wordy",'a little shorter please','use simpler words','could it be clearer'])assert.ok(naturalWordRequest(input,history),input);
 for(const input of ['what time is it','explain gravity','do not change it','email this to Sam'])assert.equal(naturalWordRequest(input,history),null,input);
 assert.equal(naturalWordRequest('make it shorter',[]),null);
 assert.equal(naturalWordRequest('make it shorter',[...history,{role:'user',text:'Explain gravity'},{role:'assistant',text:'Gravity is a force.'}]),null);
 assert.deepEqual(naturalWordRequest('undo that',history).plan.steps[0],{type:'undo',expectedFingerprint:'current',undoFingerprint:'before'});
 for(const input of ['answer the questions in this Word document','finish this document','fix the grammar in Word'])assert.equal(wordIntent(input),true,input);
 assert.deepEqual(directPlan('create a new Word document'),{steps:[{type:'new-document'}]});
});

function fixture(generated){
 const edits=[],calls=[];
 const controller={readWord:async()=>({target,context:{paragraphs:[],selectedText:''}}),execute:async(action,args)=>{edits.push({action,args});return {result:{document:'Notes.docx'}};}};
 const session=new WordSession({controller,engine:{request:async(command,args)=>{calls.push({command,args});assert.equal(command,'word-plan');return generated;}}});
 return {session,edits,calls,run:input=>session.run({chatId:'one',text:input,natural:session.natural(input,history)})};
}
test('natural rewording replaces the verified answer even if the planner tries to append',async()=>{
 const f=fixture({steps:[{type:'paragraph',text:'A shorter answer.'}]});
 await f.run('make that shorter');
 assert.equal(f.calls.length,1);assert.equal(f.edits.length,1);
 assert.deepEqual(f.edits[0].args.plan.steps[0],{type:'replace',scope:'range',start:20,end:40,expectedText:source.text,text:'A shorter answer.'});
 assert.equal(JSON.parse(f.calls[0].args.context).followUp.focusTarget.expectedText,source.text);
});
test('natural answer formatting uses direct commands without a model request',async()=>{
 const f=fixture(null);await f.run('make it bold');
 assert.equal(f.calls.length,0);assert.equal(f.edits[0].args.plan.steps[0].bold,true);assert.equal(f.edits[0].args.plan.steps[0].scope,'range');
});
test('turning the answer into a table binds replacement to that answer',async()=>{
 const f=fixture({steps:[{type:'select',scope:'document'},{type:'table',scope:'document',data:[['A','B'],['C','D']]}]});
 await f.run('put it in a table');
 const step=f.edits[0].args.plan.steps[0];assert.equal(step.type,'table');assert.equal(step.replaceSource,true);assert.equal(step.expectedText,source.text);assert.equal(step.scope,'range');
 const bad=fixture({steps:[{type:'delete',scope:'paragraph',paragraph:1}]});await assert.rejects(bad.run('make it bold and red'),/change more/);assert.equal(bad.edits.length,0);
});
test('a compound rewrite can save afterwards but cannot save without a request',async()=>{
 const f=fixture({steps:[{type:'replace',text:'Shorter.'},{type:'save'}]});await f.run('make it shorter then save it');
 assert.deepEqual(f.edits[0].args.plan.steps.map(step=>step.type),['replace','save']);assert.equal(f.edits[0].args.allowSave,true);
 const denied=fixture({steps:[{type:'replace',text:'Shorter.'},{type:'save'}]});await assert.rejects(denied.run('make it shorter'),/Ask to save/);assert.equal(denied.edits.length,0);
});
test('removing that deletes only the verified answer through direct Word commands',async()=>{
 const f=fixture(null);await f.run('remove that');assert.equal(f.calls.length,0);
 assert.deepEqual(f.edits[0].args.plan.steps[0],{type:'delete',scope:'range',start:20,end:40,expectedText:source.text});
});
