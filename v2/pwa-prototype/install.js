// This script is emitted only by the isolated 3.1 personal-mode prototype.
(() => {
  const scope = '/test-v31/';
  if (!location.pathname.startsWith(scope)
      || document.querySelector('meta[name="sdel-release"]')?.content !== 'test-v31'
      || !['/test-v31/', '/test-v31/index.html'].includes(location.pathname)) return;
  // Do not offer installation in the middle of authentication/recovery/invitation.
  if (location.search || location.hash) return;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const cooldownKey = 'sdelshchik-test-v31:install-later';
  let deferred = null;
  let dismissed = false;
  try { dismissed = Number(localStorage.getItem(cooldownKey)) > Date.now(); } catch {}
  const host = document.querySelector('main');
  if (!host) return;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.className = 'pwa-status';
  const panel = document.createElement('aside');
  panel.className = 'pwa-panel';
  panel.hidden = true;
  const title = document.createElement('strong');
  title.textContent = 'Сдельщик на главном экране';
  const message = document.createElement('p');
  const install = document.createElement('button');
  install.type = 'button';
  install.textContent = 'Установить';
  const later = document.createElement('button');
  later.type = 'button';
  later.textContent = 'Позже';
  panel.append(title, message, install, later);
  host.prepend(status, panel);
  let ready = false;
  let failed = false;
  function updateStatus() {
    status.textContent = navigator.onLine
      ? (ready ? 'Личный учёт на этом устройстве доступен без интернета.' : failed ? 'Автономный запуск пока недоступен. Не закрывайте приложение без связи.' : 'Готовим личный учёт к работе без интернета…')
      : 'Нет интернета. Личный журнал сохраняется только на этом устройстве. Бригадный режим требует связи.';
  }
  function offer() {
    panel.hidden = standalone() || dismissed || (!ios && !deferred);
    if (panel.hidden) return;
    message.textContent = ios
      ? 'В Safari нажмите «Поделиться» → «На экран Домой». Уже есть записи? Сначала сохраните резервную копию из истории: данные вкладки Safari могут не перенестись в установленный сайт.'
      : 'Быстро открывайте личный журнал с главного экрана. Перед установкой сохраните резервную копию, если уже есть записи.';
    install.hidden = !deferred;
  }
  addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferred = event;
    offer();
  });
  addEventListener('appinstalled', () => { deferred = null; panel.hidden = true; });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', offer);
  later.addEventListener('click', () => {
    dismissed = true;
    try { localStorage.setItem(cooldownKey, String(Date.now()+7*24*60*60*1000)); } catch {}
    offer();
  });
  install.addEventListener('click', async () => {
    const prompt = deferred;
    if (!prompt) return;
    deferred = null;
    install.disabled = true;
    try { await prompt.prompt(); await prompt.userChoice; } catch {}
    finally { install.disabled = false; dismissed = true; offer(); }
  });
  addEventListener('online', updateStatus);
  addEventListener('offline', updateStatus);
  updateStatus();
  offer();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', {scope:'./'}).then(async () => {
      await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Offline preparation timed out')),30000))]);
      ready = true;
      updateStatus();
    }).catch(() => {
      failed = true;
      updateStatus();
    });
  } else {
    status.textContent = 'Этот браузер не поддерживает автономный запуск.';
  }
})();
