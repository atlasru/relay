export function installFixture(){
  const listeners=new Map(), state={
    opencode:{ready:false,sessions:[],messages:{},title:'OpenCode'},
    dsh:{ready:false,sessions:[],messages:{},title:'DeepSeek'},
    local:{ready:false,sessions:[],messages:{},title:'GGUF'}
  };
  const emit=(engine,type,data)=>listeners.get('relay-event')?.({payload:{engine,type,data}});
  const animationStarts=[];
  document.addEventListener('animationstart',e=>animationStarts.push(e.animationName),true);
  const scope='C:\\fixtures\\relay-project';
  const ff={ready:true,busy:false,prepareCount:0,prepared:new Map(),reviewed:new Map(),denyNext:false,pickedImage:null,pickCount:0,cancelPick:false};
  const prefs={denyDshApproval:false,denyModeChange:false,delayStart:120};
  window.__fixture={calls:[],emit,state,animationStarts,ff,prefs};
  const markdown=[
    '**Файл:** '+String.fromCharCode(96)+'notes.md'+String.fromCharCode(96),
    '',
    'Собрал **черновик заметки**. Ниже содержание и пример кода.',
    '',
    '### Что в файле',
    '',
    '| Раздел | Содержание |',
    '| :--- | :--- |',
    '| Контекст | Цель и ограничения |',
    '| Проверка | Как повторить результат |',
    '',
    '- Путь: '+String.fromCharCode(96)+'notes.md'+String.fromCharCode(96),
    '- Следующий шаг: *проверить содержание*.',
    '',
    '> Не использовал непроверенные источники.',
    '',
    '[Документация](https://example.test/guide "Внешняя ссылка") · [Небезопасный адрес](javascript:alert(1))',
    '',
    'Пример вывода:',
    '',
    String.fromCharCode(96).repeat(3)+'js',
    'const output = "привет";',
    String.fromCharCode(96).repeat(3),
    '',
    'Сырой HTML остаётся текстом: <script>throw 1</script>'
  ].join('\n');
  function screenshot(){
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
    const c=canvas.getContext('2d');
    c.fillStyle='#1c2533';c.fillRect(0,0,640,360);
    c.fillStyle='#303c50';c.fillRect(0,0,640,35);
    c.font='600 15px sans-serif';c.fillStyle='#dce7f3';c.fillText('Окно приложения / тестовый снимок',14,22);
    c.fillStyle='#172030';c.fillRect(16,54,170,286);
    c.fillStyle='#35465f';c.fillRect(26,104,144,36);
    c.fillStyle='#e2e8f0';c.font='16px sans-serif';c.fillText('Оформление',37,127);
    c.fillStyle='#303c50';c.fillRect(206,54,410,286);
    c.fillStyle='#dce7f3';c.fillText('Параметры редактора',228,86);
    c.fillStyle='#26344a';c.fillRect(228,105,334,27);c.fillRect(228,151,334,27);c.fillRect(228,196,334,27);
    return canvas.toDataURL('image/jpeg',.65);
  }
  window.__TAURI__={
    event:{async listen(k,f){listeners.set(k,f);return ()=>listeners.delete(k);}},
    core:{async invoke(command,args){
      window.__fixture.calls.push([command,args]);
      if(command==='pick_path'&&args.kind==='image'){
        if(ff.cancelPick){ff.cancelPick=false;return null;}
        return ff.pickedImage='C:\\fixtures\\screenshot-'+(++ff.pickCount)+'.png';
      }
      if(command==='pick_path')return {workspace:scope,executable:'C:\\fixtures\\llama-server.exe',gguf:'C:\\fixtures\\sample.gguf'}[args.kind] ?? null;
      if(command==='open_authorization'||command==='ui_ready'||command==='open_user_link'||command==='window_theme')return true;
      if(command==='deskmate_publish'||command==='deskmate_open'||command==='deskmate_shortcut')return true;
      if(command==='review_freefall'){
        if(!ff.prepared.has(args.consentId))throw Error('Просмотр устарел');
        const preview={mediaType:'image/jpeg',dataUrl:screenshot()};
        ff.reviewed.set(args.consentId,preview);
        return {status:'review',preview,expiresInMs:119_000};
      }
      if(command==='confirm_freefall'){
        const config=ff.prepared.get(args.consentId);
        if(!config||!ff.reviewed.has(args.consentId))throw Error('Подтверждение устарело');
        const accepted=ff.reviewed.get(args.consentId);ff.reviewed.delete(args.consentId);
        ff.prepared.delete(args.consentId);
        if(ff.denyNext){ff.denyNext=false;return {status:'cancelled'};}
        return {status:'done',detail:config.source==='file'?'Проверен выбранный снимок. Подсказки не исполняются автоматически.':'Один снимок выбранного окна. Подсказки не исполняются автоматически.',
          preview:accepted,
          steps:[{title:'Открой оформление',instruction:'Выбери «Оформление» в левом меню приложения.',target:{x:.16,y:.34}},
            {title:'Найди настройки шрифта',instruction:'В панели редактора открой настройки текста.'}]};
      }
      if(command!=='engine_call')throw Error('Неизвестная команда '+command);
      const {engine,method,params}=args;
      if(engine==='projects'&&method==='list')return {projects:[],bindings:[]};
      if(engine==='freefall'){
        if(method==='status')return {ready:ff.ready,busy:false};
        if(method==='targets')return {targets:[{app:'fixture-hwnd:1',label:'Редактор · тестовое окно',process:'fixture.exe'}]};
        if(method==='checkModel')return {connected:false,reason:'Этот сервер не возвращает список моделей. Введи ID вручную.'};
        if(method==='prepare'){
          const file=params.source==='file'&&params.imagePath===ff.pickedImage&&!params.app;
          const window=params.source==='window'&&params.app==='fixture-hwnd:1'&&!params.imagePath;
          if(!(file||window))throw Error('Не выбрано конкретное окно или снимок');
          const consentId='consent-'+(++ff.prepareCount);
          ff.prepared.set(consentId,params);
          return {consentId,target:file?params.imagePath:'Редактор · тестовое окно',destination:params.endpoint+'/chat/completions',model:params.model};
        }
        if(method==='stop'){ff.prepared.clear();ff.reviewed.clear();return {stopping:true};}
      }
      const s=state[engine];
      if(!s)throw Error('Неизвестный движок');
      if(method==='status')return {status:s.ready?'ready':'stopped',workspace:s.workspace,version:s.ready?'fixture':''};
      if(method==='start'){
        await new Promise(resolve=>setTimeout(resolve,prefs.delayStart));
        s.ready=true;s.workspace=params.workspace;
        return {status:'ready',workspace:s.workspace,version:'fixture'};
      }
      if(method==='stop'){s.ready=false;return {status:'stopped'};}
      if(method==='providers'){
        const id={opencode:'openai',dsh:'deepseek-account',local:'local'}[engine];
        const name={opencode:'OpenAI',dsh:'DeepSeek',local:'GGUF'}[engine];
        const model={opencode:'GPT · тестовая модель',dsh:'DeepSeek V4.1 Flash',local:'Тестовая GGUF'}[engine];
        return [{id,name,connected:true,models:[{id:'sample-model',name:model,providerID:id}]},
          ...(engine==='opencode'?[{id:'github-copilot',name:'GitHub Copilot',connected:false,models:[]}]:[])];
      }
      if(method==='authMethods')return [{id:'browser',type:'oauth',label:'Вход через браузер'}];
      if(method==='authorize')return {attemptID:'fixture-attempt',url:'https://github.com/login/device',code:'ABCD-EFGH',instructions:'Введи код у провайдера'};
      if(method==='completeAuth')return {connected:true};
      if(method==='cancelAuth')return {cancelled:true};
      if(method==='usage'){
        const generated=(s.messages[params.sessionID]||[]).some(row=>row.role==='assistant');
        if(!generated)return {source:engine,scope:'session',state:'unavailable'};
        return {source:engine,scope:'session',state:'reported',inputTokens:123,outputTokens:42,...(engine==='opencode'?{costUsd:.0041}:{})};
      }
      if(method==='sessions')return s.sessions;
      if(method==='newSession'){
        if(engine==='dsh'&&params.mode==='project'&&params.workspace!==scope)throw Error('Нет доступа к папке');
        const project=engine==='dsh'&&params.mode==='project'||engine==='opencode'&&!!s.workspace&&params.mode!=='chat'&&params.noProjectTools!==true;
        const record={id:'fixture-'+engine+'-'+s.sessions.length,title:'Заметка по задаче',
          updatedAt:Date.now(),mode:project?'project':'chat',workspace:project?scope:'',workspaceGranted:project,
          permissionMode:project||engine==='opencode'&&s.workspace?'ask':'read-only'};
        s.sessions.push(record);s.messages[record.id]=[];return record;
      }
      const id=params.sessionID||params.sessionId;
      if(method==='bindWorkspace'){
        const record=s.sessions.find(x=>x.id===id);
        if(record?.workspace!==params.workspace)throw Error('Нужна прежняя папка');
        record.workspaceGranted=true;return record;
      }
      if(method==='setPermissionMode'){
        const record=s.sessions.find(x=>x.id===id);
        if(!record?.workspace)throw Error('Папка не подключена');
        if(prefs.denyModeChange){prefs.denyModeChange=false;return {cancelled:true};}
        record.permissionMode=params.mode;return {permissionMode:params.mode};
      }
      if(method==='messages')return s.messages[id]||[];
      if(method==='prompt'){
        const session=s.sessions.find(x=>x.id===id);
        const old=s.messages[id]||[], me={id:'user-'+old.length,role:'user',text:params.text,createdAt:Date.now()};
        const bot={id:'reply-'+old.length,role:'assistant',text:markdown,createdAt:Date.now()};
        s.messages[id]=[...old,me];
        s.finish=finished=>{
          s.finish=null;s.messages[id]=[...old,me,finished?bot:{...bot,text:'Ответ остановлен.',state:'stopped'}];
          emit(engine,'idle',{sessionID:id});
        };
        setTimeout(()=>emit(engine,'text',{sessionID:id,messageID:bot.id,delta:'Проверяю **формат**…'}),90);
        if(session?.mode==='project'&&session?.permissionMode!=='read-only'){
          setTimeout(()=>{
            if(!s.finish)return;
            emit(engine,'tool',{sessionID:id,toolID:'fixture-tool',action:'write_file',detail:'notes.md',status:'running'});
            emit(engine,'permission',{sessionID:id,requestID:'permission-1',action:'write_file',resource:'notes.md',detail:'Запись подготовленной заметки'});
          },140);
        }else setTimeout(()=>s.finish?.(true),360);
        return {accepted:true};
      }
      if(method==='permission'){
        if(engine==='dsh'&&params.decision==='once'&&prefs.denyDshApproval){prefs.denyDshApproval=false;return {cancelled:true};}
        s.finish?.(true);return {};
      }
      if(method==='abort'){s.finish?.(false);return {aborted:true};}
      if(method==='saveProvider')return {saved:true};
      throw Error('Не реализовано в fixture: '+[engine,method].join('.'));
    }}
  };
}
