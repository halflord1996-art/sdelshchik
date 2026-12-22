import {test} from 'node:test';
import assert from 'node:assert/strict';
import {companyMoney,financeTotals,filteredFinanceRows,workerInviteHref,financePeriod} from '../web/v3-leader.js';

test('V3 company rate: unknown is distinct from zero and decimal rubles convert exactly',()=>{
 assert.equal(companyMoney('',{nullable:true}),null);
 assert.equal(companyMoney('0',{nullable:true}),0);
 assert.equal(companyMoney('800,25'),80025);
 assert.throws(()=>companyMoney('12,345'));
 assert.throws(()=>companyMoney('-1'));
 assert.throws(()=>companyMoney('0',{min:1}));
 assert.throws(()=>companyMoney('10000001'));
});
test('Company debt is sum of positive balances, never netted against another master advance',()=>{
 const total=financeTotals([{earned_kopecks:100000,accrued_kopecks:100000,paid_kopecks:30000,pending_kopecks:20000,disputed_kopecks:5000,balance_kopecks:70000},
  {earned_kopecks:10000,accrued_kopecks:10000,paid_kopecks:30000,pending_kopecks:0,disputed_kopecks:0,balance_kopecks:-20000}]);
 assert.deepEqual(total,{earned_kopecks:110000,accrued_kopecks:110000,paid_kopecks:60000,pending_kopecks:20000,disputed_kopecks:5000,balance_kopecks:70000,advance_kopecks:20000});
});
test('History filters by member,date,object; payments are not attributed to unrelated objects',()=>{
 const r=filteredFinanceRows({accruals:[{user_id:'a',object_id:'o1',work_date:'2026-12-01'},{user_id:'a',object_id:'o2',work_date:'2026-12-02'},{user_id:'b',object_id:'o1',work_date:'2026-12-01'}],payments:[{user_id:'a',paid_on:'2026-12-02'},{user_id:'a',paid_on:'2026-11-30'},{user_id:'b',paid_on:'2026-12-02'}]},
  {member:'a',start:'2026-12-01',end:'2026-12-03',object:'o1'});
 assert.equal(r.accruals.length,1);assert.equal(r.accruals[0].object_id,'o1');assert.equal(r.payments.length,1);assert.equal(r.payments[0].paid_on,'2026-12-02');
});
test('Personal invitation secret stays in fragment and malformed tokens are rejected',()=>{
 const t='0123456789abcdef'.repeat(4);
 const u=new URL(workerInviteHref(t,'https://sdelshchik.example/test-v3/team.html?foo=bar&crew=old#old'));
 assert.equal(u.pathname,'/test-v3/team.html');assert.equal(u.search,'?open=join');assert.equal(u.hash,'#invite='+t);
 assert.throws(()=>workerInviteHref('1234','https://example.org/'));
});

test('V3 quick periods use local calendar, including a week crossing month/year',()=>{
 const local=new Date(2027,0,1,15,30);
 assert.deepEqual(financePeriod('day',local),{start:'2027-01-01',end:'2027-01-01'});
 assert.deepEqual(financePeriod('week',local),{start:'2026-12-28',end:'2027-01-01'});
 assert.deepEqual(financePeriod('month',local),{start:'2027-01-01',end:'2027-01-01'});
 assert.deepEqual(financePeriod('year',new Date(2027,8,5,15,30)),{start:'2027-01-01',end:'2027-09-05'});
 assert.deepEqual(financePeriod('all',local),{start:'',end:''});
});
