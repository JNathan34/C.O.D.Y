'use strict';
// Called once in the primary app process, before creating UI or voice bindings.
// Reopening the Island/tray never runs this initialization again.
function beginApplicationConversation(store,engine){
  const chat=store.beginSession();
  let ready=false,pending=null;
  function ensureReady(){
    if(ready)return Promise.resolve();
    if(!pending){
      pending=Promise.resolve().then(()=>engine.request('fresh')).then(result=>{
        if(result?.fresh!==true)throw Error('C.O.D.Y. could not start a fresh conversation. Try again.');
        ready=true;
      }).finally(()=>{pending=null;});
    }
    return pending;
  }
  return {chat,ensureReady};
}
module.exports={beginApplicationConversation};
