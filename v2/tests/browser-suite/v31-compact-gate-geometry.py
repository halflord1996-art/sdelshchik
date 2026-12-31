"""Measure scroll needed to fully expose the first-use action in a packaged
3.1 build. Browser viewport emulation only, no actual backend/device."""
import argparse,functools,http.server,json,math,os,shutil,threading
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
SIZES=((320,568),(360,800),(375,812),(390,844),(430,932),(1366,900))
THEMES=('green','light','dark','emerald')
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
parser=argparse.ArgumentParser()
parser.add_argument('build',type=Path)
parser.add_argument('--output',type=Path)
parser.add_argument('--baseline',action='store_true')
args=parser.parse_args();results=[]
with TemporaryDirectory() as temp:
    shutil.copytree(args.build,Path(temp)/'test-v31')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=temp))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    origin=f'http://127.0.0.1:{server.server_port}'
    base=origin+'/test-v31/'
    try:
        with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
            for theme in THEMES:
                for w,h in SIZES:
                    c=b.new_context(viewport={'width':w,'height':h},is_mobile=w<500,has_touch=w<500)
                    c.add_init_script("localStorage.setItem('sdelshchik-test-v31-theme', "+json.dumps(theme)+")")
                    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
                    p=c.new_page();p.goto(base)
                    expect(p.locator('#vaultSubmit')).to_be_visible()
                    expect(p.locator('html')).to_have_attribute('data-sdel-theme',theme)
                    p.evaluate('scrollTo(0,0)')
                    result=p.evaluate("""()=>{
                      const rect=e=>{const r=e.getBoundingClientRect();return {top:Math.round(r.top+scrollY),bottom:Math.round(r.bottom+scrollY),height:Math.round(r.height),width:Math.round(r.width),font:getComputedStyle(e).fontSize}};
                      const selectors=['#sdel-personal-gate','#sdel-personal-gate h1','.vault-intro','.vault-company-links','.vault-browser-note','#sdel-personal-gate form','#sdel-personal-gate h2','.vault-privacy','#vaultName','#vaultProfession','#vaultPassword','#vaultRepeat','#vaultPasswordHint','#vaultSubmit'];
                      const elements=Object.fromEntries(selectors.map(s=>[s,rect(document.querySelector(s))]));
                      const controls=[...document.querySelectorAll('#sdel-personal-gate a,#sdel-personal-gate input,#sdel-personal-gate select,#vaultSubmit')].filter(e=>e.getBoundingClientRect().height>0).map(e=>({name:e.id||e.textContent,size:rect(e)}));
                      const button=elements['#vaultSubmit'];
                      const requiredFields=[...document.querySelectorAll('#sdel-personal-gate input[required],#sdel-personal-gate select[required]')].map(e=>e.id);
                      return {width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,scrollToButton:Math.max(0,Math.ceil(button.bottom-innerHeight)),warningBeforeSubmit:elements['#vaultPasswordHint'].bottom<=button.top,requiredFields,controls,elements};
                    }""")
                    result.update({'theme':theme,'screen':f'{w}x{h}','desktop':w>=500})
                    results.append(result)
                    print(json.dumps(result,ensure_ascii=False),flush=True)
                    if not args.baseline:
                        assert result['documentWidth']<=w,(w,theme,result['documentWidth'])
                        assert result['warningBeforeSubmit']
                        assert result['requiredFields']==['vaultName','vaultProfession','vaultPassword','vaultRepeat']
                        assert all(x['size']['height']>=44 and x['size']['width']>=44 for x in result['controls'])
                        assert all(int(float(x['size']['font'].rstrip('px')))>=16 for x in result['controls'] if x['name'] in result['requiredFields'])
                        # At a conventional mobile viewport all four inputs and CTA
                        # should fit. 320x568 may need short natural scrolling, never
                        # shrink touch targets / hide warning to fit a tiny height.
                        assert result['scrollToButton']<=(160 if w==320 else 0 if w>=360 else 160),(w,theme,result['scrollToButton'])
                    c.close()
    finally:server.shutdown()
if args.output:args.output.write_text(json.dumps(results,ensure_ascii=False,indent=2)+'\n')
assert len(results)==24
print('PASS geometry matrix' if not args.baseline else 'BASELINE measured',len(results),flush=True)
