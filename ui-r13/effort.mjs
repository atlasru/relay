import { $,modal } from './dom.mjs';
import { t } from './i18n.mjs';

const validID=id=>typeof id==='string'&&id.length>0&&id.length<=96&&id.trim()===id&&!/[\p{Cc}\p{Cf}]/u.test(id);
const label=(v,fallback)=>typeof v==='string'&&v.trim()?v.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,120):fallback;
function rows(value,withName=false){
  const out=[],seen=new Set();
  for(const row of Array.isArray(value)?value:[]){
    if(!row||!validID(row.id)||seen.has(row.id))continue;
    seen.add(row.id);out.push({id:row.id,...(withName?{name:label(row.name,row.id)}:{})});
    if(out.length>=64)break;
  }
  return out;
}
/** Only renderer-safe IDs/labels. Never carry provider headers, body, tokens or endpoints. */
export function effortMetadata(model){
  const efforts=rows(model?.reasoning?.efforts,true),variants=rows(model?.variants);
  return {
    ...(efforts.length?{reasoning:{efforts,...(efforts.some(x=>x.id===model.reasoning.defaultEffort)?{defaultEffort:model.reasoning.defaultEffort}:{})}}:{}),
    ...(variants.length?{variants,...(variants.some(x=>x.id===model.defaultVariant)?{defaultVariant:model.defaultVariant}:{})}:{}),
    ...(Array.isArray(model?.inferenceProfiles)?{inferenceProfiles:['standard','persistent'].filter(x=>model.inferenceProfiles.includes(x))}:{})
  };
}
const defaultLabel=()=>t('По умолчанию','Default');
const defaultChoice=()=>({id:null,label:defaultLabel(),tone:'default'});
const title=id=>{
  const names={off:t('Выкл.','Off'),none:t('Нет','None'),low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max',ultra:'Ultra',minimal:'Minimal',persistent:'Persistent'};
  return Object.hasOwn(names,id)?names[id]:id;
};
const tone=id=>id==='persistent'?'persistent':(['xhigh','ultra','max'].includes(id)?'ultra':id==='high'?'high':'default');
export function effortOptions(engine,model){
  if(!model)return {steps:[defaultChoice()],persistent:null};
  const m=effortMetadata(model),nativeRows=engine==='dsh'?m.reasoning?.efforts:engine==='opencode'?m.variants:undefined;
  const nativeDefault=engine==='dsh'?m.reasoning?.defaultEffort:engine==='opencode'?m.defaultVariant:undefined;
  const steps=[{...defaultChoice(),nativeDefault}], persistent=[];
  for(const row of nativeRows??[]){
    const option={id:row.id,label:row.id==='persistent'?'Persistent':title(row.id)!==row.id?title(row.id):label(row.name,row.id),tone:tone(row.id)};
    if(row.id==='persistent')persistent.push(option);else steps.push(option);
  }
  if(engine==='local'&&m.inferenceProfiles?.includes('persistent'))
    persistent.push({id:'persistent',label:'Persistent',tone:'persistent',experimental:true});
  return {steps,persistent:persistent[0]??null};
}
export function effortPayload(engine,model,choice){
  const {steps,persistent}=effortOptions(engine,model);
  if(choice===undefined)return {};
  const option=[...steps,...(persistent?[persistent]:[])].find(x=>x.id===choice);
  if(!option)throw Error(t('Выбранный effort больше не доступен. Выберите другой уровень.','The selected effort is no longer available. Choose another level.'));
  if(option.id===null){
    // If the user explicitly resets, pass the actual advertised default when available.
    if(option.nativeDefault&&engine==='dsh')return {reasoningEffort:option.nativeDefault};
    if(option.nativeDefault&&engine==='opencode')return {variant:option.nativeDefault};
    return {};
  }
  if(engine==='dsh')return {reasoningEffort:option.id};
  if(engine==='opencode')return {variant:option.id};
  if(engine==='local'&&option.id==='persistent')return {inferenceProfile:'persistent'};
  throw Error('Unsupported inference selection.');
}
const key=(r,m)=>m?JSON.stringify([r,m.providerID,m.id]):'';
export function createEffortState(){
  // Only an explicit choice in this process; never persist an expensive mode across app restarts.
  let currentKey='',chosen;
  return {
    observe(r,m){const k=key(r,m);if(k!==currentKey){currentKey=k;chosen=undefined;}return chosen;},
    choose(r,m,id){if(!m||key(r,m)!==currentKey)throw Error('Model changed.');effortPayload(r,m,id);chosen=id;},
    get(r,m){return key(r,m)===currentKey?chosen:undefined;},
    clear(){currentKey='';chosen=undefined;}
  };
}
function info(r,m,choice){
  const options=effortOptions(r,m);
  const all=[...options.steps,...(options.persistent?[options.persistent]:[])];
  const row=choice===undefined?all[0]:all.find(x=>x.id===choice);
  return {options,row,stale:!row,supported:all.length>1};
}
export function inferenceProgress(value){
  if(value?.profile!=='persistent'||value.maxPasses!==4||!Number.isInteger(value.completed)||value.completed<0||value.completed>4||
     !Number.isInteger(value.started)||value.started<value.completed||value.started>4)return null;
  const names={'candidate-a':t('Первый вариант','First candidate'),'candidate-b':t('Второй вариант','Second candidate'),review:t('Проверка','Review'),final:t('Ответ','Final answer')};
  if(!Object.hasOwn(names,value.stage))return null;
  return {label:'Persistent '+value.completed+'/4 · '+names[value.stage]};
}
export function initEffort({context,onChange,openCatalog}){
  const box=$('effort-box'),trigger=$('model'),titleNode=$('effort-title'),modelNode=$('effort-model-name'),hint=$('effort-hint');
  const range=$('effort-range'),track=$('effort-track'),ticks=$('effort-ticks'),infinity=$('effort-persistent'),reset=$('effort-reset'),chooseModel=$('effort-model');
  const state=createEffortState();
  chooseModel.setAttribute('aria-label',t('Выбрать модель','Select model'));
  range.setAttribute('aria-label',t('Глубина рассуждения','Reasoning effort'));
  reset.title=t('Уровень по умолчанию','Reset to default');reset.setAttribute('aria-label',reset.title);
  let openedKey='',openSteps=[];
  function selected(){
    const {engine,model}=context();const choice=state.observe(engine,model);
    return {engine,model,choice,...info(engine,model,choice)};
  }
  function position(){
    if(!box.open)return;
    const b=trigger.getBoundingClientRect(),w=box.offsetWidth,h=box.offsetHeight,margin=10;
    const left=Math.max(margin,Math.min(innerWidth-w-margin,b.right-w));
    const top=b.top-h-margin>=margin?b.top-h-margin:Math.max(margin,Math.min(innerHeight-h-margin,b.bottom+margin));
    box.style.left=left+'px';box.style.top=top+'px';
  }
  function paint(){
    const x=selected();
    if(!box.open)return;
    if(!x.model||key(x.engine,x.model)!==openedKey||context().blocked){box.close();return;}
    modelNode.textContent=x.model.name;
    const p=x.row?.id==='persistent',value=x.row??{label:t('Недоступно','Unavailable'),tone:'default'};
    titleNode.textContent=value.label;box.dataset.tone=value.tone;box.dataset.stale=String(x.stale);
    const isExperimental=x.row?.experimental;
    hint.textContent=x.stale?t('Выберите доступный уровень','Choose an available level'):
      isExperimental?t('Эксперимент: до 4 запросов','Experimental · up to 4 requests'):
      p||x.row?.tone==='ultra'?t('Может расходовать больше токенов','May use more tokens'):
      x.row?.id!==null?t('Уровень провайдера','Provider-native effort'):
      x.options.steps[0].nativeDefault?t('Уровень провайдера: ','Provider default: ')+title(x.options.steps[0].nativeDefault):t('Настройка провайдера','Provider default');
    const steps=x.options.steps;
    if(openSteps.length!==steps.length||openSteps.some((s,i)=>s.id!==steps[i].id)){
      openSteps=steps;
      ticks.replaceChildren(...steps.slice(0,64).map(()=>document.createElement('span')));
    }
    const idx=steps.findIndex(s=>s.id===x.row?.id);
    range.max=String(Math.max(0,steps.length-1));range.value=String(Math.max(0,p?steps.length-1:idx));
    range.disabled=steps.length<2;
    range.setAttribute('aria-valuetext',p?value.label:steps[Number(range.value)]?.label??defaultLabel());
    track.style.setProperty('--effort-fill',p?'100%':steps.length<2?'0%':(Number(range.value)/(steps.length-1)*100)+'%');
    track.dataset.persistent=String(p);
    infinity.disabled=!x.options.persistent;
    infinity.setAttribute('aria-pressed',String(p));
    infinity.title=x.options.persistent?(x.options.persistent.experimental?t('Экспериментальное локальное выполнение','Experimental local execution'):'Persistent'):t('Модель не предлагает Persistent','Model does not advertise Persistent');
    reset.disabled=x.choice===undefined||x.choice===null;
    position();
  }
  function set(id){
    const c=context();if(c.blocked||!c.model||key(c.engine,c.model)!==openedKey)return;
    state.choose(c.engine,c.model,id);paint();onChange();
  }
  range.addEventListener('input',()=>{const row=openSteps[Number(range.value)];if(row)set(row.id);});
  // Clicking the final tick again must exit infinity even when the native input value is unchanged.
  range.addEventListener('pointerup',()=>{if(selected().row?.id==='persistent'&&!range.disabled){const row=openSteps[Number(range.value)];if(row)set(row.id);}});
  range.addEventListener('keydown',e=>{if(e.key==='End'&&selected().row?.id==='persistent'&&!range.disabled){e.preventDefault();set(openSteps.at(-1).id);}});
  infinity.addEventListener('click',()=>set('persistent'));
  reset.addEventListener('click',()=>set(null));
  chooseModel.addEventListener('click',()=>{box.close();openCatalog();});
  box.addEventListener('click',e=>{if(e.target===box){const r=box.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)box.close();}});
  box.addEventListener('close',()=>{trigger.setAttribute('aria-expanded','false');openedKey='';openSteps=[];});
  window.addEventListener('resize',position);
  return {
    show(){
      const x=selected();
      if(!x.model||(!x.supported&&!x.stale)){openCatalog();return;}
      if(context().blocked)return;
      openedKey=key(x.engine,x.model);modal(box);trigger.setAttribute('aria-expanded','true');paint();(range.disabled?infinity.disabled?chooseModel:infinity:range).focus({preventScroll:true});
    },
    sync(){
      const x=selected();const badge=$('model-effort-text');
      const visible=x.model&&(x.supported||x.stale);
      badge.hidden=!visible;badge.textContent=visible?(x.row?.label??t('Недоступно','Unavailable')):'';
      badge.dataset.tone=x.row?.tone??'default';trigger.dataset.effort=String(!!visible);
      trigger.title=x.model?(x.model.name+(visible?' · '+badge.textContent:'')):t('Выбрать модель (Ctrl+M)','Select model (Ctrl+M)');
      if(box.open)paint();
    },
    payload(r,m){return effortPayload(r,m,state.get(r,m));},
    // The selection remains visible across turns of the same model, not across model/engine changes.
    close(){if(box.open)box.close();}
  };
}
