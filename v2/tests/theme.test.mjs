import test from 'node:test';
import assert from 'node:assert/strict';
import {THEMES, appearanceKey, validTheme} from '../web/theme.js';

test('appearance offers exactly four choices and falls back to original green',()=>{
 assert.deepEqual(THEMES.map(([id])=>id),['green','light','dark','emerald']);
 for(const [id] of THEMES) assert.equal(validTheme(id),id);
 for(const value of [null,undefined,'','__proto__','blue',42]) assert.equal(validTheme(value),'green');
});
test('appearance is isolated by V3 release and never uses V2 storage',()=>{
 assert.equal(appearanceKey('test-v3','/test-v3/'),'sdelshchik-test-v3-theme');
 assert.equal(appearanceKey(undefined,'/test-v3/team.html'),'sdelshchik-test-v3-theme');
 assert.equal(appearanceKey('production-v3','/preview/team.html'),'sdelshchik-production-v3-theme');
 for(const path of ['/preview/','/preview/team.html','/','/test-v2/','/test-v3-other/'])
   assert.equal(appearanceKey(undefined,path),null);
 assert.notEqual(appearanceKey('production-v3','/preview/'),appearanceKey('test-v3','/test-v3/'));
});
