import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';

const buildDir = process.env.SDEL_ANALYTICS_BUILD_DIR;
const site = 'https://sdelshchik.ru';
const beaconURL = 'https://static.cloudflareinsights.com/beacon.min.js';
const cases = {
  'index.html': {
    yes: ['/preview/', '/preview/index.html?utm_source=chatgpt.com'],
    no: ['/preview/?code=fake', '/preview/?error_description=fake',
      '/preview/#access_token=fake', '/test-v2/', 'http://sdelshchik.ru/preview/',
      'https://test.invalid/preview/']
  },
  'team.html': {
    yes: ['/preview/team.html', '/preview/team.html?open=lead',
      '/preview/team.html?open=join&utm_source=chatgpt.com', '/preview/team.html?open=records'],
    no: ['/preview/team.html?open=lead&code=fake', '/preview/team.html?object=fake',
      '/preview/team.html?open=join&invite=fake', '/preview/team.html#refresh_token=fake',
      '/preview/team.html?open=lead&open=join', '/preview/team.html?open=recovery',
      'https://test.invalid/preview/team.html?open=join']
  }
};

for (const [file, {yes, no}] of Object.entries(cases)) {
  test(`one guarded analytics loader in ${file} (${buildDir ? 'artifact' : 'template'})`, async () => {
    const path = buildDir ? resolve(buildDir, file) : new URL('../web/' + file, import.meta.url);
    const html = await readFile(path, 'utf8');
    assert.equal(html.split(beaconURL).length - 1, 1, file);
    const loader = html.match(/<!-- Cloudflare Web Analytics -->\s*<script>\s*([\s\S]*?)<\/script>/)?.[1];
    assert.ok(loader, 'missing guarded inline loader');
    for (const [enabled, urls] of [[true, yes], [false, no]]) {
      for (const url of urls) {
        const appended = [];
        const document = {
          createElement(tag) {
            assert.equal(tag, 'script');
            return {setAttribute(name, value) { this[name] = value; }};
          },
          head: { appendChild(element) { appended.push(element); } }
        };
        // The script element is intercepted. No external script or collector can run.
        vm.runInNewContext(loader, {document, location: new URL(url, site), URLSearchParams});
        assert.equal(appended.length, Number(enabled), url);
        if (!enabled) continue;
        assert.equal(appended[0].src, beaconURL);
        assert.equal(appended[0].type, 'module');
        assert.match(JSON.parse(appended[0]['data-cf-beacon']).token, /^[0-9a-f]{32}$/);
      }
    }
  });
}
