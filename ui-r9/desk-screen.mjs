import {$,node,toggle,native} from './dom.mjs';
import {errorText,filename} from './model.mjs';
const rpc=(method,params={})=>native('deskmate_visual',{method,params});
const loops=new Set(['localhost','127.0.0.1','[::1]']);
function endpointInfo(raw){
  try{
    const url=new URL(raw);
    if(url.username||url.password||url.search||url.hash)return null;
    if(url.protocol!=='https:'&&!(url.protocol==='http:'&&loops.has(url.hostname)))return null;
    return {url:url.origin,local:loops.has(url.hostname)};
  }catch{return null;}
}
function isPreview(data){
  const src=data?.dataUrl;
  return data?.mediaType==='image/jpeg'&&typeof src==='string'&&src.length<=4_195_000&&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(src);
}
const idOk=x=>typeof x==='string'&&x.length>0&&x.length<=512;
export function initDeskScreen({onState}){
  const section=$('desk-screen'),setup=$('ds-setup'),reviewBox=$('ds-review'),guide=$('ds-guide'),
    app=$('ds-window'),models=$('ds-model'),refresh=$('ds-refresh'),endpoint=$('ds-endpoint'),
    customModel=$('ds-custom-model'),key=$('ds-key'),preview=$('ds-preview'),previewImage=$('ds-preview-image'),
    approvedImage=$('ds-guide-image'),point=$('ds-marker'),send=$('ds-send'),discard=$('ds-discard'),note=$('ds-note');
  let visible=false,stage='setup',busy=false,checking=false,listing=false,picking=false,stopping=false;
  let lifetime=0,network=0,picker=0,rendering=0,review=null,task='',imagePath='',expired=null;
  let cleanup=Promise.resolve();
  let runtime=null,eligible=new Map(),fallbackId='external';
  const custom=()=>models.value===fallbackId;
  const m=()=>eligible.get(models.value);
  function msg(text,error=false){
    const value=String(text||'').slice(0,650);
    if(note.textContent!==value)note.textContent=value;
    note.dataset.error=String(error);
  }
  const blocked=()=>busy||picking||stopping;
  function ready(){
    const address=endpointInfo(endpoint.value.trim());
    return runtime?.ready===true && task.length>0 && !!(imagePath||app.value) &&
      (custom()? address&&!!customModel.value.trim() : !!m()&&!m().busy);
  }
  function render(){
    toggle(section,visible);
    toggle(setup,stage==='setup');toggle(reviewBox,stage==='review');toggle(guide,stage==='done');
    toggle($('ds-window-label'),!imagePath);toggle($('ds-window-row'),!imagePath);
    toggle($('ds-file-label'),!!imagePath);toggle($('ds-use-window'),!!imagePath);
    $('ds-file-label').textContent=imagePath?filename(imagePath):'';
    $('ds-pick').textContent=imagePath?'Выбрать другой снимок':'Выбрать PNG или JPEG';
    toggle($('ds-custom'),custom());
    toggle($('ds-stop-setup'),busy&&stage==='setup');
    const current=m(),address=custom()?endpointInfo(endpoint.value.trim()):null;
    $('ds-model-note').textContent=custom()
      ?(address?(address.local?'Получатель на этом компьютере: ':'Внешний получатель: ')+address.url:'Укажи HTTPS-адрес или локальный HTTP.')
      :current?(current.busy?'Модель сейчас занята. Обнови список после ответа.':'Модель работает на этом компьютере.')
      : 'Загрузи локальную модель с проектором или подключи vision API.';
    preview.disabled=blocked()||listing||checking||!ready();
    for(const item of [app,models,endpoint,customModel,key,$('ds-pick'),$('ds-use-window')])item.disabled=blocked();
    refresh.disabled=blocked()||listing;
    $('ds-check-model').disabled=blocked()||checking||!address;
    $('ds-stop-setup').disabled=stopping;
    send.disabled=busy||stopping||!review;
    discard.disabled=stopping;
    discard.textContent=busy?'Остановить':'Не отправлять';
    onState({busy:busy||stopping,visible});
  }
  function resetImage(){
    review=null;
    clearTimeout(expired);
    expired=null;
    previewImage.removeAttribute('src');
  }
  function clearGuide(){
    approvedImage.removeAttribute('src');toggle(point,false);
    $('ds-steps').replaceChildren();$('ds-summary').textContent='';
  }
  function paintSelectedModel(prev,rows) {
    eligible=new Map();
    for(const p of (Array.isArray(rows)?rows:[]).slice(0,50)){
      if(!idOk(p?.id)||!idOk(p.label)||p.ready!==true||p.source!=='local'||p.local!==true)continue;
      const address=endpointInfo(p.destination);
      if(!address?.local)continue;
      eligible.set('model:'+p.id,{id:p.id,label:p.label,busy:p.busy===true});
    }
    models.replaceChildren(new Option('Выбрать модель',''));
    for(const [id,row] of eligible)models.add(new Option(row.label+(row.busy?' · занята':''),id));
    models.add(new Option('Свой vision API',fallbackId));
    if(eligible.has(prev)||prev===fallbackId)models.value=prev;
    else if(eligible.size===1)models.value=eligible.keys().next().value;
  }
  async function list(){
    const n=++network,previous=app.value,prevModel=models.value;
    listing=true;render();
    try{
      const [status,targets,vision]=await Promise.allSettled([rpc('status'),rpc('targets'),rpc('visionModels')]);
      if(n!==network||!visible)return;
      runtime=status.status==='fulfilled'?status.value:null;
      const data=targets.status==='fulfilled'?targets.value:null;
      const available=(Array.isArray(data?.targets)?data.targets:[]).filter(item=>idOk(item?.app)&&idOk(item?.label)).slice(0,100);
      app.replaceChildren(new Option(available.length?'Выбрать окно':'Нет доступных окон',''));
      for(const item of available)app.add(new Option(item.label.slice(0,180),item.app));
      if(available.some(x=>x.app===previous))app.value=previous;
      paintSelectedModel(prevModel,vision.status==='fulfilled'?vision.value?.models:[]);
      msg(runtime?.ready===true?(!available.length&&!imagePath?'Выбери файл или открой обычное окно и обнови список.':'')
        :runtime?.reason||'Просмотр окон недоступен в этой сборке.',runtime?.ready!==true);
    }catch(error){if(n===network&&visible)msg(errorText(error),true);}
    finally{if(n===network){listing=false;render();}}
  }
  async function pick(){
    if(!visible||blocked()||!runtime?.ready)return;
    const n=++picker;picking=true;render();
    try{
      const chosen=await native('deskmate_image');
      if(n!==picker||!visible||typeof chosen!=='string'||!/\.(png|jpe?g)$/iu.test(chosen))return;
      imagePath=chosen;msg('');
    }catch(e){if(n===picker&&visible)msg(errorText(e),true);}
    finally{if(n===picker){picking=false;render();}}
  }
  async function check(){
    if(!visible||blocked()||checking||!custom()||!endpointInfo(endpoint.value.trim()))return;
    const n=++rendering,base=endpoint.value.trim(),token=key.value;
    checking=true;msg('Запрашиваю список моделей, без снимка.');render();
    try{
      const data=await rpc('checkModel',{endpoint:base,...(token?{apiKey:token}:{})});
      if(!visible||n!==rendering||base!==endpoint.value.trim()||token!==key.value)return;
      const items=(Array.isArray(data?.models)?data.models:[]).map(v=>typeof v==='string'?v:v?.id).filter(idOk).slice(0,100);
      $('ds-models').replaceChildren(...items.map(id=>new Option(id,id)));
      if(items.length===1&&!customModel.value)customModel.value=items[0];
      msg(data?.connected?'Список получен. Выбери модель с поддержкой изображений.':data?.reason||'API не ответил.',!data?.connected);
    }catch(e){if(n===rendering&&visible)msg(errorText(e),true);}
    finally{if(n===rendering){checking=false;render();}}
  }
  function queueStop() {
    imagePath='';
    cleanup=cleanup.catch(()=>{}).then(()=>rpc('stop').catch(()=>{}));
    return cleanup;
  }
  async function open(text){
    const n=++lifetime;
    task=text.trim().slice(0,2000);
    visible=true;stage='setup';runtime=null;render();
    $('ds-task').textContent=task;
    msg('Загружаю список окон и моделей.');
    await cleanup;
    if(visible&&n===lifetime)await list();
    if(visible&&n===lifetime)app.focus({preventScroll:true});
  }
  function close(){
    ++network;++picker;++rendering;++lifetime;
    visible=false;busy=false;listing=false;picking=false;stopping=false;checking=false;runtime=null;
    stage='setup';imagePath='';key.value='';app.value='';task='';$("ds-task").textContent='';
    resetImage();clearGuide();msg('');render();
    return queueStop();
  }
  async function cancel(){
    if(!visible||stopping)return;
    ++lifetime;
    const mightHaveSent=stage==='review'&&busy;
    resetImage();clearGuide();busy=false;stopping=true;stage='setup';imagePath='';
    msg('Отменяю просмотр…');render();
    await queueStop();
    if(visible){stopping=false;msg(mightHaveSent?'Остановлено. Уже переданный кадр отозвать нельзя.':'Снимок не отправлен.');render();}
  }
  async function makePreview(){
    if(!visible||stage!=='setup'||preview.disabled)return;
    const n=++lifetime,source=imagePath?{source:'file',imagePath}:{source:'window',app:app.value};
    const submission=custom()?{endpoint:endpoint.value.trim(),model:customModel.value.trim(),...(key.value?{apiKey:key.value}:{})}
      :{localModelID:m().id};
    busy=true;msg(imagePath?'Готовлю выбранный файл.':'Жду разрешения получить кадр окна.');render();
    try{
      const grant=await rpc('prepare',{...source,...submission,prompt:task});
      if(!visible||n!==lifetime)return;
      if(!idOk(grant?.consentId))throw Error('Не удалось подготовить просмотр.');
      const data=await native('review_freefall',{consentId:grant.consentId});
      if(!visible||n!==lifetime)return;
      if(data?.status!=='review'||!isPreview(data.preview)||!Number.isFinite(data.expiresInMs)||data.expiresInMs<=0){
        msg(data?.detail||(data?.status==='cancelled'?'Снимок не сделан.':'Нет пригодного кадра.'),data?.status==='failed');
        await queueStop();return;
      }
      review=Object.freeze({id:grant.consentId,preview:data.preview});
      previewImage.src=data.preview.dataUrl;
      $('ds-recipient').textContent=[grant.model,grant.destination].filter(x=>typeof x==='string').join(' · ').slice(0,800);
      stage='review';msg('');
      expired=setTimeout(()=>{
        if(visible&&stage==='review'&&!busy){void cancel().then(()=>{if(visible)msg('Снимок устарел. Подготовь новый.');});}
      },Math.min(data.expiresInMs,120_000));
    }catch(e){if(visible&&n===lifetime){msg(errorText(e),true);await queueStop();}}
    finally{if(n===lifetime&&visible){busy=false;render();if(stage==='review')send.focus({preventScroll:true});}}
  }
  function guideFrom(data,snapshot){
    stage='done';
    approvedImage.src=snapshot.dataUrl;
    const rows=(Array.isArray(data?.steps)?data.steps:[]).slice(0,12).flatMap(step=>{
      if(typeof step?.instruction!=='string'||!step.instruction.trim())return[];
      const li=node('li');
      if(typeof step.title==='string'&&step.title.trim())li.append(node('strong','',step.title.slice(0,160)));
      li.append(node('p','',step.instruction.slice(0,3000)));
      const x=step.target?.x,y=step.target?.y;
      if(Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<=1&&y>=0&&y<=1){
        const locate=node('button','visual-show','Показать на кадре');
        locate.type='button';
        locate.addEventListener('click',()=>{
          for(const b of $('ds-steps').querySelectorAll('button'))b.removeAttribute('aria-pressed');
          locate.setAttribute('aria-pressed','true');
          // Marker follows image coordinates, never desktop coordinates.
          point.style.left=x*100+'%';point.style.top=y*100+'%';toggle(point,true);
          approvedImage.scrollIntoView({block:'nearest'});
        });
        li.append(locate);
      }
      return[li];
    });
    $('ds-steps').replaceChildren(...rows);
    toggle($('ds-steps'),!!rows.length);
    $('ds-summary').textContent=!rows.length&&typeof data?.output==='string'?data.output.slice(0,12000):'';
    msg('');
  }
  async function askGuide(){
    if(!visible||stage!=='review'||!review||busy||stopping)return;
    const n=++lifetime,selected=review;
    busy=true;msg('Жду подтверждения отправки.');render();
    try{
      const data=await native('confirm_freefall',{consentId:selected.id});
      if(!visible||n!==lifetime)return;
      resetImage();
      if(data?.status==='done'){guideFrom(data,selected.preview);return;}
      stage='setup';msg(data?.detail||'Кадр не отправлен.',data?.status==='failed');
    }catch(e){if(visible&&n===lifetime){resetImage();stage='setup';msg(errorText(e),true);await queueStop();}}
    finally{if(visible&&n===lifetime){busy=false;render();if(stage==='done')$('ds-next').focus({preventScroll:true});}}
  }
  refresh.addEventListener('click',()=>{if(visible)void list();});
  $('ds-pick').addEventListener('click',()=>void pick());
  $('ds-use-window').addEventListener('click',()=>{imagePath='';render();app.focus();});
  setup.addEventListener('submit',e=>{e.preventDefault();void makePreview();});
  $('ds-check-model').addEventListener('click',()=>void check());
  $('ds-stop-setup').addEventListener('click',()=>void cancel());
  send.addEventListener('click',()=>void askGuide());
  discard.addEventListener('click',()=>void cancel());
  $('ds-next').addEventListener('click',()=>{clearGuide();stage='setup';render();preview.focus();});
  for (const x of [models,app,customModel])x.addEventListener('input',()=>{msg('');render();});
  endpoint.addEventListener('input',()=>{++rendering;checking=false;key.value='';$('ds-models').replaceChildren();msg('');render();});
  key.addEventListener('input',()=>{++rendering;checking=false;$('ds-models').replaceChildren();msg('');render();});
  return {open,close,active:()=>visible,busy:()=>busy||stopping};
}

