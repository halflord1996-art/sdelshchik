"""Developer regression only, actual isolated Chromium, no hosted account or DB.
Use packaged 3.2 test build and exact baseline 3.1. Corporate fixture is the
real dashboard source with intercepted synthetic RPC, not a live Auth test."""
from pathlib import Path
from tempfile import TemporaryDirectory
import functools,http.server,threading,shutil,os,json,time,re
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
BASE=Path(os.environ['SDEL_BASELINE31'])
OUT=Path(os.environ['SDEL_QA_OUTPUT'])
OUT.mkdir(parents=True,exist_ok=True)
KEY='sdelshchik-test-v31-personal'
THEMES=('green','light','dark','emerald')
SIZES=((320,568),(360,800),(375,812),(390,844),(430,932),(1366,900),(320,300))
PASS='QA secure 3.2 password'
def emit(x):print(json.dumps(x,ensure_ascii=False),flush=True)
def button(p,text):return p.get_by_role('button',name=text,exact=True)
def storage(p):
 return p.evaluate("(key)=>({raw:JSON.stringify(localStorage),journal:window.__SDEL_PERSONAL_STORE__.getItem(key),draft:JSON.stringify(Array.from({length:window.__SDEL_PERSONAL_STORE__.length},(_,i)=>[window.__SDEL_PERSONAL_STORE__.key(i),window.__SDEL_PERSONAL_STORE__.getItem(window.__SDEL_PERSONAL_STORE__.key(i))]))})",KEY)
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
def host(root,build):
 root.mkdir();shutil.copytree(build,root/'test-v31')
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=root))
 threading.Thread(target=server.serve_forever,daemon=True).start()
 return server,f'http://127.0.0.1:{server.server_port}'
def context(browser,origin):
 ctx=browser.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
 ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
 return ctx
def unlock(p,profession='Монтаж дверей',starter=None,new=True):
 p.wait_for_selector('#vaultPassword',timeout=30000)
 click=lambda field,value: p.locator(field).fill(value)
 if new:
  if p.locator('#vaultProfile').is_visible():p.locator('#vaultProfile').select_option('')
  click('#vaultName','QA мастер');p.locator('#vaultProfession').select_option(label=profession)
 click('#vaultPassword',PASS)
 if new:click('#vaultRepeat',PASS)
 if starter: p.get_by_role('button',name=re.compile('^Начать с ориентиром: '+starter+' ·')).click()
 else:p.locator('#vaultSubmit').click()
 expect(p.locator('#vaultLock')).to_be_visible(timeout=30000)
 return 5 if new else 2
def first(p,rel,profession,kind,price,quantity=3,starter=None,condition='normal'):
 t=time.perf_counter();actions=unlock(p,profession,starter);setup=time.perf_counter()-t
 expect(p.locator('#jobTitle')).to_have_text(profession)
 p.locator('#site').fill('QA объект');actions+=1
 if starter:
  expect(p.get_by_label('Расценка: '+kind,exact=True)).to_have_value(str(price))
 else:
  p.get_by_label('Расценка: '+kind,exact=True).fill(str(price));actions+=1
 button(p,'Увеличить: '+kind).click();actions+=1
 if quantity!=1:p.locator('#rows .entry input[type=number]').nth(0).fill(str(quantity));actions+=1
 p.locator('#saveWorks').click();actions+=1;expect(p.locator('#home')).to_be_visible()
 saved=json.loads(storage(p)['journal'])
 assert len(saved['records'])==1
 row=saved['records'][0]['rows'][0];assert row['n']==kind and row['q']==quantity and row['p']==price
 emit({'type':'first-use','release':rel,'profession':profession,'work':kind,'condition':condition,'starter':starter,'setup_actions':5,'actions':actions,'required_fields':4,'screens_to_work':2,'setup_s':round(setup,3),'first_record_s':round(time.perf_counter()-t,3),'earned':quantity*price})
 return saved
def calc(p):
 button(p,'Прикинуть заработок').click();d=p.get_by_test_id('earnings-estimate')
 expect(d).to_be_visible()
 return d
