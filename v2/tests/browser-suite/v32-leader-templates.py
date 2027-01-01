"""Actual leader catalog UI with intercepted synthetic company records.
Selecting a template cannot mutate rates; the old explicit form is still necessary."""
from pathlib import Path
import os,re
p=Path(__file__).with_name('v3-dashboard-ui.py')
ns={'__file__':str(p)}
exec(p.read_text().split('with sync_playwright() as pw:')[0],ns)
ns['FIXTURE']=ns['FIXTURE'].replace("const catalog=()=>[","const catalog=()=>new URLSearchParams(location.search).has('empty_catalog')?[]:[")
exec("""with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=['--no-sandbox']) as browser:
  for empty in (False,True):
   c,p=setup(browser,'lead',width=390,extended=True);contains(p,'Управление компанией')
   if empty:p.goto(ORIGIN+'/dashboard.html?role=lead&extended=1&empty_catalog=1');contains(p,'Управление компанией')
   nav(p,'Прайс')
   p.get_by_text('Новая работа',exact=True).click()
   p.get_by_text('Библиотека профессий и ориентиры',exact=True).click()
   p.get_by_label('Профессия для шаблона',exact=True).select_option('painting')
   work=p.get_by_label('Работа из шаблона',exact=True)
   work.select_option(label='Машинная штукатурка на станции · м²')
   p.get_by_label('Региональный ориентир',exact=True).select_option('sochi-machine-plaster')
   p.get_by_role('button',name='Подставить в форму' if empty else 'Посмотреть ориентир',exact=True).click()
   assert rpc_calls(p,'v3_catalog_upsert')==[]
   if empty:
    expect(p.get_by_label('Название работы',exact=True)).to_have_value('Машинная штукатурка на станции')
    expect(p.get_by_label('Единица измерения',exact=True)).to_have_value('м²')
    expect(p.get_by_label('Расценка, ₽ за единицу',exact=True)).to_have_value('450')
   else:
    expect(p.get_by_label('Название работы',exact=True)).to_have_value('')
    contains(p,'Сочи · 450 ₽/м²')
   assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
   print('PASS leader template',('empty, explicit draft fields only' if empty else 'existing catalog, read-only reference'),flush=True);c.close()
""",ns)
