import { listProfiles, readLegacy, createProfile, unlockProfile, VAULT_PREFIX } from './personal-vault-core.js';
import { professionCatalog, starterExamplesForTitle } from './profession-catalog.js';
import './personal-vault.css';
import {personalEstimatePrices,openEarningsEstimate} from './earnings-estimate.js';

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
  const h=document.createElement('h1');h.textContent='Сдельщик';
  const desc=document.createElement('p');desc.className='vault-intro';
  const headline=document.createElement('strong');headline.textContent='Выполнил работу — узнал заработок.';
  desc.append(headline,document.createElement('br'),document.createTextNode('Выплаты и долг. Офлайн после загрузки.'));
  const link=document.createElement('a');link.href='./team.html?open=records';link.textContent='Журнал бригады';link.setAttribute('aria-label','Перейти в журнал бригады');
  const join=document.createElement('a');join.href='./team.html?open=join';join.textContent='В бригаду';join.setAttribute('aria-label','Подключаюсь к бригаде');
  const lead=document.createElement('a');lead.href='./team.html?open=lead';lead.textContent='Руководитель';lead.setAttribute('aria-label','Руководитель бригады');
  const links=document.createElement('div');links.className='vault-company-links';links.append(join,lead,link);
  const browserNote=document.createElement('p');browserNote.className='vault-browser-note';
  browserNote.textContent='Telegram/ВК: открой Safari/Chrome до работы. До смены браузера сохрани JSON и ссылку восстановления (если есть): данные могут храниться отдельно.';
  gate.append(h,desc,browserNote,links);
  const form=document.createElement('form');gate.append(form);
  const personalTitle=document.createElement('h2');personalTitle.textContent='Работаю самостоятельно';
  const privacy=document.createElement('p');privacy.className='vault-privacy';
  privacy.textContent='Данные на устройстве — под паролем.';
  form.append(personalTitle,privacy);
  const status=document.createElement('p');status.className='vault-message';status.setAttribute('aria-live','polite');form.append(status);
  const select=document.createElement('select');select.id='vaultProfile';
  const label=document.createElement('label');label.textContent='Личный профиль';label.htmlFor=select.id;form.append(label,select);
  const newLabel=document.createElement('label');newLabel.textContent='Имя мастера (на этом устройстве)';
  const name=document.createElement('input');name.id='vaultName';name.maxLength=60;name.autocomplete='given-name';name.placeholder='Например, Влад';newLabel.append(name);form.append(newLabel);
  // Choose exactly one profession before the vault opens. The existing journal
  // uses these same catalogue labels as storage keys; never change the labels.
  const professionLabel=document.createElement('label');professionLabel.textContent='Специализация';
  const profession=document.createElement('select');profession.id='vaultProfession';
  const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Выбери специализацию';placeholder.disabled=true;placeholder.selected=true;profession.append(placeholder);
  for(const item of Object.values(professionCatalog)){const option=document.createElement('option');option.value=item.title;option.textContent=item.title;profession.append(option)}
  const other=document.createElement('option');other.value='__custom__';other.textContent='Своё направление';profession.append(other);
  professionLabel.append(profession);form.append(professionLabel);
  // Optional explicit regional example, not a universal or automatic wage.
  // Use a second submit choice rather than another mandatory screen.
  const starterBox=document.createElement('div');starterBox.id='vaultStarterBox';starterBox.className='vault-starter';
  const starterNote=document.createElement('p');starterNote.textContent='Ориентир для конкретного региона и работы; не средняя цена. Можно начать без цен.';
  const starterChoices=document.createElement('div');starterBox.append(starterNote,starterChoices);
  let chosenStarter=null;
  function starterFields(setup){
    chosenStarter=null;starterChoices.replaceChildren();
    const choices=setup?starterExamplesForTitle(profession.value):[];
    starterBox.hidden=!choices.length;
    for(const x of choices){
      const button=document.createElement('button');button.type='button';button.textContent='Начать с ориентиром: '+x.region+' · '+x.rate+' ₽/'+x.unit;
      button.setAttribute('aria-label','Начать с ориентиром: '+x.region+' · '+x.name+' · '+x.rate+' ₽/'+x.unit);
      const details=document.createElement('details');details.className='vault-starter-source';const summary=document.createElement('summary');summary.textContent=x.name;details.append(summary,document.createTextNode(x.date+' · '+x.note+' '));const link=document.createElement('a');link.href=x.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=x.source;details.append(link);
      button.addEventListener('click',()=>{chosenStarter=x.id;form.requestSubmit(submit);chosenStarter=null;});
      starterChoices.append(button,details);
    }
  }
  const customLabel=document.createElement('label');customLabel.textContent='Название направления';
  const custom=document.createElement('input');custom.id='vaultCustomProfession';custom.maxLength=100;customLabel.append(custom);form.append(customLabel);
  const passwordLabel=document.createElement('label');passwordLabel.textContent='Локальный пароль (от 12 символов)';
  const password=document.createElement('input');password.id='vaultPassword';password.type='password';password.minLength=12;password.maxLength=256;password.required=true;passwordLabel.append(password);form.append(passwordLabel);
  const repeatLabel=document.createElement('label');repeatLabel.textContent='Повторите пароль';const repeat=document.createElement('input');repeat.id='vaultRepeat';repeat.type='password';repeat.minLength=12;repeat.maxLength=256;repeatLabel.append(repeat);form.append(repeatLabel);
  const migrateLabel=document.createElement('label');migrateLabel.className='vault-consent';
  const migrate=document.createElement('input');migrate.id='vaultMigrate';migrate.type='checkbox';migrateLabel.append(migrate,document.createTextNode('Это мой прежний локальный журнал. Перенести все найденные записи и черновики в защищённый профиль.'));form.append(migrateLabel);
  const hint=document.createElement('p');hint.className='vault-password-warning';hint.id='vaultPasswordHint';
  const warning=document.createElement('strong');warning.textContent='Если забыть пароль, локальные данные восстановить невозможно.';
  hint.append(warning,document.createTextNode(' Пароль и копию JSON храни отдельно.'));
  password.setAttribute('aria-describedby',hint.id);
  repeat.setAttribute('aria-describedby',hint.id);
  form.append(hint,starterBox);
  const submit=document.createElement('button');submit.type='submit';submit.id='vaultSubmit';submit.className='primary';form.append(submit);
  const {profiles,damaged}=listProfiles(localStorage);
  for(const p of profiles){const option=document.createElement('option');option.value=p.id;option.textContent=p.label;select.append(option)}
  const add=document.createElement('option');add.value='';add.textContent='Создать новый профиль';select.append(add);
  const legacy=readLegacy(localStorage).size;
  // A first-time visitor has no profile choice to make.
  label.hidden=select.hidden=profiles.length===0;
  if(legacy)status.textContent='Найден прежний незащищённый журнал. Создайте профиль с переносом, только если он принадлежит вам.';
  if(damaged)status.textContent='Обнаружена повреждённая защищённая копия. Она не будет перезаписана.';
  function fields(){
    const create=!select.value;
    newLabel.hidden=!create;name.required=create;
    const setup=create&&!legacy;
    professionLabel.hidden=!setup;profession.required=setup;
    customLabel.hidden=!setup||profession.value!=='__custom__';custom.required=setup&&profession.value==='__custom__';
    repeatLabel.hidden=!create;repeat.required=create;
    migrateLabel.hidden=!create||!legacy;migrate.required=create&&!!legacy;
    submit.textContent=create?(legacy?'Перенести журнал':starterExamplesForTitle(profession.value).length?'Начать без цен':'Начать работу'):'Открыть личный журнал';
    starterFields(setup);
    password.autocomplete=create?'new-password':'current-password';
    repeat.autocomplete='new-password';
  }
  select.addEventListener('change',fields);profession.addEventListener('change',fields);fields();
  let activeStore=null;
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(submit.disabled)return;
    const create=!select.value,pass= password.value,selectedStarter=chosenStarter;
    const profileLabel=create?name.value.trim():profiles.find(p=>p.id===select.value)?.label;
    const selectedProfession=create&&!legacy?(profession.value==='__custom__'?custom.value.trim():profession.value):null;
    if(create&&!legacy&&!selectedProfession){status.textContent='Выбери специализацию, чтобы начать работу.';profession.focus();return}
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
      gate.remove();
      const lock=document.createElement('button');lock.type='button';lock.id='vaultLock';lock.textContent='🔒 Заблокировать личный журнал';
      const header=main.querySelector('h1');header?.after(lock);
      const signalKey=VAULT_PREFIX+':personal-session-signal';
      const marker=crypto.randomUUID();
      let estimate=null;const close=()=>{ estimate?.close();main.hidden=true;for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();activeStore?.lock();delete window.__SDEL_PERSONAL_STORE__;location.reload() };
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
      // Give the existing welcome field the authenticated profile label, not a second
      // required entry. Existing/migrated journal data still take precedence in the boot script.
      const firstName=main.querySelector('#firstName');
      if(firstName&&profileLabel)firstName.value=profileLabel;
      const script=document.createElement('script');script.textContent=boot.textContent;boot.remove();document.body.append(script);
      // The encrypted store must exist before the first journal write. Do not
      // force a new profession onto migrated or incomplete existing profiles.
      if(selectedProfession&&!main.querySelector('#welcome')?.classList.contains('hidden')&&typeof window.openJob==='function')window.openJob(selectedProfession,selectedStarter);
      const estimateButton=main.querySelector('#openPersonalEstimate');
      if(estimateButton){
        window.sdelPersonalEstimate=jobs=>{
          estimate?.close();
          const store=activeStore;
          estimate=openEarningsEstimate(personalEstimatePrices(jobs),{authorized:()=>!!store&&activeStore===store&&window.__SDEL_PERSONAL_STORE__===store&&!main.hidden,source:'Личный прайс'});
        };
        estimateButton.hidden=false;
      }
      main.hidden=false;
      dispatchEvent(new Event('sdel-personal-vault-ready'));
    }catch{password.value=repeat.value='';status.textContent='Не удалось открыть журнал. Проверьте пароль и свободное место. Сохранённые данные не изменены.'}
    finally{submit.disabled=false}
  });
}
