'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {validatePlan}=require('../src/control/word-document');
const {WordSession}=require('../src/word-session');
const {installNativeIpc}=require('../src/native-ipc');
const {ComputerController}=require('../src/control/controller');
const {IslandUtilities}=require('../src/island-utilities');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');

const target={document:'Notes.docx',fullName:'C:\\Docs\\Notes.docx',window:'123',fingerprint:'unchanged',start:0,end:0};
const paragraph={type:'paragraph',text:'Cody helps with voice and local document commands.',style:'normal'};

test('Word plan accepts only attached images and explicit output paths',()=>{
  assert.throws(()=>validatePlan({steps:[{type:'sessions_spawn'}]}),/specific request/);
  assert.throws(()=>validatePlan({steps:[{type:'picture',image:0,path:'C:\\secret.png'}]}),/Attach/);
  const image='C:\\Pictures\\chosen.png';
  assert.equal(validatePlan({steps:[{type:'picture',image:0,wrap:'square',align:'right'}]},{images:[image]}).steps[0].path,image);
  assert.throws(()=>validatePlan({steps:[{type:'save-as',path:'C:\\missing.docx'}]},{allowSave:true}),/Specify/);
  assert.throws(()=>validatePlan({steps:[{type:'save'}]}),/Ask to save/);
  assert.throws(()=>validatePlan({steps:[{type:'save'},paragraph]},{allowSave:true}),/follow/);
  assert.throws(()=>validatePlan({steps:[{type:'paragraph',text:'hi',fontSize:1000}]}),/font/);
});

