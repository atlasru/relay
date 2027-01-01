import {t} from './i18n.mjs';
import {effortMetadata} from './effort.mjs';
export const engines=Object.freeze({
  opencode:{title:'OpenCode',runtime:'OpenCode',description:t("Работа с проектом и инструментами OpenCode","Project work with OpenCode tools")},
  dsh:{title:'DeepSeek',runtime:'DeepSeek',description:t("Чат и работа с файлами через DeepSeek Harness","Chat and file tools through DeepSeek Harness")},
  local:{title:t("Локальные модели","Local models"),runtime:'llama.cpp',description:t("Чат с GGUF на этом компьютере","Chat with GGUF on this PC")},
  freefall:{title:'Freefall',runtime:'Freefall',description:t("Подсказки по выбранному окну","Guidance for the selected window")}
});

export function listOf(value, key) {
  return Array.isArray(value) ? value : Array.isArray(value?.[key]) ? value[key] : [];
}

export function asStatus(value) {
  if (!value || typeof value !== 'object') return {status:'unknown'};
  const raw = value.status ?? value.phase ?? (value.ready === true ? 'ready' : value.ready === false ? 'stopped' : 'unknown');
  const status = ['ready','stopped','starting','stopping','error'].includes(raw) ? raw : 'unknown';
  return {status,source:['installed','bundled'].includes(value.source)?value.source:'',fallbackReason:typeof value.fallbackReason==='string'?value.fallbackReason.slice(0,200):'',backendBusy:value.busy===true,version:String(value.version ?? ''),workspace:String(value.workspace ?? ''),label:String(value.label ?? ''),error:String(value.error ?? value.message ?? ''),...(value.mode==='direct-api'?{mode:'direct-api',connected:value.connected===true,credentialPersistence:value.capabilities?.credentialPersistence===true,credentialWarning:typeof value.credentialWarning==='string'?value.credentialWarning.slice(0,200):''}: {})};
}

export function asSession(value) {
  const x = value?.session ?? value;
  if(!x||typeof x.id!=='string'||!x.id)return null;
  return {id:x.id,title:String(x.title??'').trim()||t("Без названия","Untitled"),updatedAt:x.updatedAt??0,
    mode:x.mode==='project'?'project':x.mode==='chat'?'chat':null,
    workspace:typeof x.workspace==='string'?x.workspace:'',
    workspaceGranted:x.workspaceGranted===true,archived:x.archived===true,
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
      .map(m=>({id:m.id,name:String(m.name||m.id),providerID:String(m.providerID||p.id),...effortMetadata(m)}))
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
  return message.trim().slice(0,600) || t("неизвестная ошибка","Unknown error");
}

