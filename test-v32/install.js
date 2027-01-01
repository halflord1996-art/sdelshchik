// Installed only on the isolated 3.1 test path. Never process authentication URLs.
(() => {
  const profile=document.querySelector('meta[name="sdel-release"]')?.content;
  const scope=profile==='test-v32'?'/test-v32/':profile==='production-v31'?'/preview/':'/test-v31/';
  if (!['test-v31','test-v32','production-v31'].includes(profile)
      || ![scope, scope+'index.html', scope+'team.html'].includes(location.pathname)) return;
  const authRoute = !!(location.search || location.hash);
  const routineTeam = !location.hash && location.pathname === scope+'team.html'
    && ['?open=records','?open=lead','?open=join'].includes(location.search);
  const safeManualRoute = !location.hash && [...new URLSearchParams(location.search).keys()].every(key=>key==='open');
  const personal = !location.pathname.endsWith('team.html');
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const cooldownKey = 'sdelshchik-'+profile+':install-later';
  const interval = 7*24*60*60*1000;
  let deferred = null, dismissed = false, force = false;
  // A new browser starts without a controlling worker; its first activation is
  // preparation, not an update. Only a page that has already been controlled
  // may offer reload when another tab activates a newer controller.
  let hadController=!!navigator.serviceWorker?.controller;
  try { dismissed = Number(localStorage.getItem(cooldownKey)) > Date.now(); } catch {}
  const main = document.querySelector('main');
  if (!main) return;
  const host=personal?document.createElement('div'):main;
  if(personal){host.className='pwa-shell';main.before(host);}
  const status = document.createElement('p'); status.setAttribute('role','status'); status.className='pwa-status';
  const panel = document.createElement('aside'); panel.className='pwa-panel'; panel.hidden=true;
  const title=document.createElement('strong');title.textContent='Сдельщик на главном экране';
  const message=document.createElement('p');
  const install=document.createElement('button');install.type='button';install.textContent='Установить';
  const later=document.createElement('button');later.type='button';later.textContent='Позже';
  panel.append(title,message,install,later);
  const update=document.createElement('button');update.type='button';update.className='pwa-update';update.hidden=true;update.textContent='Доступно обновление · обновить';
  if(!authRoute) host.prepend(status,panel,update);
  else if(routineTeam) host.prepend(status,update);
  let ready=false,failed=false,slow=false,refreshing=false,changedElsewhere=false;
  function updateStatus(){
    status.textContent = navigator.onLine
      ? (ready ? (personal?'Личный учёт на этом устройстве доступен без интернета.':'Оболочка доступна без интернета. Для проверки доступа к бригаде нужна связь.') : failed?'Автономный запуск пока недоступен. Подготовка повторится при восстановлении связи.':slow?'Подготовка к автономному запуску занимает больше времени. Не закрывайте приложение без связи.':'Готовим приложение к работе без интернета…')
      : personal?'Нет интернета. Личный журнал сохраняется только на этом устройстве.':'Нет интернета. Серверные данные не обновляются.';
  }
  function offer(){
    panel.hidden=standalone() || (authRoute&&!force) || (!force&&(dismissed||(!ios&&!deferred)||!personal));
    if(panel.hidden)return;
    message.textContent=ios?'В Safari нажмите «Поделиться» → «На экран Домой». Уже есть записи? Сначала сохраните резервную копию в настройках: данные вкладки Safari могут не перенестись в установленный сайт.' : deferred?'Быстро открывайте «Сдельщик» с главного экрана. Перед установкой сохраните резервную копию.':'Откройте меню браузера и выберите «Установить приложение» или «Добавить на главный экран», если пункт доступен. Перед установкой сохраните резервную копию.';
    install.hidden=!deferred;
  }
  function snooze(){dismissed=true; force=false;try{localStorage.setItem(cooldownKey,String(Date.now()+interval))}catch{}offer()}
  addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferred=event;offer()});
  addEventListener('appinstalled',()=>{deferred=null;snooze()});
  matchMedia('(display-mode: standalone)').addEventListener?.('change',offer);
  addEventListener('sdel-install-request',()=>{
    if(standalone())return;
    // Deliberately do not interrupt authentication links, even a manual request.
    if(!safeManualRoute){alert('Откройте главную страницу приложения и выберите установку в настройках.');return}
    if(!panel.isConnected)host.prepend(panel);
    force=true;offer();panel.scrollIntoView({block:'nearest'});
  });
  later.addEventListener('click',snooze);
  install.addEventListener('click',async()=>{
    const prompt=deferred;if(!prompt)return;deferred=null;install.disabled=true;
    try{await prompt.prompt();await prompt.userChoice}catch{}finally{install.disabled=false;snooze()}
  });
  addEventListener('online',updateStatus);addEventListener('offline',updateStatus);updateStatus();offer();
  if('serviceWorker'in navigator){
    let registration=null,registering=false,observed=false;
    const observeReady=()=>{
      if(observed)return;
      observed=true;
      // A 30-second warning is not a terminal failure. Watch readiness even
      // after the warning; an eventually activated worker must update the UI.
      setTimeout(()=>{if(!ready&&!failed){slow=true;updateStatus()}},30000);
      navigator.serviceWorker.ready.then(()=>{ready=true;failed=false;slow=false;updateStatus();showUpdate()}).catch(()=>{failed=true;updateStatus()});
    };
    const showUpdate=()=>{if(registration)update.hidden=(!registration.waiting&&!changedElsewhere)||(authRoute&&!routineTeam)||!navigator.serviceWorker.controller;};
    const watchInstalling=()=>{
      const worker=registration?.installing;
      if(!worker)return;
      worker.addEventListener('statechange',()=>{
        if(worker.state==='redundant'&&!registration.active&&!registration.waiting){failed=true;updateStatus()}
        showUpdate();
      });
    };
    const register=async()=>{
      if(registering)return;
      registering=true;failed=false;slow=false;updateStatus();observeReady();
      try{
      const next=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
      if(registration!==next){
      registration=next;
      registration.addEventListener('updatefound',watchInstalling);
      watchInstalling();showUpdate();
      }
      }catch{failed=true;updateStatus()}finally{registering=false}
    };
    // Listen once, before first registration, so even a fast activation or
    // an initially offline registration cannot lose its readiness signal.

      update.addEventListener('click',()=>{
        if(!registration||!navigator.onLine||(!changedElsewhere&&!registration.waiting))return;
        if(!confirm('Перед обновлением завершите или сохраните черновик. Обновить приложение сейчас?'))return;
        // Another tab may have activated an earlier release while a newer
        // worker is now waiting. Activate the actual waiting release first.
        const waiting=registration.waiting;
        if(waiting){
          refreshing=true;update.disabled=true;
          try{waiting.postMessage({type:'SDEL_ACTIVATE_UPDATE'});}
          catch{refreshing=false;update.disabled=false;showUpdate();}
        }else location.reload();
      });
      navigator.serviceWorker.addEventListener('controllerchange',()=>{if(refreshing){refreshing=false;location.reload()}else if(hadController&&ready){changedElsewhere=true;update.textContent='Доступно обновление · обновить';showUpdate()}if(navigator.serviceWorker.controller)hadController=true;});
      addEventListener('online',()=>{
        if(!registration||!registration.active&&!registration.installing&&!registration.waiting)void register();
        else registration.update().catch(()=>{});
      });
      // Initial registration will fail closed offline; retry when online.
      if(navigator.onLine)void register();
      else observeReady();
  }else{status.textContent='Этот браузер не поддерживает автономный запуск.'}
})();