def pick(d,pattern,idx=0):
 selects=d.get_by_label('Работа из прайса',exact=True)
 option=selects.nth(idx).locator('option').filter(has_text=re.compile(pattern))
 assert option.count()==1,(pattern,option.all_text_contents())
 selects.nth(idx).select_option(value=option.get_attribute('value'))
def sumtext(d,n): expect(d.get_by_test_id('estimate-total')).to_contain_text(re.compile(n))
def geometry(p,d,role):
 count=0
 for theme in THEMES:
  p.evaluate("(x)=>document.documentElement.dataset.sdelTheme=x",theme)
  for w,h in SIZES:
   p.set_viewport_size({'width':w,'height':h})
   box=d.evaluate("""e=>({w:innerWidth,h:innerHeight,outer:document.documentElement.scrollWidth,left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,inside:e.scrollWidth,client:e.clientWidth,buttons:[...e.querySelectorAll('button,input,select')].map(x=>Math.round(x.getBoundingClientRect().height))})""")
   assert box['outer']<=box['w'] and box['left']>=0 and box['right']<=box['w']+.5 and box['inside']<=box['client']+1,(role,theme,w,h,box)
   assert min(box['buttons'])>=44,(role,theme,w,h,box)
   count+=1
 emit({'type':'geometry','role':role,'checks':count,'themes':list(THEMES),'sizes':[list(x) for x in SIZES],'result':'PASS'})
 p.set_viewport_size({'width':390,'height':844});p.evaluate("document.documentElement.dataset.sdelTheme='green'")
def screenshots(p,name):
 p.screenshot(path=OUT/(name+'.png'),full_page=False)
