import { $,node,btn,toggle,native,call } from './dom.mjs';
import { errorText } from './model.mjs';

export function initFreefall() {
  const panel=$('ff-runtime'), run=$('ff-run'), stop=$('ff-stop'), result=$('ff-result');
  const source=$('ff-source'), target=$('ff-target'), prompt=$('ff-prompt'), progress=$('ff-progress');
  let status=null, running=false, targetEpoch=0;
  let reportingBusy=()=>{};
  const updateBusy=()=>{
    run.disabled=running||status?.ready!==true||status?.busy===true;
    toggle(stop,running||status?.busy===true);
    reportingBusy(status,running);
  };
  const msg=t=>{progress.textContent=t||'';};
  function render() {
    const ok=status?.ready===true;
    const label=node('span','ff-runlabel',status ? (ok ? (status.runtimeLabel||'Freefall готов') : 'нужен Freefall Runtime') : 'проверяю Freefall…');
    const icon=node('span','signal '+(ok?'ready':'starting')); icon.setAttribute('aria-hidden','true');
    const pick=btn(ok?'сменить папку':'выбрать папку с Freefall',async()=>{
      try{
        pick.disabled=true;msg('');
        const path=await native('pick_path',{kind:'runtime'});
        if(!path)return;
        status=await call('freefall','setRuntime',{path});
        render();
      }catch(e){msg(errorText(e));}
      finally{pick.disabled=false;}
    });
    pick.disabled=running||status?.busy===true;
    const get=btn('официальный релиз',async()=>{
      try{await native('open_freefall_release');}
      catch(e){msg(errorText(e));}
    });
    const children=[icon,label,pick];
    if(!ok)children.push(get);
    if(status?.reason)children.push(node('span','ff-release',String(status.reason)));
    panel.replaceChildren(...children);updateBusy();
  }
  async function refresh(){
    try{status=await call('freefall','status');render();}
    catch(e){status=null;render();msg(errorText(e));}
  }
  async function targets() {
    const n=++targetEpoch;
    const selected=target.value;
    target.replaceChildren(new Option('ищу открытые приложения…',''));
    $('ff-refresh').disabled=true;
    try{
      const data=await call('freefall','targets');
      if(n!==targetEpoch)return;
      const all=Array.isArray(data?.targets)?data.targets:[];
      target.replaceChildren(new Option(all.length?'выбрать приложение':'подходящих приложений нет',''));
      for(const row of all)if(row?.app) target.add(new Option(String(row.label||row.app),String(row.app)));
      if(all.some(x=>x.app===selected))target.value=selected;
    } catch(e) {if(n===targetEpoch){target.replaceChildren(new Option('не удалось прочитать список',''));msg(errorText(e));}}
    finally{if(n===targetEpoch)$('ff-refresh').disabled=false;}
  }
  async function sourceChanged(){
    const isWindow=source.value==='window';toggle($('ff-window'),isWindow);
    $('ff-explanation').textContent=isWindow
      ? 'Выбери приложение и локальную модель, которая понимает изображения. Перед захватом Relay покажет, что именно увидит модель.'
      : 'Покажет заранее подготовленный сценарий без чтения экрана и запроса к модели.';
    if(isWindow)await targets();
    else ++targetEpoch;
  }
  function showResult(data){
    const labels={done:'Предпросмотр готов',failed:'Предпросмотр не удался',stopped:'Предпросмотр остановлен',cancelled:'Предпросмотр отменён'};
    $('ff-result-title').textContent=labels[data?.status]??'Предпросмотр';
    $('ff-result-detail').textContent=String(data?.detail??'');
    const value=data?.output;
    $('ff-result-output').textContent=(typeof value==='string'?value:value==null?'':JSON.stringify(value,null,2)).slice(0,24000);
    toggle(result,true);
  }
  async function checkModel(){
    const endpoint=$('ff-endpoint').value.trim(),apiKey=$('ff-key').value;
    if(!endpoint){msg('укажи адрес локального сервера');$('ff-endpoint').focus();return;}
    const me=$('ff-check');me.disabled=true;msg('проверяю локальный сервер…');
    try{
      const answer=await call('freefall','checkModel',{endpoint,...(apiKey?{apiKey}:{})});
      if(!answer?.connected){msg(String(answer?.reason??'локальный сервер не ответил'));return;}
      const models=(Array.isArray(answer.models)?answer.models:[]).map(model=>typeof model==='string'?model:model?.id).filter(x=>typeof x==='string');
      $('ff-models').replaceChildren(...models.slice(0,100).map(id=>new Option(id,id)));
      if(models.length===1&&!$('ff-model').value)$('ff-model').value=models[0];
      msg(models.length?'сервер ответил. поддержку изображений проверь у модели.':'сервер ответил, но не вернул модели');
    }catch(e){msg(errorText(e));}
    finally{me.disabled=false;}
  }
  async function generate(){
    if(running||!status?.ready)return;
    const sample=source.value==='sample';
    const text=prompt.value.trim();
    if(!text){prompt.focus();return;}
    const endpoint=$('ff-endpoint').value.trim(),model=$('ff-model').value.trim(),apiKey=$('ff-key').value;
    if(!sample&&(!target.value||!endpoint||!model)) {msg('нужны приложение, адрес локального сервера и ID модели');return;}
    running=true;toggle(result,false);msg('готовлю предпросмотр');updateBusy();
    try{
      const prep=await call('freefall','prepare',{
        source:sample?'sample':'window',prompt:text,
        ...(!sample?{app:target.value,endpoint,model,...(apiKey?{apiKey}:{})}:{})
      });
      if(typeof prep?.consentId!=='string')throw Error('Freefall не подготовил подтверждение');
      $('ff-key').value='';
      const data=await native('confirm_freefall',{consentId:prep.consentId});
      showResult(data);
      msg('');
    }catch(e){showResult({status:'failed',detail:errorText(e)});msg('');}
    finally{running=false;await refresh();}
  }
  $('ff-form').addEventListener('submit',e=>{e.preventDefault();void generate();});
  $('ff-check').addEventListener('click',()=>void checkModel());
  $('ff-refresh').addEventListener('click',()=>void targets());
  source.addEventListener('change',()=>void sourceChanged());
  stop.addEventListener('click',async()=>{
    stop.disabled=true;
    try{await call('freefall','stop');msg('останавливаю…');}catch(e){msg(errorText(e));}
    finally{stop.disabled=false;}
  });
  function event({type,data}) {
    if(type==='progress')msg(data?.message||'');
    if(type==='status'){status=data;render();}
  }
  return {refresh,event,onStatus(fn){reportingBusy=fn},async stop(){return call('freefall','stop')}};
}

