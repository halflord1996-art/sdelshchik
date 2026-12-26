import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personalStatisticsRows,companyStatisticsRows,allocateReportItems,statistics,goalProgress} from '../web/statistics.js';
import {financePeriodTotals} from '../web/v3-leader.js';
const sum=rs=>rs.reduce((s,r)=>s+(r.p??0)*r.q/r.c,0);
const door=(q=1,p=800,c=1)=>({n:'Дверь',p,q,c,u:'шт.'});
const rec=(date,site,rows)=>({date,site,rows});
const source=[rec('2026-12-01','Клевер',[door(6,800,2),{n:'Пена',u:'шт.',p:100,q:6,c:2}]),rec('2026-12-01','Море',[door(2,1000,1)]),rec('2026-12-03','Море',[door(3,null,1)]),rec('2026-11-29','Море',[door(4)])];

test('personal statistics use the same local sum and count each working date once, including unknown prices',()=>{
 const s=statistics(personalStatisticsRows(source,sum),{start:'2026-12-01',end:'2026-12-31'});
 assert.equal(s.total,4700);assert.equal(s.days,2);assert.equal(s.average,2350);assert.deepEqual(s.best,['2026-12-01',4700]);
 assert.deepEqual(s.daily,[['2026-12-01',4700],['2026-12-03',0]]);assert.equal(s.unknown,1);
 assert.equal(s.byKind.reduce((a,x)=>a+x[1],0),s.total);assert.equal(s.byObject.reduce((a,x)=>a+x[1],0),s.total);
 assert.equal(s.byObject.find(x=>x[0]==='Клевер')[1],2700);assert.equal(s.byKind.find(x=>x[0]==='Дверь · шт.')[1],4400);
});
test('filters inclusive ISO boundaries; never accept invalid or reversed dates',()=>{
 const rows=personalStatisticsRows(source,sum);
 assert.equal(statistics(rows,{start:'2026-12-01',end:'2026-12-01'}).total,4700);
 assert.equal(statistics(rows,{start:'2027-01-01',end:'2027-01-03'}).best,null);
 assert.equal(statistics(rows).total,7900);
 assert.throws(()=>statistics(rows,{start:'2026-12-31',end:'2026-12-01'}));
 assert.throws(()=>statistics(rows,{start:'2026-02-31'}));
});
const item=(kind,quantity,rate)=>({kind,quantity,rate_kopecks:rate,unit:'шт.'});
const accr=(report_id,user_id,work_date,amount_kopecks,items,unknown_count=0,status='confirmed')=>({report_id,user_id,work_date,amount_kopecks,items,unknown_count,status,object_id:'a',object_name:'Клевер'});
const own=[accr('one','me','2026-12-01',240001,[item('Дверь',5,80000),item('Пена',8,10000)]),accr('two','me','2026-12-02',26667,[item('Дверь',1,80000)],0,'pending'),accr('three','me','2026-12-02',0,[item('Неизвестно',5,null)],1)];
const foreign=accr('four','other','2026-12-01',5000000,[item('Чужая секретная работа',1,5000000)]);
const finance={accruals:[...own,foreign],payments:[{user_id:'me',paid_on:'2026-12-01',amount_kopecks:10000,status:'confirmed'}]};
test('corporate own statistics exactly match existing period earnings, exclude foreign finance and payouts',()=>{
 const filter={start:'2026-12-01',end:'2026-12-31'};const rows=companyStatisticsRows(finance,'me',()=>null);const stats=statistics(rows,filter);
 assert.equal(stats.total,financePeriodTotals(finance,{...filter,member:'me'}).earned);
 assert.equal(stats.total,266668);assert.equal(stats.days,2);assert.equal(stats.unknown,1);assert.equal(stats.average,133334);
 assert.equal(stats.byKind.reduce((a,x)=>a+x[1],0),stats.total);assert.equal(stats.byObject.reduce((a,x)=>a+x[1],0),stats.total);
 assert.ok(!JSON.stringify(rows).includes('секретная'));assert.ok(!JSON.stringify(rows).includes('5000000'));
 assert.equal(companyStatisticsRows(finance,undefined).length,0);
});
test('company breakdown preserves exact server cents even when each own line split would round differently',()=>{
 for(const n of [26666,26667,40001,80000,240001]){
  const rows=allocateReportItems([item('Дверь',1,40000),item('Пена',1,40000)],n);
  assert.equal(rows.reduce((a,x)=>a+x.amount,0),n);
 }
 assert.deepEqual(allocateReportItems([item('Дверь',1,null)],0),[{label:'Дверь · шт.',amount:0}]);
 assert.deepEqual(allocateReportItems([],123),[{label:'Без распределения по работам',amount:123}]);
});
test('recovery/duplicate rows do not inflate statistics and object names use latest authorized snapshot',()=>{
 const rows=companyStatisticsRows({accruals:[own[0],own[0]]},'me',()=> 'Объединённый объект');
 assert.equal(rows.length,1);assert.equal(rows[0].object,'Объединённый объект');assert.equal(rows[0].amount,240001);
});

 test('monthly goal preserves fractional percentage, clamps remaining at zero, and excludes payouts',()=>{
 assert.deepEqual(goalProgress(48500,100000),{amount:100000,percent:48.5,remaining:51500,value:48500});
 assert.deepEqual(goalProgress(42500,100000),{amount:100000,percent:42.5,remaining:57500,value:42500});
 assert.deepEqual(goalProgress(125000,100000),{amount:100000,percent:125,remaining:0,value:100000});
 const f={accruals:[accr('one','me','2026-12-01',4850000,[])],payments:[{user_id:'me',paid_on:'2026-12-01',amount_kopecks:600000,status:'confirmed'}]};
 assert.equal(goalProgress(statistics(companyStatisticsRows(f,'me')).total/100,100000).remaining,51500);
 });
