"""Local browser reproduction of empty custom profession and unreadable draft."""
from pathlib import Path
import json, os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

WEB=Path(os.environ['SDEL_WEB_ROOT']) if os.environ.get('SDEL_WEB_ROOT') else Path(__file__).resolve().parents[2]/'web'
BASE='http://127.0.0.1:4173'
BAD='{"broken":true}'
def route_asset(route):
    u=urlsplit(route.request.url)
    if f'{u.scheme}://{u.netloc}'!=BASE:
        route.abort();return
    name=u.path.rsplit('/',1)[-1] or 'index.html'
    path=WEB/('assets/'+name if '/assets/' in u.path else name)
    if not path.is_file():
        route.fulfill(status=404,body='Not found');return
    route.fulfill(path=path,content_type={'html':'text/html','css':'text/css','js':'application/javascript'}.get(name.rsplit('.',1)[-1],'text/plain'))

with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),headless=True,args=['--no-sandbox'])
    for release,key in [('test-v3','sdelshchik-test-v3-personal'),('preview','sdelshchik-preview-v2')]:
        if os.environ.get('SDEL_WEB_ROOT') and release!='test-v3':continue
        c=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,accept_downloads=True)
        c.route('**/*',route_asset)
        seed={key:json.dumps({'rates':[['Обычная дверь',800,'двер']],'jobs':{'1':[]},'activeJob':'1','records':[],'payments':[],'catalogVersion':4}),
              key+'-draft-1':BAD}
        c.add_init_script(script=f'''if(!localStorage.getItem({json.dumps(key)})) for (const [k,v] of Object.entries({json.dumps(seed)})) localStorage.setItem(k,v)''')
        page=c.new_page()
        page.on('dialog',lambda d:d.accept())
        page.goto(f'{BASE}/{release}/')
        expect(page.locator('#jobTitle')).to_have_text('1')
        expect(page.locator('#emptyCatalog')).to_be_visible()
        expect(page.locator('#draftRecovery')).to_be_visible()
        with page.expect_download() as download:
            page.get_by_role('button',name='Скачать старый черновик',exact=True).click()
        assert json.loads(Path(download.value.path()).read_text())['raw']==BAD
        page.get_by_role('button',name='Начать новый черновик',exact=True).click()
        expect(page.locator('#draftRecovery')).to_be_hidden()
        assert page.evaluate("""([prefix,bad])=>Object.keys(localStorage).some(k=>k.startsWith(prefix+'-protected-draft-archive-')&&JSON.parse(localStorage.getItem(k)).raw===bad)""",[key,BAD])
        page.get_by_role('button',name='Выбрать направление',exact=True).click()
        page.get_by_role('button',name='Монтаж дверей',exact=True).click()
        expect(page.locator('#jobTitle')).to_have_text('Монтаж дверей')
        for _ in range(4):page.get_by_role('button',name='Увеличить: Обычная дверь').click()
        expect(page.locator('#total')).to_contain_text('3')
        page.locator('#site').fill('Клевер QA')
        page.locator('#saveWorks').click()
        data=page.evaluate('(k)=>JSON.parse(localStorage.getItem(k))',key)
        assert len(data['records'])==1 and data['records'][0]['rows'][0]['q']==4
        assert data['records'][0]['rows'][0]['p']==800
        page.reload()
        page.get_by_role('button',name='История',exact=True).click()
        expect(page.locator('#records')).to_contain_text('Клевер QA')
        print(f'PASS {release}: download, archive exact bytes, new draft, catalog, 4×800 save, reload')
        c.close()
    b.close()
