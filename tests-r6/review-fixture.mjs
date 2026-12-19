/** Synthetic transport, intentionally not a stand-in for actual capture/files/auth. */
export function installReviewFixture() {
  const scope='C:\\review-fixture\\Warsaw';
  const file=scope+'\\warsaw-5-hour-weather.md';
  const win='target-fixture-73';
  const endpoint='https://vision.example.invalid/v1';
  const key='fixture-key-not-a-real-credential';
  const shots=['C:\\review-fixture\\relay-screenshot-a.png','C:\\review-fixture\\relay-screenshot-b.jpeg'];
  const F=String.fromCharCode(96).repeat(3);
  const inline=String.fromCharCode(96);
  const body=[
    '**File:** '+inline+'warsaw-5-hour-weather.md'+inline,
    '',
    '## Проверка отчёта',
    '',
    '> **Наблюдения:** это вымышленные значения проверки интерфейса.',
    '',
    '1. Пункт один',
    '2. Пункт два',
    '',
    '| Hour | Time | Temp (°C) |',
    '|---|---|---:|',
    '| +1 | 12:00 | +2 |',
    '| +2 | 13:00 | +3 |',
    '',
    F+'markdown',
    '# Warsaw - 5-Hour Weather Cast',
    '',
    '**Location:** Warsaw, Poland',
    '',
    '| Hour | Time | Temp (°C) |',
    '|---|---|---|',
    '| +1 | 12:00 | +2 |',
    F,
    '',
    'Локальная разметка: <img alt="fixture" src="https://blocked.example.invalid/image"><script>window.__r6Xss=true</script>',
    '',
    '[Документация](https://docs.example.invalid/help) · [опасная схема](javascript:window.__r6Xss=true) · [путь](file:///C:/review-fixture/private.txt)',
  ].join('\n');
  const listeners=new Map(), navCalls=[], badCalls=[], animations=[], jobs=new Map(), counts={session:0,permission:0,consent:0};
  const state={
    opencode:{ready:false,workspace:null,sessions:[],messages:new Map(),usage:new Map()},
    dsh:{ready:false,workspace:null,sessions:[],messages:new Map(),usage:new Map()},
    local:{ready:false,workspace:null,sessions:[],messages:new Map(),usage:new Map()},
  };
  const emit=(engine,type,data)=>listeners.get('relay-event')?.({payload:{engine,type,data}});
  const time=Date.UTC(2026,11,19,17,21,0);
  const review={scope,file,win,endpoint,key,shots,body,navCalls,badCalls,animations,counts,state,emit,nextFreefall:'cancelled',denyProjectOnce:false,imagePicks:[],chosenImage:null};
  window.__r6Review=review;
  document.addEventListener('animationstart',e=>animations.push(e.animationName),true);
  const unexpected=(where)=>{badCalls.push(where);throw Error('Unhandled fixture operation: '+where);};
  function finalize(job,decision) {
    if(jobs.get(job.id)!==job)return;
    jobs.delete(job.id);
    const final=decision==='reject'?'**Запись отклонена.** Файл не изменён.':body;
    const message={id:job.replyId,role:'assistant',text:final,createdAt:time+1000,usage:decision==='reject'?undefined:{source:job.engine,inputTokens:707,outputTokens:143,costUsd:.0181}};
    state[job.engine].messages.set(job.id,[...job.initial,message]);
    if(decision!=='reject')state[job.engine].usage.set(job.id,{source:job.engine,scope:'session',state:'reported',inputTokens:707,outputTokens:143,costUsd:.0181});
    emit(job.engine,'idle',{sessionID:job.id});
  }
  window.__TAURI__={
    event:{async listen(k,f){listeners.set(k,f);return ()=>listeners.delete(k);}},
    core:{async invoke(command,args){
      navCalls.push([command,args]);
      if(command==='ui_ready')return {ok:true};
      if(command==='pick_path'){
        if(args?.kind==='image'){
          const picked=review.imagePicks.shift()??null;
          if(picked)review.chosenImage=picked;
          return picked;
        }
        return ({workspace:scope,executable:'C:\\review-fixture\\llama-server.exe',gguf:'C:\\review-fixture\\fixture.gguf'})[args.kind] ?? null;
      }
      if(command==='open_user_link')return true;
      if(command==='confirm_freefall'){
        if(args?.consentId!=='fixture-consent-'+counts.consent)throw Error('wrong consent');
        const outcome=review.nextFreefall;
        review.nextFreefall='done';
        if(outcome==='cancelled')return {status:'cancelled'};
        return {status:'done',detail:'Только данные тестового транспорта.',output:'Структурированные подсказки',steps:[{title:'Параметры',instruction:'Открой настройки шрифта.'}]};
      }
      if(command!=='engine_call')return unexpected(command);
      const {engine,method,params}=args;
      if(engine==='freefall'){
        if(method==='status')return {ready:true,busy:false,runtimeLabel:'fixture vision'};
        if(method==='targets')return {targets:[{app:win,label:'Тестовое окно — Блокнот',process:'notepad.exe'}]};
        if(method==='checkModel'){
          if(params.endpoint!==endpoint)throw Error('wrong endpoint');
          if(params.apiKey&&params.apiKey!==key)throw Error('wrong test key');
          return {connected:true,models:[{id:'review-vision-2026'}]};
        }
        if(method==='prepare'){
          if(params.endpoint!==endpoint||params.model!=='review-vision-2026'||
            Object.hasOwn(params,'nativeApproved')||Object.hasOwn(params,'nativeFileGranted'))throw Error('unexpected prepare shape');
          const fileMode=params.source==='file';
          if(fileMode?(!review.chosenImage||params.imagePath!==review.chosenImage||Object.hasOwn(params,'app')):
            (params.source!=='window'||params.app!==win||Object.hasOwn(params,'imagePath')))throw Error('unexpected source');
          return {consentId:'fixture-consent-'+(++counts.consent),source:params.source,target:fileMode?params.imagePath:'Тестовое окно — Блокнот',destination:endpoint+'/chat/completions',model:params.model,seconds:10};
        }
        if(method==='stop')return {stopping:true};
        return unexpected('freefall.'+method);
      }
      const s=state[engine];
      if(!s)return unexpected(engine);
      const id=params?.sessionID??params?.sessionId;
      const provider={opencode:'openai',dsh:'deepseek-account',local:'llama'}[engine];
      if(method==='status')return {
        status:s.ready?'ready':'stopped',workspace:s.workspace,version:s.ready?'review-fixture':undefined,
        ...(engine==='local'?{modelLoaded:s.ready,model:s.ready?'review-gguf':null}:{}),
      };
      if(method==='start'){
        s.ready=true; s.workspace=params?.workspace??null;
        return {status:'ready',workspace:s.workspace,version:'review-fixture',...(engine==='local'?{modelLoaded:true,model:'review-gguf'}:{})};
      }
      if(method==='stop'){s.ready=false;return {status:'stopped'};}
      if(method==='providers')return [{id:provider,name:engine==='dsh'?'DeepSeek':'Fixture provider',connected:true,models:[{id:'review-model',name:'Review model',providerID:provider}]}];
      if(method==='sessions')return s.sessions;
      if(method==='newSession'){
        if(engine==='dsh'&&params?.mode==='project'&&params?.workspace!==scope)throw Error('project requires native picker folder');
        const row={id:'review-'+engine+'-'+(++counts.session),title:params?.title??'Новая сессия',updatedAt:time,mode:params?.mode==='project'?'project':'chat'};
        if(row.mode==='project'){row.workspace=scope;row.workspaceGranted=true;}
        s.sessions.push(row);
        s.messages.set(row.id,[]);
        return row;
      }
      if(method==='bindWorkspace'){
        const row=s.sessions.find(x=>x.id===id);
        if(!row||row.mode!=='project'||params.workspace!==scope)throw Error('wrong project');
        row.workspaceGranted=true;
        return row;
      }
      if(method==='messages')return s.messages.get(id)??[];
      if(method==='usage')return s.usage.get(id)??{source:engine,scope:'session',state:'unavailable'};
      if(method==='prompt'){
        const row=s.sessions.find(x=>x.id===id);
        if(!row)throw Error('unknown synthetic session');
        const replyId='review-reply-'+(counts.permission+1);
        const initial=[...(s.messages.get(id)??[]),{id:'review-user-'+Date.now(),role:'user',text:params.text,createdAt:time}];
        s.messages.set(id,initial);
        const job={engine,id,initial,replyId};
        jobs.set(id,job);
        setTimeout(()=>emit(engine,'text',{sessionID:id,messageID:replyId,delta:'**File:'}),10);
        if(engine==='dsh'&&row.mode==='project'){
          const requestID='review-permission-'+(++counts.permission);
          job.requestID=requestID;
          const proposed='# Warsaw\n'+'Fixture written data for visual review.\n'.repeat(95)+'[end of proposed contents]';
          const detail='File: '+file+'\n\nContent shown as JSON text (escaped line breaks).\n\nNew file:\n'+JSON.stringify(proposed);
          setTimeout(()=>emit(engine,'permission',{sessionID:id,requestID,action:'Create file',detail,resource:file}),35);
        }else setTimeout(()=>finalize(job,'read-only'),40);
        return {accepted:true};
      }
      if(method==='permission'){
        const job=jobs.get(id);
        if(!job||params.requestID!==job.requestID||params.nativeApproved!==undefined||!['once','reject'].includes(params.decision))throw Error('unexpected renderer permission payload');
        setTimeout(()=>finalize(job,params.decision==='once'&&!review.denyProjectOnce?'once':'reject'),0);
        return {accepted:true};
      }
      if(method==='abort'){
        const job=jobs.get(id);
        if(job)finalize(job,'reject');
        return {aborted:true};
      }
      if(method==='authMethods')return [];
      return unexpected(engine+'.'+method);
    }}
  };
}
