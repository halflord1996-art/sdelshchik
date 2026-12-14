import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('each personal entry screen has one correctly labelled shared journal link', async () => {
  const page = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /Журнал предыдущего теста/);
  const screens = [page.split('id="welcome"')[1].split('id="home"')[0],
                   page.split('id="home"')[1].split('id="day"')[0]];
  for (const screen of screens) {
    for (const route of ['records', 'join', 'lead']) {
      assert.equal(screen.split(`href="./team.html?open=${route}"`).length - 1, 1, route);
    }
    assert.match(screen, /open=records">Журнал бригады<\/a>/);
  }
  assert.match(screens[1], /Добавить работы<\/button>\s*<p><small>Личные записи остаются в этом браузере/);
});

test('legacy journal is labelled and keeps history, JSON export and the 2.0 link', async () => {
  const page = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(page, /Старая версия · записи только в этом браузере/);
  assert.match(page, /href="\/preview\/">Открыть Сдельщик 2\.0/);
  assert.match(page, /Экспорт данных JSON/);
  assert.match(page, /tab\('history'\)/);
  assert.doesNotMatch(page, /SpeechRecognition|Диктовать/);
});
