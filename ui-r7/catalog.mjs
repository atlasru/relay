import { $,node,btn,controlsMessage,modal,native,call } from './dom.mjs';
import { asProviders,listOf,errorText } from './model.mjs';
import { measureAndResize } from './live.mjs';

export function initCatalog({current,getEngine,ensureReady,select,notify}) {
  const box=$('catalog'), body=$('catalog-body'), notice=$('catalog-status');
  const models=$('models-tab'), accounts=$('providers-tab');
  let view='models', engine='dsh', seq=0, authState=null, busy=false;
  const paint=(...items)=>measureAndResize(box,()=>body.replaceChildren(...items));
  const message=text=>measureAndResize(box,()=>controlsMessage(body,text));
  const report=t=>{notice.textContent=t||'';notice.hidden=!t;};
  const still=n=>seq===n&&box.open;
  const tabState=()=>{
    models.setAttribute('aria-pressed',String(view==='models'));
    accounts.setAttribute('aria-pressed',String(view==='accounts'));
    accounts.hidden=engine==='local';
    $('catalog-title').textContent=(view==='models'?'Модели':'Аккаунты')+' · '+getEngine(engine).title;
  };

  function cancelAttempt(target,attemptID) {
    if(typeof attemptID==='string'&&attemptID)void call(target,'cancelAuth',{attemptID}).catch(()=>{});
  }
  function discardAttempt() {
    const old=authState;authState=null;
    if(old&&!old.done){old.done=true;cancelAttempt(old.engine,old.attemptID);}
  }
  function methodsFor(p) { return call(engine,'authMethods',{providerID:p.id}); }

  async function methodList(provider) {
    const n=++seq;
    discardAttempt();
    message('Загружаю способы входа…');
    try {
      const ms=listOf(await methodsFor(provider),'methods');
      if(!still(n)) return;
      const title=node('h3','',provider.name);
      const panel=node('div','authbox');
      const back=btn('Назад к аккаунтам',()=>show('accounts',engine));
      panel.append(title);
      if(!ms.length) panel.append(node('p','','эта версия движка не предлагает вход для данного провайдера'));
      for(const m of ms) if(m && m.id!==undefined){
        const row=btn(String(m.label||m.type||m.id),()=>chooseMethod(provider,m),'pick-row');
        row.append(node('small','',m.type==='oauth'?'вход через браузер':m.type==='api'?'API-ключ':''));
        panel.append(row);
      }
      paint(back,panel);
      report();
    } catch(e) { if(still(n)) showWithError(e); }
  }
  function showWithError(error) {
    message(errorText(error));
    body.append(btn('Повторить',()=>show(view,engine)));
    report('не получилось загрузить');
  }
  async function chooseMethod(provider, method) {
    const n=++seq;
    discardAttempt();
    const requestedEngine=engine;
    const goBack=btn('Назад к способам входа',()=>methodList(provider));
    const panel=node('div','authbox');
    const slots=new Map();
    const label=node('h3','',provider.name+' / '+String(method.label||'вход'));
    const schema=Array.isArray(method.inputs) ? method.inputs : Array.isArray(method.questions) ? method.questions : [];
    paint(goBack,panel);
    panel.append(label);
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
      desc.append(input);panel.append(desc);slots.set(engine==='dsh'?'apiKey':'key',input);
    }
    const sendAuth=async ()=>{
      try {
        report('готовлю вход…');
        const inputs=Object.fromEntries([...slots].map(([key,input])=>[key,input.value.trim()]));
        if(method.type==='api' && Object.values(inputs).some(x=>!x)) {report('введи API-ключ');return;}
        const response=await call(requestedEngine,'authorize',{providerID:provider.id,methodID:method.id,...(slots.size?{inputs}:{})});
        for(const input of slots.values()) if(input.type==='password') input.value='';
        if(!still(n)){if(response?.connected!==true&&response?.status!=='connected')cancelAttempt(requestedEngine,response?.attemptID);return;}
        if(response?.connected===true||response?.status==='connected') return connected();
        if(!response?.attemptID) throw Error('движок не вернул идентификатор входа');
        showAttempt(provider,method,response,n);
      } catch(e) { if(still(n)) report(errorText(e)); }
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

  function showAttempt(provider,method,result,n) {
    const panel=node('div','authbox');
    const actions=node('div','catalog-actions');
    const code=result.code ? node('code','auth-code',result.code) : null;
    const parsed=Number(result.expiresAt)||Date.parse(result.expiresAt??'');
    const exact=parsed>0&&parsed<1e11?parsed*1000:parsed;
    const attempt={...result,engine,done:false,collecting:false,expiry:Math.min(exact||Date.now()+150000,Date.now()+300000)};
    authState=attempt;
    const currentAttempt=()=>still(n)&&authState===attempt;
    const back=btn('Назад к способам входа',()=>methodList(provider));
    panel.append(node('h3','',provider.name+' / '+String(method.label||'вход')));
    panel.append(node('p','',result.instructions || 'Подтверди вход у провайдера. Relay не запрашивает пароль от аккаунта.'));
    if(code){
      panel.append(code);
      const copy=btn('Скопировать код',async()=>{
        try{await navigator.clipboard.writeText(String(result.code));report('код скопирован');}
        catch{report('выдели код и нажми Ctrl+C');}
      });
      panel.append(copy);
    }
    let input=null;
    if(result.needsCode===true||result.paste===true){
      const desc=node('label','',result.paste?'Адрес возврата из браузера (если не сработал автоматически)':'Код подтверждения');
      input=node('input');input.type='password';input.autocomplete='off';
      desc.append(input);panel.append(desc);
    }
    const finish=async(quiet=false)=>{
      if(!currentAttempt()||attempt.collecting) return false;
      if(result.needsCode&&!result.paste&&!input?.value.trim()){report('введи код подтверждения');return false;}
      attempt.collecting=true; complete.disabled=true;
      if(!quiet)report('проверяю подключение…');
      try{
        const confirmed=await call(attempt.engine,'completeAuth',{
          attemptID:result.attemptID,...(input?.value.trim()?{code:input.value.trim()}:{})
        });
        if(!currentAttempt())return false;
        if(confirmed?.connected===true||confirmed?.status==='connected'){attempt.done=true;await connected();return true;}
        if(confirmed?.status==='failed'){report(String(confirmed.error??confirmed.message??'провайдер не подтвердил вход'));attempt.done=true;return false;}
        if(!result.url&&confirmed?.url){attempt.done=true;showAttempt(provider,method,{...result,...confirmed},n);return false;}
        if(!quiet)report('провайдер ещё не подтвердил вход');
      }catch(e){if(currentAttempt()&&!quiet)report(errorText(e));}
      finally{attempt.collecting=false;complete.disabled=false;}
      return false;
    };
    const watch=()=>{
      if(!currentAttempt()||attempt.done)return;
      if(Date.now()>attempt.expiry){
        discardAttempt();report('время входа вышло, начни заново');complete.disabled=true;
        return;
      }
      setTimeout(async()=>{if(currentAttempt()){await finish(true);watch();}},2000);
    };
    if(result.url){
      const open=btn('Войти через браузер',async()=>{
        open.disabled=true;
        try{
          await native('open_authorization',{url:result.url});
          report('подтверди вход в браузере и вернись в Relay');
          if((!result.needsCode||result.paste)&&!attempt.watch) {attempt.watch=true;watch();}
        }catch(e){report(errorText(e));}
        finally{open.disabled=false;}
      },'send');
      actions.append(open);
    }
    const complete=btn('Проверить вход',()=>finish(false));
    actions.append(complete); panel.append(actions);
    paint(back,panel); report();
    if(engine==='dsh'&&!result.url)watch();
  }
  async function connected() {
    const label=getEngine(engine).title;
    notify('вход подтверждён: '+label);
    await show('accounts',engine);
    report('вход подтверждён, список моделей обновлён');
  }

  function listModels(providers,selected){
    const input=node('input','dialog-search');
    input.type='search';input.autocomplete='off';input.placeholder='Найти модель…';
    input.setAttribute('aria-label','Поиск модели');
    const list=node('div','catalog-list model-list');
    let rows=[], highlighted=-1;
    const setActive=(index,scroll=false)=>{
      if(!rows.length)return;
      highlighted=(index+rows.length)%rows.length;
      rows.forEach((row,i)=>row.classList.toggle('keyboard-active',i===highlighted));
      input.setAttribute('aria-activedescendant',rows[highlighted].id);
      if(scroll)rows[highlighted].scrollIntoView({block:'nearest'});
    };
    const choose=(row)=>{
      select(engine,row);
      box.close();
    };
    const rebuild=()=>{
      const q=input.value.toLocaleLowerCase().trim(), groups=[];
      let count=0;
      rows=[];highlighted=-1;input.removeAttribute('aria-activedescendant');
      for(const provider of providers.filter(x=>x.connected!==false)){
        const matches=provider.models.filter(m=>[m.name,m.id,provider.name].join(' ').toLocaleLowerCase().includes(q));
        if(!matches.length||count>=200)continue;
        const group=node('div','model-group');
        group.append(node('h3','picker-label',provider.name));
        for(const m of matches.slice(0,200-count)){
          const row=btn('',()=>choose(m),'pick-row model-option');
          row.id='model-option-'+count++;
          row.append(node('span','model-name',m.name));
          if(m.name!==m.id)row.append(node('small','model-id',m.id));
          row.title=provider.name+' / '+m.id;
          if(selected?.id===m.id&&selected.providerID===m.providerID)row.setAttribute('aria-current','true');
          rows.push(row);group.append(row);
        }
        groups.push(group);
      }
      list.replaceChildren(...(groups.length?groups:[node('p','catalog-empty',q?'Нет совпадений':'Нет моделей у подключённых провайдеров')]));
    };
    input.addEventListener('input',rebuild);
    input.addEventListener('keydown',e=>{
      if(!rows.length||e.isComposing)return;
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();setActive(highlighted<0?(e.key==='ArrowDown'?0:rows.length-1):highlighted+(e.key==='ArrowDown'?1:-1),true);
      }else if(e.key==='Enter'){
        e.preventDefault();(rows[highlighted]??rows[0]).click();
      }
    });
    list.addEventListener('keydown',e=>{
      if(!['ArrowDown','ArrowUp'].includes(e.key))return;
      const index=rows.indexOf(document.activeElement);
      if(index<0)return;
      e.preventDefault();rows[(index+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length].focus();
    });
    paint(input,list);rebuild();input.focus();
    if(!providers.some(p=>p.connected!==false&&p.models.length)&&engine!=='local')
      body.append(btn('Подключить провайдера',()=>show('accounts',engine)));
  }
  function configurableProvider() {
    const n=++seq;
    const details=node('div','authbox'), fields=new Map();
    details.append(node('h3','','Свой OpenAI-совместимый API'));
    for(const [key,caption,type] of [['name','название','text'],['baseURL','base URL','url'],['modelID','model ID','text'],['apiKey','API-ключ, если нужен','password']]){
      const label=node('label','',caption);
      const input=node('input');input.type=type;input.autocomplete='off';
      label.append(input);details.append(label);fields.set(key,input);
    }
    const save=btn('Добавить модель',async()=>{
      try{
        save.disabled=true;
        const values=Object.fromEntries([...fields].map(([key,input])=>[key,input.value.trim()]));
        if(!values.name||!values.baseURL||!values.modelID){report('нужны название, URL и ID модели');return;}
        if(!values.apiKey)delete values.apiKey;
        await call('dsh','saveProvider',values);
        fields.get('apiKey').value='';
        if(still(n)){await show('models','dsh');report('провайдер добавлен');}
      }catch(e){if(still(n))report(errorText(e));}
      finally{save.disabled=false;}
    },'send');
    details.append(save);
    paint(btn('Назад к аккаунтам',()=>show('accounts','dsh')),details);
    fields.get('name').focus();
  }
  function listProviders(providers) {
    if(!providers.length){
      message('движок пока не вернул список провайдеров');
      if(engine==='dsh')body.append(btn('Добавить свой API',configurableProvider));
      return;
    }
    const list=node('div','catalog-list');
    const order=['openai','github-copilot','deepseek'];
    const rank=p=>order.includes(p.id)?order.indexOf(p.id):10;
    for(const p of [...providers].sort((a,b)=>rank(a)-rank(b)||a.name.localeCompare(b.name))){
      const row=btn(p.name,()=>methodList(p),'pick-row');
      row.append(node('small','',p.connected===true?'Подключён':p.connected===false?'Подключить':'Способы входа'));
      list.append(row);
    }
    paint(list);
    if(engine==='dsh')body.append(btn('Добавить свой API',configurableProvider));
  }
  async function show(next='models', route=current()){
    if(route==='freefall')route='opencode';
    if(busy && box.open && route===engine && next===view)return;
    view=route==='local'?'models':next;engine=route;
    const n=++seq;discardAttempt();busy=true;tabState();
    modal(box);report();
    message('Загружаю '+getEngine(route).title+'…');
    try {
      const ok=await ensureReady(route);
      if(!still(n))return;
      if(!ok){ message('Движок не запущен');return;}
      const providers=asProviders(await call(route,'providers'));
      if(!still(n))return;
      const e=getEngine(route);
      e.providers=providers;
      if(view==='models')listModels(providers,e.selected);
      else listProviders(providers);
      report();
    } catch(e){if(still(n))showWithError(e);}
    finally{if(seq===n)busy=false;}
  }
  box.addEventListener('close',()=>{discardAttempt();busy=false;++seq;});
  models.addEventListener('click',()=>show('models',engine));
  accounts.addEventListener('click',()=>show('accounts',engine));
  return {show};
}

