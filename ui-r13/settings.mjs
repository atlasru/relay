import { $, modal } from './dom.mjs';
import { getLanguage, setLanguage, t } from './i18n.mjs';

function read(key) { try { return localStorage.getItem('relay.'+key); } catch { return null; } }
function save(key,value) { try { localStorage.setItem('relay.'+key,value); } catch {} }
function normalized(str) { return str.toLocaleLowerCase().trim(); }
export function initSettings({openProviders,canReload}) {
  const box=$('settings-box'), search=$('settings-search'), content=$('settings-content'), back=$('settings-back');
  const pages=Array.from(box.querySelectorAll('[data-settings-page]')), tabs=Array.from(box.querySelectorAll('[data-settings-tab]'));
  const motion=$('settings-motion'), textSize=$('settings-text-size'), lang=$('settings-language');
  let active='general';
  if(getLanguage()==='ru') {
    for(const el of document.querySelectorAll('[data-ru]')) el.textContent=el.dataset.ru;
    for(const el of document.querySelectorAll('[data-ru-label]')) {
      el.setAttribute('aria-label',el.dataset.ruLabel);
      el.title=el.title.replace('Settings',el.dataset.ruLabel);
    }
    search.placeholder=t('Поиск настроек','Search settings');
    search.setAttribute('aria-label',search.placeholder);
    box.querySelector('.settings-nav').setAttribute('aria-label',t('Настройки','Settings'));
  }
  const langStatus=$('settings-language-status');
  lang.value=getLanguage();
  lang.addEventListener('change',()=>{
    if(lang.value===getLanguage())return;
    const reason=canReload();
    if(reason) {
      lang.value=getLanguage();
      langStatus.textContent=reason==='draft'
        ? t('Сохрани или отправь черновики перед сменой языка.','Send or clear unsent drafts before changing the language.')
        : t('Дождись завершения текущего действия.','Wait for the current action to finish.');
      return;
    }
    setLanguage(lang.value);
    try { sessionStorage.setItem('relay.restoreSettings','1'); } catch {}
    location.reload();
  });
  const applyMotion=enabled=>{
    document.documentElement.dataset.reduceMotion=enabled?'true':'false';
    motion.setAttribute('aria-checked',String(enabled));
  };
  applyMotion(read('reduceMotion')==='on');
  motion.addEventListener('click',()=>{
    const enabled=motion.getAttribute('aria-checked')!=='true';
    save('reduceMotion',enabled?'on':'off');
    applyMotion(enabled);
  });
  const applyTextSize=value=>{
    const size=['small','large'].includes(value)?value:'default';
    document.documentElement.dataset.chatTextSize=size;
    textSize.value=size;
  };
  applyTextSize(read('chatTextSize'));
  textSize.addEventListener('change',()=>{
    save('chatTextSize',textSize.value);applyTextSize(textSize.value);
  });
  const selects=[
    ['settings-accent','accent','accent',['blue','teal','amber','purple'],'blue'],
    ['settings-ui-size','uiTextSize','uiTextSize',['small','default','large'],'default'],
    ['settings-code-size','codeTextSize','codeTextSize',['small','default','large'],'default']
  ].map(([id,key,attr,allowed,fallback])=>{
    const el=$(id);
    function apply(value){el.value=allowed.includes(value)?value:fallback;document.documentElement.dataset[attr]=el.value;}
    apply(read(key));
    el.addEventListener('change',()=>{apply(el.value);save(key,el.value);});
    return ()=>{apply(fallback);save(key,fallback);};
  });
  $('settings-reset-appearance').addEventListener('click',()=>{
    for(const reset of selects)reset();
    applyMotion(false);save('reduceMotion','off');
    applyTextSize('default');save('chatTextSize','default');
    $('theme').value='system';$('theme').dispatchEvent(new Event('change'));
  });
  function render() {
    const terms=normalized(search.value).split(/\s+/).filter(Boolean);
    const matches=pages.filter(page=>terms.every(term=>normalized(page.textContent).includes(term)));
    const ids=new Set(matches.map(page=>page.dataset.settingsPage));
    if(!ids.has(active)&&matches.length)active=matches[0].dataset.settingsPage;
    for(const tab of tabs) {
      tab.hidden=!ids.has(tab.dataset.settingsTab);
      if(tab.dataset.settingsTab===active) tab.setAttribute('aria-current','page');
      else tab.removeAttribute('aria-current');
    }
    for(const page of pages)page.hidden=!ids.has(page.dataset.settingsPage)||page.dataset.settingsPage!==active;
    $('settings-empty').hidden=matches.length!==0;
  }
  for(const tab of tabs)tab.addEventListener('click',()=>{
    active=tab.dataset.settingsTab;render();content.scrollTop=0;
  });
  search.addEventListener('input',()=>{render();content.scrollTop=0;});
  $('settings-provider').addEventListener('click',openProviders);
  function open(section) {
    if(section&&pages.some(page=>page.dataset.settingsPage===section))active=section;
    search.value='';langStatus.textContent='';render();content.scrollTop=0;
    modal(box);back.focus({preventScroll:true});
  }
  try {
    if(sessionStorage.getItem('relay.restoreSettings')==='1') {
      sessionStorage.removeItem('relay.restoreSettings');
      queueMicrotask(()=>open('general'));
    }
  } catch {}
  return {open};
}
