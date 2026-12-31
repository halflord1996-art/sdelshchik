"""Exact test-v31 artifact, official-origin route interception; no external requests,
no actual CAPTCHA tokens or Auth. Use after the localhost personal-layout suite.
"""
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
import sys
source=Path(__file__).with_name('v31-onboarding-layout.py').resolve()
exec(compile(source.read_text().split('parser=argparse.ArgumentParser()')[0],str(source),'exec'))
base='https://sdelshchik.ru/test-v31/'
dist=Path(sys.argv[1]).resolve()
def route(r):
    u=urlsplit(r.request.url)
    if r.request.url.startswith(base):
        f=(dist/(u.path.removeprefix('/test-v31/') or 'index.html')).resolve()
        if not f.is_relative_to(dist) or not f.is_file():return r.fulfill(status=404,body='fixture missing')
        return r.fulfill(path=f,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'}.get(f.suffix,'application/octet-stream'))
    if r.request.url.startswith('https://js.hcaptcha.com/1/api.js'):
        cb=parse_qs(u.query)['onload'][0]
        body="""window.hcaptcha={render(m,o){let f=document.createElement('iframe');f.title='dimension fixture';f.style.border='0';f.width=o.size==='compact'?158:303;f.height=o.size==='compact'?138:78;m.appendChild(f);return 1},reset(){},remove(){document.querySelector('iframe[title="dimension fixture"]')?.remove()}};window[%r]();"""%cb
        return r.fulfill(status=200,content_type='application/javascript',body=body)
    return r.abort()
count=0
with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
    c=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block')
    c.route('**/*',route);page=c.new_page()
    for path,form in [('team.html?open=lead','#auth-form'),('team.html?open=join','#join-form')]:
        page.goto(base+path)
        expect(page.locator(form)).to_be_visible()
        for w,h in SIZES:
            page.set_viewport_size({'width':w,'height':h})
            for theme in THEMES:
                set_theme(page,theme)
                assert check_layout(page,False,False,(w,h,theme,path))
                f=page.locator('iframe[title="dimension fixture"]')
                expect(f).to_be_visible()
                box=f.bounding_box();assert box['x']+box['width']<=w+1
                count+=1
        print('PASS official-origin team matrix',path,count,flush=True)
    c.close()
assert count==48
print('PASS 48/48 exact test-v31 forms with all external requests intercepted, dimension fixture only')
