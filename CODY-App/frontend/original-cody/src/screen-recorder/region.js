'use strict';
let start;const box=document.getElementById('selection');
const point=e=>({x:Math.max(0,Math.min(innerWidth,e.clientX)),y:Math.max(0,Math.min(innerHeight,e.clientY))});
const rect=e=>{const end=point(e);return {x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(end.x-start.x),height:Math.abs(end.y-start.y)};};
document.addEventListener('pointerdown',e=>{if(e.button!==0)return;start=point(e);document.body.setPointerCapture(e.pointerId);box.style.display='block';});
document.addEventListener('pointermove',e=>{if(!start)return;const r=rect(e);Object.assign(box.style,{left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px'});});
document.addEventListener('pointerup',e=>{if(!start)return;const r=rect(e);start=null;if(r.width>=2&&r.height>=2)window.regionPicker.finish({rect:r});else box.style.display='none';});
document.addEventListener('keydown',e=>{if(e.key==='Escape')window.regionPicker.finish({cancel:true});});
