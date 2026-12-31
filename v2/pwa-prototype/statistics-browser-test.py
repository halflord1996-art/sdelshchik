"""Local built personal UI and company dashboard with injected synthetic read-only snapshot.
No database connections; this does not verify physical devices or Supabase auth/RLS.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server,functools,threading,os,shutil,re
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass

def amount(page,testid): return re.sub(r'[^0-9,]','',page.get_by_test_id(testid).inner_text())
def button(page,label):return page.get_by_role('button',name=label,exact=True)
def custom(page,start='2026-12-01',end='2026-12-31'):
 button(page,'Период').click();page.get_by_label('Начало периода').fill(start);page.get_by_label('Конец периода').fill(end)

FIXTURE='''<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="sdel-release" content="test-v31"><link rel="stylesheet" href="./style.css"><link rel="stylesheet" href="./statistics.css"><link rel="stylesheet" href="./theme.css"></head><body><main><div id="dashboard"></div></main><script type="module">
import {setupCrewDashboard} from './crew-dashboard.js';
const accr=(report_id,user_id,work_date,amount_kopecks,kind)=>({report_id,user_id,work_date,amount_kopecks,object_id:'a',object_name:'QA Клевер',status:'confirmed',unknown_count:0,items:[{kind,quantity:1,rate_kopecks:80000,unit:'шт.'}]});
const rows=[accr('1','qa-master','2026-12-01',26667,'QA Дверь'),accr('2','qa-master','2026-12-02',240000,'QA Пена'),accr('3','qa-other','2026-12-02',999000,'QA ЧУЖАЯ'),accr('4','qa-master','2026-11-29',80000,'QA Дверь')];
const dash=setupCrewDashboard({mount:document.getElementById('dashboard'),namespace:'qa-isolated-statistics',callback:location.href,v3:true,pollMs:300000,back(){},manage(){},rpc(){throw Error('No database in QA');},snapshot:async (id,user)=>({state:{my_user_id:user,my_role:'member',members:[],reports:[],objects:[{id:'a',name:'QA Клевер'}]},company:{enabled:true,has_recovery:true,catalog:[]},finance:{accruals:rows,members:[{user_id:user,paid_kopecks:10000,balance_kopecks:0}]},notifications:{unread:0}})});
window.qaUser=id=>dash.enter({id:'qa-crew',user:id,name:'QA',role:'member',anonymous:true});qaUser('qa-master');
</script></body></html>'''


def unlock(page, create=False):
    page.wait_for_selector('#vaultPassword', state='visible', timeout=60000)
    if create:
        if page.locator('#vaultProfile').is_visible():page.locator('#vaultProfile').select_option('')
        page.locator('#vaultName').fill('QA Личный профиль')
        if page.locator('#vaultProfession').is_visible():page.locator('#vaultProfession').select_option(label='Монтаж дверей')
    page.locator('#vaultPassword').fill('qa-local-vault-password-2026')
    if create: page.locator('#vaultRepeat').fill('qa-local-vault-password-2026')
    page.locator('#vaultSubmit').click()
    page.wait_for_selector('#vaultLock', state='visible', timeout=60000)

with TemporaryDirectory() as tmp:
 root=Path(tmp);shutil.copytree(ROOT/'web/dist',root/'test-v31')
 fixture=root/'fixture';fixture.mkdir()
 for file in ROOT.joinpath('web').iterdir():
  if file.suffix in ('.js','.css') and file.name!='vite.config.js':shutil.copyfile(file,fixture/file.name)
 (fixture/'index.html').write_text(FIXTURE)
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp));threading.Thread(target=server.serve_forever,daemon=True).start()
 base=f'http://127.0.0.1:{server.server_port}'
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
  ctx=browser.new_context(viewport={'width':360,'height':800},timezone_id='Europe/Kaliningrad');p=ctx.new_page()
  errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
  p.goto(base+'/test-v31/');unlock(p,True)
  for date,quantity,site,crew in [('2026-12-01','4','QA Клевер','1'),('2026-12-03','3','QA '+('Очень длинный объект '*4).strip(),'2')]:
   button(p,'Работа').click();p.locator('#site').fill(site);p.locator('#crewCount').select_option(crew)
   if not p.locator('#workDetails').evaluate('(x)=>x.open'):p.locator('#workDetails summary').click()
   p.locator('#date').fill(date);button(p,'Увеличить: Обычная дверь').click()
   p.locator('#rows .entry input[type=number]').nth(0).fill(quantity)
   p.locator('#rows .entry input[type=number]').nth(1).fill('800')
   p.locator('#saveWorks').click()
  button(p,'Главная').click();button(p,'Моя статистика').click();custom(p)
  assert amount(p,'stat-total')=='4400',p.get_by_test_id('stat-total').inner_text()
  expect(p.get_by_test_id('stat-days')).to_contain_text('2');assert amount(p,'stat-average')=='2200'
  expect(p.get_by_test_id('stat-best')).to_contain_text('01.12.2026')
  p.get_by_text('Заработок по видам работ',exact=True).click();p.get_by_text('Заработок по объектам',exact=True).click()
  assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
  for theme in ['green','light','dark','emerald']:
   button(p,'Настройки').click();p.locator('#sdel-settings-dialog #sdel-appearance-theme').select_option(theme);p.locator('#sdel-settings-dialog').get_by_role('button',name='Закрыть').click()
   assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'),theme
   assert p.locator('.sdel-statistics .stat-total').is_visible()
  p.get_by_label('Цель на месяц, ₽').fill('10000');button(p,'Сохранить цель').click()
  assert p.get_by_test_id('stat-goal-progress').is_visible()
  p.reload();unlock(p);button(p,'Главная').click();button(p,'Моя статистика').click();custom(p)
  assert amount(p,'stat-total')=='4400';assert p.get_by_test_id('stat-goal-progress').is_visible();assert not errors,errors
  print('PASS personal real UI: 2 saved reports, exact earnings, days/avg/best, custom filter, long object, goal persistence, 4 themes at 360px')
  p.goto(base+'/fixture/');button(p,'Моя статистика').click();custom(p)
  assert amount(p,'stat-total')=='2666,67';expect(p.get_by_test_id('stat-days')).to_contain_text('2')
  assert 'ЧУЖАЯ' not in p.locator('.sdel-statistics').inner_text()
  p.get_by_label('Цель на месяц, ₽').fill('9000');button(p,'Сохранить цель').click();expect(p.get_by_test_id('stat-goal-progress')).to_be_visible()
  p.evaluate("window.qaUser('qa-other')");button(p,'Моя статистика').click();custom(p)
  assert amount(p,'stat-total')=='9990';assert 'QA Пена' not in p.locator('.sdel-statistics').inner_text();expect(p.get_by_text('Цель пока не задана.')).to_be_visible()
  p.evaluate("window.qaUser('qa-master')");button(p,'Моя статистика').click();custom(p)
  assert amount(p,'stat-total')=='2666,67';expect(p.get_by_test_id('stat-goal-progress')).to_be_visible()
  assert p.evaluate("!Object.values(localStorage).some(x=>x.includes('QA ЧУЖАЯ')||x.includes('QA Дверь'))")
  assert not errors,errors
  print('PASS company dashboard synthetic snapshot: own earnings, foreign row excluded, account-switch goal isolation, no stored financial snapshot')
  ctx.close()
 server.shutdown()
