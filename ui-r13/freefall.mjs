import {t} from './i18n.mjs';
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
  let review=null, reviewLifetime=null;
  const reviewSection=$('ff-review'), reviewImage=$('ff-review-image'), sendReview=$('ff-send-reviewed'), discardReview=$('ff-discard-review');
  function resetReview(){
    review=null;clearTimeout(reviewLifetime);reviewLifetime=null;reviewImage.removeAttribute('src');
  }
  function isPreview(data){
    const uri=data?.dataUrl;
    return data?.mediaType==='image/jpeg'&&typeof uri==='string'&&uri.length<=4_195_000&&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(uri);
  }
  const updateInputs=()=>{
    const address=endpointInfo(endpoint.value.trim());
    const allReady=status?.ready===true&&!running&&status?.busy!==true;
    const fromFile=!!imagePath;
    toggle($('ff-window-field'),!fromFile);toggle($('ff-image-field'),fromFile);toggle(useWindow,fromFile);
    target.required=!fromFile;target.disabled=running||fromFile;
    const fileLabel=fromFile?filename(imagePath).slice(0,260):'';
    $('ff-file-name').textContent=fileLabel;
    pickImageButton.textContent=fromFile?t("Выбрать другой снимок","Choose another image"):t("Выбрать снимок вместо окна","Choose an image instead");
    run.textContent=fromFile?t("Проверить снимок","Review image"):t("Показать снимок окна","Preview window");
    toggle($('ff-form'),!review);toggle(reviewSection,!!review);
    sendReview.disabled=running||!review;
    discardReview.disabled=stopSent;
    discardReview.textContent=running?t("Остановить","Stop"):t("Не отправлять","Don't send");
    run.disabled=!allReady||picking||(!fromFile&&(refreshing||!target.value))||!address||!model.value.trim()||!prompt.value.trim();
    modelsButton.disabled=!address||checking||!allReady;
    refreshButton.disabled=running||refreshing||picking;
    pickImageButton.disabled=!allReady||picking;
    useWindow.disabled=running||picking;
    next.disabled=running||picking||status?.busy===true;
    for(const input of [endpoint,model,key,prompt])input.disabled=running;
    toggle(stopButton,!review&&(running||status?.busy===true));
    stopButton.disabled=stopSent;
    const description=$('ff-destination');
    description.textContent=!endpoint.value.trim()
      ? t("Локальный сервер или OpenAI-совместимый API по HTTPS.","Local server or an OpenAI-compatible HTTPS API.")
      : !address ? t("Укажи HTTPS-адрес API или локальный HTTP-адрес.","Enter an HTTPS endpoint or a local HTTP endpoint.")
        : (address.local?t("Получатель снимка: локальный сервер ","Screenshot recipient: local server "):t("Получатель снимка: ","Screenshot recipient: "))+address.origin;
    description.classList.toggle('error',!!endpoint.value.trim()&&!address);
    reporting(status,running);
  };
  const msg=(t,bad=false)=>{note.textContent=t||'';note.classList.toggle('error',bad);};
  function showStatus(){
    const panel=$('ff-runtime');
    const ok=status?.ready===true;
    const label=status
      ? (ok?'':String(status.reason||t("Freefall недоступен на этом компьютере.","Freefall is unavailable on this computer.")))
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
    target.replaceChildren(new Option(t("Поиск открытых окон…","Finding open windows…"),''));
    updateInputs();
    try{
      const data=await call('freefall','targets');
      if(n!==targetEpoch)return;
      const all=(Array.isArray(data?.targets)?data.targets:[]).filter(row=>typeof row?.app==='string'&&row.app.length>0&&row.app.length<512);
      target.replaceChildren(new Option(all.length?t("Выбрать окно","Choose window"):t("Нет доступных окон","No windows available"),''));
      for(const row of all.slice(0,200)){
        const label=String(row.label||row.process||row.app).slice(0,240);
        target.add(new Option(label,row.app));
      }
      if(all.some(row=>row.app===previous)) target.value=previous;
      if(!all.length&&!imagePath&&data?.reason)msg(String(data.reason));
    }catch(e){
      if(n===targetEpoch){target.replaceChildren(new Option(t("Не удалось получить список окон","Could not list windows"),''));if(!imagePath)msg(errorText(e),true);}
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
      if(!/\.(png|jpe?g)$/i.test(path)){msg(t("Выбери снимок в PNG или JPEG.","Choose a PNG or JPEG."),true);return false;}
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
    const valid=data?.status==='done'&&isPreview(data.preview);
    if(valid){
      image.src=uri;toggle(preview,true);
      $('ff-result-grid').classList.add('has-preview');
    }
    const labels={done:imagePath?t("Подсказки по снимку","Image guidance"):t("Подсказки по окну","Window guidance"),failed:imagePath?t("Не удалось разобрать снимок","Could not analyze the image"):t("Не удалось разобрать окно","Could not analyze the window"),stopped:t("Анализ остановлен","Analysis stopped"),cancelled:t("Снимок не отправлен","Screenshot not sent")};
    $('ff-result-title').textContent=labels[data?.status]??t("Результат анализа","Analysis result");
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
        const show=node('button','ff-step-target',t("Показать на снимке","Show on screenshot"));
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
    checking=true;updateInputs();msg(t("Загружаю список моделей…","Loading model list…"));
    try{
      const answer=await call('freefall','checkModel',{endpoint:base,...(apiKey?{apiKey}:{})});
      if(n!==modelEpoch||!visible)return;
      if(!answer?.connected){msg(String(answer?.reason??t("Сервер не ответил","Server did not respond")),true);return;}
      const models=(Array.isArray(answer.models)?answer.models:[]).map(x=>typeof x==='string'?x:x?.id)
        .filter(x=>typeof x==='string'&&x.length>0&&x.length<256).slice(0,100);
      $('ff-models').replaceChildren(...models.map(id=>new Option(id,id)));
      if(models.length===1&&!model.value)model.value=models[0];
      msg(models.length?t("Список получен. Выбери модель, которая понимает изображения.","Choose a model that supports images."):t("Сервер ответил, но не вернул модели. Можно ввести ID вручную.","No models returned. You can enter a model ID manually."));
    }catch(e){if(n===modelEpoch&&visible)msg(errorText(e),true);}
    finally{if(n===modelEpoch){checking=false;updateInputs();}}
  }
  async function generate(){
    if(running||picking||review||!visible||status?.ready!==true)return;
    const base=endpoint.value.trim(), modelID=model.value.trim(), text=prompt.value.trim(), app=target.value;
    if(!imagePath&&!app){target.focus();return;}
    const input=imagePath?{source:'file',imagePath}:{source:'window',app};
    if(!endpointInfo(base)){endpoint.focus();return;}
    if(!modelID){model.focus();return;}
    if(!text){prompt.focus();return;}
    const n=++runEpoch, apiKey=key.value;
    clearPreview();
    running=true;stopSent=false;toggle(result,false);
    msg(t("Подготавливаю просмотр.","Preparing preview."));updateInputs();
    try{
      const prep=await call('freefall','prepare',{...input,endpoint:base,model:modelID,prompt:text,...(apiKey?{apiKey}:{})});
      if(!visible||n!==runEpoch)return;
      if(typeof prep?.consentId!=='string'||!prep.consentId)throw Error(t("Не удалось подготовить просмотр.","Could not prepare preview."));
      if(stopSent){await call('freefall','stop');showResult({status:'cancelled'});return;}
      msg(imagePath?t("Готовлю выбранный файл.","Preparing the selected image."):t("Жду разрешения получить кадр.","Waiting for permission to capture a frame."));
      const data=await native('review_freefall',{consentId:prep.consentId});
      if(!visible||n!==runEpoch)return;
      if(data?.status!=='review'){
        showResult(data);return;
      }
      if(stopSent||!isPreview(data.preview)||!Number.isFinite(data.expiresInMs)||data.expiresInMs<=0){
        await call('freefall','stop');showResult({status:'cancelled',detail:t("Снимок не отправлен.","Screenshot not sent.")});return;
      }
      review=Object.freeze({id:prep.consentId,preview:data.preview});
      reviewImage.src=data.preview.dataUrl;
      const who=$('ff-review-recipient');
      who.textContent=String(prep.model||modelID).slice(0,300)+' · '+String(prep.destination||base).slice(0,450);
      reviewLifetime=setTimeout(()=>{
        if(review?.id!==prep.consentId||running)return;
        resetReview();updateInputs();void call('freefall','stop').catch(()=>{});
        msg(t("Снимок устарел. Подготовь новый.","This screenshot expired. Capture a new one."));
      },Math.min(data.expiresInMs,120000));
    }catch(e){
      if(visible&&n===runEpoch)showResult({status:'failed',detail:errorText(e)});
    }finally{
      if(n===runEpoch){
        running=false;stopSent=false;msg('');updateInputs();
        if(review)sendReview.focus({preventScroll:true});
        if(visible)await refreshStatus();
      }
    }
  }
  async function sendReviewed(){
    const selected=review;
    if(!selected||running||!visible)return;
    const n=++runEpoch;
    running=true;stopSent=false;toggle(result,false);updateInputs();
    msg(t("Жду подтверждения отправки.","Waiting for confirmation to send."));
    try{
      const data=await native('confirm_freefall',{consentId:selected.id});
      if(!visible||n!==runEpoch)return;
      resetReview();showResult(data?.status==='done'?{...data,preview:selected.preview}:data);
    }catch(error){
      if(visible&&n===runEpoch){resetReview();showResult({status:'failed',detail:errorText(error)});}
    }finally{
      if(n===runEpoch){
        running=false;stopSent=false;msg('');updateInputs();
        if(visible)await refreshStatus();
      }
    }
  }
  async function discard(){
    if(!review)return;
    if(running){await stop();return;}
    ++runEpoch;resetReview();updateInputs();
    try{await call('freefall','stop');if(visible)msg(t("Снимок не отправлен.","Screenshot not sent."));}
    catch(e){if(visible)msg(errorText(e),true);}
    if(visible)run.focus({preventScroll:true});
  }
  async function stop(){
    if(stopSent)return;
    stopSent=true;updateInputs();
    try{await call('freefall','stop');if(visible)msg(t("Останавливаю…","Stopping…"));}
    catch(e){if(visible)msg(errorText(e),true);stopSent=false;updateInputs();}
  }
  function leave(){
    const hadReview=!!review;
    visible=false;key.value='';imagePath='';resetReview();resetResult();
    ++statusEpoch;++targetEpoch;++modelEpoch;++runEpoch;++pickEpoch;
    if(hadReview||running||status?.busy===true)void call('freefall','stop').catch(()=>{});
    checking=false;refreshing=false;running=false;stopSent=false;picking=false;updateInputs();
  }
  $('ff-form').addEventListener('submit',e=>{e.preventDefault();void generate();});
  sendReview.addEventListener('click',()=>void sendReviewed());
  discardReview.addEventListener('click',()=>void discard());
  $('ff-preset').addEventListener('change',e=>{
    const urls={openrouter:'https://openrouter.ai/api/v1',openai:'https://api.openai.com/v1',
      ollama:'http://localhost:11434/v1',lmstudio:'http://localhost:1234/v1'};
    if(!Object.hasOwn(urls,e.target.value))return;
    endpoint.value=urls[e.target.value];
    model.value='';
    endpoint.dispatchEvent(new Event('input',{bubbles:true}));
    model.focus();
  });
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
