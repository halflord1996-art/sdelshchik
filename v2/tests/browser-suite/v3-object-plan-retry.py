"""Actual Chromium + local PGlite. Isolated Auth/HTTP fixtures; no remote requests.
Tests an atomic new-object+plan request, including the case where the response
is lost *after* the real local database transaction committed.
"""
import importlib.util
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)

def drop_once(context,db,actor,expected_name):
    lost=[]
    def handler(route):
        if route.request.method!='POST' or lost:return route.fallback()
        data=route.request.post_data_json
        assert data['p_name']==expected_name
        object_id=db.rpc(actor,'v3_create_object_with_plan',**data)
        lost.append((object_id,data['p_key']))
        route.fulfill(status=503,headers={'access-control-allow-origin':qa.BASE,'access-control-allow-headers':'*','content-type':'application/json'},body=json.dumps({'message':'Test: response lost after commit'}))
    context.route('**/rest/v1/rpc/v3_create_object_with_plan',handler)
    return lost

def run():
    db=qa.DB()
    try:
        with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
            flow=qa.BrowserScenario(db,qa.Suite(),browser)
            flow.open_lead()
            p=flow.l;m=flow.m
            flow.master=flow.use_invite(m,flow.issue_invite('Влад Browser QA'))
            db.rpc(flow.lead,'v3_catalog_upsert',p_crew=flow.crew,p_kind='Монтаж дверей',p_unit='шт.',p_rate_kopecks=80000)
            qa.nav(p,'Объекты');qa.btn(p,'Обновить',flow.dashboard(p)).click()
            box=flow.dashboard(p);box.get_by_text('Новый объект',exact=True).click()
            box.get_by_label('Название объекта').fill('Новый объект QA')
            qa.btn(p,'+ Добавить вид работы',box).click()
            box.get_by_label('Прайс, план 1',exact=True).select_option('0')
            expect(box.get_by_label('Вид работы, план 1')).to_have_value('Монтаж дверей')
            expect(box.get_by_label('Единица, план 1')).to_have_value('шт.')
            box.get_by_label('Количество, план 1').fill('100')
            qa.btn(p,'+ Добавить вид работы',box).click()
            box.get_by_label('Вид работы, план 2').fill('Кабель')
            box.get_by_label('Единица, план 2').fill('м')
            box.get_by_label('Количество, план 2').fill('12.125')
            lost=drop_once(flow.c,db,flow.lead,'Новый объект QA')
            qa.btn(p,'Создать объект',box).click()
            expect(qa.btn(p,'Повторить создание объекта',box)).to_be_visible()
            assert len(lost)==1
            id,key=lost[0]
            print('PASS exact leader request committed, response lost, original plan locked',flush=True)
            p.reload();flow.open_dashboard(p);qa.nav(p,'Объекты');box=flow.dashboard(p)
            expect(box.get_by_label('Название объекта')).to_have_value('Новый объект QA')
            expect(box.get_by_label('Название объекта')).to_be_disabled()
            expect(box.get_by_label('Количество, план 2')).to_have_value('12.125')
            qa.btn(p,'Повторить создание объекта',box).click()
            expect(box.get_by_role('heading',name='Новый объект QA')).to_be_visible()
            assert box.locator('progress').count()==2
            state=db.rpc(flow.lead,'crew_app_state',p_crew=flow.crew)
            assert [x['id'] for x in state['objects'] if x['name']=='Новый объект QA']==[id]
            assert len([x for x in state['plans'] if x['object_id']==id])==2
            audit=db.rpc(flow.lead,'v3_company_state',p_crew=flow.crew)['object_audit']
            assert len([x for x in audit if x['action']=='plan_change' and x['target_id']==id])==2
            print('PASS reload and retry of leader form confirmed, no duplicate object, plans or audit',flush=True)
            m.reload();flow.open_dashboard(m);qa.nav(m,'Объекты');mbox=flow.dashboard(m)
            qa.btn(m,'Новый объект QA',mbox).click()
            assert mbox.locator('progress').count()==2
            expect(mbox).to_contain_text('0 из 100')
            expect(mbox).to_contain_text('Осталось: 100 шт.')
            assert not mbox.get_by_text('Задать или изменить план',exact=True).count()
            assert not mbox.get_by_text('Переименовать объект',exact=True).count()
            assert not mbox.get_by_text('Объединить дубликаты',exact=True).count()
            assert not mbox.get_by_role('button',name='Архивировать',exact=True).count()
            qa.none_hidden(m)
            print('PASS master sees progress and cannot see leader plan or object administration',flush=True)
            qa.btn(m,'Добавить работы',mbox).click()
            mbox.get_by_text('Нет объекта в списке?',exact=True).click()
            mbox.get_by_label('Название нового объекта').fill('Недостающий объект QA')
            lost_master=drop_once(flow.mctx,db,flow.master,'Недостающий объект QA')
            qa.btn(m,'Создать и выбрать',mbox).click()
            expect(qa.btn(m,'Повторить создание объекта',mbox)).to_be_visible()
            expect(mbox.get_by_label('Название нового объекта')).to_be_disabled()
            assert len(lost_master)==1
            qa.btn(m,'Повторить создание объекта',mbox).click()
            expect(mbox.get_by_label('Объект',exact=True)).to_have_value(lost_master[0][0])
            assert len([x for x in db.rpc(flow.lead,'crew_app_state',p_crew=flow.crew)['objects'] if x['name']=='Недостающий объект QA'])==1
            notes=db.rpc(flow.lead,'v3_notifications',p_crew=flow.crew)['notifications']
            assert len([x for x in notes if x['kind']=='object_created' and x['payload']['object_id']==lost_master[0][0]])==1
            print('PASS master creation from work entry retries and selects only one object, leader gets one notice',flush=True)
            qa.nav(m,'Объекты');mbox.get_by_text('Новый объект',exact=True).click()
            assert not mbox.get_by_role('button',name='+ Добавить вид работы',exact=True).count()
            for c in [flow.c,flow.mctx,flow.pctx,flow.outctx]:c.close()
    finally:db.close()

if __name__=='__main__':run()
