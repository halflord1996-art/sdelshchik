"""V3 appearance on the actual built entry pages, local Chromium only.
Each request is intercepted; business RPCs use the existing isolated PGlite
bridge and synthetic Auth. Nothing is sent to any deployed service.
Build with VITE_SDELSHCHIK_PROFILE=test-v3
VITE_SUPABASE_URL=https://abcdefghijklmno12345.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture.
Use SDEL_V3_TEST_DIST and CHROMIUM_BIN as needed.
"""
from pathlib import Path
import importlib.util
import os,json,re
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect

spec=importlib.util.spec_from_file_location('acceptance_fixture',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
DIST=qa.DIST
BASE='https://sdelshchik.ru'
THEMES=('green','light','dark','emerald')
KEY='sdelshchik-test-v3-theme'
PROD='sdelshchik-production-v3-theme'
CONTROL='#sdel-appearance-theme'
SENTINELS={'sdelshchik-preview-v2':'old-production-journal-sentinel','sdelshchik-preview-v2-draft':'old-production-draft-sentinel',PROD:'light'}

MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}
def static_route(r):
    url=urlsplit(r.request.url)
    # Exact browser path, but only local files; never use the public network.
    if url.scheme!='https' or url.hostname!='sdelshchik.ru':return r.abort()
    path=url.path
    release='test-v3'
    if path.startswith('/preview/'):release='preview'
    elif not path.startswith('/test-v3/'):return r.abort()
    p=(DIST/(path.removeprefix('/'+release+'/') or 'index.html')).resolve()
    if not p.is_relative_to(DIST) or not p.is_file():return r.fulfill(status=404,body='missing')
    if release=='preview' and p.suffix=='.html':
        # Isolated fixture for production-v3 marker handoff; actual production
        # bundle/DB publishing is outside this test's scope.
        body=p.read_text(encoding='utf-8')
        marker='' if url.query=='v2=1' else '<meta name="sdel-release" content="production-v3">'
        body=body.replace('<meta name="sdel-release" content="test-v3">',marker)
        return r.fulfill(body=body,content_type=MIME[p.suffix])
    return r.fulfill(path=p,content_type=MIME.get(p.suffix,'application/octet-stream'))

def assert_theme(p,theme):
    expect(p.locator('html')).to_have_attribute('data-sdel-theme',theme)
    expect(p.locator(CONTROL)).to_have_value(theme)
    assert p.locator(CONTROL).is_visible()
    assert p.locator(CONTROL).evaluate('(el)=>el.getBoundingClientRect().height')>=44
    assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth+1')

# Compute WCAG contrast against solid/gradient backgrounds for representative
# actual visible text and controls. For gradients test every RGB stop.
CONTRAST_JS=r"""
(selectors)=>{
 const parse=s=>[...String(s).matchAll(/rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)/g)]
   .map(m=>[+m[1],+m[2],+m[3],m[4]==null?1:+m[4]]);
 const L=c=>c.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
 const ratio=(a,b)=>(Math.max(L(a),L(b))+.05)/(Math.min(L(a),L(b))+.05);
 function bg(e){while(e){const s=getComputedStyle(e),g=parse(s.backgroundImage).filter(x=>x[3]===1);
   if(g.length)return g; const c=parse(s.backgroundColor)[0];if(c&&c[3]===1)return [c];e=e.parentElement;}return [[255,255,255,1]];}
 const values=[];
 for(const selector of selectors){
  const es=[...document.querySelectorAll(selector)].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.disabled).slice(0,3);
  for(const e of es){const fg=parse(getComputedStyle(e).color)[0]; if(!fg)continue;
   values.push({selector,ratio:Math.min(...bg(e).map(c=>ratio(fg,c))),fg:fg.slice(0,3),bg:bg(e).map(c=>c.slice(0,3))});}
 }
 return values;
}"""
def assert_contrast(p, selectors, include_green=True):
    if p.locator('html').get_attribute('data-sdel-theme')=='green' and not include_green:return
    # Disabled controls are intentionally excluded. Main text meets 4.5:1,
    # stronger than the large-text minimum of 3:1.
    checks=p.evaluate(CONTRAST_JS,selectors)
    assert checks
    errors=[x for x in checks if x['ratio']<4.5]
    assert not errors,errors

def choose(p,theme):
    p.locator(CONTROL).select_option(theme)
    assert_theme(p,theme)

