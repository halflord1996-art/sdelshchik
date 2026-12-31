"""Repeatable first-use comparison for the published 3.0 and previous 3.1
static releases and a locally built/PWA-packaged candidate. No backend access.
Times are machine/Playwright measurements with fixed typing delays, not human
usability evidence. Every measured persona starts in a fresh browser context.
"""
import argparse,functools,http.server,json,os,shutil,threading,time
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
PERSONAS=[
 ('двери','QA Влад','Монтаж дверей','Обычная дверь',3,800,False),
 ('электрика','QA Игорь','Электромонтаж','Розетка',3,250,False),
 ('сантехника','QA Павел','Сантехника','Монтаж смесителя',2,600,False),
 ('отделка','QA Олег','Малярные работы','Покраска стен',5,200,False),
 ('новичок','QA Лена','Монтаж дверей','Обычная дверь',1,800,True),
]
PASSWORD='QA pass 2026!'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
def visible(p,selector):return p.locator(selector).is_visible()
def serve(path):
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=path))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    return server,f'http://127.0.0.1:{server.server_port}'
def first(p,profile,persona,condition,instant=False):
    kind,name,profession,item,qty,price,novice=persona
    delay=150 if novice else 60
    actions=0
    def click(el):
        nonlocal actions
        el.click();actions+=1
    def select(el,value):
        nonlocal actions
        el.select_option(label=value);actions+=1
    def type_into(el,value):
        nonlocal actions
        if instant:el.fill(str(value))
        else:el.fill('');el.press_sequentially(str(value),delay=delay)
        actions+=1
    started=time.perf_counter()
    gate=('#vaultName' if profile!='3.0' else '#firstName')
    expect(p.locator(gate)).to_be_visible(timeout=30000)
    ready=time.perf_counter()
    if profile=='3.0':
        if novice:
            click(p.locator('#welcomeJobs').get_by_role('button',name=profession,exact=True))
            expect(p.locator('#firstName')).to_be_focused()
        type_into(p.locator('#firstName'),name)
        click(p.locator('#welcomeJobs').get_by_role('button',name=profession,exact=True))
        click(p.locator('nav').get_by_role('button',name='Работа',exact=True))
        screens,fields=3,2
    else:
        compact=profile=='3.1-new'
        if not novice:type_into(p.locator('#vaultName'),name)
        if compact:select(p.locator('#vaultProfession'),profession)
        type_into(p.locator('#vaultPassword'),PASSWORD)
        type_into(p.locator('#vaultRepeat'),PASSWORD)
        if novice:
            click(p.locator('#vaultSubmit'))
            assert visible(p,'#sdel-personal-gate')
            assert p.locator('#vaultName').evaluate('e=>!e.validity.valid')
            assert p.evaluate("!Object.keys(localStorage).some(k=>k.includes(':vault:'))")
            type_into(p.locator('#vaultName'),name)
        click(p.locator('#vaultSubmit'))
        expect(p.locator('#sdel-personal-gate')).to_have_count(0,timeout=30000)
        if not compact:
            type_into(p.locator('#firstName'),name)
            click(p.locator('#welcomeJobs').get_by_role('button',name=profession,exact=True))
            click(p.locator('nav').get_by_role('button',name='Работа',exact=True))
        screens,fields=(2,4) if compact else (4,5)
    expect(p.locator('#day')).to_be_visible()
    expect(p.locator('#jobTitle')).to_have_text(profession)
    setup=time.perf_counter()
    setup_actions=actions
    # Every scenario enters the same minimal paid work: object, rate, quantity,
    # single save. Rates are explicit test input, not presumed market prices.
    type_into(p.locator('#site'),'QA объект')
    type_into(p.get_by_label('Расценка: '+item,exact=True),price)
    click(p.get_by_role('button',name='Увеличить: '+item,exact=True))
    if qty!=1:
        field=p.locator('#rows .entry input[type=number]').nth(0)
        field.fill(str(qty));actions+=1
    click(p.locator('#saveWorks'))
    expect(p.locator('#home')).to_be_visible(timeout=15000)
    saved=time.perf_counter()
    key='sdelshchik-preview-v2' if profile=='3.0' else 'sdelshchik-test-v31-personal'
    actual=p.evaluate('key=>JSON.parse((window.__SDEL_PERSONAL_STORE__||localStorage).getItem(key))',key)
    assert actual['name']==name and len(actual['records'])==1,actual
    row=actual['records'][0]['rows'][0]
    assert actual['records'][0]['job']==profession and row['q']==qty and row['p']==price and row['n']==item,row
    assert row['q']*row['p']==qty*price
    if profile!='3.0':
        assert p.evaluate("(key)=>localStorage.getItem(key)===null&&Object.values(localStorage).every(v=>!v.includes('QA объект'))",key)
    return {'release':profile,'persona':kind,'condition':condition,'typing':'instant-fill' if instant else f'{delay}ms/key','setup_actions':setup_actions,'actions':actions,
      'fields':fields,'screens_to_work':screens,'ui_wait_s':round(ready-started,2),
      'setup_s':round(setup-ready,2),'first_record_s':round(saved-ready,2),'earned':qty*price}

