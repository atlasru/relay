export function installFixture() {

  const listeners=new Map(), state={ opencode:{ready:false,sessions:[],messages:{}},dsh:{ready:false,sessions:[],messages:{}},local:{ready:false,sessions:[],messages:{}} };
  const emit=(engine,type,data)=>listeners.get('relay-event')?.({payload:{engine,type,data}});
  const animationStarts=[];
  document.addEventListener('animationstart',ev=>animationStarts.push(ev.animationName),true);
  window.__fixture={calls:[],emit,state,animationStarts};
  window.__TAURI__={
    event:{async listen(k,f){listeners.set(k,f);return ()=>listeners.delete(k);}},
    core:{async invoke(command,args){
      window.__fixture.calls.push([command,args]);
      if(command==='pick_path')return {workspace:'C:\\fixtures\\relay-project',runtime:'C:\\fixtures\\Freefall',executable:'C:\\fixtures\\llama-server.exe',gguf:'C:\\fixtures\\sample.gguf'}[args.kind] ?? null;
      if(command==='open_authorization'||command==='open_freefall_release'||command==='ui_ready')return null;
      if(command==='confirm_freefall')return {status:'done',detail:'изоляционный тест интерфейса',output:'готовый образец, без модели'};
      if(command!=='engine_call')throw Error('unknown command '+command);
      const {engine,method,params}=args;
      if(engine==='freefall'){
        if(method==='status'||method==='setRuntime')return {ready:true,busy:false,runtimeLabel:'Freefall 0.3.0'};
        if(method==='targets')return {targets:[{app:'fixture.exe',label:'Пример приложения'}]};
        if(method==='prepare')return {consentId:'consent-fixture'};
        if(method==='stop')return {stopping:true};
      }
      const s=state[engine];
      if(!s)throw Error('unknown engine');
      if(method==='status')return {status:s.ready?'ready':'stopped',workspace:s.workspace,version:s.ready?'fixture':''};
      if(method==='start'){
        s.ready=true;
        s.workspace=params.workspace;
        return {status:'ready',workspace:s.workspace,version:'fixture'};
      }
      if(method==='stop'){s.ready=false;return {status:'stopped'};}
      if(method==='providers'){
        const id={opencode:'openai',dsh:'deepseek-account',local:'local'}[engine];
        return [{id,name:{opencode:'OpenAI',dsh:'DeepSeek',local:'Local GGUF'}[engine],connected:true,models:[{id:'sample-model',name:'Model fixture',providerID:id}]},
          ...(engine==='opencode'?[{id:'github-copilot',name:'GitHub Copilot',connected:false,models:[]}]:[])];
      }
      if(method==='authMethods')return [{id:'browser',type:'oauth',label:'вход через браузер'}];
      if(method==='authorize') return {attemptID:'fixture-attempt',url:'https://github.com/login/device',code:'ABCD-EFGH',instructions:'введи код у провайдера'};
      if(method==='completeAuth')return {connected:true};
      if(method==='cancelAuth')return {cancelled:true};
      if(method==='usage'){
        const generated=(s.messages[params.sessionID]||[]).some(row=>row.role==='assistant');
        return generated?{source:'opencode',scope:'session',state:'reported',inputTokens:123,outputTokens:42,costUsd:.0041}:{source:'opencode',scope:'session',state:'unavailable'};
      }
      if(method==='sessions')return s.sessions;
      if(method==='newSession'){
        const x={id:'fixture-'+engine,title:'тестовая сессия',updatedAt:1700000000000};
        s.sessions.push(x);s.messages[x.id]=[];return x;
      }
      const id=params.sessionID||params.sessionId;
      if(method==='messages')return s.messages[id]||[];
      if(method==='prompt'){
        const me={id:'user-1',role:'user',text:params.text};
        const bot={id:'reply-1',role:'assistant',text:'необработанный HTML <script>throw 1</script>\n\x60\x60\x60js\nconst output = "привет";\n\x60\x60\x60\n'+'многословный ответ '.repeat(400)};
        s.messages[id]=[me];
        setTimeout(()=>emit(engine,'text',{sessionID:id,messageID:'reply-1',delta:'начинаю проверку…'}),35);
        if(engine==='opencode'){
          setTimeout(()=>emit(engine,'permission',{sessionID:id,requestID:'permission-1',action:'read',resource:'тестовый файл'}),85);
          s.finish=()=>{s.messages[id]=[me,bot];emit(engine,'idle',{sessionID:id});};
          return {accepted:true};
        }
        await new Promise(r=>setTimeout(r,45));
        s.messages[id]=[me,bot];return {message:bot};
      }
      if(method==='permission'){s.finish?.();return {};}
      if(method==='abort'){s.finish?.();return {aborted:true};}
      if(method==='saveProvider')return {saved:true};
      throw Error('unhandled '+[engine,method].join('.'));
    }}
  };
}

