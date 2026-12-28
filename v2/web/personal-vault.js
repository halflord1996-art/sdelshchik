import { listProfiles, readLegacy, createProfile, unlockProfile, VAULT_PREFIX } from './personal-vault-core.js';
import './personal-vault.css';

const boot=document.getElementById('sdel-personal-vault-boot');
const main=document.querySelector('main');
if(boot&&main){
  start().catch(()=> {
    main.hidden=true;
    document.getElementById('sdel-personal-gate')?.replaceChildren(document.createTextNode('Не удалось безопасно открыть локальное хранилище. Старые данные не изменены.'));
  });
}
async function start(){
  const gate=document.createElement('section');gate.id='sdel-personal-gate';
  gate.setAttribute('aria-label','Личные данные');
  document.body.prepend(gate);
  main.hidden=true;
  const h=document.createElement('h1');h.textContent='Личный Сдельщик';
  const desc=document.createElement('p');desc.textContent='Журнал хранится только на этом устройстве. Локальный пароль защищает записи и черновики от доступа через другой профиль на том же устройстве. Пароль не нужен для входа в компанию.';
  const link=document.createElement('a');link.href='./team.html?open=records';link.textContent='Перейти в журнал бригады';
  const join=document.createElement('a');join.href='./team.html?open=join';join.textContent='Подключиться к компании';
  const lead=document.createElement('a');lead.href='./team.html?open=lead';lead.textContent='Войти руководителем';
  const links=document.createElement('div');links.className='vault-company-links';links.append(link,join,lead);
  gate.append(h,desc,links);
  const form=document.createElement('form');gate.append(form);
  const status=document.createElement('p');status.setAttribute('aria-live','polite');form.append(status);
  const select=document.createElement('select');select.id='vaultProfile';
  const label=document.createElement('label');label.textContent='Личный профиль';label.htmlFor=select.id;form.append(label,select);
  const newLabel=document.createElement('label');newLabel.textContent='Название профиля (видно на этом устройстве)';
  const name=document.createElement('input');name.id='vaultName';name.maxLength=60;newLabel.append(name);form.append(newLabel);
  const passwordLabel=document.createElement('label');passwordLabel.textContent='Локальный пароль (от 12 символов)';
  const password=document.createElement('input');password.id='vaultPassword';password.type='password';password.minLength=12;password.maxLength=256;password.required=true;passwordLabel.append(password);form.append(passwordLabel);
  const repeatLabel=document.createElement('label');repeatLabel.textContent='Повторите пароль';const repeat=document.createElement('input');repeat.id='vaultRepeat';repeat.type='password';repeat.minLength=12;repeat.maxLength=256;repeatLabel.append(repeat);form.append(repeatLabel);
  const migrateLabel=document.createElement('label');migrateLabel.className='vault-consent';
  const migrate=document.createElement('input');migrate.id='vaultMigrate';migrate.type='checkbox';migrateLabel.append(migrate,document.createTextNode('Это мой прежний локальный журнал. Перенести все найденные записи и черновики в защищённый профиль.'));form.append(migrateLabel);
  const submit=document.createElement('button');submit.type='submit';submit.id='vaultSubmit';form.append(submit);
  const hint=document.createElement('p');hint.textContent='Запишите пароль. Если его забыть, локальные данные восстановить невозможно; после входа делайте обычный экспорт JSON и храните файл отдельно.';gate.append(hint);
  const {profiles,damaged}=listProfiles(localStorage);
  for(const p of profiles){const option=document.createElement('option');option.value=p.id;option.textContent=p.label;select.append(option)}
  const add=document.createElement('option');add.value='';add.textContent='Создать новый профиль';select.append(add);
  const legacy=readLegacy(localStorage).size;
  if(legacy)status.textContent='Найден прежний незащищённый журнал. Создайте профиль с переносом, только если он принадлежит вам.';
  if(damaged)status.textContent='Обнаружена повреждённая защищённая копия. Она не будет перезаписана.';
  function fields(){
    const create=!select.value;
    newLabel.hidden=!create;name.required=create;
    repeatLabel.hidden=!create;repeat.required=create;
    migrateLabel.hidden=!create||!legacy;migrate.required=create&&!!legacy;
    submit.textContent=create?'Создать локальный профиль':'Открыть личный журнал';
    password.autocomplete=create?'new-password':'current-password';
    repeat.autocomplete='new-password';
  }
  select.addEventListener('change',fields);fields();
  let activeStore=null;
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(submit.disabled)return;
    const create=!select.value,pass= password.value;
    if(create&&pass!==repeat.value){status.textContent='Пароли не совпадают.';return}
    if(create&&legacy&&!migrate.checked){status.textContent='Подтвердите перенос только если прежний журнал принадлежит вам.';return}
    submit.disabled=true;status.textContent='Открываем защищённый журнал…';
    try{
      const result=create?await createProfile(localStorage,name.value,pass,{migrate:migrate.checked}):{store:await unlockProfile(localStorage,select.value,pass)};
      activeStore=result.store;
      if(!create&&readLegacy(localStorage).size){activeStore.lock();activeStore=null;status.textContent='Обнаружен прежний незашифрованный журнал. Закройте старые вкладки. Создайте отдельный профиль с переносом, чтобы сохранить эти данные; существующие защищённые профили не изменятся.';return;}
      if(result.cleanupNeeded){
        // Do not open personal records while legacy plaintext data remain.
        activeStore.lock();activeStore=null;
        status.textContent='Зашифрованная копия сохранена, но прежнее хранилище изменилось или не очищено. Закройте другие вкладки и обновите страницу. Старые записи не потеряны.';
        return;
      }
      // A reopened existing profile never migrates or deletes old plaintext.
      window.__SDEL_PERSONAL_STORE__=activeStore;
      password.value=repeat.value='';
      gate.remove();main.hidden=false;
      const lock=document.createElement('button');lock.type='button';lock.id='vaultLock';lock.textContent='🔒 Заблокировать личный журнал';
      const header=main.querySelector('h1');header?.after(lock);
      const signalKey=VAULT_PREFIX+':personal-session-signal';
      const marker=crypto.randomUUID();
      const close=()=>{ main.hidden=true;for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();activeStore?.lock();delete window.__SDEL_PERSONAL_STORE__;location.reload() };
      try{localStorage.setItem(signalKey,marker)}catch{/* Ciphertext protects locked profiles; full storage may prevent the extra tab signal. */}
      addEventListener('storage',e=>{if(e.key===signalKey&&e.newValue!==marker)close()});
      // A new unlock in another tab also locks this one when it becomes visible.
      const detectOtherTab=()=>{try{const current=localStorage.getItem(signalKey);if(current&&current!==marker)close()}catch{}};
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)detectOtherTab()});
      lock.addEventListener('click',close);
      // A back/forward cache may keep page memory alive. Hide before entry and
      // force a new unlock if the browser restores the frozen page.
      addEventListener('pagehide',()=>{main.hidden=true;activeStore?.lock();delete window.__SDEL_PERSONAL_STORE__});
      addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
      let timer;function touch(){clearTimeout(timer);timer=setTimeout(close,10*60*1000)}
      for(const name of ['pointerdown','keydown','input'])addEventListener(name,touch,{passive:true});
      touch();
      const script=document.createElement('script');script.textContent=boot.textContent;boot.remove();document.body.append(script);
      dispatchEvent(new Event('sdel-personal-vault-ready'));
    }catch{password.value=repeat.value='';status.textContent='Не удалось открыть журнал. Проверьте пароль и свободное место. Сохранённые данные не изменены.'}
    finally{submit.disabled=false}
  });
}
