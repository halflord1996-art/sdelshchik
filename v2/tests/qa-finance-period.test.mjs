import {test} from 'node:test';
import assert from 'node:assert/strict';
import {financePeriod,financePeriodTotals,financeTotals,displayValue} from '../web/v3-leader.js';
const a=(amount,work_date,status='confirmed',user_id='a',object_id='ob1')=>({amount_kopecks:amount*100,work_date,status,user_id,object_id});
const p=(amount,paid_on,status='confirmed',user_id='a')=>({amount_kopecks:amount*100,paid_on,status,user_id});
const dec={start:'2026-12-01',end:'2026-12-31'};
const ledger={accruals:[a(30000,'2026-11-30'),a(50000,'2026-12-01'),a(100000,'2027-01-01')],payments:[p(20000,'2026-11-30'),p(15000,'2026-12-31'),p(3000,'2026-12-03','pending'),p(2000,'2026-12-03','disputed'),p(999,'2026-12-03','cancelled')]};
test('QA required month opening and closing with pending/disputed/cancelled excluded from debt',()=>{
 assert.deepEqual(financePeriodTotals(ledger,dec),{opening_debt:1000000,opening_advance:0,earned:5000000,accrued:5000000,paid:1500000,pending:300000,disputed:200000,closing_debt:4500000,closing_advance:0});
});
test('QA year transition and all-time / open-ended ranges',()=>{
 assert.equal(financePeriodTotals(ledger,{start:'2027-01-01',end:'2027-01-01'}).opening_debt,4500000);
 assert.equal(financePeriodTotals(ledger,{start:'2027-01-01'}).closing_debt,14500000);
 assert.equal(financePeriodTotals(ledger,{end:'2026-11-30'}).closing_debt,1000000);
 assert.equal(financePeriodTotals(ledger).opening_debt,0);
 assert.equal(financePeriodTotals(ledger).closing_debt,14500000);
 assert.throws(()=>financePeriodTotals(ledger,{start:'2027-01-01',end:'2026-12-31'}));
});
test('QA due balance of 105000, confirmed 40000 and disputed 20000',()=>{
 const f={accruals:[a(105000,'2026-12-01')],payments:[p(40000,'2026-12-01','pending'),p(20000,'2026-12-01','disputed')]};
 assert.equal(financePeriodTotals(f,dec).closing_debt,10500000);
 f.payments[0].status='confirmed';assert.equal(financePeriodTotals(f,dec).closing_debt,6500000);
});
test('QA other worker advance cannot offset existing worker debt, object filter does not allocate payment',()=>{
 const f={accruals:[a(30000,'2026-11-30'),a(10000,'2026-12-03','confirmed','a','ob2'),a(3000,'2026-12-03','pending','a')],payments:[p(40000,'2026-11-30','confirmed','b')]};
 const t=financePeriodTotals(f,{...dec,object:'ob1'});
 assert.equal(t.opening_debt,3000000);assert.equal(t.opening_advance,4000000);assert.equal(t.closing_debt,4000000);assert.equal(t.closing_advance,4000000);assert.equal(t.earned,1300000);assert.equal(t.accrued,1000000);
 const b=financePeriodTotals(f,{...dec,member:'b'});
 assert.equal(b.closing_debt,0);assert.equal(b.opening_advance,4000000);assert.equal(b.closing_advance,4000000);
});
test('QA advance paid before first work; later work repays part of advance',()=>{
 const f={accruals:[a(5000,'2026-12-02')],payments:[p(20000,'2026-11-30')]};
 const t=financePeriodTotals(f,dec);assert.equal(t.opening_advance,2000000);assert.equal(t.closing_advance,1500000);assert.equal(t.closing_debt,0);
});
test('QA service placeholders and invalid non-user-facing values never stringify',()=>{
 for(const bad of [null,undefined,NaN,Infinity,[],{},'null','undefined','NaN','[object Object]',' '])assert.equal(displayValue(bad),'—');
 assert.equal(displayValue('Нулевая цена'), 'Нулевая цена');assert.equal(displayValue(0),'0');
});
