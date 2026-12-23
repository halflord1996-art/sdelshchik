"""Chromium + isolated migrated PGlite, all business RPCs real local database."""
import importlib.util
import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
def run():
 db=qa.DB()
 try:
  with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
   expect.set_options(timeout=60000)
   flow=qa.BrowserScenario(db,qa.Suite(),browser)
   for page in [flow.l,flow.m,flow.partner,flow.out]:page.set_default_timeout(120000)
   flow.open_lead()
   p,m=flow.l,flow.m;flow.master=flow.use_invite(m,flow.issue_invite('Влад Browser QA'))
   db.sql(flow.lead,"insert into public.profiles(id,name) values($1,'Артём QA') on conflict(id) do update set name=excluded.name",flow.lead)
   original=db.rpc(flow.lead,'v3_create_object',p_crew=flow.crew,p_name='ЖК Море')
   db.rpc(flow.lead,'crew_set_plan',p_object=original,p_kind='Дверь',p_qty=100,p_unit='шт.')
   qa.nav(m,'Объекты');mbox=flow.dashboard(m);qa.btn(m,'Обновить',mbox).click()
   expect(qa.btn(m,'ЖК Море',mbox)).to_be_visible()
   mbox.get_by_text('Новый объект',exact=True).click();mbox.get_by_label('Название объекта').fill('жк море')
   expect(mbox.get_by_text('Похожий объект уже есть.',exact=False)).to_be_visible()
   qa.btn(m,'Создать объект',mbox).click()
   expect(mbox).to_contain_text('Выбери существующий объект')
   assert len(db.rpc(flow.lead,'crew_app_state',p_crew=flow.crew)['objects'])==1
   # Existing-object selection goes directly to original without new RPC.
   mbox.locator('.crew-object-matches').get_by_role('button',name='ЖК Море',exact=True).click()
   expect(mbox.get_by_role('heading',name='ЖК Море')).to_be_visible()
   assert len(db.rpc(flow.lead,'crew_app_state',p_crew=flow.crew)['objects'])==1
   print('PASS master duplicate warning blocks implicit create, can choose existing',flush=True)
   qa.nav(m,'Объекты');mbox.get_by_text('Новый объект',exact=True).click()
   mbox.get_by_label('Название объекта').fill('ЖК Море')
   mbox.get_by_label('Это другой объект, создать отдельно').check()
   qa.btn(m,'Создать объект',mbox).click()
   expect(mbox.get_by_role('heading',name='ЖК Море',exact=False)).to_contain_text('Влад Browser QA')
   objects=db.rpc(flow.lead,'crew_app_state',p_crew=flow.crew)['objects']
   assert len(objects)==2 and len({o['id'] for o in objects})==2
   qa.nav(m,'Объекты');assert mbox.get_by_role('button',name='ЖК Море',exact=False).count()==2
   labels=mbox.get_by_role('button',name='ЖК Море',exact=False).all_text_contents()
   assert len(set(labels))==2
   print('PASS explicit separate object; list distinguishes author/date/ID',flush=True)
   qa.nav(p,'Объекты');pbox=flow.dashboard(p);qa.btn(p,'Обновить',pbox).click()
   expect(pbox.get_by_role('button',name='ЖК Море · Артём QA',exact=False).first).to_be_visible()
   pbox.get_by_role('button',name='ЖК Море · Артём QA',exact=False).first.click(timeout=120000)
   pbox.get_by_text('История изменений плана',exact=True).click()
   expect(pbox).to_contain_text('Артём QA · Руководитель')
   print('PASS plan history shows named leader and role',flush=True)
   qa.nav(m,'Главная');qa.btn(m,'Добавить работы',mbox).click()
   mbox.get_by_text('Нет объекта в списке?',exact=True).click();mbox.get_by_label('Название нового объекта').fill('Море')
   expect(mbox.locator('.crew-object-matches').get_by_role('button')).to_have_count(2)
   mbox.locator('.crew-object-matches').get_by_role('button',name='ЖК Море · Артём QA',exact=False).click()
   expect(mbox.get_by_label('Объект',exact=True)).to_have_value(original)
   assert len(db.rpc(flow.lead,'crew_app_state',p_crew=flow.crew)['objects'])==2
   print('PASS editor suggests existing similar objects; selection avoids duplicate',flush=True)
   for c in [flow.c,flow.mctx,flow.pctx,flow.outctx]:c.close()
 finally:db.close()
if __name__=='__main__':run()
