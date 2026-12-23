"""Chromium UI checks on deterministic synthetic records, no hosted writes."""
from pathlib import Path
from ast import parse, literal_eval, Assign
from urllib.parse import urlsplit
import os,re
from playwright.sync_api import sync_playwright, expect
FILE=Path(__file__).resolve()
WEB=FILE.parents[2]/'web'
BASE='http://127.0.0.1:4193'
HTML=next(literal_eval(n.value) for n in parse(FILE.with_name('v3-leader-ui.py').read_text()).body
          if isinstance(n,Assign) and any(getattr(t,'id','')=='HTML' for t in n.targets))
def route(r):
    url=urlsplit(r.request.url)
    if f'{url.scheme}://{url.netloc}'!=BASE:return r.abort()
    if url.path=='/team.html':return r.fulfill(body=HTML,content_type='text/html')
    if url.path.startswith('/web/'):
        path=(WEB/url.path.split('/web/',1)[1]).resolve()
        if not path.is_relative_to(WEB) or not path.is_file():return r.abort()
        return r.fulfill(path=path,content_type='text/css' if path.suffix=='.css' else 'application/javascript')
    return r.abort()
FIXTURE="""()=>{
 const f=fixture.data.finance;
 const a=(amount_kopecks,work_date,status='confirmed',user_id='vlad',object_id='ob1')=>({user_id,report_id:'period'+work_date+user_id,object_id,object_name:'Клевер',work_date,status,amount_kopecks,items:[]});
 const p=(amount_kopecks,paid_on,status='confirmed',user_id='vlad')=>({user_id,id:'p'+paid_on+status+user_id,paid_on,status,amount_kopecks});
 f.accruals=[a(3000000,'2026-11-30'),a(5000000,'2026-12-01'),a(100000,'2026-12-05','pending'),a(10000000,'2027-01-01')];
 f.payments=[p(2000000,'2026-11-30'),p(1500000,'2026-12-31'),p(300000,'2026-12-03','pending'),p(200000,'2026-12-03','disputed'),p(99900,'2026-12-03','cancelled'),p(4000000,'2026-11-01','confirmed','denis')];
 Object.assign(f.members[0],{earned_kopecks:18100000,accrued_kopecks:18000000,paid_kopecks:3500000,pending_kopecks:300000,disputed_kopecks:200000,balance_kopecks:14500000});
 Object.assign(f.members[1],{earned_kopecks:0,accrued_kopecks:0,paid_kopecks:4000000,pending_kopecks:0,disputed_kopecks:0,balance_kopecks:-4000000});
 f.payments[2].history=[{status:null,actor_name:null,note:null,created_at:null}];
 f.payments[3].note='null';
 f.accruals[1].items=[{kind:'Ручка',quantity:NaN,unit:null,rate_kopecks:null}];
 f.accruals[1].object_name=null;f.rate_proposals=[{status:null,kind:null,rate_kopecks:null,note:'[object Object]'}];
 fixture.leader();
}"""
def contains_amount(page,label,amount):
    card=page.get_by_test_id('finance-period-summary').locator('.v3-number').filter(has=page.get_by_text(label,exact=True))
    expect(card.locator('strong')).to_have_text(re.compile(r'^'+r'\s*'.join(re.escape(c) for c in str(amount))+r'\s*₽$'))
with sync_playwright() as pw:
  with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
    c=b.new_context(viewport={'width':360,'height':800});c.route('**/*',route);page=c.new_page();page.set_default_timeout(3000);page.goto(BASE+'/team.html')
    expect(page.get_by_role('heading',name='Hammer')).to_be_visible();page.evaluate(FIXTURE)
    page.get_by_label('Начало периода').fill('2026-12-01');page.get_by_label('Конец периода').fill('2026-12-31')
    # Baseline: period information does not exist and the same fixture emits null/NaN.
    if os.getenv('BASELINE'):
     expect(page.get_by_test_id('finance-period-summary')).to_have_count(0)
     assert 'NaN' in page.locator('#view').inner_text() or 'null' in page.locator('#view').inner_text()
     print('REPRODUCED baseline: no period opening/closing; malformed value renders',flush=True)
    else:
     contains_amount(page,'Задолженность на начало периода',10000);contains_amount(page,'Задолженность на конец периода',45000)
     contains_amount(page,'Аванс / переплата на начало периода',40000);contains_amount(page,'Аванс / переплата на конец периода',40000)
     contains_amount(page,'Заработано за период',51000);contains_amount(page,'Начислено к оплате за период',50000)
     contains_amount(page,'Подтверждённые выплаты за период',15000);contains_amount(page,'Ожидают подтверждения за период',3000);contains_amount(page,'Оспоренные выплаты за период',2000)
     print('PASS leader period: 10000+50000-15000=45000; separate worker advance; pending work/payment displayed separately',flush=True)
     page.get_by_label('Мастер',exact=True).last.select_option('vlad')
     contains_amount(page,'Аванс / переплата на начало периода',0);contains_amount(page,'Задолженность на конец периода',45000)
     page.get_by_label('Объект').select_option('ob2');contains_amount(page,'Задолженность на конец периода',45000)
     expect(page.get_by_text('Остатки и выплаты рассчитаны по всем объектам',exact=False)).to_be_visible()
     print('PASS member and object filter; no incorrect allocation of payment',flush=True)
     page.get_by_label('Объект').select_option('');page.get_by_text('История выплаты',exact=True).click()
     assert not re.search(r'\b(?:null|undefined|NaN)\b|\[object Object\]',page.locator('#view').inner_text()), page.locator('#view').inner_text()
     print('PASS malformed payment/financial history fields replaced by readable fallback',flush=True)
     page.get_by_role('button',name='Добавить выплату',exact=True).click()
     expect(page.get_by_label('Сумма выплаты, ₽')).to_be_visible()
     print('PASS visible payment shortcut opens form',flush=True)
     page.evaluate('fixture.master()')
     page.get_by_label('Начало периода').fill('2026-12-01');page.get_by_label('Конец периода').fill('2026-12-31')
     contains_amount(page,'Задолженность на начало периода',10000);contains_amount(page,'Задолженность на конец периода',45000)
     contains_amount(page,'Аванс / переплата на конец периода',0)
     expect(page.get_by_text('Денис',exact=True)).to_have_count(0)
     expect(page.get_by_role('button',name='Добавить выплату',exact=True)).to_have_count(0)
     print('PASS master period summary only own data; payment registration unavailable',flush=True)
