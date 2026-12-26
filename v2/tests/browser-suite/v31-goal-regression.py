"""Chromium: render actual statistics module; synthetic monthly rows, no network/DB."""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server,functools,threading,os,shutil,re
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
with TemporaryDirectory() as tmp:
 root=Path(tmp)
 for file in ROOT.joinpath('web').iterdir():
  if file.suffix in ('.js','.css') and file.name!='vite.config.js':shutil.copyfile(file,root/file.name)
 (root/'index.html').write_text('''<!doctype html><meta charset="utf-8"><script type="module">
 import {mountStatistics} from './statistics.js';import {financePeriod} from './v3-leader.js';
 window.showGoal=amount=>document.body.replaceChildren(mountStatistics({rows:[{date:financePeriod('month').start,object:'QA',amount,items:[]}],scope:'company',scale:100,goal:100000}));showGoal(4850000);
 </script><body></body>''')
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp));threading.Thread(target=server.serve_forever,daemon=True).start()
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
  p=b.new_page(viewport={'width':360,'height':800});p.goto(f'http://127.0.0.1:{server.server_port}/');
  for earnings,percent,remaining in [(4850000,'48,5%','51 500'),(4250000,'42,5%','57 500'),(12500000,'125%','0')]:
   p.evaluate('amount=>showGoal(amount)',earnings)
   expect(p.get_by_test_id('stat-goal-progress')).to_contain_text(percent)
   expect(p.get_by_test_id('stat-goal-remaining')).to_have_text(re.compile(r'^Осталось '+remaining.replace(' ',r'\s*')+r'\s*₽$'))
   print('PASS',earnings,percent,remaining)
 server.shutdown()