with TemporaryDirectory() as tmp:
 root=Path(tmp)
 old,old_origin=host(root/'old',BASE);new,new_origin=host(root/'new',ROOT/'web/dist')
 try:
  with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=['--no-sandbox']) as browser:
   # Comparable actions: 5 setup, object, price, plus, qty, save. Fixed fill,
   # not human timing. No older 3.0 numbers are mixed with this comparison.
   common=[('Монтаж дверей','Обычная дверь',800,3),('Электромонтаж','Розетка',250,3),('Сантехника','Монтаж смесителя',600,2),('Плиточные работы','Укладка плитки',400,2)]
   # Resolve exact title from existing catalog (tile title may differ).
   common[3]=('Плиточные работы','Укладка плитки',400,2)
   for rel,origin in [('3.1',old_origin),('3.2',new_origin)]:
    for profession,kind,price,quantity in common:
     ctx=context(browser,origin);p=ctx.new_page();p.goto(origin+'/test-v31/')
     if profession=='Плиточные работы':
      # Existing Russian title is 'Плиточные работы' or 'Плитка'; use exact label in both builds.
      candidates=p.locator('#vaultProfession option').all_text_contents()
      profession=next(x for x in candidates if 'Плит' in x)
     first(p,rel,profession,kind,price,quantity);ctx.close()
   # Same generic line, manual price in both versions: no valid individual
   # Kaliningrad starter rate. 300 is synthetic test input, NOT market advice.
   for rel,origin in [('3.1',old_origin),('3.2',new_origin)]:
    ctx=context(browser,origin);p=ctx.new_page();p.goto(origin+'/test-v31/')
    if rel=='3.2':
     p.locator('#vaultProfession').select_option(label='Малярные работы')
     assert p.get_by_role('button',name=re.compile('^Начать с ориентиром: Калининград')).count()==0
     p.reload()
    saved=first(p,rel,'Малярные работы','Штукатурка',300,3);ctx.close()
    if rel=='3.2':
     row=next(r for r in saved['jobs']['Малярные работы'] if r[0]=='Гипсовая штукатурка стен')
     assert row[1] is None
   # Same machine plaster task, old generic line manual 450 vs verified Sochi
   # distinct line accepted with regional button instead of ordinary submit.
   for rel,origin,kind,starter in [('3.1',old_origin,'Штукатурка',None),('3.2',new_origin,'Машинная штукатурка на станции','Сочи')]:
    ctx=context(browser,origin);p=ctx.new_page();p.goto(origin+'/test-v31/')
    if starter:p.locator('#vaultProfession').select_option(label='Малярные работы');p.locator('#vaultStarterBox').scroll_into_view_if_needed();screenshots(p,'01-regional-offer');p.reload()
    first(p,rel,'Малярные работы',kind,450,3,starter);ctx.close()
   ctx=context(browser,new_origin);p=ctx.new_page()
   p.goto(new_origin+'/test-v31/');expect(p.locator('meta[name=sdel-build-version]')).to_have_attribute('content','3.2')
   first(p,'3.2','Монтаж дверей','Обычная дверь',800,3)
   p.goto(new_origin+'/test-v31/');unlock(p,new=False)
   button(p,'Главная').click()
   screenshots(p,'02-personal-home')
   # Before/after byte equality including vault cipher and drafts.
   before=storage(p);calls=[];p.on('request',lambda req:calls.append(req.url))
   d=calc(p);pick(d,'^Обычная дверь ·');d.get_by_label('Количество',exact=True).fill('1')
   d.get_by_label('Количество участников').select_option('3')
   sumtext(d,r'800\s*₽')
   assert len(d.get_by_test_id('estimate-shares').locator('li').all())==3
   assert re.search(r'266,67',d.get_by_test_id('estimate-shares').inner_text())
   button(d,'+ Работа').click();pick(d,'^Запенивание ·',1);d.get_by_label('Количество',exact=True).nth(1).fill('2,5')
   expect(d.get_by_test_id('estimate-status')).to_contain_text('Неполная сумма')
   d.get_by_label('Количество',exact=True).nth(1).fill('1e3');expect(d.get_by_test_id('estimate-status')).to_contain_text('Количество:')
   d.get_by_label('Количество',exact=True).nth(1).fill('1')
   d.evaluate('e=>e.scrollTop=0');screenshots(p,'03-personal-estimate');geometry(p,d,'personal')
   button(d,'Очистить').click();expect(d.get_by_test_id('estimate-total')).to_have_text('—')
   button(d,'Закрыть').click();expect(d).to_have_count(0)
   for _ in range(10):
    d=calc(p);button(d,'Закрыть').click();expect(d).to_have_count(0)
   assert storage(p)==before and len(calls)==0,(storage(p),before,calls)
   calculator_network_count=len(calls)
   # Offline after previously loading and authorizing: no network from calculator.
   p.wait_for_function('navigator.serviceWorker.controller !== null',timeout=30000);ctx.set_offline(True)
   d=calc(p);pick(d,'^Обычная дверь ·');d.get_by_label('Количество',exact=True).fill('2,5');sumtext(d,r'2[\s\u00a0]*000\s*₽')
   button(d,'Закрыть').click();assert storage(p)==before
   d=calc(p);p.evaluate("document.getElementById('vaultLock').click()");expect(d).to_have_count(0,timeout=30000);expect(p.locator('#vaultPassword')).to_be_visible(timeout=30000)
   unlock(p,new=False);button(p,'Главная').click();d=calc(p);expect(d.get_by_test_id('estimate-total')).to_have_text('—');button(d,'Закрыть').click()
   emit({'type':'personal-estimate','result':'PASS','storage_byte_equal':True,'calculator_network_requests':calculator_network_count,'offline':True,'close_lock_reload':True})
   ctx.close()
   # Test one genuinely new profession and explicit known-window rate.
   for profession,kind,price,starter in [('Натяжные потолки','Монтаж натяжного полотна',210,None),('Монтаж окон','Монтаж окна ПВХ с отливом и подоконником (комплекс)',850,'Краснодар')]:
    ctx=context(browser,new_origin);p=ctx.new_page();p.goto(new_origin+'/test-v31/')
    if starter:profession=next(x for x in p.locator('#vaultProfession option').all_text_contents() if 'окон' in x.lower())
    first(p,'3.2',profession,kind,price,2,starter);ctx.close()
   # Slow and warm offline loading of actual candidate.
   for condition in ('slow','warm-offline'):
    ctx=context(browser,new_origin);p=ctx.new_page();url=new_origin+'/test-v31/'
    if condition=='slow':
     cdp=ctx.new_cdp_session(p);cdp.send('Network.enable')
     cdp.send('Network.emulateNetworkConditions',{'offline':False,'latency':250,'downloadThroughput':128*1024,'uploadThroughput':64*1024,'connectionType':'cellular3g'})
    else:
     p.goto(url);p.wait_for_function('navigator.serviceWorker.controller !== null',timeout=30000);ctx.set_offline(True)
    p.goto(url,wait_until='domcontentloaded',timeout=60000)
    first(p,'3.2','Монтаж дверей','Обычная дверь',800,2,None,condition);ctx.close()
   # Real dashboard modules with synthetic state; no credentials/API.
   pfile=ROOT/'tests/browser-suite/v3-dashboard-ui.py'
   ns={'__file__':str(pfile)}
   exec(pfile.read_text().split('with sync_playwright() as pw:')[0],ns)
   ns['HTML']=ns['HTML'].replace('<main>','<link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/earnings-estimate.css"><meta name="sdel-release" content="test-v31"><main>')
   ns['FIXTURE']=ns['FIXTURE'].replace('v3:true});','v3:true,offlineV31:true,pollMs:600000});').replace("name:'Тестовая компания',object:","name:'Тестовая компания',expiresAt:Math.floor(Date.now()/1000)+3600,object:")
   ns['FIXTURE']=ns['FIXTURE'].replace("kind:'Ручка',unit:'шт.',rate_kopecks:null,active:true}","kind:'Ручка',unit:'шт.',rate_kopecks:null,active:true},{kind:'Ноль',unit:'шт.',rate_kopecks:0,active:true},{kind:'Скрытая',unit:'шт.',rate_kopecks:99999,active:false}")
   ns['FIXTURE']=ns['FIXTURE'].replace("fail:()=>failNextSave=true","fail:()=>failNextSave=true,snapshot:()=>clone({reports,plans,payments,catalog:catalog(),audit}), expire:()=>dashboard.enter({id:'c',user:me,role,name:'Тестовая компания',expiresAt:1})")
   for role in ('master','lead'):
    ctx,p=ns['setup'](browser,role,width=390,extended=True);ns['contains'](p,'Мой заработок' if role=='master' else 'Управление компанией')
    screenshots(p,'04-'+role+'-home')
    baseline=p.evaluate('fixture.snapshot()');raw=p.evaluate('JSON.stringify(localStorage)');rc=p.evaluate('calls.length');req=[];p.on('request',lambda r:req.append(r.url))
    d=calc(p);pick(d,'^Дверь ·');d.get_by_label('Количество',exact=True).fill('6');d.get_by_label('Количество участников').select_option('2');sumtext(d,r'4[\s\u00a0]*800\s*₽')
    assert '2400' in ''.join(d.get_by_test_id('estimate-shares').inner_text().split())
    button(d,'+ Работа').click();pick(d,'^Ноль ·',1);expect(d.get_by_test_id('estimate-status')).to_be_empty()
    button(d,'+ Работа').click();pick(d,'^Ручка ·',2);expect(d.get_by_test_id('estimate-status')).to_contain_text('Без расценки: 1')
    assert d.get_by_label('Работа из прайса').first.locator('option').filter(has_text='Скрытая').count()==0
    d.evaluate('e=>e.scrollTop=0');screenshots(p,'05-'+role+'-estimate');geometry(p,d,role)
    button(d,'Закрыть').click()
    for _ in range(10):
     d=calc(p);button(d,'Закрыть').click();expect(d).to_have_count(0)
    assert p.evaluate('fixture.snapshot()')==baseline and p.evaluate('JSON.stringify(localStorage)')==raw
    assert p.evaluate('calls.length')==rc and len(req)==0,(p.evaluate('calls.slice('+str(rc)+')'),req)
    ctx.set_offline(True);d=calc(p);expect(d.get_by_role('status').first).to_contain_text('ранее загруженный прайс');pick(d,'^Дверь ·');sumtext(d,r'800\s*₽')
    p.evaluate('fixture.expire()');expect(d).to_have_count(0,timeout=5000)
    assert p.get_by_role('button',name='Прикинуть заработок').count()==0
    assert p.evaluate('fixture.snapshot()')==baseline
    emit({'type':'corporate-estimate','role':role,'result':'PASS','no_rpc':True,'no_network':True,'no_storage':True,'offline':True,'expired_session_closes':True})
    ctx.close()
 finally:old.shutdown();new.shutdown()
