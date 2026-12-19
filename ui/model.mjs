export const engines = Object.freeze({
  opencode: {title:'OpenCode',index:'01 / РАБОЧАЯ ОБЛАСТЬ',home:'Что делаем',copy:'Выбери рабочую папку и модель, чтобы начать сессию.'},
  dsh: {title:'DeepSeek',index:'02 / ЧАТ',home:'О чём думаем',copy:'Войди в DeepSeek или выбери уже настроенную модель.'},
  local: {title:'Локальные модели',index:'03 / GGUF',home:'Работаем локально',copy:'Выбери llama-server и файл GGUF. Для чата сеть не нужна.'},
  freefall: {title:'Freefall',index:'04 / ЭКРАН'}
});

export function listOf(value, key) {
  return Array.isArray(value) ? value : Array.isArray(value?.[key]) ? value[key] : [];
}

export function asStatus(value) {
  if (!value || typeof value !== 'object') return {status:'unknown'};
  const raw = value.status ?? value.phase ?? (value.ready === true ? 'ready' : value.ready === false ? 'stopped' : 'unknown');
  const status = ['ready','stopped','starting','stopping','error'].includes(raw) ? raw : 'unknown';
  return {status,version:String(value.version ?? ''),workspace:String(value.workspace ?? ''),label:String(value.label ?? ''),error:String(value.error ?? value.message ?? '')};
}

export function asSession(value) {
  const x = value?.session ?? value;
  return x && typeof x.id === 'string' && x.id ? {id:x.id,title:String(x.title ?? '').trim() || 'без названия',updatedAt:x.updatedAt ?? 0} : null;
}

export function asMessage(value) {
  const x = value?.message ?? value;
  if (!x || !['user','assistant','system'].includes(x.role)) return null;
  const text = x.text ?? x.content;
  if (typeof text !== 'string') return null;
  return {id:String(x.id ?? ''),role:x.role,text,createdAt:x.createdAt,state:x.state};
}

export function asProviders(value) {
  return listOf(value,'providers').filter(p=>p && typeof p.id==='string' && p.id).map(p=>({
    id:p.id,name:String(p.name||p.id),connected:typeof p.connected==='boolean' ? p.connected : null,
    models:(Array.isArray(p.models) ? p.models : Object.values(p.models ?? {}))
      .filter(m=>m && typeof m.id==='string' && m.id)
      .map(m=>({id:m.id,name:String(m.name||m.id),providerID:String(m.providerID||p.id)}))
  }));
}

export function sessionTime(value) {
  if (!value) return 0;
  if (typeof value !== 'number' && String(value).trim()==='') return 0;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : Date.parse(value) || 0;
}

export function filename(path) {
  if (!path) return '';
  const src = String(path).replace(/[\\/]+$/,'');
  return src.split(/[\\/]/).pop() || src;
}

export function textChunks(text) {
  const out=[];
  const normalized=String(text ?? '').replace(/\r\n/g,'\n');
  const lines=normalized.split('\n');
  let prose=[], code=[], lang=null;
  function flush() { if (prose.length) {out.push({kind:'text',text:prose.join('\n')});prose=[];} }
  for(const line of lines) {
    if(lang!==null) {
      if(/^ {0,3}\x60{3,}\s*$/.test(line)) {out.push({kind:'code',lang,text:code.join('\n')});code=[];lang=null;}
      else code.push(line);
    } else {
      const match=line.match(/^ {0,3}\x60{3,}([A-Za-z0-9_+#.-]{0,40})\s*$/);
      if(match){flush();lang=match[1];}
      else prose.push(line);
    }
  }
  if(lang!==null)out.push({kind:'code',lang,text:code.join('\n')});
  flush();
  return out;
}

export function errorText(error) {
  const message = (typeof error === 'object' && error && typeof error.message === 'string') ? error.message : String(error ?? '');
  return message.trim().slice(0,600) || 'неизвестная ошибка';
}

