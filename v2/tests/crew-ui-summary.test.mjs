import test from 'node:test';
import assert from 'node:assert/strict';
import {totals,earnSummary,localDay} from '../web/crew-dashboard.js';

test('object counts a collaborative report once across participant views',()=>{
 const r={id:'a',work_date:'2026-12-09',items:[{kind:'Установка дверей',quantity:6,unit:'шт.'}],participants:[{user_id:'one'},{user_id:'two'}]};
 const duplicate={...r,participants:[{user_id:'two'}]};
 assert.equal([...totals([r,duplicate]).values()][0].quantity,6);
 assert.equal(totals([r],'2026-12-08').size,0);
});
test('object keeps similar labels with different units separate',()=>{
 const items=[{kind:'Плинтус',quantity:1,unit:'шт.'},{kind:'Плинтус',quantity:2.5,unit:'м'}];
 assert.deepEqual([...totals([{id:'b',items}]).values()].map(x=>x.quantity),[1,2.5]);
});
test('earnings take only own already split amounts and ignore unknown prices',()=>{
 const jobs=[
  {work_date:'2026-12-09',my_amount_kopecks:240000,my_unknown_count:1},
  {work_date:'2026-12-09',my_amount_kopecks:null,my_unknown_count:1},
  {work_date:'2026-12-08',my_amount_kopecks:'120000',my_unknown_count:0},
  {work_date:'2026-11-09',my_amount_kopecks:300000,my_unknown_count:10},
 ];
 assert.deepEqual(earnSummary(jobs,'2026-12-09'),{today:240000,month:360000,unknown:2});
});
test('local working date is YYYY-MM-DD',()=>assert.equal(localDay(new Date(2026,0,9,23,11)),'2026-01-09'));
