export const engines=Object.freeze({
  opencode:{title:'OpenCode',runtime:'OpenCode',description:'Работа с проектом и инструментами OpenCode'},
  dsh:{title:'DeepSeek',runtime:'DeepSeek',description:'Чат и работа с файлами через DeepSeek Harness'},
  local:{title:'Локальные модели',runtime:'llama.cpp',description:'Чат с GGUF на этом компьютере'},
  freefall:{title:'Freefall',runtime:'Freefall',description:'Подсказки по выбранному окну'}
});

export function listOf(value, key) {
  return Array.isArray(value) ? value : Array.isArray(value?.[key]) ? value[key] : [];
}

export function asStatus(value) {
  if (!value || typeof value !== 'object') return {status:'unknown'};
  const raw = value.status ?? value.phase ?? (value.ready === true ? 'ready' : value.ready === false ? 'stopped' : 'unknown');
  const status = ['ready','stopped','starting','stopping','error'].includes(raw) ? raw : 'unknown';
  return {status,backendBusy:value.busy===true,version:String(value.version ?? ''),workspace:String(value.workspace ?? ''),label:String(value.label ?? ''),error:String(value.error ?? value.message ?? '')};
}

export function asSession(value) {
  const x = value?.session ?? value;
  if(!x||typeof x.id!=='string'||!x.id)return null;
  return {id:x.id,title:String(x.title??'').trim()||'Без названия',updatedAt:x.updatedAt??0,
    mode:x.mode==='project'?'project':x.mode==='chat'?'chat':null,
    workspace:typeof x.workspace==='string'?x.workspace:'',
    workspaceGranted:x.workspaceGranted===true,
    permissionMode:['read-only','ask','workspace'].includes(x.permissionMode)?x.permissionMode:null};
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


export function errorText(error) {
  const message = (typeof error === 'object' && error && typeof error.message === 'string') ? error.message : String(error ?? '');
  return message.trim().slice(0,600) || 'неизвестная ошибка';
}

