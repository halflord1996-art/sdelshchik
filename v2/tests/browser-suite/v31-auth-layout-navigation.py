"""Regression of widget layout and return path. The iframe is a dimension-only
fixture (does NOT issue a token or test actual authentication).
Usage: python v31-auth-layout-navigation.py [BEFORE_BUILD] AFTER_BUILD
"""
import os, sys
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

origin='https://sdelshchik.ru'
if __name__=='__main__':
    names=('after',) if len(sys.argv)==2 else ('before','after')
    paths=dict(zip(names,map(lambda p:Path(p).resolve(),sys.argv[1:])))
    with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
        for name in names:
            for theme in ('green','light','dark','emerald'):
                context=browser.new_context(viewport={'width':1366,'height':900},service_workers='block')
                def route(r):
                    url=r.request.url
                    if url.startswith(origin+'/test-v31/'):
                        path=(paths[name]/urlparse(url).path.removeprefix('/test-v31/')).resolve()
                        if not path.is_relative_to(paths[name]) or not path.is_file():return r.fulfill(status=404,body='fixture missing')
                        return r.fulfill(path=path,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}.get(path.suffix,'application/octet-stream'))
                    if url.startswith('https://js.hcaptcha.com/1/api.js'):
                        cb=parse_qs(urlparse(url).query)['onload'][0]
                        # Layout only, no callback, no token, no server request.
                        body="""window.hcaptcha={render(m,o){let f=document.createElement('iframe');f.title='dimension fixture';f.style.border='0';f.width=o.size==='compact'?158:303;f.height=o.size==='compact'?138:78;m.appendChild(f);return 1},reset(){},remove(){document.querySelector('iframe[title="dimension fixture"]')?.remove()}};window[%r]();"""%cb
                        return r.fulfill(status=200,content_type='application/javascript',body=body)
                    return r.abort()
                context.route('**/*',route)
                p=context.new_page()
                p.goto(origin+'/test-v31/team.html?open=lead')
                frame=p.locator('iframe[title="dimension fixture"]')
                expect(frame).to_be_visible(timeout=15000)
                p.locator('html').evaluate('(el,t)=>el.setAttribute("data-sdel-theme",t)',theme)
                p.set_viewport_size({'width':320,'height':568})
                box=frame.bounding_box()
                right=box['x']+box['width']
                p.locator('#cancel-login').click()
                if name=='after':
                    p.wait_for_url('**/test-v31/index.html')
                    assert right<=320,(theme,right)
                    expect(p.locator('#sdel-personal-gate')).to_be_visible()
                else:
                    assert right>320,(theme,right)
                    assert '/team.html' in p.url,p.url
                print(name,theme,'iframe right=',right,'personal route=',p.url.endswith('/index.html'),flush=True)
                context.close()