parser=argparse.ArgumentParser()
parser.add_argument('v30',type=Path,help='published 3.0 preview directory')
parser.add_argument('old31',type=Path,help='published 3.1 test-v31 before interface improvement')
parser.add_argument('new31',type=Path,help='packaged 3.1 candidate')
parser.add_argument('--output',type=Path)
parser.add_argument('--instant',action='store_true',help='measure automation lower bound using direct field fill, not human typing')
parser.add_argument('--new-only',action='store_true',help='optional faster incremental check of candidate only')
args=parser.parse_args();results=[]
with TemporaryDirectory() as tmp:
    path=Path(tmp)
    versions={'3.0':(args.v30,'preview'),'3.1-old':(args.old31,'test-v31'),'3.1-new':(args.new31,'test-v31')}
    servers={}
    for key,(directory,route) in versions.items():
        root=path/key;root.mkdir()
        shutil.copytree(directory,root/route)
        servers[key]=(*serve(root),route)
    try:
        with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
            chosen=['3.1-new'] if args.new_only else list(versions)
            cases=[(version,persona,'normal') for version in chosen for persona in PERSONAS]
            cases += [('3.1-new',PERSONAS[0],'slow'),('3.1-new',PERSONAS[2],'warm-offline')]
            for version,persona,condition in cases:
                _,origin,route=servers[version]
                ctx=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
                ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
                p=ctx.new_page()
                if condition=='slow':
                    cdp=ctx.new_cdp_session(p);cdp.send('Network.enable')
                    cdp.send('Network.emulateNetworkConditions',{'offline':False,'latency':250,'downloadThroughput':128*1024,'uploadThroughput':64*1024,'connectionType':'cellular3g'})
                url=origin+'/'+route+'/'
                if condition=='warm-offline':
                    p.goto(url);p.wait_for_function('navigator.serviceWorker.controller !== null',timeout=30000)
                    ctx.set_offline(True)
                t=time.perf_counter()
                p.goto(url,wait_until='domcontentloaded',timeout=60000)
                load_s=time.perf_counter()-t
                result=first(p,version,persona,condition,args.instant)
                result['navigation_s']=round(load_s+result['ui_wait_s'],2)
                result['total_from_navigation_s']=round(result['navigation_s']+result['first_record_s'],2)
                results.append(result)
                print(json.dumps(result,ensure_ascii=False),flush=True)
                ctx.close()
    finally:
        for server,_,_ in servers.values():server.shutdown()
if args.output:args.output.write_text(json.dumps(results,ensure_ascii=False,indent=2)+'\n')
assert len(results)==(7 if args.new_only else 17)
