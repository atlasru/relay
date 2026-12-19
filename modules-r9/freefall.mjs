// Relay R6 Freefall. Only the native shell can authorize capture + model egress.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import {
  FreefallError, WindowsWindowCapture, CAPTURE_VERSION, normalizeVisionEndpoint,
  checkedKey, checkedModel, checkedPrompt, listVisionModels, jpegDataUrl, guideFromSnapshot,
} from './freefall-process.mjs';

const CONSENT_TTL = 120_000;
const TARGET_TTL = 300_000;
const RELEASE = 'https://github.com/walidboulanouar/freefall/releases/tag/v0.3.0';

function noHidden(error, fallback) {
  return error instanceof FreefallError ? error.message : fallback;
}
function consentSummary(source,cfg) {
  const image=source==='file'?'изображение из выбранного файла':'один снимок выбранного окна';
  const who = cfg.endpoint.remote
    ? 'Отправить удалённому API '+image+' и текст задачи. Провайдер может хранить их по своим правилам.'
    : 'Передать '+image+' и текст задачи выбранному серверу модели. Сам сервер может пересылать запросы дальше.';
  return who + (source==='file'?' Файл будет перекодирован без метаданных. Рабочий стол не захватывается.':' Остальные окна и рабочий стол не захватываются.') +
    ' Клики и ввод останутся за тобой.';
}