def public_entry(browser):
    context=browser.new_context(viewport={'width':390,'height':844})
    context.route('**/*',static_route)
    page=context.new_page()
    page.add_init_script('if(location.origin==="https://sdelshchik.ru")for(const [k,v] of Object.entries('+json.dumps(SENTINELS)+'))if(localStorage.getItem(k)===null)localStorage.setItem(k,v)')
    page.goto(BASE+'/test-v3/')
    assert_theme(page,'green')
    page.locator('#firstName').fill('Мастер оформления QA')
    page.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click()
    expect(page.locator('#home')).to_be_visible()
    for theme in THEMES:
        choose(page,theme)
        assert_contrast(page,['body','main>h1','#home section','#home .big','#home small','#home button',CONTROL])
        # Ensure quick entry and fixed bottom navigation remain available.
        page.locator('nav').get_by_role('button',name='Работа',exact=True).click()
        expect(page.locator('#day')).to_be_visible()
        assert_contrast(page,['#day section','#day input','#day button','.quickPrice','nav button',CONTROL])
        page.locator('nav').get_by_role('button',name='Главная',exact=True).click()
    choose(page,'emerald')
    page.screenshot(path='/tmp/sdel-theme-personal.png',full_page=False)
    page.reload();assert_theme(page,'emerald')
    for path in ['team.html?open=lead','team.html?open=join','feedback.html','former.html']:
        page.goto(BASE+'/test-v3/'+path);assert_theme(page,'emerald')
        assert_contrast(page,['body','header','header h1','header p','header a','section',CONTROL])
    assert page.evaluate('(kv)=>Object.entries(kv).every(([k,v])=>localStorage.getItem(k)===v)',SENTINELS)
    assert page.evaluate('(key)=>localStorage.getItem(key)',KEY)=='emerald'
    page.goto(BASE+'/preview/')
    assert_theme(page,'light')
    choose(page,'dark')
    assert page.evaluate('(key)=>localStorage.getItem(key)',KEY)=='emerald'
    page.goto(BASE+'/preview/?v2=1')
    expect(page.locator(CONTROL)).to_have_count(0)
    assert page.evaluate('(key)=>localStorage.getItem(key)',PROD)=='dark'
    page.goto(BASE+'/test-v3/')
    assert_theme(page,'emerald')
    # Storage corruption safely falls back to green; no writes to journal keys.
    page.evaluate('(key)=>localStorage.setItem(key,"invalid-theme")',KEY)
    page.reload();assert_theme(page,'green')
    print('PASS public personal 390px: 4 themes, work controls, contrast, persisted reload + all four page navigations; release marker isolation and bad value fallback',flush=True)
    context.close()

def actual_team(browser,db):
    s=qa.Suite()
    flow=qa.BrowserScenario(db,s,browser)
    lead=flow.l;master=flow.m
    flow.open_lead()
    for theme in THEMES:
        choose(lead,theme)
        assert_contrast(lead,['body','header','header h1','.crew-content section','.v3-number','.crew-card','.crew-content button',CONTROL])
        for page in ('Мастера','Прайс','Финансы','Главная'):
            qa.nav(lead,page)
            assert_contrast(lead,['.crew-content section','.crew-card','.crew-content input','.crew-content button','.v3-number','nav.crew-bottom button'])
    choose(lead,'dark');lead.reload();flow.open_dashboard(lead);assert_theme(lead,'dark')
    link=flow.issue_invite('Влад Browser QA');flow.master=flow.use_invite(master,link)
    db.rpc(flow.lead,'v3_catalog_upsert',p_crew=flow.crew,p_kind=flow.kind,p_unit='шт',p_rate_kopecks=80000,p_active=True)
    obj=db.rpc(flow.lead,'v3_create_object',p_crew=flow.crew,p_name=flow.object)
    db.rpc(flow.lead,'crew_set_plan',p_object=obj,p_kind=flow.kind,p_qty=5,p_unit='шт')
    master.reload();flow.open_dashboard(master)
    for theme in THEMES:
        choose(master,theme)
        qa.nav(master,'Объекты')
        box=flow.dashboard(master)
        qa.btn(master,flow.object,box).click()
        expect(box.locator('progress.v3-progress')).to_be_visible()
        assert_contrast(master,['body','.crew-content section','.crew-muted','.crew-list li','.v3-plan p','nav.crew-bottom button',CONTROL])
        for page in ('Главная','История','Прайс','Финансы'):
            qa.nav(master,page)
            assert_contrast(master,['.crew-content section','.crew-card','.crew-earn','.crew-content button','.v3-number','nav.crew-bottom button'])
    choose(master,'emerald')
    master.screenshot(path='/tmp/sdel-theme-master.png',full_page=False)
    master.reload();flow.open_dashboard(master);assert_theme(master,'emerald')
    assert_theme(lead,'dark')
    print('PASS real built leader/master with local SQL and synthetic Auth: four themes, company navigation, object plan, finance controls, reload, independent device themes',flush=True)
    for c in (flow.c,flow.mctx,flow.pctx,flow.outctx):c.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
            public_entry(browser)
            db=qa.DB()
            try:actual_team(browser,db)
            finally:db.close()
