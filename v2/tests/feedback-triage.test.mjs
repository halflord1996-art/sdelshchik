import {test} from 'node:test';
import assert from 'node:assert/strict';
import {triageFeedback} from '../ops/feedback-triage.mjs';
test('group duplicate incidents across versions; send critical alerts separately and once',()=>{
 const rows=[
  {id:'a',category:'bug',message:'Пропала история записей после обновления',app_version:'2.0.1'},
  {id:'b',category:'bug',message:'Пропала история записей после обновления!',app_version:'2.0.2'},
  {id:'c',category:'improvement',message:'Способ сделать историю удобнее',app_version:'2.0.1'},
  {id:'d',category:'bug',message:'Видны чужие расценки'},
  {id:'e',category:'bug',message:'Не могу войти'},
  {id:'e',category:'bug',message:'Не могу войти'},
 ];
 const p=triageFeedback(rows);
 assert.equal(p.total,5);
 assert.equal(p.groups[0].count,2);
 assert.equal(p.groups.find(g=>g.kind==='auth').priority,'high');
 assert.deepEqual(p.critical.map(a=>a.kind),['data-loss','privacy']);
 assert.deepEqual(triageFeedback(rows,{alreadyAlerted:['a']}).critical.map(a=>a.kind),['privacy']);
 assert.doesNotMatch(JSON.stringify(p),/Пропала|расценки|историю/);
});