export class FreefallEngine {
  #capture; #modelCheck; #guide; #send; #now; #localEngine;
  #targets=new Map(); #listEpoch=0; #prepareEpoch=0;
  #pending=null; #expiry=null; #preparing=null; #job=null; #closing=false;
  constructor({stateDir,baseDir,emit,localEngine}, dependencies={}) {
    if (!path.isAbsolute(stateDir)||!path.isAbsolute(baseDir)) throw Error('Freefall requires isolated absolute paths.');
    // Dependencies may be replaced by local QA only, never by renderer RPC.
    this.#capture=dependencies.capture ?? new WindowsWindowCapture();
    this.#modelCheck=dependencies.checkModel ?? listVisionModels;
    this.#guide=dependencies.guide ?? guideFromSnapshot;
    this.#send=(type,data)=>{try {emit?.({engine:'freefall',type,data});}catch{}};
    this.#now=dependencies.now ?? Date.now;
    this.#localEngine=localEngine;
  }
  #clearPending() {
    clearTimeout(this.#expiry);
    this.#expiry=null;
    this.#pending=null;
  }
  async #status() {
    const status=await this.#capture.status();
    return {ready:status.ready === true,busy:!!this.#job,preparing:!!this.#preparing,
      runtimeLabel:'Freefall · визуальный разбор',providerModes:['local','loopback','https'],sources:['window','file'],
      platform:process.platform,version:CAPTURE_VERSION,releaseUrl:RELEASE,reason:status.reason || ''};
  }
  async #targetList() {
    const epoch=++this.#listEpoch;
    // Windows queries only window metadata here, never a frame.
    try {
      const current=await this.#capture.targets();
      if (epoch!==this.#listEpoch || this.#closing) return {targets:[],reason:'Список окон уже обновляется.'};
      const next=new Map();
      const indexed=new Map([...this.#targets.values()].map(item=>[item.target.signature,item.id]));
      const seen=new Set();
      for (const target of current.slice(0,100)) {
        if (seen.has(target.signature)) continue;
        seen.add(target.signature);
        const id=indexed.get(target.signature) ?? 'win-' + randomBytes(18).toString('hex');
        next.set(id,Object.freeze({id,target,listed:this.#now()}));
      }
      this.#targets=next;
      const targets=[...next.values()].map(({id,target})=>({
        app:id,label:target.title+' · '+target.process+' · #'+target.handle,process:target.process,
      })).sort((a,b)=>a.label.localeCompare(b.label));
      return {targets,reason:targets.length?'':'Открой обычное окно приложения и обнови список. Свёрнутые и защищённые окна не подходят.'};
    } catch (e) {
      if (epoch===this.#listEpoch) this.#targets.clear();
      return {targets:[],reason:noHidden(e,'Не удалось перечислить окна. Freefall не захватывает рабочий стол вместо окна.')};
    }
  }
  async #prepare(p) {
    if (this.#job || this.#preparing) throw Error('Заверши текущий просмотр.');
    const source=p.source;
    if (source!=='window' && source!=='file') throw Error('Выбери окно или файл снимка.');
    if (source==='file' && (p.nativeFileGranted!==true || typeof p.nativeFileStamp!=='string')) {
      throw Error('Выбери снимок в диалоге Windows.');
    }
    const picked=source==='window' && typeof p.app==='string' ? this.#targets.get(p.app) : null;
    if (source==='window' && (!picked || this.#now()-picked.listed>TARGET_TTL)) throw Error('Обнови список и выбери окно.');
    // Local vision is selected by an opaque per-launch identity, never by an
    // address supplied by the renderer. Explicit BYOM is a separate path.
    const useLocal=Object.hasOwn(p,'localModelID');
    if (useLocal && (typeof p.localModelID!=='string' || !/^llama-vision-[a-f0-9]{36}$/u.test(p.localModelID) ||
        ['endpoint','model','apiKey'].some(key=>Object.hasOwn(p,key)))) {
      throw new FreefallError('Выбери либо локальную модель, либо отдельный API.', 'FF_LOCAL_SELECT');
    }
    const prompt=checkedPrompt(p.prompt), seconds=p.seconds??60;
    if (!Number.isInteger(seconds)||seconds<5||seconds>120) throw Error('Лимит ожидания: от 5 до 120 секунд.');
    const explicit=useLocal?null:Object.freeze({
      endpoint:normalizeVisionEndpoint(p.endpoint),key:checkedKey(p.apiKey),model:checkedModel(p.model),prompt,seconds,
    });
    const epoch=++this.#prepareEpoch;
    const ctl=new AbortController();
    this.#preparing=ctl;
    this.#clearPending();
    try {
      const local=useLocal ? await this.#localEngine?.() : null;
      if (ctl.signal.aborted || this.#closing || epoch!==this.#prepareEpoch) throw Error('Подготовка отменена.');
      const lease=useLocal ? local?.bindVision(p.localModelID) : null;
      if(useLocal&&!lease) throw new FreefallError('Локальная модель не запущена.', 'FF_LOCAL_STALE');
      const cfg=explicit??Object.freeze({endpoint:lease.endpoint,model:lease.label,prompt,seconds,lease});
      let target;
      if (source==='file') {
        target=await this.#capture.prepareImage(p.imagePath,ctl.signal);
        if (target.stamp!==p.nativeFileStamp) throw Error('Файл изменился после выбора. Выбери его заново.');
      }
      else {
        target=picked.target;
        await this.#capture.validate(target,ctl.signal);
      }
      if (ctl.signal.aborted || this.#closing || epoch!==this.#prepareEpoch) throw Error('Подготовка отменена.');
      cfg.lease?.assertAvailable();
      const consentId=randomBytes(24).toString('hex');
      this.#pending=Object.freeze({consentId,source,target,cfg,expires:this.#now()+CONSENT_TTL});
      this.#expiry=setTimeout(()=>this.#clearPending(),CONSENT_TTL);
      this.#expiry.unref();
      return {
        consentId,source,target:source==='file'?target.imagePath:target.title+' · '+target.process+' · #'+target.handle,
        destination:cfg.endpoint.analyze,model:cfg.model,seconds:cfg.seconds,summary:consentSummary(source,cfg),
      };
    } finally {if (this.#preparing===ctl) this.#preparing=null;}
  }
  async #review(p) {
    if (this.#closing || this.#job || this.#preparing) throw Error('Freefall уже занят.');
    const pending=this.#pending;
    if (!pending || p.nativeApproved!==true || p.consentId!==pending.consentId ||
        pending.expires<=this.#now() || pending.frame) throw Error('Подготовь новый предварительный просмотр.');
    const ctl=new AbortController();
    this.#preparing=ctl;
    const {source,target,expires,cfg}=pending;
    try {
      cfg.lease?.assertAvailable();
      if (source==='file') await this.#capture.validateImage(target,ctl.signal);
      else await this.#capture.validate(target,ctl.signal);
      if (ctl.signal.aborted || this.#pending!==pending || this.#now()>=expires)
        return {status:'cancelled',detail:'Предварительный просмотр отменён.'};
      cfg.lease?.assertAvailable();
      this.#send('progress',{message:source==='file'?'Подготавливаю выбранный файл.':'Получаю один кадр выбранного окна.'});
      const frame=source==='file'?await this.#capture.captureImage(target,ctl.signal):await this.#capture.capture(target,ctl.signal);
      if (ctl.signal.aborted || this.#pending!==pending || this.#now()>=expires)
        return {status:'cancelled',detail:'Предварительный просмотр отменён.'};
      cfg.lease?.assertAvailable();
      const preview={mediaType:'image/jpeg',dataUrl:jpegDataUrl(frame)};
      // Snapshot bytes are frozen by exclusive ownership. Changing windows or a file
      // after review never changes the bytes that this consent can transmit.
      this.#pending=Object.freeze({...pending,frame:Buffer.from(frame)});
      return {status:'review',preview,expiresInMs:expires-this.#now()};
    } catch (error) {
      if(this.#pending===pending)this.#clearPending();
      return {status:ctl.signal.aborted?'stopped':'failed',
        detail:ctl.signal.aborted?'Просмотр остановлен.':noHidden(error,'Не удалось подготовить выбранный снимок.')};
    } finally {if(this.#preparing===ctl)this.#preparing=null;}
  }
  async #run(p) {
    if (this.#closing || this.#job || this.#preparing) throw Error('Freefall уже занят.');
    const pending=this.#pending;
    if (!pending || p.nativeApproved!==true || p.consentId!==pending.consentId ||
        pending.expires<=this.#now() || !pending.frame) {
      if (pending && pending.expires<=this.#now()) this.#clearPending();
      throw Error('Сначала проверь снимок. Нужно подтверждение именно для этого изображения и адреса.');
    }
    // Consume approval and immutable image before first await, so no replay/recapture.
    this.#clearPending();
    const ctl=new AbortController();
    const job={ctl,done:null};
    this.#job=job;
    job.done=this.#execute(pending,ctl.signal);
    try {return await job.done;}
    finally {if(this.#job===job)this.#job=null;}
  }
  async #execute({frame,cfg,expires},signal) {
    try {
      if(signal.aborted||this.#now()>=expires)return {status:'cancelled',detail:'Снимок не отправлен.',output:''};
      this.#send('progress',{message:cfg.endpoint.remote?'Модель анализирует кадр у внешнего провайдера.':'Модель анализирует кадр на выбранном сервере.'});
      const result=await (cfg.lease ? cfg.lease.run(cfg,frame,signal) : this.#guide(cfg,frame,signal));
      if (signal.aborted) return {status:'stopped',detail:'Анализ остановлен. Уже переданный снимок отменить нельзя.',output:''};
      return {status:'done',detail:'Подсказки по выбранному кадру. Freefall ничего не нажимал.',...result};
    } catch (error) {
      if (signal.aborted) return {status:'stopped',detail:'Анализ остановлен. Уже переданный снимок отменить нельзя.',output:''};
      return {status:'failed',detail:noHidden(error,'Не удалось получить анализ от модели.'),output:''};
    }
  }
  async call(method, params={}) {
    if (this.#closing) throw Error('Freefall закрывается.');
    const p=params && typeof params==='object' && !Array.isArray(params)?params:{};
    switch(method) {
      case 'status':return this.#status();
      case 'targets':return this.#targetList();
      case 'visionModels':{
        const local=await this.#localEngine?.();
        return {models:local?.visionModels()??[]};
      }
      case 'checkModel':{
        // Explicit UI action sends only credentials for GET /models. Never captures.
        const destination=normalizeVisionEndpoint(p.endpoint), key=checkedKey(p.apiKey);
        try {return await this.#modelCheck(destination,key);}
        catch(error){return {connected:false,models:[],reason:noHidden(error,'Не удалось проверить сервер модели.')};}
      }
      case 'probeImageGrant':{
        // Private native picker RPC. The renderer never receives or sets this fingerprint.
        if (p.nativeFileGranted!==true) throw Error('Выбери снимок в диалоге Windows.');
        const image=await this.#capture.prepareImage(p.imagePath);
        return {stamp:image.stamp};
      }
      case 'prepare':return this.#prepare(p);
      case 'review':return this.#review(p);
      case 'run':return this.#run(p);
      case 'cancelPrepare':{
        const cancelled=!!this.#pending && p.consentId===this.#pending.consentId;
        if(cancelled)this.#clearPending();
        return {cancelled};
      }
      case 'stop':{
        ++this.#prepareEpoch;
        const stopping=!!this.#job||!!this.#preparing;
        this.#preparing?.abort();
        this.#clearPending();
        this.#job?.ctl.abort();
        return {stopping};
      }
      default:throw Error('Неизвестная команда Freefall.');
    }
  }
  async close() {
    this.#closing=true;
    ++this.#prepareEpoch;
    ++this.#listEpoch;
    this.#preparing?.abort();
    this.#clearPending();
    this.#targets.clear();
    this.#job?.ctl.abort();
    await this.#job?.done;
  }
}
