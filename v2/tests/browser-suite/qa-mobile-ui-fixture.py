from pathlib import Path
import os,re
p=Path(__file__).with_name('v3-dashboard-ui.py')
ns={'__file__':str(p)}
exec(p.read_text().split('with sync_playwright() as pw:')[0].replace('set_default_timeout(7000)','set_default_timeout(60000)'),ns)
# enrich isolated UI fixtures: four exact prices and very long labels
ns['HTML']=ns['HTML'].replace('<main>','<link rel="stylesheet" href="/theme.css"><meta name="sdel-release" content="test-v3"><script type="module" src="/theme.js"></script><main>')
ns['FIXTURE']=ns['FIXTURE'].replace("kind:'Планка',unit:'м',rate_kopecks:30000","kind:'Планка',unit:'м',rate_kopecks:20000").replace("kind:'Ручка',unit:'шт.',rate_kopecks:null,active:true}","kind:'Ручка',unit:'шт.',rate_kopecks:15000,active:true},{id:'c4',kind:'Запенивание',unit:'шт.',rate_kopecks:10000,active:true}").replace("name:'Клевер'","name:'Клевер "+'Д'*90+"'")
exec("""with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
  c,p=setup(browser,'master',width=360,extended=True);contains(p,'Мой заработок');start(p)
  for i,caption in enumerate(['Дверь · шт.','Планка · м','Ручка · шт.','Запенивание · шт.']):
   p.get_by_role('button',name=caption,exact=True).click()
  p.get_by_test_id('crew-save-report').click();contains(p,'Версия 1')
  nav(p,'Главная');start(p)
  p.get_by_role('button',name='Повторить виды работ из последней записи',exact=True).click()
  p.get_by_text('Одинаковое количество работ?',exact=True).click()
  p.get_by_label('Одинаковое количество для выбранных работ').fill('6')
  p.get_by_role('button',name='Применить ко всем',exact=True).click()
  assert '7500' in ''.join(p.locator('.crew-tally').inner_text().split())
  p.get_by_test_id('crew-save-report').click();contains(p,'Версия 1')
  result=rpc_calls(p,'v3_save_report')[-1]['args'];assert len(result['p_items'])==4 and all(i['quantity']==6 for i in result['p_items'])
  print('PASS actual UI repeat last four categories, one quantity for all, one save, estimate 7500 and exactly four types × 6 in RPC; 6 actions including open and excluding automatic last-object selection; mocked RPC, not live DB or human timing.',flush=True)
  for role in ('master','lead'):
   if role=='lead':c.close();c,p=setup(browser,'lead',width=360,extended=True);contains(p,'Управление компанией')
   for w,h in [(360,800),(390,844),(430,932),(1366,900)]:
    p.set_viewport_size({'width':w,'height':h})
    results=p.evaluate('''async ({views,themes})=>{
      const results=[];
      for(const theme of themes){
        document.documentElement.dataset.sdelTheme=theme;
        for(const view of views){
          const button=[...document.querySelectorAll('nav.crew-bottom button')].find(b=>b.textContent===view);
          if(!button)throw Error('Missing nav '+view);
          button.click();
          await new Promise(resolve=>requestAnimationFrame(resolve));
          const width=document.documentElement.scrollWidth;
          results.push({theme,view,width,viewport:innerWidth});
        }
      }
      return results;
    }''',{'views':('Главная','История','Прайс','Финансы','Объекты') if role=='master' else ('Главная','Мастера','Прайс','Финансы','Объекты'),'themes':('green','light','dark','emerald')})
    assert len(results)==20 and all(r['width']<=r['viewport'] for r in results),(role,w,results)
    print('PASS UI mocked',role,w,h,'all 4 themes, 5 tabs',flush=True)
  c.close()
""",ns)
