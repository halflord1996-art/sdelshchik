/** The appearance preference belongs to a release/device, never an identity. */
export const THEMES = Object.freeze([
  ['green', 'Зелёная'],
  ['light', 'Светлая'],
  ['dark', 'Тёмная'],
  ['emerald', 'Тёмный градиент'],
]);
const names = new Set(THEMES.map(([id]) => id));

export function appearanceKey(release, pathname = '') {
  if (release === 'test-v32' || /^\/test-v32(?:\/|$)/.test(pathname)) return 'sdelshchik-test-v32-theme';
  if (release === 'test-v31' || /^\/test-v31(?:\/|$)/.test(pathname)) return 'sdelshchik-test-v31-theme';
  if (['production-v3','production-v31'].includes(release)) return 'sdelshchik-production-v3-theme';
  if (release === 'test-v3' || /^\/test-v3(?:\/|$)/.test(pathname)) return 'sdelshchik-test-v3-theme';
  return null; // deliberately not enabled or read on the existing V2 pages
}

export function validTheme(value) {
  return names.has(value) ? value : 'green';
}

function initializeAppearance() {
  const marker = document.querySelector('meta[name="sdel-release"]')?.content;
  const key = appearanceKey(marker, location.pathname);
  const main = document.querySelector('main');
  if (!key || !main || document.getElementById('sdel-appearance-theme')) return;
  const root = document.documentElement;
  root.dataset.sdelPage = main.querySelector(':scope > #welcome') ? 'personal' : 'team';
  const wrapper = document.createElement('div');
  wrapper.className = 'sdel-appearance';
  const label = document.createElement('label');
  label.htmlFor = 'sdel-appearance-theme';
  label.textContent = 'Оформление';
  const select = document.createElement('select');
  select.id = label.htmlFor;
  for (const [id, name] of THEMES) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = name;
    select.append(option);
  }
  wrapper.append(label, select);
  const anchor = main.querySelector(':scope > header, :scope > small, :scope > h1');
  // On the personal page the small subtitle follows h1; insert after it.
  const subtitle = main.querySelector(':scope > small');
  const placement = subtitle || anchor;
  if (placement) placement.after(wrapper);
  else main.prepend(wrapper);

  const themeColors = {green: '#214332', light: '#f0f3f5', dark: '#151b22', emerald: '#102c24'};
  const apply = value => {
    const theme = validTheme(value);
    root.dataset.sdelTheme = theme;
    select.value = theme;
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.append(meta);
    }
    meta.content = themeColors[theme];
  };
  let saved;
  try { saved = localStorage.getItem(key); } catch { /* temporary preference still works */ }
  apply(saved);
  select.addEventListener('change', () => {
    const theme = validTheme(select.value);
    apply(theme);
    try { localStorage.setItem(key, theme); } catch { /* no account or work data affected */ }
  });
  // Update another page/open tab without touching its draft or app state.
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(event.key === key ? event.newValue : null);
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializeAppearance, {once: true});
  else initializeAppearance();
}
