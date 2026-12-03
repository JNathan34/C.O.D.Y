'use strict';
// Use only for explicit opening. Passive visibility/stacking updates must not
// take the keyboard away from the user's document.
function focusIslandWindow(window){
  if(!window||window.isDestroyed())return false;
  window.setIgnoreMouseEvents(false,{forward:true});
  window.show();
  window.focus();
  window.webContents.focus();
  return true;
}
module.exports={focusIslandWindow};
