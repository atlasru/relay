import { $,node,toggle,native,call } from './dom.mjs';
import { errorText,filename } from './model.mjs';

const loopbacks=new Set(['127.0.0.1','localhost','[::1]']);
function endpointInfo(value){
  if(!value) return null;
  try{
    const url=new URL(value);
    if(url.username||url.password||url.search||url.hash)return null;
    const local=loopbacks.has(url.hostname.toLowerCase());
    if(url.protocol!=='https:'&&!(local&&url.protocol==='http:'))return null;
    return {origin:url.origin,local};
  }catch{return null;}
}

export function initFreefall(){
  const target=$('ff-target'), endpoint=$('ff-endpoint'), model=$('ff-model'), key=$('ff-key'),
    prompt=$('ff-prompt'), run=$('ff-run'), stopButton=$('ff-stop'), refreshButton=$('ff-refresh'),
    modelsButton=$('ff-check'), result=$('ff-result'), note=$('ff-progress'),
    pickImageButton=$('ff-pick-image'), useWindow=$('ff-use-window'), next=$('ff-next');
  let status=null, running=false, visible=false, targetEpoch=0, statusEpoch=0, modelEpoch=0, runEpoch=0;
  let checking=false, refreshing=false, stopSent=false, reporting=()=>{}, picking=false, imagePath='', pickEpoch=0;
  const updateInputs=()=>{
    const address=endpointInfo(endpoint.value.trim());
    const allReady=status?.ready===true&&!running&&status?.busy!==true;
    const fromFile=!!imagePath;
    toggle($('ff-window-field'),!fromFile);toggle($('ff-image-field'),fromFile);toggle(useWindow,fromFile);
    target.required=!fromFile;target.disabled=running||fromFile;
    const fileLabel=fromFile?filename(imagePath).slice(0,260):'';
    $('ff-file-name').textContent=fileLabel;
    pickImageButton.textContent=fromFile?'Выбрать другой снимок':'Выбрать снимок вместо окна';
    run.textContent=fromFile?'Разобрать снимок':'Разобрать окно';
    run.disabled=!allReady||picking||(!fromFile&&(refreshing||!target.value))||!address||!model.value.trim()||!prompt.value.trim();
    modelsButton.disabled=!address||checking||!allReady;
    refreshButton.disabled=running||refreshing||picking;
    pickImageButton.disabled=!allReady||picking;
    useWindow.disabled=running||picking;
    next.disabled=running||picking||status?.busy===true;
    for(const input of [endpoint,model,key,prompt])input.disabled=running;
    toggle(stopButton,running||status?.busy===true);
    stopButton.disabled=stopSent;
    const description=$('ff-destination');
    description.textContent=!endpoint.value.trim()
      ? 'Локальный сервер или OpenAI-совместимый API по HTTPS.'
      : !address ? 'Укажи HTTPS-адрес API или локальный HTTP-адрес.'
        : (address.local?'Получатель снимка: локальный сервер ':'Получатель снимка: ')+address.origin;
    description.classList.toggle('error',!!endpoint.value.trim()&&!address);
    reporting(status,running);
  };
  const msg=(t,bad=false)=>{note.textContent=t||'';note.classList.toggle('error',bad);};
  function showStatus(){
    const panel=$('ff-runtime');
    const ok=status?.ready===true;
    const label=status
      ? (ok?'':String(status.reason||'Freefall недоступен на этом компьютере.'))
      : '';
    panel.classList.toggle('error',!!label);
    panel.textContent=label;
    toggle(panel,!!label);
    updateInputs();
  }
  async function refreshStatus(){
    const n=++statusEpoch;
    try{
      const data=await call('freefall','status');
      if(n!==statusEpoch)return;
      status=data;
      showStatus();
    }catch(e){if(n===statusEpoch){status={ready:false,reason:errorText(e)};showStatus();}}
  }
  async function targets(){
    const n=++targetEpoch,previous=target.value;
    refreshing=true;
    target.replaceChildren(new Option('Поиск открытых окон…',''));
    updateInputs();
    try{
      const data=await call('freefall','targets');
      if(n!==targetEpoch)return;
      const all=(Array.isArray(data?.targets)?data.targets:[]).filter(row=>typeof row?.app==='string'&&row.app.length>0&&row.app.length<512);
      target.replaceChildren(new Option(all.length?'Выбрать окно':'Нет доступных окон',''));
      for(const row of all.slice(0,200)){
        const label=String(row.label||row.process||row.app).slice(0,240);
        target.add(new Option(label,row.app));
      }
      if(all.some(row=>row.app===previous)) target.value=previous;
      if(!all.length&&!imagePath&&data?.reason)msg(String(data.reason));
    }catch(e){
      if(n===targetEpoch){target.replaceChildren(new Option('Не удалось получить список окон',''));if(!imagePath)msg(errorText(e),true);}
    }finally{if(n===targetEpoch){refreshing=false;updateInputs();}}
  }
  async function refresh(){
    visible=true;
    msg('');
    await Promise.all([refreshStatus(),targets()]);
  }
  const preview=$('ff-preview'),image=$('ff-preview-image'),marker=$('ff-marker');
  function clearPreview(){
    image.removeAttribute('src');toggle(preview,false);toggle(marker,false);
    $('ff-result-grid').classList.remove('has-preview');
  }
  function resetResult(){clearPreview();toggle(result,false);}
  async function pickImage(){
    if(!visible||running||picking||status?.ready!==true)return false;
    const n=++pickEpoch;picking=true;updateInputs();
    try{
      const path=await native('pick_path',{kind:'image'});
      if(!visible||n!==pickEpoch||typeof path!=='string'||!path)return false;
      if(!/\.(png|jpe?g)$/i.test(path)){msg('Выбери снимок в PNG или JPEG.',true);return false;}
      imagePath=path;resetResult();msg('');
      return true;
    }catch(e){if(visible&&n===pickEpoch)msg(errorText(e),true);return false;}
    finally{if(n===pickEpoch){picking=false;updateInputs();}}
  }
  function showMarker(point){
    marker.style.left=String(point.x*100)+'%';
    marker.style.top=String(point.y*100)+'%';
    toggle(marker,true);
  }
  function showResult(data){
    clearPreview();
    const uri=data?.preview?.dataUrl;
    const valid=data?.status==='done'&&data.preview?.mediaType==='image/jpeg'&&typeof uri==='string'&&uri.length<=1250000
      &&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(uri);
    if(valid){
      image.src=uri;toggle(preview,true);
      $('ff-result-grid').classList.add('has-preview');
    }
    const labels={done:imagePath?'Подсказки по снимку':'Подсказки по окну',failed:imagePath?'Не удалось разобрать снимок':'Не удалось разобрать окно',stopped:'Анализ остановлен',cancelled:'Снимок не отправлен'};
    $('ff-result-title').textContent=labels[data?.status]??'Результат анализа';
    const detail=$('ff-result-detail');
    detail.textContent=String(data?.detail??'').slice(0,3000);
    toggle(detail,!!detail.textContent);
    const steps=$('ff-result-steps');
    const items=(Array.isArray(data?.steps)?data.steps:[]).slice(0,24).flatMap(step=>{
      if(!step||typeof step.instruction!=='string'||!step.instruction.trim())return [];
      const li=node('li');
      if(typeof step.title==='string'&&step.title.trim())li.append(node('strong','',step.title.slice(0,160)));
      li.append(node('p','',step.instruction.slice(0,3000)));
      const point=step.target;
      if(valid&&Number.isFinite(point?.x)&&Number.isFinite(point?.y)&&point.x>=0&&point.x<=1&&point.y>=0&&point.y<=1){
        const show=node('button','ff-step-target','Показать на снимке');
        show.type='button';
        show.addEventListener('click',()=>{
          for(const other of steps.querySelectorAll('.ff-step-target'))other.removeAttribute('aria-pressed');
          show.setAttribute('aria-pressed','true');showMarker(point);
        });
        li.append(show);
      }
      return [li];
    });
    steps.replaceChildren(...items);toggle(steps,!!items.length);
    const output=$('ff-result-output');
    output.textContent=!items.length&&typeof data?.output==='string'?data.output.slice(0,24000):'';
    toggle(output,!!output.textContent);
    toggle($('ff-next'),data?.status==='done');
    result.classList.toggle('error',data?.status==='failed');
    toggle(result,true);
    if(visible)result.scrollIntoView({block:'nearest'});
  }
  async function checkModel(){
    const base=endpoint.value.trim(), apiKey=key.value;
    if(checking||running||!endpointInfo(base)){endpoint.focus();return;}
    const n=++modelEpoch;
    checking=true;updateInputs();msg('Загружаю список моделей…');
    try{
      const answer=await call('freefall','checkModel',{endpoint:base,...(apiKey?{apiKey}:{})});
      if(n!==modelEpoch||!visible)return;
      if(!answer?.connected){msg(String(answer?.reason??'Сервер не ответил'),true);return;}
      const models=(Array.isArray(answer.models)?answer.models:[]).map(x=>typeof x==='string'?x:x?.id)
        .filter(x=>typeof x==='string'&&x.length>0&&x.length<256).slice(0,100);
      $('ff-models').replaceChildren(...models.map(id=>new Option(id,id)));
      if(models.length===1&&!model.value)model.value=models[0];
      msg(models.length?'Список получен. Выбери модель, которая понимает изображения.':'Сервер ответил, но не вернул модели. Можно ввести ID вручную.');
    }catch(e){if(n===modelEpoch&&visible)msg(errorText(e),true);}
    finally{if(n===modelEpoch){checking=false;updateInputs();}}
  }
  async function generate(){
    if(running||picking||!visible||status?.ready!==true)return;
    const base=endpoint.value.trim(), modelID=model.value.trim(), text=prompt.value.trim(), app=target.value;
    if(!imagePath&&!app){target.focus();return;}
    const input=imagePath?{source:'file',imagePath}:{source:'window',app};
    if(!endpointInfo(base)){endpoint.focus();return;}
    if(!modelID){model.focus();return;}
    if(!text){prompt.focus();return;}
    const n=++runEpoch, apiKey=key.value;
    clearPreview();
    running=true;stopSent=false;toggle(result,false);
    msg('Готовлю подтверждение…');updateInputs();
    try{
      const prep=await call('freefall','prepare',{...input,endpoint:base,model:modelID,prompt:text,...(apiKey?{apiKey}:{})});
      if(!visible||n!==runEpoch)return;
      if(typeof prep?.consentId!=='string'||!prep.consentId)throw Error('Не удалось подготовить подтверждение');
      if(stopSent){await call('freefall','stop');showResult({status:'cancelled'});return;}
      msg('Ожидаю подтверждения в системном окне…');
      const data=await native('confirm_freefall',{consentId:prep.consentId});
      if(visible&&n===runEpoch)showResult(data);
    }catch(e){if(visible&&n===runEpoch)showResult({status:'failed',detail:errorText(e)});}
    finally{
      if(n===runEpoch){
        running=false;stopSent=false;msg('');updateInputs();
        if(visible)await refreshStatus();
      }
    }
  }
  async function stop(){
    if(stopSent)return;
    stopSent=true;updateInputs();
    try{await call('freefall','stop');if(visible)msg('Останавливаю…');}
    catch(e){if(visible)msg(errorText(e),true);stopSent=false;updateInputs();}
  }
  function leave(){
    visible=false;key.value='';imagePath='';resetResult();
    ++statusEpoch;++targetEpoch;++modelEpoch;++runEpoch;++pickEpoch;
    if(running||status?.busy===true)void call('freefall','stop').catch(()=>{});
    checking=false;refreshing=false;running=false;stopSent=false;picking=false;updateInputs();
  }
  $('ff-form').addEventListener('submit',e=>{e.preventDefault();void generate();});
  modelsButton.addEventListener('click',()=>void checkModel());
  refreshButton.addEventListener('click',()=>{msg('');void targets();});
  stopButton.addEventListener('click',()=>void stop());
  pickImageButton.addEventListener('click',()=>void pickImage());
  useWindow.addEventListener('click',()=>{
    imagePath='';resetResult();msg('');updateInputs();target.focus();
  });
  next.addEventListener('click',async()=>{
    if(!imagePath||await pickImage())await generate();
  });
  for(const input of [target,model,prompt]) input.addEventListener('input',updateInputs);
  endpoint.addEventListener('input',()=>{
    ++modelEpoch;checking=false;key.value='';
    $('ff-models').replaceChildren();msg('');updateInputs();
  });
  function event({type,data}){
    if(!visible)return;
    if(type==='progress'&&running)msg(String(data?.message||'').slice(0,400));
    if(type==='status'){status=data;showStatus();}
  }
  return {refresh,leave,event,onStatus(fn){reporting=fn},stop};
}
