"""Desktop/mobile Chromium fixture for the V3 leader module.
Every request is intercepted; no real Supabase or production writes.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import os
WEB=Path(__file__).resolve().parents[2]/'web'
BASE='http://127.0.0.1:4193'
HTML='''<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/web/style.css"><link rel="stylesheet" href="/web/v3-leader.css"><main><p id="notice" role="status"></p><div id="view"></div></main><script type="module">
import {v3LeaderView,v3ObjectControls} from '/web/v3-leader.js';
const h=(tag,attrs={},...children)=>{const el=document.createElement(tag);for(const [key,val] of Object.entries(attrs)){if(val==null)continue;if(key.startsWith('on'))el[key]=val;else if(key==='class')el.className=val;else if(['checked','disabled','required'].includes(key))el[key]=val;else el.setAttribute(key,val);}el.append(...children.flat().filter(x=>x!=null));return el;};
const button=(caption,fn,cls='',attrs={})=>h('button',{type:'button',class:cls,onclick:fn,...attrs},caption);
const p=(text,cls='crew-muted')=>h('p',{class:cls},text),caption=x=>h('h2',{},x),label=(title,field)=>h('label',{},title,field);
const state={members:[{id:'lead',name:'Артём',role:'lead'},{id:'vlad',name:'Влад',role:'master'},{id:'denis',name:'Денис',role:'master'}],
 objects:[{id:'ob1',name:'Клевер'},{id:'ob2',name:'Море'}],reports:[{id:'r1',object_id:'ob1',work_date:'2026-12-22'}]};
const company={members:state.members.map(m=>({...m,active:true})),catalog:[{id:'c1',kind:'Двери',unit:'шт.',rate_kopecks:80000,active:true,category:'Монтаж'}],invites:[],merged_objects:[],object_audit:[]};
const finance={members:[{user_id:'vlad',name:'Влад',role:'master',active:true,earned_kopecks:100000,accrued_kopecks:100000,paid_kopecks:30000,pending_kopecks:20000,disputed_kopecks:0,balance_kopecks:70000},{user_id:'denis',name:'Денис',role:'master',active:true,earned_kopecks:10000,accrued_kopecks:10000,paid_kopecks:30000,pending_kopecks:0,disputed_kopecks:0,balance_kopecks:-20000}],
 accruals:[{report_id:'r1',user_id:'vlad',object_id:'ob1',object_name:'Клевер',work_date:'2026-12-01',amount_kopecks:100000,status:'confirmed',unknown_count:1,items:[{kind:'Двери',unit:'шт.',quantity:2,rate_kopecks:80000},{kind:'Нестандартная',unit:'шт.',quantity:1,rate_kopecks:null}]},{report_id:'r2',user_id:'denis',object_id:'ob2',object_name:'Море',work_date:'2026-12-02',amount_kopecks:10000,status:'confirmed',items:[{kind:'Ручки',unit:'шт.',quantity:1,rate_kopecks:10000}]}],
 payments:[{id:'p1',user_id:'vlad',amount_kopecks:20000,paid_on:'2026-12-02',method:'Перевод',note:'Тестовая',status:'pending',history:[]},{id:'p2',user_id:'vlad',amount_kopecks:30000,paid_on:'2026-11-30',method:'Наличные',status:'confirmed'},{id:'p-cancel',user_id:'vlad',amount_kopecks:5000,paid_on:'2026-12-02',method:'Перевод',note:'Ошибочная выплата',status:'pending',previous_balance_kopecks:70000,projected_balance_kopecks:65000,history:[]}],rate_proposals:[],accrual_history:[{report_id:'r1',user_id:'vlad',version:1,status:'confirmed',amount_kopecks:100000,actor_id:'lead',actor_name:'Артём',created_at:'2026-12-01T11:00:00Z',items:[]}]};
let ctx={id:'crew1',user:'lead',role:'lead',name:'Hammer'},view='leader-home',object=state.objects[0],calls=[],failOnce=false;
const say=x=>document.querySelector('#notice').textContent=x||'';
const rpc=async(name,a,user)=>{calls.push({name,args:a,user});
 if(name==='v3_issue_invite'){company.invites.unshift({id:'i1',name:a.p_name,expires_at:new Date(Date.now()+86400000).toISOString(),created_at:new Date().toISOString()});return 'abc01234'.repeat(8);}
 if(name==='v3_cancel_invite'){company.invites.find(x=>x.id===a.p_invite).cancelled_at=new Date().toISOString();return;}
 if(name==='v3_catalog_upsert'){let item=company.catalog.find(x=>x.kind===a.p_kind&&x.unit===a.p_unit);if(!item){item={id:'c'+(company.catalog.length+1),kind:a.p_kind,unit:a.p_unit};company.catalog.push(item);}Object.assign(item,{rate_kopecks:a.p_rate_kopecks,active:a.p_active});if(a.p_category!==undefined&&a.p_category!==null)item.category=a.p_category||null;return item.id;}
 if(name==='v3_disconnect_member'||name==='v3_reactivate_member'){const active=name==='v3_reactivate_member';const m=company.members.find(x=>x.id===a.p_user);m.active=active;m.disconnected_at=active?null:new Date().toISOString();finance.members.find(x=>x.user_id===a.p_user).active=active;company.object_audit.push({target_id:a.p_user,actor_id:'lead',action:active?'member_reactivate':'member_disconnect',created_at:new Date().toISOString()});return;}
 if(name==='v3_rename_object'){const ob=state.objects.find(x=>x.id===a.p_object);const previous={name:ob.name};ob.name=a.p_name;company.object_audit.push({target_id:ob.id,action:'object_rename',previous,next:{name:ob.name},created_at:new Date().toISOString()});return;}
 if(name==='v3_merge_objects'){state.objects.find(x=>x.id===a.p_source).archived_at=today;company.merged_objects.push({id:a.p_source,target_id:a.p_target});return;}
 if(name==='v3_register_payment'){if(failOnce){failOnce=false;throw Error('Нет связи');}finance.payments.push({id:'p-new',user_id:a.p_user,amount_kopecks:a.p_amount_kopecks,paid_on:a.p_paid_on,method:a.p_method,status:'pending'});return 'p-new';}
 if(name==='v3_resolve_payment'){const x=finance.payments.find(x=>x.id===a.p_payment);x.status=a.p_accept?'confirmed':'disputed';x.resolution_note=a.p_note;return;}
 if(name==='v3_cancel_payment'){const x=finance.payments.find(x=>x.id===a.p_payment);if(!['pending','disputed'].includes(x.status))throw Error('Подтверждённая выплата');x.status='cancelled';x.resolution_note=a.p_note;x.history=(x.history||[]).concat({status:'cancelled',actor_id:'lead',note:a.p_note,created_at:new Date().toISOString()});return;}
 if(name==='v3_propose_rate'){finance.rate_proposals.push({id:'q1',report_id:a.p_report,kind:a.p_kind,unit:a.p_unit,rate_kopecks:a.p_rate_kopecks,status:'pending',owner_id:'vlad',note:a.p_note});return 'q1';}
 if(name==='v3_resolve_rate'){finance.rate_proposals.find(x=>x.id===a.p_proposal).status=a.p_accept?'accepted':'rejected';return;}
 throw Error(name);
};
const today=new Date().toISOString();
const act=(el,fn,success)=>async e=>{e?.preventDefault();if(el.disabled)return;el.disabled=true;say();try{await fn();render();if(success)say(success);}catch(err){say(err.message);}finally{el.disabled=false;}};
const action=(title,name,args,success)=>{const b=button(title,null);b.onclick=act(b,()=>rpc(name,args,ctx.user),success);return b;};
const switchView=(next,id)=>{view=next;if(id&&next==='object')object=state.objects.find(x=>x.id===id);render();};
function render(){const f=ctx.role==='lead'?finance:{...finance,members:finance.members.filter(m=>m.user_id===ctx.user),accruals:finance.accruals.filter(m=>m.user_id===ctx.user),payments:finance.payments.filter(m=>m.user_id===ctx.user),rate_proposals:finance.rate_proposals.filter(x=>x.owner_id===ctx.user),accrual_history:finance.accrual_history.filter(x=>x.user_id===ctx.user),former:company.members.find(x=>x.id===ctx.user)?.active===false};
 const args={view,ctx,state,company:ctx.role==='lead'?company:{...company,members:undefined},finance:f,h,p,caption,button,label,action,act,rpc,refresh:render,say,switchView,reportCard:r=>h('p',{},r.id),manage:()=>{}};
 document.querySelector('#view').replaceChildren(view==='object'?h('section',{},h('h2',{},object.name),v3ObjectControls({...args,object})):v3LeaderView(args));}
window.fixture={view:switchView,calls,fail:()=>{failOnce=true;},master:()=>{ctx={...ctx,user:'vlad',role:'master'};view='finance';render();},leader:()=>{ctx={...ctx,user:'lead',role:'lead'};view='finance';render();},data:{state,company,finance}};
render();</script></html>'''
def intercept(r):
    from urllib.parse import urlsplit
    url=urlsplit(r.request.url)
    if f'{url.scheme}://{url.netloc}'!=BASE:return r.abort()
    if url.path=='/team.html':return r.fulfill(body=HTML,content_type='text/html')
    if url.path.startswith('/web/'):
        path=(WEB/url.path.split('/web/',1)[1]).resolve()
        if not path.is_relative_to(WEB) or not path.is_file():return r.abort()
        return r.fulfill(path=path,content_type='text/css' if path.suffix=='.css' else 'application/javascript')
    return r.abort()
def use(p,v,id=None):p.evaluate('([v,id])=>fixture.view(v,id)',[v,id])
def calls(p,name):return p.evaluate("(name)=>fixture.calls.filter(c=>c.name===name)",name)
def done(name):print('PASS',name,flush=True)
with sync_playwright() as pw:
  with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
    c=b.new_context(viewport={'width':390,'height':844});c.route('**/*',intercept);p=c.new_page();p.set_default_timeout(7000);p.goto(BASE+'/team.html')
    expect(p.get_by_role('heading',name='Hammer')).to_be_visible()
    expect(p.get_by_text('Задолженность компании')).to_be_visible()
    assert '700' in p.locator('.v3-number').filter(has_text='Задолженность компании').inner_text()
    done('leader home debt and navigation')
    use(p,'crew');p.get_by_label('Имя мастера').fill('Тимур')
    p.get_by_role('button',name='Создать персональную ссылку').click()
    expect(p.get_by_text('Приглашение: Тимур')).to_be_visible()
    href=p.get_by_label('Персональная ссылка').input_value()
    assert '?open=join#invite=' in href and len(href.split('#invite=')[1])==64
    p.get_by_role('button',name='Отменить приглашение').click()
    expect(p.get_by_text('Отменено',exact=True)).to_be_visible();expect(p.get_by_text('Приглашение: Тимур')).to_have_count(0)
    done('protected invite fragment and cancellation')
    use(p,'catalog');p.get_by_text('Новая работа',exact=True).click()
    p.get_by_label('Название работы').fill('Обмотка');p.get_by_label('Единица измерения').fill('м²');p.locator('form').first.get_by_label('Категория (необязательно)').fill('Отделка')
    p.get_by_role('button',name='Добавить работу').click()
    assert calls(p,'v3_catalog_upsert')[-1]['args']['p_rate_kopecks'] is None
    assert calls(p,'v3_catalog_upsert')[-1]['args']['p_category']=='Отделка'
    item=p.locator('article').filter(has_text='Обмотка');item.get_by_text('Изменить расценку').click()
    item.get_by_label('Новая расценка').fill('0');item.get_by_label('Категория (необязательно)').fill('Ленты');item.get_by_role('button',name='Сохранить расценку').click()
    assert calls(p,'v3_catalog_upsert')[-1]['args']['p_rate_kopecks']==0
    assert calls(p,'v3_catalog_upsert')[-1]['args']['p_category']=='Ленты'
    p.get_by_label('Фильтр по категории').select_option(label='Ленты');expect(p.locator('article').filter(has_text='Двери')).to_have_count(0)
    expect(p.locator('article').filter(has_text='Обмотка')).to_have_count(1)
    done('optional catalog category edit and filter')
    p.get_by_label('Фильтр по категории').select_option(label='Все категории')
    item=p.locator('article').filter(has_text='Обмотка');item.get_by_text('Изменить расценку').click()
    item.get_by_role('button',name='Убрать из прайса').click()
    assert calls(p,'v3_catalog_upsert')[-1]['args']['p_active'] is False
    done('company catalog unknown-rate, zero-rate, archive')
    use(p,'object','ob2');p.get_by_text('Переименовать объект',exact=True).first.click()
    p.get_by_label('Новое название').fill('ЖК Море');p.get_by_role('button',name='Переименовать объект').click()
    expect(p.get_by_role('heading',name='ЖК Море')).to_be_visible()
    p.get_by_text('Объединить дубликаты').click();p.get_by_label('Объединить с объектом').select_option('ob1')
    p.get_by_role('button',name='Объединить объекты').click();assert not calls(p,'v3_merge_objects')
    p.get_by_label('Подтверждаю объединение объектов').check();p.get_by_role('button',name='Объединить объекты').click()
    expect(p.get_by_role('heading',name='Клевер')).to_be_visible();assert calls(p,'v3_merge_objects')[-1]['args']=={'p_source':'ob2','p_target':'ob1'}
    done('rename and explicit confirmed merge')
    use(p,'finance');expect(p.get_by_role('heading',name='Финансы компании')).to_be_visible()
    all_time_debt=p.locator('.v3-summary-grid').first.inner_text()
    p.get_by_role('button',name='День',exact=True).click();assert p.get_by_label('Начало периода').input_value()==p.get_by_label('Конец периода').input_value()
    expect(p.get_by_role('button',name='День',exact=True)).to_have_attribute('aria-pressed','true')
    for period in ['Неделя','Месяц','Год','Всё время']:
      p.get_by_role('button',name=period,exact=True).click();expect(p.get_by_role('button',name=period,exact=True)).to_have_attribute('aria-pressed','true')
      assert p.locator('.v3-summary-grid').first.inner_text()==all_time_debt
    assert p.get_by_label('Начало периода').input_value()==''
    done('day/week/month/year/all periods preserve all-time debt')
    p.get_by_label('Мастер',exact=True).last.select_option('vlad')
    p.get_by_label('Начало периода').fill('2026-12-01');p.get_by_label('Конец периода').fill('2026-12-05');p.get_by_label('Объект').select_option('ob1')
    expect(p.get_by_text('Выплаты не привязаны к объектам',exact=False)).to_be_visible()
    expect(p.get_by_text('Тестовая',exact=True)).to_be_visible()
    expect(p.get_by_text('Нестандартная',exact=False).first).to_be_visible()
    p.get_by_text('История начисления',exact=True).click();expect(p.get_by_text('Версия 1 ·',exact=False)).to_be_visible()
    done('financial history filters and separate payment attribution with audit')
    cancel=p.locator('article').filter(has_text='Ошибочная выплата')
    expect(cancel.get_by_text('На момент записи:',exact=False)).to_be_visible()
    cancel.get_by_text('Отменить запись выплаты').click()
    cancel.get_by_label('Причина отмены').fill('Дублирование')
    cancel.get_by_role('button',name='Отменить выплату').click();assert not calls(p,'v3_cancel_payment')
    cancel.get_by_label('Подтверждаю отмену этой записи').check()
    cancel.get_by_role('button',name='Отменить выплату').click()
    assert calls(p,'v3_cancel_payment')[-1]['args']=={'p_payment':'p-cancel','p_note':'Дублирование'}
    expect(p.locator('article').filter(has_text='Ошибочная выплата').get_by_text('Отменена',exact=True)).to_be_visible()
    expect(p.locator('article').filter(has_text='Ошибочная выплата').get_by_text('Причина отмены: Дублирование',exact=True)).to_be_visible()
    done('explicit cancel of pending payment audit and status')
    p.get_by_text('Согласовать расценку: Нестандартная').click()
    p.get_by_label('Ставка, ₽ за шт.').fill('125,50');p.get_by_role('button',name='Предложить расценку').click()
    assert calls(p,'v3_propose_rate')[-1]['args']['p_rate_kopecks']==12550
    expect(p.get_by_role('heading',name='Согласование стоимости')).to_be_visible()
    done('propose agreed retrospective rate')
    p.get_by_role('button',name='Записать выплату мастеру',exact=True).click()
    payment=p.locator('.v3-payment-form');payment.get_by_label('Получатель выплаты',exact=True).select_option('vlad')
    payment.get_by_label('Сумма выплаты, ₽').fill('300,10');payment.get_by_label('Дата выплаты').fill('2026-12-03')
    expect(payment.get_by_text('После подтверждения этой выплаты: долг',exact=False)).to_be_visible()
    p.evaluate('fixture.fail()');payment.get_by_role('button',name='Записать выплату').click()
    expect(p.get_by_role('status')).to_have_text('Нет связи')
    payment.get_by_role('button',name='Записать выплату').click()
    expect(p.get_by_role('status')).to_contain_text('Выплата записана')
    requests=calls(p,'v3_register_payment');assert len(requests)==2 and requests[0]['args']['p_key']==requests[1]['args']['p_key']
    assert requests[1]['args']['p_amount_kopecks']==30010
    done('idempotent payment retry after uncertain network response')
    p.evaluate('fixture.master()');expect(p.get_by_role('heading',name='Мои финансы')).to_be_visible()
    expect(p.get_by_text('Записать произведённую выплату',exact=True)).to_have_count(0)
    expect(p.get_by_text('Денис',exact=True)).to_have_count(0)
    p.get_by_role('button',name='Принять расценку').click()
    assert calls(p,'v3_resolve_rate')[-1]['args']['p_accept'] is True
    p.get_by_role('button',name='Подтвердить получение').first.click()
    assert calls(p,'v3_resolve_payment')[-1]['args']['p_accept'] is True
    p.get_by_role('button',name='Оспорить выплату').first.click()
    assert calls(p,'v3_resolve_payment')[-1]['args']['p_accept'] is False
    done('master private finance and accept/dispute actions')
    p.evaluate('fixture.leader()');use(p,'crew')
    vlad=p.locator('article').filter(has_text='Влад')
    vlad.get_by_text('Отключить мастера',exact=True).first.click();vlad.get_by_role('button',name='Отключить мастера').click();assert not calls(p,'v3_disconnect_member')
    vlad.get_by_label('Подтверждаю отключение мастера').check();vlad.get_by_role('button',name='Отключить мастера').click()
    assert calls(p,'v3_disconnect_member')[-1]['args']=={'p_crew':'crew1','p_user':'vlad'}
    p.get_by_text('Отключённые мастера (1)').click();vlad=p.locator('article').filter(has_text='Влад')
    expect(vlad.get_by_text('Отключён',exact=True)).to_be_visible()
    vlad.get_by_role('button',name='Работы и расчёты').click()
    expect(p.get_by_role('heading',name='Влад · за всё время · отключён')).to_be_visible()
    p.get_by_role('button',name='Записать выплату мастеру').click()
    assert p.locator('.v3-payment-form').get_by_label('Получатель выплаты').input_value()=='vlad'
    done('confirmed disconnect retains history and final settlement')
    p.evaluate('fixture.master()')
    expect(p.get_by_role('heading',name='Мои расчёты с бывшей компанией')).to_be_visible()
    expect(p.get_by_role('button',name='Открыть работу')).to_have_count(0)
    expect(p.get_by_role('button',name='Подтвердить получение').first).to_be_visible()
    done('former worker self-only settlement does not link company objects')
    p.evaluate('fixture.leader()');use(p,'crew');p.get_by_text('Отключённые мастера (1)').click()
    vlad=p.locator('article').filter(has_text='Влад');vlad.get_by_text('Восстановить доступ',exact=True).first.click()
    vlad.get_by_label('Подтверждаю восстановление доступа').check();vlad.get_by_role('button',name='Восстановить доступ').click()
    assert calls(p,'v3_reactivate_member')[-1]['args']=={'p_crew':'crew1','p_user':'vlad'}
    expect(p.get_by_text('Отключённые мастера (1)')).to_have_count(0)
    done('explicit reactivation of same worker preserves audit')
    p.evaluate('fixture.master()')
    for width in [320,390,1280]:
      p.set_viewport_size({'width':width,'height':844})
      assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    done('320/390/1280 layout no horizontal overflow')
    c.close()
