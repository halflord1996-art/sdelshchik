/** Unified settings for the isolated v3.1 release. No account data is read from storage here. */
import './settings.css';

const $ = id => document.getElementById(id);
const element = (tag, text, attrs = {}) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
};
const button = (text, run, attrs = {}) => {
  const node = element('button', text, { type: 'button', ...attrs });
  node.addEventListener('click', run);
  return node;
};
const link = (text, href) => element('a', text, { href, class: 'sdel-settings-link' });
function group(name, ...children) {
  const result = element('div', '', { class: 'sdel-settings-group' });
  result.append(element('h3', name), ...children);
  return result;
}
function makeGear(run) {
  return button('⚙', run, { class: 'sdel-settings-gear', id: 'sdel-settings-open',
    'aria-label': 'Настройки', title: 'Настройки' });
}
function placeGear(heading, gear) {
  if (!heading) return;
  // Normal layout reserves the gear's actual width: no absolute-positioned
  // overlay or magic padding, even with wrapped headings and larger text.
  const row = element('div', '', {class: 'sdel-settings-heading'});
  heading.before(row);
  row.append(heading, gear);
}
function makeDialog() {
  const dialog = element('dialog', '', { class: 'sdel-settings-dialog', id: 'sdel-settings-dialog', 'aria-labelledby': 'sdel-settings-title' });
  const bar = element('div', '', { class: 'sdel-settings-bar' });
  bar.append(element('h2', 'Настройки', { id: 'sdel-settings-title' }),
     button('Закрыть', () => dialog.close()));
  dialog.append(bar);
  document.body.append(dialog);
  return dialog;
}
function themeGroup() {
  const area = group('Оформление');
  const existing = document.querySelector('.sdel-appearance');
  if (existing) {
    existing.querySelector('label').textContent = 'Цветовая тема';
    area.append(existing);
  }
  return area;
}
function installGroup(onBeforeInstall) {
  const prompt = button('Установить на главный экран', () => {
    onBeforeInstall?.();
    window.dispatchEvent(new CustomEvent('sdel-install-request'));
  }, { 'data-sdel-install-action': '', class: 'sdel-settings-action' });
  const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const sync = () => {
    prompt.disabled = installed();
    prompt.textContent = installed() ? 'Приложение уже установлено' : 'Установить на главный экран';
  };
  sync();
  matchMedia('(display-mode: standalone)').addEventListener?.('change', sync);
  window.addEventListener('appinstalled', sync);
  return group('Установка приложения', prompt, element('p', 'Перед установкой или переходом из Telegram/ВКонтакте в Safari/Chrome сохрани копию личного журнала JSON и ссылку восстановления мастера, если она есть. Данные встроенного браузера, обычного браузера и установленного приложения могут храниться отдельно: не удаляй старые данные до проверки новой копии.'));
}
function infoGroup(path) {
  // Rendering text as textContent prevents accidental interpretation of user data.
  const instructions = element('details');
  instructions.append(element('summary', 'Как пользоваться приложением'),
    element('p', 'Личный режим: выбери направление, объект, работу и расценку. Выплаты снижают остаток к получению, а не сумму заработка.'),
    element('p', 'В компании: открой персональное приглашение руководителя. Заработок считается по согласованному общему прайсу. Не передавай ссылку восстановления другим людям.'),
    element('p', 'Без интернета: сохраняй черновики на этом устройстве. Серверное начисление подтверждается отдельно при наличии связи.'));
  const model = element('div', '', { class: 'sdel-settings-version' });
  model.append(element('strong', 'Сдельщик '+(document.querySelector('meta[name="sdel-build-version"]')?.content==='3.2'?'3.2':'3.1')+' · тестовая версия'),
    element('p', 'Язык: русский (другие языки будут добавлены позднее).', { 'data-settings-language': 'ru' }));
  return group('Помощь и версия', instructions,
     link('Помочь улучшить приложение', './feedback.html' + (path === 'team' ? '?from=crew' : '')), model);
}
function profileForm({readName,saveName}) {
  const form = element('form', '', { class: 'sdel-settings-name' });
  const label = element('label', 'Имя');
  const input = element('input', '', { type: 'text', maxlength: '80', required: '', autocomplete: 'given-name' });
  const status = element('p', '', { role: 'status', 'aria-live': 'polite' });
  label.append(input);
  const submit = element('button', 'Сохранить имя', { type: 'submit' });
  form.append(label, submit, status);
  form.onsubmit = event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    try { status.textContent = saveName(name) || 'Имя сохранено.'; }
    catch { status.textContent = 'Имя не сохранено. Ранее сохранённые данные не изменены.'; }
  };
  const sync = () => { input.value = readName() ?? ''; status.textContent = ''; };
  const clear = () => { input.value = ''; status.textContent = ''; };
  return { form, sync, clear };
}
function personal(main) {
  const bridge = window.sdelPersonalSettings;
  if (!bridge) return;
  const dialog = makeDialog();
  const profile = profileForm(bridge);
  const close = () => dialog.open && dialog.close();
  const open = () => { profile.sync(); dialog.showModal(); };
  main.classList.add('sdel-settings-personal');
  placeGear(main.querySelector(':scope > h1'), makeGear(open));
  const subtitle = main.querySelector(':scope > small');
  const lock = $('vaultLock');
  if (subtitle && lock) subtitle.after(lock);
  const companies = group('Компании и бригады',
     link('Открыть корпоративный журнал', './team.html?open=records'),
     link('Подключиться по приглашению', './team.html?open=join'),
     link('Вход руководителя / управление компаниями', './team.html?open=lead'));
  const security = group('Безопасность и восстановление доступа',
    element('p', 'Личный журнал хранится только на этом устройстве. Чтобы перенести его, используй резервную копию.'),
    link('Восстановить доступ мастера', './team.html?open=join&access=recover'),
    link('Восстановить пароль руководителя через форму входа', './team.html?open=lead'));
  // Move, rather than duplicate, the existing controls with their validation and handlers.
  const backup = document.querySelector('#history > section:last-child');
  const exports = group('Экспорт и резервные копии',
    element('p', 'JSON содержит личные рабочие записи, платежи и расценки. Храни файл в безопасном месте.'));
  if (backup?.querySelector('[onclick="backup()"]')) {
    exports.append(...backup.childNodes);
    const jump = button('Экспорт и резервные копии → Настройки', () => { open(); exports.scrollIntoView({block:'nearest'}); });
    backup.replaceChildren(jump);
  }
  dialog.append(group('Личный профиль', profile.form,
    element('p', 'Имя используется в личном журнале; не изменяет аккаунт компании.')),
    themeGroup(), companies, security, exports, installGroup(close), infoGroup('personal'));
  // Existing feedback shortcut is now in settings for this release only.
  for (const anchor of main.querySelectorAll('a[href="./feedback.html"]')) anchor.remove();
}
function team(main) {
  const dialog = makeDialog();
  const profile = $('profile-panel'), local = $('local-profile');
  if (!profile || !local) return;
  const close = () => dialog.open && dialog.close();
  const bundle = element('div', '', { class: 'sdel-settings-bundle' });
  bundle.append(themeGroup(), installGroup(close), infoGroup('team'));
  const gear = makeGear(() => { if (!dialog.open) dialog.showModal(); });
  const header = main.querySelector(':scope > header');
  header?.classList.add('sdel-settings-team');
  placeGear(header?.querySelector('h1'), gear);
  const goProfile = $('go-profile');
  if (goProfile) {
    goProfile.textContent = '⚙ Настройки';
    goProfile.setAttribute('aria-label', 'Настройки');
  }
  profile.querySelector('h2').textContent = 'Настройки';
  local.querySelector('h2').textContent = 'Настройки';
  const userForm = profileForm({
    readName: () => $('local-identity')?.textContent,
    saveName: name => {
      const result = {name, ok:false};
      window.dispatchEvent(new CustomEvent('sdel-settings-guest-name', {detail:result}));
      if (!result.ok) throw Error();
    },
  });
  local.querySelector('#local-identity')?.after(userForm.form);
  profile.querySelector('#identity')?.before(element('h3', 'Профиль пользователя'));
  local.querySelector('#local-identity')?.before(element('h3', 'Личный профиль'));
  // Do not change the app's role checks or clone profile, recovery or export controls.
  const accounts = group('Компании и бригады',
    button('Мои компании', () => $('go-crew')?.click(), { id: 'sdel-settings-my-companies' }));
  $('return-dashboard').before(accounts);
  const security = group('Безопасность и восстановление доступа',
    element('p', 'Руководитель восстанавливает пароль через почту. Для мастера без почты предусмотрена личная ссылка восстановления; её нужно хранить отдельно.'));
  const exportControl = button('Экспорт корпоративных работ JSON', () => {
    window.dispatchEvent(new CustomEvent('sdel-settings-company-export'));
  }, { id: 'sdel-settings-company-export' });
  const data = group('Экспорт данных', exportControl,
    link('Личный журнал и резервные копии', './'));
  profile.append(accounts, security, data);
  // Group the actual role-specific controls in the new settings screen.
  for (const id of ['return-dashboard','manage-companies']) {
    const node = $(id); if (node) accounts.append(node);
  }
  for (const id of ['profile-recovery','signout']) {
    const node = $(id); if (node) security.append(node);
  }
  const exportLocal = $('device-local-export');
  if (exportLocal) data.append(exportLocal);
  // Keep the familiar recovery and company management actions on the existing panels.
  const guestSecurity = group('Компании и восстановление доступа',
    link('Открыть бригаду', './team.html?open=records'),
    link('Восстановить доступ мастера', './team.html?open=join&access=recover'));
  local.append(guestSecurity);
  const synchronize = () => {
    const profileVisible = !$('workspace')?.hidden && !profile.hidden;
    const localVisible = !$('workspace')?.hidden && !local.hidden;
    const inSettings = profileVisible || localVisible;
    const workspace = !$('workspace')?.hidden;
    gear.hidden = inSettings || workspace && (!goProfile?.hidden || !$('dashboard-panel')?.hidden) || !$('recovery')?.hidden;
    if (!localVisible) userForm.clear();
    if (profileVisible) {
      // Only a valid current membership allows a company export or opening the journal.
      exportControl.hidden = $('return-dashboard')?.hidden !== false;
      const myCompanies = $('sdel-settings-my-companies');
      myCompanies.hidden = $('manage-companies')?.hidden === false;
      // The app creates the anonymous recovery action after initialization.
      const recovery = $('profile-recovery');
      if (recovery && recovery.parentElement !== security) security.append(recovery);
      const former = profile.querySelector(':scope > a[href="./former.html"]');
      if (former) { former.classList.add('sdel-settings-link'); accounts.append(former); }
    }
    const destination = profileVisible ? profile : localVisible ? local : dialog;
    if (bundle.parentElement !== destination) {
      destination.append(bundle);
      if (localVisible) userForm.sync();
    }
    // Existing app inserts feedback links; the single help group now owns the action.
    for (const parent of [profile,local]) {
      for (const a of parent.querySelectorAll(':scope > a[href^="./feedback.html"]')) a.remove();
    }
    for (const a of local.querySelectorAll(':scope > a[href="./team.html?open=join&access=recover"]')) a.remove();
  };
  const observer = new MutationObserver(synchronize);
  for (const target of [$('workspace'), profile, local, goProfile,$('dashboard-panel'),$('recovery'),$('return-dashboard'),$('manage-companies')]) {
    if(target)observer.observe(target, {attributes:true,attributeFilter:['hidden']});
  }
  observer.observe(profile,{childList:true});
  synchronize();
}
function init() {
  if (!['test-v31','test-v32','production-v31'].includes(document.querySelector('meta[name="sdel-release"]')?.content)) return;
  const main = document.querySelector('main');
  if (!main) return;
  if ($('welcome')) { if(window.sdelPersonalSettings) personal(main); else addEventListener('sdel-personal-vault-ready',()=>personal(main),{once:true}); }
  else if ($('workspace')) team(main);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
else init();
