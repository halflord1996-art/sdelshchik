import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actorLabel,objectLabel,objectMatches} from '../web/company-labels.js';
test('Object suggestions normalize case, punctuation, spacing and ЖК; keep archive out',()=>{
 const rows=[{id:'a',name:'ЖК «Море»'},{id:'b',name:'Море Зеленоградск'},{id:'c',name:'Морель'},{id:'d',name:'Море',archived_at:'x'},{id:'e',name:'Море',merged_into:'a'}];
 assert.deepEqual(objectMatches(rows,'  жк МОРЕ  ').map(x=>x.id),['a','b']);
 assert.deepEqual(objectMatches(rows,'А').map(x=>x.id),[]);
});
test('Identical names remain distinct, including when short id prefix collides',()=>{
 const a={id:'12345678-1',name:'ЖК Море',created_at:'2026-12-23',created_by_name:'Денис'};
 const b={id:'12345678-2',name:'ЖК Море',created_at:'2026-12-23',created_by_name:'Денис'};
 assert.notEqual(objectLabel(a,[a,b]),objectLabel(b,[a,b]));
 assert.match(objectLabel(a,[a,b]),/Денис · 23.12.2026 · № 12345678-1/);
 assert.equal(objectLabel(a,[a]),a.name);
});
test('Role and profile name derive from server membership, not actor guess',()=>{
 const s={members:[{id:'lead',name:'Артём',role:'lead'},{id:'master',name:'Денис',role:'master'}]};
 assert.equal(actorLabel('lead',null,s),'Артём · Руководитель');
 assert.equal(actorLabel('lead','null',s),'Артём · Руководитель');
 assert.equal(actorLabel('lead',null,{members:[{id:'lead',role:'lead'}]}),'Руководитель');
 assert.equal(actorLabel('master','Денис',s),'Денис · Мастер');
});
