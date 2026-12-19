import { $,node,btn,controlsMessage,modal,native,call } from './dom.mjs';
import { listOf,errorText } from './model.mjs';
import { icon } from './icons.mjs';
import { measureAndResize } from './live.mjs';

const routes=['dsh','opencode','local'];
const titles={dsh:'DeepSeek',opencode:'OpenCode',local:'GGUF'};
const identity=(r,m)=>JSON.stringify([r,m.providerID,m.id]);
const readyProviders=(r,providers)=>providers.filter(p=>p.connected===true||r==='local'&&p.connected!==false);

export function initCatalog({current,getEngine,loadProviders,invalidate,loadLocal,select,notify}) {
  const box=$('catalog'), body=$('catalog-body'), notice=$('catalog-status'), title=$('catalog-title');
  let seq=0, authState=null, listing=null, refreshQueued=false;
  const paint=(...items)=>measureAndResize(box,()=>body.replaceChildren(...items));
  const message=text=>measureAndResize(box,()=>controlsMessage(body,text));
  const report=t=>{notice.textContent=t||'';notice.hidden=!t;};
  const still=n=>seq===n&&box.open;
  const screen=(next,label)=>{
    listing=null;
    body.classList.toggle('catalog-models',next==='models');
    title.textContent=label;
  };

  function cancelAttempt(target,attemptID) {
    if(typeof attemptID==='string'&&attemptID)void call(target,'cancelAuth',{attemptID}).catch(()=>{});
  }
  function discardAttempt() {
    const old=authState;authState=null;
    if(old&&!old.done){old.done=true;cancelAttempt(old.engine,old.attemptID);}
  }
  async function methodList(route,provider) {
    const n=++seq;
    discardAttempt();
    screen('auth',provider.name);message('Загружаю способы входа…');report();
    try {
      const ms=listOf(await call(route,'authMethods',{providerID:provider.id}),'methods');
      if(!still(n)) return;
      const panel=node('div','authbox');
      if(!ms.length) panel.append(node('p','',provider.connected===true?'Провайдер подключён.':'Для этого провайдера нет доступного способа входа.'));
      for(const m of ms) if(m && m.id!==undefined){
        const row=btn(String(m.label||m.type||m.id),()=>chooseMethod(route,provider,m),'pick-row');
        if(m.type==='oauth'||m.type==='api')row.append(node('small','',m.type==='oauth'?'Через браузер':'API-ключ'));
        panel.append(row);
      }
      paint(btn('← Провайдеры',()=>show('accounts')),panel);
    } catch(e) { if(still(n)){paint(btn('← Провайдеры',()=>show('accounts')));report(errorText(e));} }
  }

  async function chooseMethod(requestedEngine,provider,method) {
    const n=++seq;
    discardAttempt();screen('auth',provider.name);report();
    const goBack=btn('← Способы входа',()=>methodList(requestedEngine,provider));
    const panel=node('div','authbox');
    const slots=new Map();
    const label=node('h3','',String(method.label||'Вход'));
    const schema=Array.isArray(method.inputs) ? method.inputs : Array.isArray(method.questions) ? method.questions : [];
    paint(goBack,panel);panel.append(label);
    for(const field of schema){
      if(!field || typeof (field.id??field.key)!=='string') continue;
      const key=field.id??field.key;
      const desc=node('label','',String(field.label??field.message??key));
      let input;
      if(Array.isArray(field.options)) {
        input=node('select');
        for(const opt of field.options){
          const option=node('option','',String(opt.label??opt.value??opt));
          option.value=String(opt.value??opt);
          input.append(option);
        }
      } else {
        input=node('input'); input.type=field.secret?'password':'text';
        input.placeholder=String(field.placeholder??''); input.autocomplete='off';
      }
      desc.append(input); panel.append(desc); slots.set(key,input);
    }
    if(method.type==='api' && !slots.size) {
      const desc=node('label','','API-ключ');
      const input=node('input');input.type='password';input.autocomplete='off';
      desc.append(input);panel.append(desc);slots.set(requestedEngine==='dsh'?'apiKey':'key',input);
    }
    const sendAuth=async ()=>{
      try {
        report('Начинаю вход…');
        const inputs=Object.fromEntries([...slots].map(([key,input])=>[key,input.value.trim()]));
        if(method.type==='api' && Object.values(inputs).some(x=>!x)) {report('Введи API-ключ.');return;}
        const response=await call(requestedEngine,'authorize',{providerID:provider.id,methodID:method.id,...(slots.size?{inputs}:{})});
        if(!still(n)){if(response?.connected!==true&&response?.status!=='connected')cancelAttempt(requestedEngine,response?.attemptID);return;}
        if(response?.connected===true||response?.status==='connected') return connected(requestedEngine,provider);
        if(!response?.attemptID) throw Error('Провайдер не вернул параметры входа.');
        showAttempt(requestedEngine,provider,method,response,n);
      } catch(e) { if(still(n)) report(errorText(e)); }
      finally {for(const input of slots.values())if(input.type==='password')input.value='';}
    };
    if(slots.size){
      const start=btn(method.type==='api'?'Подключить':'Продолжить',async ()=>{
        start.disabled=true;
        try{await sendAuth();}finally{start.disabled=false;}
      },'send');
      const actions=node('div','catalog-actions');actions.append(start);panel.append(actions);
      slots.values().next().value?.focus();
    } else await sendAuth();
  }

  function showAttempt(requestedEngine,provider,method,result,n) {
    const panel=node('div','authbox');
    const actions=node('div','catalog-actions');
    const code=result.code ? node('code','auth-code',result.code) : null;
    const parsed=Number(result.expiresAt)||Date.parse(result.expiresAt??'');
    const exact=parsed>0&&parsed<1e11?parsed*1000:parsed;
    const attempt={...result,engine:requestedEngine,done:false,collecting:false,expiry:Math.min(exact||Date.now()+150000,Date.now()+300000)};
    authState=attempt;
    const currentAttempt=()=>still(n)&&authState===attempt;
    const back=btn('← Способы входа',()=>methodList(requestedEngine,provider));
    panel.append(node('h3','',String(method.label||'Вход')));
    panel.append(node('p','',result.instructions || 'Заверши вход в браузере. Relay не получает пароль от аккаунта.'));
    if(code){
      panel.append(code);
      panel.append(btn('Скопировать код',async()=>{
        try{await navigator.clipboard.writeText(String(result.code));if(currentAttempt())report('Код скопирован.');}
        catch{if(currentAttempt())report('Выдели код и нажми Ctrl+C.');}
      }));
    }
    let input=null;
    if(result.needsCode===true||result.paste===true){
      const desc=node('label','',result.paste?'Ответ браузера (если не вернулся автоматически)':'Код подтверждения');
      input=node('input');input.type='password';input.autocomplete='off';
      desc.append(input);panel.append(desc);
    }
    const finish=async(quiet=false)=>{
      if(!currentAttempt()||attempt.collecting||attempt.done) return false;
      if(result.needsCode&&!result.paste&&!input?.value.trim()){report('Введи код подтверждения.');return false;}
      attempt.collecting=true; complete.disabled=true;
      if(!quiet)report('Проверяю подключение…');
      try{
        const confirmed=await call(attempt.engine,'completeAuth',{
          attemptID:result.attemptID,...(input?.value.trim()?{code:input.value.trim()}:{})
        });
        if(!currentAttempt())return false;
        if(confirmed?.connected===true||confirmed?.status==='connected'){attempt.done=true;await connected(requestedEngine,provider);return true;}
        if(confirmed?.status==='failed'){report(String(confirmed.error??confirmed.message??'Не удалось завершить вход.'));attempt.done=true;return false;}
        if(!result.url&&confirmed?.url){attempt.done=true;showAttempt(requestedEngine,provider,method,{...result,...confirmed},n);return false;}
        if(!quiet)report('Вход ещё не подтверждён.');
      }catch(e){if(currentAttempt()&&!quiet)report(errorText(e));}
      finally{attempt.collecting=false;complete.disabled=attempt.done;}
      return false;
    };
    const watch=()=>{
      if(!currentAttempt()||attempt.done)return;
      if(Date.now()>attempt.expiry){
        discardAttempt();report('Время входа истекло. Начни заново.');complete.disabled=true;
        return;
      }
      setTimeout(async()=>{if(currentAttempt()){await finish(true);watch();}},2000);
    };
    if(result.url){
      const open=btn('Открыть браузер',async()=>{
        if(!currentAttempt())return;
        open.disabled=true;
        try{
          await native('open_authorization',{url:result.url});
          if(!currentAttempt())return;
          report('Заверши вход и вернись в Relay.');
          if((!result.needsCode||result.paste)&&!attempt.watch) {attempt.watch=true;watch();}
        }catch(e){if(currentAttempt())report(errorText(e));}
        finally{open.disabled=false;}
      },'send');
      actions.append(open);
    }
    const complete=btn('Проверить вход',()=>finish(false));
    actions.append(complete); panel.append(actions);
    paint(back,panel); report();
    if(requestedEngine==='dsh'&&!result.url)watch();
  }
  async function connected(route,provider) {
    invalidate(route);notify(route,provider.name+' подключён.');
    show('models',provider.name+' подключён.');
  }

  function configurableProvider() {
    const n=++seq;
    screen('auth','Добавить свой API');report();
    const details=node('div','authbox'), fields=new Map();
    details.append(node('p','','OpenAI-совместимый API. Ключ, если нужен, хранится в профиле DeepSeek Harness.'));
    for(const [key,caption,type] of [['name','Название','text'],['baseURL','Base URL','url'],['modelID','ID модели','text'],['apiKey','API-ключ','password']]){
      const label=node('label','',caption);
      const input=node('input');input.type=type;input.autocomplete='off';
      label.append(input);details.append(label);fields.set(key,input);
    }
    const save=btn('Добавить модель',async()=>{
      try{
        save.disabled=true;
        const values=Object.fromEntries([...fields].map(([key,input])=>[key,input.value.trim()]));
        if(!values.name||!values.baseURL||!values.modelID){report('Введи название, адрес API и ID модели.');return;}
        if(!values.apiKey)delete values.apiKey;
        await call('dsh','saveProvider',values);
        invalidate('dsh');
        if(still(n))show('models','Провайдер добавлен.');
      }catch(e){if(still(n))report(errorText(e));}
      finally{fields.get('apiKey').value='';save.disabled=false;}
    },'send');
    details.append(save);paint(btn('← Провайдеры',()=>show('accounts')),details);
    fields.get('name').focus();
  }

  function picker(n){
    const group=node('div','search-wrap catalog-search');
    const input=node('input','dialog-search');
    input.type='search';input.autocomplete='off';input.placeholder='Поиск модели';
    input.setAttribute('aria-label','Поиск модели');
    input.setAttribute('aria-controls','catalog-list');
    group.append(icon('search'),input);
    const list=node('div','catalog-list model-list');list.id='catalog-list';
    const footer=node('div','catalog-footer');
    const options=node('div','catalog-footer-links');
    options.append(btn('Провайдеры',()=>show('accounts')));
    if(getEngine('local').status!=='ready')options.append(btn('Загрузить GGUF',()=>{box.close();loadLocal();}));
    footer.append(options);
    const loadStatus=node('div','catalog-loading');loadStatus.setAttribute('role','status');
    footer.prepend(loadStatus);
    const inflight=new Set(), failed=new Map();
    let rows=[], highlighted=-1, choosing=false;
    const setActive=(index,scroll=false)=>{
      if(!rows.length)return;
      highlighted=(index+rows.length)%rows.length;
      rows.forEach((row,i)=>row.classList.toggle('keyboard-active',i===highlighted));
      if(scroll)rows[highlighted].scrollIntoView({block:'nearest'});
    };
    const choose=async(r,m)=>{
      if(!still(n)||choosing)return;
      choosing=true;report();
      try{
        if(await select(r,m)&&still(n))box.close();
      }catch(e){if(still(n))report(errorText(e));}
      finally{choosing=false;}
    };
    const rebuild=()=>{
      if(!still(n))return;
      const q=input.value.trim().toLocaleLowerCase();
      const focusedKey=list.contains(document.activeElement)?document.activeElement.dataset.key:null;
      const highlightedKey=rows[highlighted]?.dataset.key;
      const groups=new Map(), seen=new Set();
      for(const r of routes){
        const x=getEngine(r);
        if(x.status!=='ready'||failed.has(r))continue;
        for(const p of readyProviders(r,x.providers)){
          const label=r==='local'?'Локальные модели':p.name;
          const key=JSON.stringify([p.id,label.toLocaleLowerCase()]);
          for(const m of p.models){
            const mk=identity(r,m);
            if(m.providerID!==p.id||seen.has(mk))continue;
            if(q&&!([m.name,m.id,label,titles[r]].join(' ').toLocaleLowerCase().includes(q)))continue;
            if(!groups.has(key))groups.set(key,{label,rows:[]});
            groups.get(key).rows.push({r,m});seen.add(mk);
          }
        }
      }
      const sameName=new Map();
      for(const g of groups.values())for(const {m} of g.rows){
        const k=JSON.stringify([g.label.toLocaleLowerCase(),m.name.toLocaleLowerCase()]);
        sameName.set(k,(sameName.get(k)??0)+1);
      }
      const active=current(), picked=getEngine(active)?.selected;
      const selectedKey=picked?identity(active,picked):null;
      const section=[...groups.values()].map(({label,rows:entries})=>{
        const g=node('section','model-group');
        g.append(node('h3','picker-label',label));
        for(const {r,m} of entries){
          const key=identity(r,m), exact=key===selectedKey;
          const row=btn('',()=>void choose(r,m),'pick-row model-option');
          row.dataset.key=key;row.dataset.engine=r;
          row.append(node('span','model-name',m.name));
          const suffix=node('span','model-tail');
          if(sameName.get(JSON.stringify([label.toLocaleLowerCase(),m.name.toLocaleLowerCase()]))>1)
            suffix.append(node('small','model-source',titles[r]));
          const check=node('span','model-check');
          if(exact){row.setAttribute('aria-current','true');row.dataset.selected='true';check.append(icon('check'));}
          suffix.append(check);row.append(suffix);
          row.title=[label,m.id,titles[r]].join(' · ');
          g.append(row);
        }
        return g;
      });
      measureAndResize(box,()=>{
        list.replaceChildren(...(section.length?section:[node('p','catalog-empty',inflight.size?'Загружаю модели…':q?'Ничего не найдено':'Подключи провайдера или загрузи GGUF.')]));
        rows=[...list.querySelectorAll('.model-option')];highlighted=-1;
        const i=rows.findIndex(row=>row.dataset.key===highlightedKey);
        if(i>=0)setActive(i);
        if(focusedKey){
          const saved=rows.find(row=>row.dataset.key===focusedKey);
          (saved??input).focus({preventScroll:true});
        }
        const pending=[...inflight].map(r=>titles[r]).join(', ');
        loadStatus.textContent=pending?'Загружаю: '+pending:'';
        loadStatus.hidden=!pending;
        options.querySelectorAll('[data-catalog-source]').forEach(e=>e.remove());
        for(const r of routes.slice(0,2)){
          if(inflight.has(r)||getEngine(r).status==='ready'&&!failed.has(r))continue;
          const b=btn(failed.has(r)?'Повторить: '+titles[r]:'Показать модели '+titles[r],()=>void load(r,true));
          if(failed.has(r))b.title=failed.get(r);
          b.dataset.catalogSource=r;
          options.append(b);
        }
      });
    };
    async function load(r,explicit=false){
      if(!still(n)||inflight.has(r))return;
      inflight.add(r);failed.delete(r);rebuild();
      try{
        await loadProviders(r,{explicit});
      }catch(e){if(still(n))failed.set(r,errorText(e));}
      finally{inflight.delete(r);if(still(n))rebuild();}
    }
    input.addEventListener('input',()=>{highlighted=-1;rebuild();list.scrollTop=0;});
    input.addEventListener('keydown',e=>{
      if(!rows.length||e.isComposing)return;
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();setActive(highlighted<0?(e.key==='ArrowDown'?0:rows.length-1):highlighted+(e.key==='ArrowDown'?1:-1),true);
      }else if(e.key==='Enter'){e.preventDefault();(rows[highlighted]??rows[0]).click();}
    });
    list.addEventListener('keydown',e=>{
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      const index=rows.indexOf(document.activeElement);
      if(index<0)return;
      e.preventDefault();rows[e.key==='Home'?0:e.key==='End'?rows.length-1:(index+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus();
    });
    paint(group,list,footer);listing=rebuild;input.focus({preventScroll:true});
    for(const r of routes)void load(r);
  }

  function accounts(n){
    const list=node('div','catalog-list provider-list');
    const footer=node('div','catalog-footer');
    footer.append(btn('← Модели',()=>show('models')));
    const inflight=new Set(), failed=new Map();
    const render=()=>{
      if(!still(n))return;
      const groups=[];
      for(const r of routes.slice(0,2)){
        const group=node('section','model-group');
        group.append(node('h3','picker-label',titles[r]));
        const x=getEngine(r), providers=x.status==='ready'&&!failed.has(r)?x.providers:[];
        if(providers.length){
          for(const p of providers){
            const row=btn(p.name,()=>void methodList(r,p),'pick-row');
            row.append(node('small','',p.connected===true?'Подключён':p.connected===false?'Не подключён':'Статус неизвестен'));
            group.append(row);
          }
        }else{
          const status=inflight.has(r)?'Загружаю провайдеров…':failed.has(r)?failed.get(r):x.status==='ready'?'Нет провайдеров.':'Движок не запущен.';
          group.append(node('p','catalog-empty',status));
          if(!inflight.has(r)&&(x.status!=='ready'||failed.has(r)))
            group.append(btn(failed.has(r)?'Повторить':'Запустить '+titles[r],()=>void load(r,true)));
        }
        if(r==='dsh'&&x.status==='ready'&&!failed.has(r))group.append(btn('Добавить свой API',configurableProvider));
        groups.push(group);
      }
      measureAndResize(box,()=>list.replaceChildren(...groups));
    };
    async function load(r,explicit=false){
      if(!still(n)||inflight.has(r))return;
      inflight.add(r);failed.delete(r);render();
      try{await loadProviders(r,{explicit});}
      catch(e){if(still(n))failed.set(r,errorText(e));}
      finally{inflight.delete(r);render();}
    }
    paint(list,footer);listing=render;
    footer.firstElementChild.focus({preventScroll:true});
    for(const r of routes.slice(0,2))void load(r);
  }

  function show(next='models',note='',{origin}={}){
    const n=++seq;
    discardAttempt();
    screen(next,next==='models'?'Модели':'Провайдеры');
    box.dataset.origin=next==='models'&&origin==='model'?'model':'';
    modal(box);report(note);
    if(next==='models')picker(n);
    else accounts(n);
  }
  box.addEventListener('keydown',event=>{
    // Native search fields consume Escape while there is a query. Escape
    // consistently dismisses this picker; its clear button edits the query.
    if(event.key==='Escape'&&!event.isComposing){event.preventDefault();box.close();}
  });
  box.addEventListener('close',()=>{if(!box.open){discardAttempt();listing=null;++seq;}});
  return {
    show,
    update(){
      if(refreshQueued||!listing||!box.open)return;
      refreshQueued=true;
      queueMicrotask(()=>{refreshQueued=false;if(box.open)listing?.();});
    }
  };
}
