'use strict';
(()=>{
  const api=window.assistant?.updates,page=document.querySelector('[data-content="updates"]');if(!api||!page)return;
  const $=id=>document.getElementById(id);let state;
  function render(value){
    state=value;
    window.CODYUpdateStatus.set(value);
    document.dispatchEvent(new CustomEvent('cody:update-state'));
    $('settings-app-version').textContent='v'+value.currentVersion;
    $('update-version').textContent='Version '+value.currentVersion;
    $('update-automatic').checked=value.enabled;
    $('update-automatic').disabled=!value.supported;
    const version=value.availableVersion?'Version '+value.availableVersion:'The update';
    const text={idle:'Check for updates',development:'Updates are unavailable in this build',checking:'Checking for updates…',available:'An update is available',current:'You’re up to date',downloading:'Downloading '+version.toLowerCase(),ready:'Update ready to install',installing:'Opening Windows Setup…',error:'Update failed'};
    const detail={idle:'Check GitHub for a new version of C.O.D.Y.',development:'Open the installed Windows app to check for updates.',available:version+' can be downloaded and installed now.',downloading:'Windows Setup will show installation progress after C.O.D.Y. closes.',ready:value.error||version+' is ready to install.',installing:'Follow the installation in Windows Setup. C.O.D.Y. will reopen automatically.',error:value.error};
    const status=$('update-status'),description=$('update-detail');
    if(status.textContent!==text[value.status])status.textContent=text[value.status]||'';
    description.textContent=detail[value.status]||'';
    $('update-last-checked').textContent=value.lastChecked?'Last checked '+new Date(value.lastChecked).toLocaleString():'';
    $('update-check').hidden=['available','downloading','ready','installing'].includes(value.status);
    $('update-check').disabled=!value.supported||value.status==='checking';
    $('update-apply').hidden=!['available','ready'].includes(value.status);
    const downloading=value.status==='downloading',progress=$('update-progress');
    $('update-meter').hidden=!downloading&&value.status!=='installing';
    $('update-progress-label').textContent=downloading?'Download progress':'Starting the installer';
    $('update-percent').textContent=downloading?Math.round(value.progress)+'%':'';
    if(downloading)progress.value=value.progress;
    else progress.removeAttribute('value');
    const badge=document.getElementById('updates-badge');badge.hidden=!['available','ready'].includes(value.status);
  }
  async function run(action){try{const value=await action();if(value?.status)render(value);}catch(error){$('update-status').textContent=error.message;}}
  $('update-check').addEventListener('click',()=>void run(()=>api.check()));
  $('update-apply').addEventListener('click',()=>void run(()=>api.apply()));
  $('update-releases').addEventListener('click',()=>void run(()=>api.releases()));
  $('update-automatic').addEventListener('change',event=>void run(()=>api.configure(event.target.checked)));
  const info=$('island-info');
  function openUpdates(event){
    if(info.dataset.update!=='true')return;
    event.preventDefault();event.stopImmediatePropagation();
    window.CODYIsland.openSettings({tab:'updates'});
  }
  info.addEventListener('click',openUpdates,true);
  info.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key))openUpdates(event);});
  document.addEventListener('cody:settings-tab-changed',event=>{
    if(event.detail!=='updates')return;
    const button=['available','ready'].includes(state?.status)?$('update-apply'):$('update-check');
    (button.hidden||button.disabled?$('update-status'):button).focus({preventScroll:true});
  });
  window.assistant.on('updates-state',render);
  void run(()=>api.state());
})();
