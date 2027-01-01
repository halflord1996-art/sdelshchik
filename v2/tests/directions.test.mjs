import {test} from 'node:test';
import assert from 'node:assert/strict';
import {directions,listDirections,kindKey} from '../web/directions.js';
test('the 21-direction catalog is searchable and quick choices remain compact',()=>{
 const ids=listDirections('',true);
 assert.equal(ids.length,21);
 assert.equal(new Set(ids).size,21);
 assert.equal(listDirections('',false).length,5);
 assert.equal(listDirections('',false,'auto')[0],'auto');
 for(const [query,id] of [['сварка','welding'],['   ОКОН  ','windows'],['шиномонтаж','auto'],['плитка','tile'],['шпаклевка','painting'],['натяжные потолки','stretch-ceiling']])
  assert.ok(listDirections(query,true).includes(id),query);
 assert.deepEqual(listDirections('тестнетсовпадений',true),[]);
});
test('existing saved labels stay readable and new duplicate labels do not mix directions',()=>{
 for(const [id,kind] of [['doors','Установка дверей'],['tile','Укладка плитки, м²'],['electric','Прокладка кабеля']])assert.equal(kindKey(id,kind),kind);
 const all=Object.entries(directions).flatMap(([id,d])=>d.kinds.map(k=>kindKey(id,k)));
 assert.equal(new Set(all).size,all.length);
 assert.ok(all.every(x=>x.length<=100));
});