function fixture({changed=false,planner,voiceText,history=[],paragraphs=[],wordEdit,wordContext,utilities={match:()=>null}}={}){
  const engine=new EventEmitter(),handlers=new Map(),calls=[],edits=[],messages=[...history];
  const wc={mainFrame:{}};
  let reads=0;
  const controller={
    readWord:async()=>({ok:true,target:{...target,...(changed&&reads++?{window:'456'}:{})},context:{paragraphs}}),
    execute:async(action,args)=>{edits.push({action,args});return {ok:true,result:{document:'Notes.docx',...(wordEdit?{wordEdit}:{}),...(wordContext?{wordContext}:{})}};}
  };
  engine.request=async(command,args)=>{
    calls.push({command,args});
    if(command==='begin'||command==='utility-route'||command==='speak')return {};
    if(command==='end')return {utilityText:voiceText};
    assert.equal(command,'word-plan','document drafting cannot reach general submit or agent actions');
    const count=calls.filter(call=>call.command==='word-plan').length;
    return planner?planner(args,count):count===1?{question:'What should the document be about?'}:{steps:[paragraph]};
  };
  installNativeIpc({
    ipcMain:{removeHandler(){},handle:(name,fn)=>handlers.set(name,fn)},engine,controller,
    utilities,getWindow:()=>({webContents:wc}),getState:()=>({}),
    sendUI(){},store:{data:{activeChatId:'one',settings:{},chats:[]},chat:()=>({messages}),save(){},publicState:()=>({}),
      updateMessage(chatId,id,text){messages.find(message=>message.id===id).text=text;},
      addMessage(chatId,role,text){const message={id:String(messages.length),role,text};messages.push(message);return message;}}
  });
  const send=(text,capabilityId='')=>handlers.get('send-message')({sender:wc,senderFrame:wc.mainFrame},{chatId:'one',text,capabilityId});
  const settled=async()=>{
    for(let i=0;i<100;i++){
      const state=await handlers.get('state')({sender:wc,senderFrame:wc.mainFrame});
      if(!state.busy)return;
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    throw Error('Word request did not finish');
  };
  const invoke=(name,...args)=>handlers.get(name)({sender:wc,senderFrame:wc.mainFrame},...args);
  return {send,settled,calls,edits,messages,invoke,engine};
}

const previousAnswer={id:'building-answer',role:'assistant',
  text:"The Burj Khalifa in Dubai is the world's tallest building, at 828 metres.",
  wordImages:['C:\\Cody\\answer-visuals\\drawing-1.png']};

const writtenAnswer={...target,start:40,end:66,text:'First fact. Second fact.\r\n'};
writtenAnswer.end=writtenAnswer.start+writtenAnswer.text.length;

test('a bullet follow-up replaces the last verified Word answer without general AI or Computer Use',async()=>{
 const f=fixture({wordEdit:writtenAnswer});
 await f.send('introduce yourself in Word');await f.settled();
 assert.deepEqual(f.messages.at(-1).wordEdit,writtenAnswer);
 await f.send('can you put it in bullet points');await f.settled();
 assert.equal(f.calls.length,0,'No model, Computer Use or agent submission');
 assert.deepEqual(f.edits.at(-1).args.plan.steps,[{type:'replace',scope:'range',start:40,end:writtenAnswer.end,
  expectedText:writtenAnswer.text,text:'First fact.\rSecond fact.',list:'bullet'}]);
 assert.equal(f.edits.at(-1).args.allowSave,false);
 assert.match(f.messages.at(-1).text,/Replaced the answer with bullet points/);
});

test('typed and spoken natural follow-ups use the direct Word planner and retain their exact answer target',async()=>{
 for(const spoken of [false,true]){
  const f=fixture({voiceText:'make that shorter',planner:()=>({steps:[{type:'paragraph',text:'Shorter answer.'}]}),
   history:[{role:'assistant',text:'Updated Word.',wordEdit:writtenAnswer,wordContext:target}]});
  if(spoken){
   await f.invoke('native-begin');const turn=f.calls[0].args.turn;
   f.engine.emit('transcript',{turn,text:'make that shorter'});f.engine.emit('classify-utility',{turn,text:'make that shorter'});
   assert.equal(f.calls.find(call=>call.command==='utility-route').args.handled,true);await f.invoke('native-end');
  }else{assert.equal((await f.send('make that shorter')).word,true);await f.settled();}
  const step=f.edits[0].args.plan.steps[0];assert.equal(step.type,'replace');assert.equal(step.scope,'range');assert.equal(step.expectedText,writtenAnswer.text);
  assert.equal(f.calls.some(call=>call.command==='submit'),false);
 }
});

test('a naturally requested new report is drafted before a separate new document is created',async()=>{
 const f=fixture({planner:args=>{assert.equal(JSON.parse(args.context).creatingNewDocument,true);return {steps:[paragraph]};}});
 assert.equal((await f.send('create a new Word document with a short report about clouds')).word,true);await f.settled();
 assert.equal(f.edits[0].args.plan.steps[0].type,'new-document');assert.equal(f.edits[0].args.plan.steps[1].text,paragraph.text);
 assert.equal(f.edits[0].args.target,null);
});

test('spoken bullet follow-ups are intercepted before native computer actions',async()=>{
 const f=fixture({voiceText:'can you put it in bullet points',history:[{role:'assistant',text:'Updated Notes.docx using local Word commands.',wordEdit:writtenAnswer}]});
 await f.invoke('native-begin');const turn=f.calls[0].args.turn;
 f.engine.emit('transcript',{turn,text:'can you put it in bullet points'});
 f.engine.emit('classify-utility',{turn,text:'can you put it in bullet points'});
 assert.equal(f.calls.find(call=>call.command==='utility-route').args.handled,true);
 await f.invoke('native-end');
 assert.equal(f.edits[0].args.plan.steps[0].scope,'range');
 assert.equal(f.calls.some(call=>['word-plan','submit'].includes(call.command)),false);
});

test('a stale or different Word answer is never overwritten and never falls back to Computer Use',async()=>{
 for(const change of [{fingerprint:'edited'},{fullName:'Different.docx'},{window:'456'}]){
  const f=fixture({history:[{role:'assistant',text:'Updated Word.',wordEdit:{...writtenAnswer,...change}}]});
  assert.equal((await f.send('put it in bullet points')).word,true);await f.settled();
  assert.equal(f.edits.length,0);assert.equal(f.calls.length,0);assert.match(f.messages.at(-1).text,/document changed/);
 }
});

test('old Word promises ask for the answer selection locally instead of launching Computer Use',async()=>{
 const f=fixture({history:[{role:'user',text:'help'},{role:'assistant',text:'I’ll type the difference below your question in Word.'}]});
 assert.equal((await f.send('can you put it in bullet points')).word,true);await f.settled();
 assert.equal(f.edits.length,0);assert.equal(f.calls.length,0);assert.match(f.messages.at(-1).text,/Select the answer text in Word/);
 const word=new WordSession({controller:{}});
 assert.equal(word.bulletFollowUp('put it in bullet points',[{role:'assistant',text:'Here is an explanation of gravity.'}]),null);
 assert.equal(word.bulletFollowUp('put it in bullet points',[
  {role:'assistant',text:'Updated Word.',wordEdit:writtenAnswer},{role:'user',text:'Explain gravity'},
  {role:'assistant',text:'Gravity attracts objects.'}
 ]),null,'An unrelated chat answer cannot reformat an older Word answer');
});

test('the reported Word follow-up copies the previous answer and its artwork without another AI request',async()=>{
  for(const text of ['put it in the word doc','Copy your previous answer and drawings into my Word document.',
    'Can you put what you just told me in Word?','add that to this document']){
    const f=fixture({history:[{role:'user',text:'What is the tallest building?'},previousAnswer]});
    assert.equal((await f.send(text)).word,true,text);
    await f.settled();
    assert.equal(f.calls.length,0);
    assert.equal(f.edits[0].args.plan.steps[0].text,previousAnswer.text);
    assert.deepEqual(f.edits[0].args.images,previousAnswer.wordImages);
    assert.equal(f.edits[0].args.plan.steps[1].type,'picture');
    assert.equal(f.edits[0].args.plan.steps[1].wrap,'inline');
    assert.equal(f.edits[0].args.allowSave,false);
    assert.equal(f.messages.at(-1).wordTransferSourceId,previousAnswer.id);
  }
});

test('a spoken Word follow-up resolves its reference before the voice session can submit it as a new question',async()=>{
  const text='put it in the word doc';
  const f=fixture({voiceText:text,history:[previousAnswer]});
  await f.invoke('native-begin');
  const turn=f.calls[0].args.turn;
  f.engine.emit('transcript',{turn,text});
  f.engine.emit('classify-utility',{turn,text});
  assert.equal(f.calls.find(call=>call.command==='utility-route').args.handled,true);
  await f.invoke('native-end');
  assert.equal(f.edits[0].args.plan.steps[0].text,previousAnswer.text);
  assert.deepEqual(f.edits[0].args.images,previousAnswer.wordImages);
  assert.equal(f.calls.some(call=>call.command==='word-plan'||call.command==='submit'),false);
});

test('a retry after a Word clarification still refers to the original answer',async()=>{
  const f=fixture({history:[
    {role:'user',text:'What is the tallest building?'},previousAnswer,
    {role:'user',text:'put it in the Word doc'},
    {role:'assistant',text:'What would you like me to write or change in your Word document?'}
  ]});
  await f.send('put it in the Word doc');await f.settled();
  assert.equal(f.edits[0].args.plan.steps[0].text,previousAnswer.text);
  assert.deepEqual(f.edits[0].args.images,previousAnswer.wordImages);
});

test('Word follow-ups respect text-only, drawings-only and explicit literal requests',async()=>{
  for(const [text,includeText,includeImages] of [
    ['put only the answer in Word',true,false],['copy it without pictures to Word',true,false],
    ['insert just the drawings into Word',false,true],['type “that answer” in Word',true,false]
  ]){
    const f=fixture({history:[previousAnswer]});
    await f.send(text);await f.settled();
    const edit=f.edits[0];
    if(text.includes('“')){assert.equal(edit.args.text,'that answer');continue;}
    assert.equal(edit.args.plan.steps.some(step=>step.type==='paragraph'),includeText,text);
    assert.equal(edit.args.images.length>0,includeImages,text);
  }
});

test('missing answer context or unavailable drawings never inserts a new explanation or the command itself',async()=>{
  for(const history of [[],[{...previousAnswer,wordImages:null}]]){
    const f=fixture({history});
    await f.send('put it in the Word doc');await f.settled();
    assert.equal(f.edits.length,0);
    assert.equal(f.calls.length,0);
    assert.match(f.messages.at(-1).text,/Ask me a question first|drawings.*could not be saved/);
  }
});

test('answer artwork returned by the native engine is retained with its chat response for a later Word follow-up',async()=>{
  const f=fixture();
  const original=f.engine.request;
  f.engine.refresh=async()=>({signedIn:true});
  f.engine.request=async(command,args)=>command==='submit'?
    {text:previousAnswer.text,wordImages:previousAnswer.wordImages}:original(command,args);
  await f.send('What is the tallest building?');await f.settled();
  assert.deepEqual(f.messages.at(-1).wordImages,previousAnswer.wordImages);
  await f.send('put it in Word');await f.settled();
  assert.equal(f.edits[0].args.plan.steps[0].text,previousAnswer.text);
  assert.deepEqual(f.edits[0].args.images,previousAnswer.wordImages);
});

test('reported two-turn Word request generates a plan and edits the same open document locally',async()=>{
  const f=fixture({planner:()=>({steps:[paragraph]})});
  assert.equal((await f.send('put some pictures and words in this document make it look like a proper document')).word,true);
  await f.settled();
  assert.match(f.messages.at(-1).text,/What should/);
  assert.equal(f.edits.length,0);
  assert.equal(f.calls.length,0);
  assert.equal((await f.send('just make it about you cody')).word,true);
  await f.settled();
  assert.match(f.calls[0].args.text,/proper document[\s\S]*about you cody/);
  assert.equal(f.edits[0].action,'word.document');
  assert.equal(f.edits[0].args.target.window,target.window);
  assert.match(f.messages.at(-1).text,/local Word commands/);
});

test('a follow-up cannot silently switch to a different Word document',async()=>{
  const f=fixture({changed:true});
  await f.send('make a proper Word document');await f.settled();
  await f.send('make it about London');await f.settled();
  assert.equal(f.edits.length,0);
  assert.equal(f.calls.length,1);
  assert.match(f.messages.at(-1).text,/Word document changed/);
});

test('attached formatting references survive a clarification without becoming editable targets',async()=>{
  const file='C:\\Docs\\reference.docx';
  const layouts=[{name:'reference.docx',paragraphs:[{paragraph:1,style:'Heading1',pageBreak:true}]}];
  const drafts=[];
  const session=new WordSession({
    controller:{permissions:()=>({filesRead:true}),readWord:async()=>({target,context:{paragraphs:[]}}),
      execute:async(action,args)=>{assert.equal(args.target,target);return {result:{document:target.document}};}},
    readReferenceLayout:async reference=>{assert.equal(reference,file);return layouts[0];},
    engine:{request:async(command,args)=>{
      if(command==='attachments-text'){assert.deepEqual(args.files,[file]);return {context:'Reference paragraphs'};}
      assert.equal(command,'word-plan');drafts.push(JSON.parse(args.context));
      return drafts.length===1?{question:'What should the document be about?'}:{steps:[paragraph]};
    }}
  });
  assert.equal((await session.run({chatId:'one',text:'Format this document like the attached example',files:[file]})).question,true);
  await session.run({chatId:'one',text:'Make it about Cody'});
  assert.deepEqual(drafts.map(draft=>draft.referenceLayouts),[layouts,layouts]);
});

test('unsupported Word operations explain the limit without dispatching a background agent',async()=>{
  const f=fixture({planner:()=>({unsupported:'Editable charts are outside the supported steps.'})});
  await f.send('make an editable chart in this Word document','plugin:word');await f.settled();
  assert.equal(f.edits.length,0);
  assert.deepEqual(f.calls.map(call=>call.command),['word-plan']);
  assert.match(f.messages.at(-1).text,/Editable charts.*part of the document/);
  assert.doesNotMatch(f.messages.at(-1).text,/Computer Use/);
});

test('Word drafting through an inline mention never becomes literal instruction text or a background job',async()=>{
  const f=fixture({planner:()=>({steps:[paragraph]})});
  await f.send('write a report about C.O.D.Y.','plugin:word');await f.settled();
  assert.equal(f.calls.length,1);
  assert.equal(f.edits.length,1);
  assert.equal(f.edits[0].args.plan.steps[0].text,paragraph.text);
});

test('generic writing and introductions work in Word without the AI connection',async()=>{
  for(const text of [
    'Can you write something introducing yourself in this Word document, please?',
    'write something in this document',
    'write some stuff in the document',
    'tell me about yourself in the word doc',
    'Could you describe yourself in my open Word document?',
    'In this Word doc, tell me about yourself.',
    'Tell me in the Word doc about yourself.'
  ]){
    const f=fixture({planner:()=>assert.fail('Generic writing should work locally')});
    assert.equal((await f.send(text)).word,true);
    await f.settled();
    assert.equal(f.calls.length,0);
    assert.equal(f.edits.length,1);
    assert.match(f.edits[0].args.plan.steps[0].text,/I’m C\.O\.D\.Y\./);
  }
});

test('ordinary chat and requests about Word are kept out of document edits',()=>{
  const session=new WordSession({controller:{},engine:{}});
  for(const text of ['Tell me about yourself','Tell me about Microsoft Word','Copy that answer.','Write the answer.'])
    assert.equal(session.matches(text,'one','',null),false,text);
});

test('natural questions about the open Word document read its context without editing',async()=>{
 const f=fixture({planner:()=>({answer:'The document compares two approaches.'}),paragraphs:[{number:1,text:'Compare the two approaches.'}]});
 assert.equal((await f.send('Explain what is written in this Word doc')).word,true);await f.settled();
 assert.equal(f.edits.length,0);assert.deepEqual(f.calls.map(call=>call.command),['word-plan']);
 assert.match(f.messages.at(-1).text,/compares two approaches/);assert.deepEqual(f.messages.at(-1).wordContext,target);
});

const earlierWordAttempt=[
  {id:'prior-request',role:'user',text:'tell me about yourself in the word doc'},
  {id:'unsafe-field',role:'assistant',text:"I didn't fill that in, that field didn't look safe to type into."},
  {id:'prior-retry',role:'user',text:'just do it'},
  {id:'old-agent',role:'assistant',text:'I’ll try direct control to focus Word and type.'}
];

test('a confirmation after the old Word failure writes locally once',async()=>{
  const f=fixture({history:earlierWordAttempt});
  assert.equal((await f.send('just do it')).word,true);
  await f.settled();
  assert.match(f.edits[0].args.plan.steps[0].text,/I’m C\.O\.D\.Y\./);
  assert.equal(f.calls.length,0);
  await f.send('try again');await f.settled();
  assert.equal(f.edits.length,1);
  assert.match(f.messages.at(-1).text,/already updated/);
});

test('an older attempt with an uncertain result does not replay into a populated document',async()=>{
  const f=fixture({history:earlierWordAttempt,paragraphs:[paragraph]});
  assert.equal((await f.send('just do it')).word,true);
  await f.settled();
  assert.equal(f.edits.length,0);
  assert.equal(f.calls.length,0);
  assert.match(f.messages.at(-1).text,/already has content/);
  const session=new WordSession({controller:{},engine:{}});
  assert.equal(session.followUp('just do it',[...earlierWordAttempt,{role:'user',text:'Tell me a joke'}]),null);
});

test('a spoken confirmation of the Word request is handled before agent submission',async()=>{
  const text='just do it';
  const f=fixture({voiceText:text,history:earlierWordAttempt});
  await f.invoke('native-begin');
  const turn=f.calls[0].args.turn;
  f.engine.emit('classify-utility',{turn,text});
  assert.equal(f.calls[1].args.handled,true);
  await f.invoke('native-end');
  assert.equal(f.edits.length,1);
  assert.deepEqual(f.calls.map(call=>call.command),['begin','utility-route','end']);
});

test('typed and spoken window switches take the local route without a model request',async()=>{
  const text='Switch to Word',actions=[];
  const utilities=new IslandUtilities({showCard(){},controller:{async execute(action,args){
    actions.push({action,args});return {ok:true,result:{...args,verified:true}};
  }}});
  const typed=fixture({utilities});
  assert.equal((await typed.send(text)).utility,true);
  await typed.settled();
  assert.deepEqual(typed.calls,[]);
  assert.match(typed.messages.at(-1).text,/Focused Word/);
  const spoken=fixture({utilities,voiceText:text});
  await spoken.invoke('native-begin');
  spoken.engine.emit('classify-utility',{turn:spoken.calls[0].args.turn,text});
  assert.equal(spoken.calls[1].args.handled,true);
  await spoken.invoke('native-end');
  assert.deepEqual(spoken.calls.map(call=>call.command),['begin','utility-route','end','speak']);
  assert.deepEqual(actions,[{action:'window.manage',args:{app:'word',operation:'focus'}},{action:'window.manage',args:{app:'word',operation:'focus'}}]);
});

test('literal Word typing works without a plugin mention and uses the exact supplied text',async()=>{
  const f=fixture({planner:()=>assert.fail('Literal typing should work locally')});
  assert.equal((await f.send('Could you type “One line.\nAnother line!” in Word, please?')).word,true);
  await f.settled();
  assert.equal(f.calls.length,0);
  assert.deepEqual(f.edits,[{action:'word.edit',args:{operation:'insert',text:'One line.\nAnother line!'}}]);
});

test('“write in this Word doc” and “about yourself” complete locally, even during engine loss',async()=>{
  const f=fixture({planner:()=>assert.fail('The reported requests should not require the engine')});
  assert.equal((await f.send('write in this word doc')).word,true);
  await f.settled();
  assert.match(f.messages.at(-1).text,/What should I write about/);
  assert.equal(f.edits.length,0);
  assert.equal((await f.send('about yourself')).word,true);
  f.engine.emit('offline');
  await f.settled();
  assert.equal(f.calls.length,0);
  assert.equal(f.edits.length,1);
  assert.match(f.edits[0].args.plan.steps[0].text,/I’m C\.O\.D\.Y\./);
  assert.match(f.messages.at(-1).text,/Updated Notes.docx/);
});

test('original prose uses a text-only draft while compound edits keep the full planner',async()=>{
  const f=fixture({planner:()=>({steps:[paragraph]})});
  await f.send('write a short paragraph about bee gardens in Word');await f.settled();
  await f.send('describe the solar system in this Word doc');await f.settled();
  await f.send('write a short paragraph about bee gardens in Word and save the document');await f.settled();
  await f.send('tell me about yourself in the Word doc and then save it');await f.settled();
  assert.deepEqual(f.calls.map(call=>call.args.insertOnly),[true,true,false,false]);
  assert.equal(f.edits.length,4);
});

test('destination-first question requests draft the answer directly in Word',async()=>{
  const f=fixture({planner:args=>{assert.equal(args.insertOnly,true);assert.match(args.text,/difference between ont and a modem/i);return {steps:[paragraph]};}});
  assert.equal((await f.send('type in the document the difference between ont and a modem')).word,true);
  await f.settled();
  assert.equal(f.edits.length,1);
  assert.equal(f.edits[0].args.plan.steps[0].text,paragraph.text);
  assert.equal(f.messages.at(-1).text,'Updated Notes.docx using local Word commands.');
});

test('add titles infers headings from document content and retries an unnecessary clarification',async()=>{
 const paragraphs=[{number:1,text:'An ONT connects a fibre line to Ethernet.'},{number:2,text:'A modem converts signals on cable or telephone connections.'}];
 const f=fixture({paragraphs,planner:(args,count)=>{
  assert.equal(args.insertOnly,false);assert.match(args.text,/Infer concise wording/);
  assert.deepEqual(JSON.parse(args.context).paragraphs,paragraphs);
  if(count===1)return {question:'What would you like to change in the Word document?'};
  return {steps:[{type:'select',scope:'paragraph',paragraph:1},{type:'paragraph',text:'ONT and Modem Comparison',style:'title'},
   {type:'select',scope:'paragraph',paragraph:2},{type:'paragraph',text:'Modem',style:'heading1'}]};
 }});
 assert.equal((await f.send('add titles to the document')).word,true);await f.settled();
 assert.equal(f.edits.length,1);assert.equal(f.calls.length,2);
 assert.deepEqual(f.edits[0].args.plan.steps.map(s=>s.paragraph||s.text),[2,'Modem',1,'ONT and Modem Comparison']);
 assert.equal(f.edits[0].args.allowSave,false);
});

test('add titles asks for content on an empty document and rejects destructive plans',async()=>{
 const empty=fixture({planner:()=>assert.fail('Empty document needs a topic')});
 await empty.send('add titles to the document');await empty.settled();assert.match(empty.messages.at(-1).text,/document is empty/);
 const unsafe=fixture({paragraphs:[{number:1,text:'Original answer'}],planner:()=>({steps:[{type:'replace',scope:'paragraph',paragraph:1,text:'Replacement body',style:'title'}]})});
 await unsafe.send('add headings to the document');await unsafe.settled();assert.equal(unsafe.edits.length,0);assert.match(unsafe.messages.at(-1).text,/more than titles/);
});

test('routine formatting and a chosen right-wrapped picture execute without an AI request',async()=>{
  const f=fixture({planner:()=>assert.fail('Routine formatting must stay local')});
  await f.send('set font size to 12','plugin:word');await f.settled();
  assert.equal(f.calls.length,0);
  assert.equal(f.edits[0].args.plan.steps[0].fontSize,12);
  let edit;
  const session=new WordSession({
    controller:{readWord:async()=>({target,context:{}}),execute:async(action,args)=>{edit=args;return {result:{document:target.document}};}},
    engine:{request:async()=>assert.fail('Chosen picture positioning must stay local')}
  });
  await session.run({chatId:'two',text:'put this picture at the top right and make the text wrap around it',files:['C:\\chosen.png']});
  assert.equal(edit.plan.steps[0].type,'picture');
  assert.equal(edit.images[0],'C:\\chosen.png');
});

test('cancelled or invalid Word planning cannot apply a partial model response',async()=>{
  const controller={readWord:async()=>({target,context:{}}),execute:async()=>assert.fail('No edit should run')};
  const abort=new AbortController();
  const engine={request:async()=>{abort.abort();return {steps:[paragraph]};}};
  const session=new WordSession({controller,engine});
  assert.equal((await session.run({chatId:'one',text:'write a Word report',signal:abort.signal})).cancelled,true);
  const invalid=new WordSession({controller,engine:{request:async()=>({steps:[{type:'run-code',code:'anything'}]})}});
  await assert.rejects(invalid.run({chatId:'one',text:'write a Word report'}),/specific request/);
});

test('spoken document creation is classified before the native agent submit path',async()=>{
  const text='make this Word document about Cody';
  const f=fixture({voiceText:text,planner:()=>({steps:[paragraph]})});
  await f.invoke('native-begin');
  const turn=f.calls.find(call=>call.command==='begin').args.turn;
  f.engine.emit('classify-utility',{turn,text});
  assert.equal(f.calls.find(call=>call.command==='utility-route').args.handled,true);
  await f.invoke('native-end');
  assert.equal(f.edits.length,1);
  assert.ok(!f.calls.some(call=>call.command==='submit'));
});

test('Word file writes require permission and explicit overwrite approval even in Full access',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cody-word-overwrite-'));
  const file=path.join(directory,'existing.docx');
  fs.writeFileSync(file,'original file');
  let prompts=0;
  const permissions={enabled:true,level:'custom',keyboardMouse:true,uiAutomation:true,applications:true,filesWrite:false};
  const controller=new ComputerController({
    readPermissions:()=>permissions,runner:async()=>assert.fail('An unapproved file write must not reach Word'),
    confirm:async()=>{prompts++;return false;}
  });
  const args={target,plan:{steps:[{type:'save-as',path:file}]},paths:[file],allowSave:true};
  try{
    await assert.rejects(controller.execute('word.document',args,{origin:'chat'}),/filesWrite/);
    permissions.filesWrite=true;
    permissions.level='full';
    assert.equal((await controller.execute('word.document',args,{origin:'chat'})).cancelled,true);
    assert.equal(prompts,1);
    assert.equal(fs.readFileSync(file,'utf8'),'original file');
  }finally{fs.unlinkSync(file);fs.rmdirSync(directory);}
});
