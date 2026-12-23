"""Independent v3 acceptance. All browser traffic is intercepted; business RPCs run
against real PGlite migrated from repository SQL, not mocked business results.
Supabase Auth is a local synthetic fixture unless explicitly enabled hosted relay.
No production requests.

python tests/browser-suite/v3-acceptance.py [--db-only]
Build fixture first: VITE_SUPABASE_URL=https://abcdefghijklmno12345.supabase.co \
 VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture VITE_SDELSHCHIK_PROFILE=test-v3 npm run build

Hosted mode: --hosted --browser-only requires authorized isolated test project,
SDEL_V3_HOSTED_ALLOW=mfrlvfcizyzdasvlifde, SDEL_QA_LEADER_EMAIL,
SDEL_QA_LEADER_PASSWORD, SDEL_QA_SUPABASE_KEY (publishable only), and a test-v3
build referencing that project. No secrets or raw tokens are printed.
"""
import argparse, base64, datetime as dt, json, os, re, subprocess, sys, time, traceback, uuid
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
DIST=Path(os.environ.get('SDEL_V3_TEST_DIST',ROOT/'web/dist')).resolve()
BASE='http://127.0.0.1:4173'
UP='https://abcdefghijklmno12345.supabase.co'
TODAY=dt.date.today().isoformat()
DAY=(dt.date.today()-dt.timedelta(days=1)).isoformat()
OLD=(dt.date.today()-dt.timedelta(days=40)).isoformat()
def uid(): return str(uuid.uuid4())
def enc(x): return base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
def jwt(id): return enc({'alg':'HS256','typ':'JWT'})+'.'+enc({'sub':id,'exp':int(time.time())+3600,'role':'authenticated'})+'.fixture'
def token_uid(auth):
    try: return json.loads(base64.urlsafe_b64decode(auth.split('.')[1]+'==='))['sub']
    except Exception:return None

BRIDGE=r"""
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import readline from 'node:readline';
const db=new PGlite();
await db.exec(`create role anon; create role authenticated; create schema auth;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean default false,raw_user_meta_data jsonb default '{}'::jsonb,raw_app_meta_data jsonb default '{}'::jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
grant usage on schema auth to authenticated,anon;`);
for (const name of (await readdir('supabase/migrations')).filter(x=>x.endsWith('.sql')).sort()) await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
console.log(JSON.stringify({ready:true}));
const actor=async id=>{
 await db.exec('reset role');
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[id??'',JSON.stringify(id?{sub:id,role:'authenticated'}:{role:'anon'})]);
 await db.exec(id?'set role authenticated':'set role anon');
};
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
 try{
  const m=JSON.parse(line); let data;
  if(m.op==='stop'){await db.close();break;}
  if(m.op==='user'){
   await db.exec('reset role');
   await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values ($1,$2,case when $2::text is not null then now() else null end,$3)",[m.id,m.email??null,!m.email]);
   if(m.name) await db.query("insert into public.profiles(id,name) values ($1,$2)",[m.id,m.name]);
   data=m.id;
  }else if(m.op==='rpc'){
   await actor(m.user);
   const keys=Object.keys(m.args);
   if(!/^[a-z_][a-z0-9_]*$/.test(m.fn)||keys.some(k=>!/^[a-z_][a-z0-9_]*$/.test(k)))throw Error('invalid RPC syntax');
   const args=keys.map((key,i)=>key+'=> $'+(i+1)).join(',');
   const values=keys.map(k=>{const v=m.args[k];return (k==='p_plans'||(v&&typeof v==='object'&&(!Array.isArray(v)||v.some(x=>typeof x==='object'))))?JSON.stringify(v):v;});
   data=(await db.query('select public.'+m.fn+'('+args+') as val',values)).rows[0].val;
  }else if(m.op==='sql'){
   await actor(m.user);
   data=(await db.query(m.sql,m.args??[])).rows;
  }else if(m.op==='fixture_sql'){
   await db.exec('reset role');data=(await db.query(m.sql,m.args??[])).rows;
  }else throw Error('bad operation');
  console.log(JSON.stringify({ok:true,data:data??null}));
 }catch(e){console.log(JSON.stringify({ok:false,code:e.code??'FIXTURE',message:e.message,detail:e.detail??null}));}
}
"""
class DatabaseError(Exception):
    def __init__(self, result): super().__init__(f'{result["code"]}: {result["message"]}');self.code=result['code'];self.message=result['message'];self.detail=result.get('detail')
class DB:
    def __init__(self):
        self.proc=subprocess.Popen(['node','--input-type=module','-e',BRIDGE],cwd=ROOT,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=sys.stderr,text=True,bufsize=1)
        line=self.proc.stdout.readline();assert line and json.loads(line)['ready'],'migration setup failed'
    def call(self,**req):
        assert self.proc.poll() is None,'bridge exited'
        self.proc.stdin.write(json.dumps(req,ensure_ascii=False)+'\n');self.proc.stdin.flush()
        line=self.proc.stdout.readline();assert line,'bridge exited mid-test'
        result=json.loads(line)
        if not result['ok']:raise DatabaseError(result)
        return result['data']
    def user(self,email=None,name=None):
        id=uid();self.call(op='user',id=id,email=email,name=name);return id
    def rpc(self,user,fn,**args):return self.call(op='rpc',user=user,fn=fn,args=args)
    def sql(self,user,sql,*args):return self.call(op='sql',user=user,sql=sql,args=args)
    def fixture(self,sql,*args):return self.call(op='fixture_sql',sql=sql,args=args)
    def close(self):
        if self.proc.poll() is None:
            self.proc.stdin.write('{"op":"stop"}\n');self.proc.stdin.flush();self.proc.stdin.close()
            try:self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:self.proc.terminate();self.proc.wait(timeout=5)
def denied(action, codes=('42501',)):
    try:action()
    except DatabaseError as e:
        assert e.code in codes, f'expected denial {codes}, got {e}'
    else:raise AssertionError('unexpected authorization')
class Suite:
    def __init__(self,redact=()):self.results=[];self.redact=redact
    def clean(self,text):
        text=str(text)
        for item in self.redact:
            if item:text=text.replace(item,'<redacted>')
        text=re.sub(r'\b[0-9a-f]{64}\b','<secret>',text)
        text=re.sub(r'eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+','<jwt>',text)
        return text
    def case(self,id,title,action,requires=()):
        blocked=[n for n in requires if not any(x[0]==n and x[2]=='PASS' for x in self.results)]
        if blocked:status='SKIP';detail='prerequisite '+','.join(blocked)
        else:
            try:action()
            except Exception as e:
                status='FAIL';detail=self.clean(f'{type(e).__name__}: {e}')
                print(self.clean(traceback.format_exc()),file=sys.stderr)
            else:status='PASS';detail=''
        self.results.append((id,title,status,detail));print(f'{status} {id}: {title} {detail}',flush=True)
    def report(self):
        counts={s:sum(x[2]==s for x in self.results) for s in ('PASS','FAIL','SKIP')}
        print(json.dumps(counts),flush=True)
        return counts
class Scenario:
    def __init__(self,db,s):
        self.db=db;self.s=s
        self.lead=db.user('leader@example.invalid','Артём QA')
        self.owner=db.user(name='Влад QA');self.partner=db.user(name='Денис QA')
        self.third=db.user(name='Тимур QA');self.fourth=db.user(name='Дима QA')
        self.outsider=db.user('outsider@example.invalid','Другой QA')
        self.new=db.user(name='Новый QA');self.recovered=db.user()
        self.kind='Монтаж QA';self.unit='шт'
    def rpc(self,user,fn,**kw):return self.db.rpc(user,fn,**kw)
    def state(self,who):return self.rpc(who,'crew_app_state',p_crew=self.crew)
    def finance(self,who):return self.rpc(who,'v3_finance_state',p_crew=self.crew)
    def company(self,who):return self.rpc(who,'v3_company_state',p_crew=self.crew)
    def member(self,who,target):
        return next(x for x in self.finance(who)['members'] if x['user_id']==target)
    def report(self,who,rid):return next(r for r in self.state(who)['reports'] if r['id']==rid)
    def catalog(self,amount,who=None):
        return self.rpc(who or self.lead,'v3_catalog_upsert',p_crew=self.crew,p_kind=self.kind,p_unit=self.unit,p_rate_kopecks=amount,p_active=True)
    def invite(self,name):return self.rpc(self.lead,'v3_issue_invite',p_crew=self.crew,p_name=name)
    def claim(self,who,tok):return self.rpc(who,'v3_claim_invite',p_token=tok)
    def item(self,qty,kind=None,rate=None):
        return {'kind':kind or self.kind,'unit':self.unit,'quantity':qty,'rate_kopecks':rate}
    def save(self,who,qty,people=(),key=None,obj=None,extra=(),day=DAY,rate=1):
        items=[self.item(qty,rate=rate),*extra]
        catalog=self.company(who)['catalog']
        for i in items:i['expected_rate_kopecks']=next((c['rate_kopecks'] for c in catalog if c.get('active',True) and c['kind']==i['kind'] and c['unit']==i['unit']),None)
        return self.rpc(who,'v3_save_report',p_crew=self.crew,p_object=obj or self.obj,p_day=day,p_items=items,p_participants=list(people),p_note='QA',p_key=key or uid())
    def payment(self,who,amount,key=None,day=TODAY,target=None):
        return self.rpc(who,'v3_register_payment',p_crew=self.crew,p_user=target or self.owner,p_amount_kopecks=amount,p_paid_on=day,p_method='cash',p_note='QA',p_key=key or uid())
    def notifications(self,who):return self.rpc(who,'v3_notifications',p_crew=self.crew)['notifications']
    def run(self):
        s=self.s;rpc=self.rpc
        def setup():
            self.crew=rpc(self.lead,'v3_create_company',p_name='Компания QA')
            self.other=rpc(self.outsider,'v3_create_company',p_name='Чужая QA')
            assert self.state(self.lead)['my_role']=='lead'
        s.case('D01','Руководитель создаёт компанию; другая компания независима',setup)
        s.case('D02','Неподтверждённый мастер не получает роль руководителя',lambda:denied(lambda:rpc(self.owner,'v3_create_company',p_name='Запрещённая')),['D01'])
        def invites():
            toks=[]
            for who,name in [(self.owner,'Влад QA'),(self.partner,'Денис QA'),(self.third,'Тимур QA'),(self.fourth,'Дима QA')]:
                tok=self.invite(name);assert re.fullmatch('[0-9a-f]{64}',tok);assert self.claim(who,tok)['status']=='joined';toks.append(tok)
            self.used=toks[0]
            assert len(set(toks))==4;assert len(self.state(self.lead)['members'])==5
        s.case('D03','Четыре отдельных персональных ссылки привязывают четырёх мастеров',invites,['D01'])
        def reuse():
            assert self.claim(self.new,self.used)['status']!='joined'
            assert self.claim(self.new,'0'*64)['status']!='joined'
            denied(lambda:self.company(self.new))
        s.case('D04','Погашенная и неверная ссылка не авторизуют нового мастера',reuse,['D03'])
        s.case('D05','Мастер не может выдавать приглашение',lambda:denied(lambda:rpc(self.owner,'v3_issue_invite',p_crew=self.crew,p_name='X')),['D03'])
        def cancel_expiry():
            token=self.invite('Отмена QA')
            row=next(x for x in self.company(self.lead)['invites'] if x['name']=='Отмена QA')
            rpc(self.lead,'v3_cancel_invite',p_invite=row['id'])
            assert self.claim(self.new,token)['status']!='joined'
            token=self.invite('Истечение QA')
            # Expiry is independently enforced by DB; alter only test clock metadata.
            row=next(x for x in self.company(self.lead)['invites'] if x['name']=='Истечение QA')
            table=self.db.fixture("select table_name from information_schema.columns where table_schema='sdel_private' and column_name='expires_at' and table_name like 'v3_%invite%'")[0]['table_name']
            self.db.fixture(f"update sdel_private.{table} set expires_at=now()-interval '1 second' where id=$1",row['id'])
            assert self.claim(self.new,token)['status']!='joined'
        s.case('D06','Отменённая и истёкшая ссылка не действуют',cancel_expiry,['D03'])
        def catalog():
            self.catalog(80000)
            entry=next(x for x in self.company(self.owner)['catalog'] if x['kind']==self.kind)
            assert entry['rate_kopecks']==80000 and entry['unit']==self.unit
            assert not self.company(self.owner).get('invites')
        s.case('D07','Каталог и единицы компании доступны мастеру, приглашения скрыты',catalog,['D03'])
        s.case('D08','Мастер не может менять общий тариф',lambda:denied(lambda:self.catalog(1,self.owner)),['D07'])
        s.case('D09','Чужой руководитель не читает компанию',lambda:denied(lambda:self.company(self.outsider)),['D07'])
        def object_create():
            self.obj=rpc(self.owner,'v3_create_object',p_crew=self.crew,p_name='Море QA')
            self.dup=rpc(self.lead,'v3_create_object',p_crew=self.crew,p_name='ЖК Море QA')
            self.otherob=rpc(self.outsider,'v3_create_object',p_crew=self.other,p_name='Чужой объект QA')
            assert {self.obj,self.dup}<={o['id'] for o in self.state(self.partner)['objects']}
        s.case('D10','Мастер сам создаёт объект, коллега видит его; другая компания изолирована',object_create,['D03'])
        def rename():
            denied(lambda:rpc(self.owner,'v3_rename_object',p_object=self.obj,p_name='Нельзя'))
            rpc(self.lead,'v3_rename_object',p_object=self.obj,p_name='Море уточнено QA')
            assert next(o for o in self.state(self.owner)['objects'] if o['id']==self.obj)['name']=='Море уточнено QA'
            denied(lambda:rpc(self.lead,'v3_rename_object',p_object=self.otherob,p_name='Нельзя'))
        s.case('D11','Переименование только руководителем своей компании',rename,['D10'])
        def plan():
            rpc(self.lead,'crew_set_plan',p_object=self.obj,p_kind=self.kind,p_qty=4,p_unit=self.unit)
            denied(lambda:rpc(self.owner,'crew_set_plan',p_object=self.obj,p_kind=self.kind,p_qty=5,p_unit=self.unit))
            assert next(p for p in self.state(self.owner)['plans'] if p['object_id']==self.obj)['quantity']==4
        s.case('D12','План задаёт руководитель, мастер читает план',plan,['D10'])
        def shared():
            self.key=uid()
            self.rid=self.save(self.owner,6,[self.partner],self.key,extra=[self.item(2,'Доп работа QA',rate=999)])
            rr=self.report(self.lead,self.rid)
            assert len(rr['participants'])==2 and rr['work_date']==DAY
            assert sum(i['quantity'] for i in rr['items'] if i['kind']==self.kind)==6
            assert all('rate_kopecks' not in i for i in rr['items'])
        s.case('D13','Две работы одним пакетом: 6 дверей вдвоём и 2 без тарифа',shared,['D07','D12'])
        def money():
            row=self.member(self.lead,self.owner);assert row['earned_kopecks']==240000,row
            other=self.member(self.lead,self.partner);assert other['earned_kopecks']==240000,other
            assert len(self.finance(self.owner)['members'])==1
            a=next(a for a in self.finance(self.owner)['accruals'] if a['report_id']==self.rid)
            assert a['unknown_count']==1,a
        s.case('D14','Сервер берёт тариф 800₽, а не подложенный клиентом; неизвестная цена не начисляется',money,['D13'])
        def repeat():
            assert self.save(self.owner,6,[self.partner],self.key,extra=[self.item(2,'Доп работа QA',rate=999)])==self.rid
            assert len([r for r in self.state(self.lead)['reports'] if r['id']==self.rid])==1
        s.case('D15','Точный повтор пакета идемпотентен',repeat,['D13'])
        def invalid():
            denied(lambda:self.save(self.owner,1,[self.outsider]))
            denied(lambda:self.save(self.owner,1,obj=self.otherob))
            denied(lambda:self.save(self.owner,0),('22023','23514'))
        s.case('D16','Чужой участник, чужой объект, нулевой объём отклонены',invalid,['D13'])
        def rate_change():
            self.catalog(90000)
            self.newrate=self.save(self.owner,1,day=OLD)
            rows=[a for a in self.finance(self.owner)['accruals'] if a['report_id'] in (self.rid,self.newrate)]
            assert {a['report_id']:a['amount_kopecks'] for a in rows}=={self.rid:240000,self.newrate:90000}
        s.case('D17','Изменение тарифа не меняет старый заработок; новая запись с новой ценой',rate_change,['D14'])
        def groups():
            self.three=self.save(self.owner,3,[self.partner,self.third],obj=self.dup)
            self.four=self.save(self.owner,4,[self.partner,self.third,self.fourth],obj=self.dup)
            f=self.finance(self.lead)
            for rid,n,amount in [(self.three,3,270000),(self.four,4,360000)]:
                accr=[x for x in f['accruals'] if x['report_id']==rid]
                assert len(accr)==n and sum(a['amount_kopecks'] for a in accr)==amount
            assert len(self.report(self.lead,self.three)['participants'])==3 and len(self.report(self.lead,self.four)['participants'])==4
        s.case('D18','Три и четыре участника: доли делятся, физическая запись одна',groups,['D17'])
        def confirm():
            before=self.member(self.lead,self.partner)['accrued_kopecks']
            rpc(self.partner,'crew_review_report',p_report=self.rid,p_version=1)
            rpc(self.partner,'crew_review_report',p_report=self.rid,p_version=1)
            assert self.member(self.lead,self.partner)['accrued_kopecks']-before==240000
        s.case('D19','Совместный заработок подтверждается индивидуально, повтор не удваивает',confirm,['D18'])
        def privacy():
            denied(lambda:self.finance(self.outsider));denied(lambda:self.finance(None))
            assert [x['user_id'] for x in self.finance(self.partner)['members']]==[self.partner]
            assert all(x['user_id']==self.partner for x in self.finance(self.partner)['accruals'])
            denied(lambda:self.db.sql(self.lead,'select * from sdel_private.crew_reports'))
            # Original local/standalone finance remains invisible to company leader.
            self.db.sql(self.owner,"insert into public.personal_finance(owner_id,item_key,amount_kopecks) values($1,'QA private',1234567)",self.owner)
            assert self.db.sql(self.lead,"select * from public.personal_finance where owner_id=$1",self.owner)==[]
        s.case('D20','Сервер изолирует чужой заработок, личные тарифы и другую компанию',privacy,['D18'])
        def edit_guard():
            for who in (self.lead,self.partner):
                denied(lambda:rpc(who,'crew_update_report',p_report=self.rid,p_version=1,p_items=[self.item(5)],p_note='',p_day=DAY))
        s.case('D21','Руководитель и напарник не могут переписать чужую работу',edit_guard,['D18'])
        def correction():
            prop=rpc(self.lead,'crew_propose_report',p_report=self.rid,p_version=1,p_items=[self.item(5),self.item(2,'Доп работа QA')],p_note='Уточнение QA',p_key=uid())
            rpc(self.owner,'crew_resolve_proposal',p_proposal=prop,p_accept=True)
            r=self.report(self.owner,self.rid);assert r['version']==2 and r['items'][0]['quantity']==5
            assert len(r['history'])>=2
            a=next(a for a in self.finance(self.owner)['accruals'] if a['report_id']==self.rid)
            assert a['amount_kopecks']==200000,a
        s.case('D22','Предложение руководителя принято мастером, история и исходный тариф сохранены',correction,['D21'])
        def overplan():
            ns=self.notifications(self.lead)
            assert any('plan' in n['kind'] or 'exceed' in n['kind'] for n in ns),[n['kind'] for n in ns]
            assert self.report(self.lead,self.rid)['items'][0]['quantity']>4
        s.case('D23','Превышение плана разрешено и уведомление существует',overplan,['D13'])
        def payment():
            before=self.member(self.lead,self.owner)
            self.paykey=uid();self.payment_id=self.payment(self.lead,100000,self.paykey)
            assert self.payment(self.lead,100000,self.paykey)==self.payment_id
            after=self.member(self.lead,self.owner)
            assert after['balance_kopecks']==before['balance_kopecks']
            assert after['pending_kopecks']-before['pending_kopecks']==100000
            assert any(x['id']==self.payment_id for x in self.finance(self.owner)['payments'])
        s.case('D24','Записанная выплата ожидает подтверждения и не уменьшает долг',payment,['D18'])
        def settle():
            denied(lambda:rpc(self.lead,'v3_resolve_payment',p_payment=self.payment_id,p_accept=True,p_note=''))
            denied(lambda:rpc(self.partner,'v3_resolve_payment',p_payment=self.payment_id,p_accept=True,p_note=''))
            before=self.member(self.lead,self.owner)
            rpc(self.owner,'v3_resolve_payment',p_payment=self.payment_id,p_accept=True,p_note='Получил')
            try:rpc(self.owner,'v3_resolve_payment',p_payment=self.payment_id,p_accept=True,p_note='Получил')
            except DatabaseError:pass
            after=self.member(self.lead,self.owner)
            assert before['balance_kopecks']-after['balance_kopecks']==100000
            assert after['earned_kopecks']==before['earned_kopecks']
        s.case('D25','Выплату подтверждает только получатель; долг уменьшается ровно один раз',settle,['D24'])
        def dispute():
            before=self.member(self.lead,self.owner);pay=self.payment(self.lead,30000)
            rpc(self.owner,'v3_resolve_payment',p_payment=pay,p_accept=False,p_note='Не получил')
            after=self.member(self.lead,self.owner)
            assert after['balance_kopecks']==before['balance_kopecks'] and after['disputed_kopecks']-before['disputed_kopecks']==30000
            denied(lambda:self.payment(self.owner,1))
        s.case('D26','Оспоренная выплата не погашает долг; мастер не регистрирует выплату',dispute,['D25'])
        def advance():
            pay=self.payment(self.lead,10_000_000,day=OLD)
            rpc(self.owner,'v3_resolve_payment',p_payment=pay,p_accept=True,p_note='')
            assert self.member(self.lead,self.owner)['balance_kopecks']<0
        s.case('D27','Аванс и переплата предыдущего месяца не теряются',advance,['D25'])
        def notice():
            notes=self.notifications(self.owner);assert notes
            pick=next(n for n in notes if not n['read_at'])
            denied(lambda:rpc(self.partner,'v3_mark_notification',p_id=pick['id']))
            rpc(self.owner,'v3_mark_notification',p_id=pick['id'])
            assert next(n for n in self.notifications(self.owner) if n['id']==pick['id'])['read_at']
        s.case('D28','Уведомления и прочтение только адресатом',notice,['D24'])
        def rate_agreement():
            before=next(a for a in self.finance(self.owner)['accruals'] if a['report_id']==self.rid)
            denied(lambda:rpc(self.lead,'v3_propose_rate',p_report=self.rid,p_kind=self.kind,p_unit=self.unit,p_rate_kopecks=1,p_note='',p_key=uid()),('22023',))
            denied(lambda:rpc(self.partner,'v3_propose_rate',p_report=self.rid,p_kind='Доп работа QA',p_unit=self.unit,p_rate_kopecks=10000,p_note='',p_key=uid()))
            rate=rpc(self.lead,'v3_propose_rate',p_report=self.rid,p_kind='Доп работа QA',p_unit=self.unit,p_rate_kopecks=10000,p_note='Согласовать',p_key=uid())
            after=next(a for a in self.finance(self.owner)['accruals'] if a['report_id']==self.rid)
            assert after['amount_kopecks']==before['amount_kopecks']
            denied(lambda:rpc(self.partner,'v3_resolve_rate',p_proposal=rate,p_accept=True))
            rpc(self.owner,'v3_resolve_rate',p_proposal=rate,p_accept=True);rpc(self.owner,'v3_resolve_rate',p_proposal=rate,p_accept=True)
            after=next(a for a in self.finance(self.owner)['accruals'] if a['report_id']==self.rid)
            assert after['amount_kopecks']-before['amount_kopecks']==10000 and after['unknown_count']==0
        s.case('D31','Цена неизвестной работы согласуется мастером, другая ставка не меняется',rate_agreement,['D22'])
        def payment_payload_guard():
            denied(lambda:self.payment(self.lead,1,self.paykey),('22023',))
            denied(lambda:self.payment(self.outsider,1,target=self.owner))
        s.case('D32','Ключ выплаты нельзя переиспользовать с другой суммой; чужой руководитель не создаёт выплату',payment_payload_guard,['D24'])
        def merge():
            before=self.finance(self.lead);n1=self.state(self.lead)
            denied(lambda:rpc(self.owner,'v3_merge_objects',p_source=self.obj,p_target=self.dup))
            denied(lambda:rpc(self.lead,'v3_merge_objects',p_source=self.obj,p_target=self.otherob))
            rpc(self.lead,'v3_merge_objects',p_source=self.obj,p_target=self.dup)
            after=self.finance(self.lead);n2=self.state(self.lead)
            assert {r['id'] for r in n1['reports']}=={r['id'] for r in n2['reports']}
            for r in n1['reports']:
                r2=next(r2 for r2 in n2['reports'] if r2['id']==r['id'])
                assert r2['items']==r['items'] and r2['work_date']==r['work_date']
                if r['object_id']==self.obj:assert r2['object_id']==self.dup
            assert {r['user_id']:r['balance_kopecks'] for r in before['members']}=={r['user_id']:r['balance_kopecks'] for r in after['members']}
            assert self.company(self.lead).get('object_audit')
        s.case('D29','Объединение сохраняет объём, даты, начисления и аудит; чужой объект защищён',merge,['D18','D25'])
        def legacy_isolation():
            legacy=rpc(self.lead,'create_crew',p_name='Legacy QA')
            obj=rpc(self.lead,'create_work_object',p_crew=legacy,p_name='Legacy object')
            person=self.db.user(name='Legacy master')
            code=rpc(self.lead,'rotate_crew_device_code',p_crew=legacy,p_role='master')
            assert rpc(person,'join_crew_device_code',p_code=code,p_name='Legacy master')['status']=='joined'
            rid=rpc(person,'crew_save_report',p_crew=legacy,p_object=obj,p_day=OLD,p_items=[self.item(4,rate=777777)],p_participants=[],p_note='V2 private',p_key=uid())
            own=rpc(person,'crew_app_state',p_crew=legacy)
            assert next(r for r in own['reports'] if r['id']==rid)['my_amount_kopecks']==3111108
            assert 'rate_kopecks' not in next(r for r in rpc(self.lead,'crew_app_state',p_crew=legacy)['reports'] if r['id']==rid)['items'][0]
            denied(lambda:rpc(person,'v3_save_report',p_crew=legacy,p_object=obj,p_day=DAY,p_items=[self.item(1)],p_participants=[],p_note='',p_key=uid()))
            denied(lambda:rpc(person,'v3_enable_company',p_crew=legacy))
            rpc(self.lead,'v3_enable_company',p_crew=legacy)
            assert not any(a['report_id']==rid for a in rpc(self.lead,'v3_finance_state',p_crew=legacy)['accruals'])
        s.case('D33','Старая приватная запись 2.0 сохранена, но не попала в корпоративные деньги',legacy_isolation,['D29'])
        def block_old_api():
            denied(lambda:rpc(self.owner,'crew_save_report',p_crew=self.crew,p_object=self.dup,p_day=DAY,p_items=[self.item(3,rate=1)],p_participants=[],p_note='old API misuse',p_key=uid()))
            denied(lambda:rpc(self.owner,'add_work_entry',p_object=self.dup,p_kind=self.kind,p_quantity=3,p_note='old API misuse',p_day=DAY))
            # Ordinary standalone V2 work is still allowed; company gate must not block it.
            assert rpc(self.owner,'add_work_entry',p_object=None,p_kind='Private work',p_quantity=1,p_note='Legacy private',p_day=DAY)
        s.case('D34','3.0 блокирует старый обход начислений, самостоятельный V2 ввод не ломается',block_old_api,['D29'])
        def recover():
            before=self.member(self.lead,self.owner)
            token=rpc(self.owner,'v3_issue_recovery',p_crew=self.crew)
            assert re.fullmatch('[0-9a-f]{64}',token)
            ans=rpc(self.recovered,'v3_recover',p_token=token);assert ans['status']=='recovered',ans
            denied(lambda:self.finance(self.owner))
            assert self.member(self.lead,self.recovered)['balance_kopecks']==before['balance_kopecks']
            assert rpc(self.new,'v3_recover',p_token=token)['status']!='recovered'
        s.case('D30','Код восстановления переносит корпоративный доступ и деньги, не работает повторно',recover,['D29'])

        def catalog_category():
            rpc(self.lead,'v3_catalog_upsert',p_crew=self.crew,p_kind=self.kind,p_unit=self.unit,p_rate_kopecks=90000,p_active=True,p_category='Категория QA')
            row=next(x for x in self.company(self.partner)['catalog'] if x['kind']==self.kind)
            assert row['category']=='Категория QA'
            self.catalog(90000)  # old 5-arg source compatibility preserves category
            assert next(x for x in self.company(self.partner)['catalog'] if x['kind']==self.kind)['category']=='Категория QA'
        s.case('D35','Категория прайса видна мастеру; старый вызов сохраняет категорию',catalog_category,['D30'])
        def pending_cancel():
            before=self.member(self.lead,self.partner)
            self.cancelled_payment=self.payment(self.lead,12300,target=self.partner)
            rec=next(x for x in self.finance(self.partner)['payments'] if x['id']==self.cancelled_payment)
            assert rec['previous_balance_kopecks']==before['balance_kopecks']
            assert rec['projected_balance_kopecks']==before['balance_kopecks']-12300
            denied(lambda:rpc(self.partner,'v3_cancel_payment',p_payment=self.cancelled_payment,p_note='Нет'))
            denied(lambda:rpc(self.lead,'v3_cancel_payment',p_payment=self.cancelled_payment,p_note=''),('22023',))
            rpc(self.lead,'v3_cancel_payment',p_payment=self.cancelled_payment,p_note='Ошибочная запись QA')
            rec=next(x for x in self.finance(self.partner)['payments'] if x['id']==self.cancelled_payment)
            assert rec['status']=='cancelled' and [x['status'] for x in rec['history']]==['pending','cancelled']
            assert self.member(self.lead,self.partner)['balance_kopecks']==before['balance_kopecks']
            assert self.member(self.lead,self.partner)['pending_kopecks']==before['pending_kopecks']
        s.case('D36','Выплата хранит остаток до/после; отмена с причиной и аудитом не меняет долг',pending_cancel,['D30'])
        def dispute_resolution():
            before=self.member(self.lead,self.partner)
            pay=self.payment(self.lead,23400,target=self.partner)
            rpc(self.partner,'v3_resolve_payment',p_payment=pay,p_accept=False,p_note='Нет денег QA')
            rpc(self.partner,'v3_resolve_payment',p_payment=pay,p_accept=True,p_note='Деньги пришли QA')
            assert self.member(self.lead,self.partner)['balance_kopecks']==before['balance_kopecks']-23400
            denied(lambda:rpc(self.lead,'v3_cancel_payment',p_payment=pay,p_note='Не допускается'),('40001',))
        s.case('D37','Оспоренная выплата может быть подтверждена; подтверждённая не отменяется',dispute_resolution,['D36'])
        def former():
            tok=rpc(self.partner,'v3_issue_recovery',p_crew=self.crew)
            before=self.member(self.lead,self.partner)
            denied(lambda:rpc(self.owner,'v3_disconnect_member',p_crew=self.crew,p_user=self.partner))
            rpc(self.lead,'v3_disconnect_member',p_crew=self.crew,p_user=self.partner)
            denied(lambda:self.company(self.partner));denied(lambda:self.state(self.partner))
            denied(lambda:self.save(self.partner,1,obj=self.dup))
            assert self.member(self.lead,self.partner)['balance_kopecks']==before['balance_kopecks']
            assert [x['user_id'] for x in self.finance(self.partner)['members']]==[self.partner]
            assert self.finance(self.partner)['former']
            assert any(x['crew_id']==self.crew for x in rpc(self.partner,'v3_former_companies'))
            assert rpc(self.db.user(),'v3_recover',p_token=tok)['status']!='recovered'
            self.formerpay=self.payment(self.lead,10000,target=self.partner)
            rpc(self.partner,'v3_resolve_payment',p_payment=self.formerpay,p_accept=True,p_note='Получил после отключения')
            assert self.member(self.lead,self.partner)['balance_kopecks']==before['balance_kopecks']-10000
        s.case('D38','Отключение закрывает объекты, сохраняет собственные долги/выплаты бывшему мастеру',former,['D37'])
        def reactivate():
            invite=self.invite('Попытка обхода QA')
            try:assert self.claim(self.partner,invite)['status'] not in ('joined','recovered')
            except DatabaseError as e:assert e.code=='42501'
            denied(lambda:self.state(self.partner))
            rpc(self.lead,'v3_reactivate_member',p_crew=self.crew,p_user=self.partner)
            assert not self.finance(self.partner)['former']
            assert self.company(self.partner)['crew_id']==self.crew
            assert not rpc(self.partner,'v3_former_companies')
        s.case('D39','Новый инвайт не обходит отключение; явное восстановление возвращает рабочий доступ',reactivate,['D38'])

class BrowserAPI:
    """Only synthetic JWTs and patched local HTTP transport. Every RPC really runs SQL."""
    def __init__(self,db):
        self.db=db;self.users={};self.email={};self.calls=[];self.created_companies={}
    def ensure_user(self,email=None,name=None):
        if email and email in self.email:return self.email[email]
        id=self.db.user(email,name)
        self.users[id]={'id':id,'email':email or '', 'aud':'authenticated','role':'authenticated','is_anonymous':not email,'app_metadata':{},'user_metadata':{},'created_at':'2026-12-22T00:00:00Z','email_confirmed_at':None if not email else '2026-12-22T00:00:00Z'}
        if email:self.email[email]=id
        return id
    def session(self,id):
        return {'access_token':jwt(id),'token_type':'bearer','expires_in':3600,'refresh_token':'refresh-fixture:'+id,'user':self.users[id]}
    def route(self,route):
        req=route.request
        u=urlsplit(req.url);origin=f'{u.scheme}://{u.netloc}';path=u.path
        if origin==BASE:
            p=(DIST/(path.lstrip('/') or 'index.html')).resolve()
            if not p.is_relative_to(DIST.resolve()) or not p.is_file():
                return route.fulfill(status=404,body='missing')
            return route.fulfill(path=p,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'}.get(p.suffix,'application/octet-stream'))
        if origin!=UP:
            return route.abort()
        hdr={'access-control-allow-origin':BASE,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS,PATCH,DELETE','content-type':'application/json','access-control-expose-headers':'content-range,x-supabase-api-version'}
        if req.method=='OPTIONS':return route.fulfill(status=204,headers=hdr)
        q=parse_qs(u.query);id=token_uid(req.headers.get('authorization',''));body=req.post_data_json if req.post_data else {}
        status=200;data=None
        try:
            if path=='/auth/v1/token':
                if q.get('grant_type')==['refresh_token']:
                    id=body['refresh_token'].split(':')[-1]
                else: id=self.email.get(body['email'])
                if id is None:raise DatabaseError({'code':'invalid_credentials','message':'Synthetic user missing'})
                data=self.session(id)
            elif path=='/auth/v1/signup':
                id=self.ensure_user(body.get('email'))
                data=self.session(id)
            elif path=='/auth/v1/user':
                data=self.users[id]
            elif path=='/auth/v1/logout':
                return route.fulfill(status=204,headers=hdr)
            elif path=='/rest/v1/profiles':
                if req.method=='GET':
                    rows=self.db.sql(id,'select name from public.profiles where id=$1',q.get('id',['eq.'+id])[0][3:])
                    data=rows if 'application/vnd.pgrst.object+json' not in req.headers.get('accept','') else (rows[0] if rows else None)
                    # maybeSingle for GET uses application/json and transforms zero/one arrays itself.
                elif req.method=='POST':
                    self.db.sql(id,'insert into public.profiles(id,name) values($1,$2) on conflict(id) do update set name=excluded.name',body['id'],body['name'])
                    return route.fulfill(status=201,headers=hdr)
                else:raise AssertionError('unexpected profile method')
            elif path=='/rest/v1/crew_members':
                who=q.get('user_id',['eq.'+id])[0][3:]
                data=self.db.sql(id,"select m.role,jsonb_build_object('id', c.id,'name',c.name) as crews from public.crew_members m join public.crews c on c.id=m.crew_id where m.user_id=$1 and m.active=true",who)
            elif path.startswith('/rest/v1/rpc/'):
                f=path.rsplit('/',1)[-1]
                data=self.db.rpc(id,f,**body)
                if f=='v3_create_company': self.created_companies[(id,body['p_name'])]=data
            else:raise AssertionError(f'unimplemented fixture: {req.method} {path}')
        except DatabaseError as e:
            status=403 if e.code=='42501' else 400
            data={'code':e.code,'message':e.message,'details':e.detail}
        except Exception as e:
            status=500;data={'code':'QA_RELAY','message':str(e)};print('RELAY FAILURE',path,type(e).__name__,str(e),flush=True)
        finally:
            self.calls.append({'path':path,'user':id,'status':status})
        route.fulfill(status=status,headers=hdr,body=json.dumps(data,ensure_ascii=False))
class HostedAPI:
    # Fixed approved TEST project only, not user-supplied remote hosts.
    URL='https://mfrlvfcizyzdasvlifde.supabase.co'
    def __init__(self):
        self.email=os.environ['SDEL_QA_LEADER_EMAIL']
        self.password=os.environ['SDEL_QA_LEADER_PASSWORD']
        self.key=os.environ['SDEL_QA_SUPABASE_KEY']
        assert os.environ.get('SDEL_V3_HOSTED_ALLOW')=='mfrlvfcizyzdasvlifde','Explicit test project approval required'
        assert self.key.startswith('sb_publishable_') or self.key.startswith('eyJ'), 'Only public client key'
        if self.key.startswith('eyJ'):
            payload=json.loads(base64.urlsafe_b64decode(self.key.split('.')[1]+'==='))
            assert payload.get('role')=='anon' and payload.get('ref')=='mfrlvfcizyzdasvlifde'
        self.tokens={};self.created_companies={};self.leader_id=None;self.calls=[]
        import httpx
        # Use the same configured HTTPS proxy as urllib, not the unrelated SOCKS catch-all.
        import urllib.request
        proxy=urllib.request.getproxies().get('https')
        self.http=httpx.Client(timeout=25,follow_redirects=False,proxy=proxy)
    def fetch(self,url,method,headers,body=None):
        assert urlsplit(url).scheme=='https' and urlsplit(url).netloc=='mfrlvfcizyzdasvlifde.supabase.co'
        import httpx
        try:
            resp=self.http.request(method,url,headers=headers,content=body)
            return resp.status_code,resp.content,resp.headers
        except httpx.RequestError as e:
            print('HOSTED RELAY TRANSPORT',urlsplit(url).path.rsplit('/',1)[0],type(e).__name__,flush=True)
            return 502,b'{"code":"QA_UPSTREAM","message":"test upstream unavailable"}',{}
    def route(self,route):
        req=route.request;u=urlsplit(req.url);origin=f'{u.scheme}://{u.netloc}';path=u.path
        if origin==BASE:
            p=(DIST/(path.lstrip('/') or 'index.html')).resolve()
            if not p.is_relative_to(DIST.resolve()) or not p.is_file():return route.fulfill(status=404,body='missing')
            return route.fulfill(path=p,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'}.get(p.suffix,'application/octet-stream'))
        if origin!=self.URL or not path.startswith(('/auth/v1/','/rest/v1/','/storage/v1/object/app-feedback-screenshots/')):return route.abort()
        headers={'access-control-allow-origin':BASE,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS,PATCH,DELETE','access-control-expose-headers':'content-range,x-supabase-api-version'}
        if req.method=='OPTIONS':return route.fulfill(status=204,headers=headers)
        forwarded={k:v for k,v in req.headers.items() if k.lower() in {'apikey','authorization','accept','content-type','prefer','accept-profile','content-profile','x-supabase-api-version','x-client-info','range'}}
        status,data,res_headers=self.fetch(req.url,req.method,forwarded,req.post_data_buffer)
        headers.update({k:v for k,v in res_headers.items() if k.lower() in {'content-type','content-range','x-supabase-api-version'}})
        id=token_uid(req.headers.get('authorization',''))
        if status==200 and path.startswith('/auth/v1/'):
            try:
                result=json.loads(data)
                if result.get('access_token') and result.get('user'):
                    uid=result['user']['id'];self.tokens[uid]=result['access_token']
                    if str(result['user'].get('email','')).lower()==self.email.lower():self.leader_id=uid
            except (ValueError,TypeError,KeyError):pass
        if status==200 and path.endswith('/v3_create_company'):
            self.created_companies[(id,req.post_data_json['p_name'])]=json.loads(data)
        self.calls.append({'path':path,'status':status})
        print('HOSTED API',path if not path.startswith('/storage/') else '/storage/v1/object/app-feedback-screenshots/<synthetic>',status,flush=True)
        route.fulfill(status=status,headers=headers,body=data)
    def rpc(self,user,fn,**args):
        assert re.fullmatch('[a-z_][a-z0-9_]*',fn)
        assert user is None or user in self.tokens,'No synthetic session for requested actor'
        headers={'apikey':self.key,'content-type':'application/json','accept':'application/json'}
        if user:headers['authorization']='Bearer '+self.tokens[user]
        status,data,_=self.fetch(self.URL+'/rest/v1/rpc/'+fn,'POST',headers,json.dumps(args,ensure_ascii=False).encode())
        if status>=400:
            try:code=json.loads(data).get('code','HTTP'+str(status))
            except ValueError:code='HTTP'+str(status)
            raise DatabaseError({'code':code,'message':'Hosted synthetic RPC '+fn+' HTTP '+str(status)})
        print('HOSTED ASSERT',fn,status,flush=True)
        return json.loads(data) if data else None
def btn(p,title,scope=None):return (scope or p).get_by_role('button',name=title,exact=True)
def nav(p,title):btn(p,title,p.locator('#dashboard-panel nav')).click()
def context(browser,api,desktop=False):
    c=browser.new_context(viewport={'width':1280,'height':800} if desktop else {'width':390,'height':844})
    c.route('**/*',api.route)
    if isinstance(api,HostedAPI):
        # Sequential test relay has artificial latency; avoid repeated 20s poll
        # queues across hidden contexts. Explicit refresh/reload still run real API.
        c.add_init_script('''(() => { const timer=window.setInterval.bind(window); window.setInterval=(fn,ms,...a)=>ms===20000?0:timer(fn,ms,...a); })()''')
    p=c.new_page();p.set_default_timeout(35000 if isinstance(api,HostedAPI) else 10000);return c,p
def none_hidden(p):assert p.evaluate("document.documentElement.scrollWidth <= window.innerWidth+1"),'horizontal overflow'
class BrowserScenario:
    def __init__(self,db,s,browser,hosted=None):
        self.s=s;self.browser=browser;self.api=hosted or BrowserAPI(db);self.db=hosted or db
        self.email=hosted.email if hosted else 'leader-browser@example.invalid'
        self.password=hosted.password if hosted else 'fixture-only-password'
        self.lead=None if hosted else self.api.ensure_user(self.email,'Артём Browser QA')
        self.name='Компания Browser QA '+str(time.time_ns())[-10:]
        self.hosted=hosted is not None
        self.reuse=(os.environ.get('SDEL_V3_QA_REUSE_COMPANY') if hosted else None)
        if self.reuse:
            self.crew=str(uuid.UUID(self.reuse));self.name=os.environ['SDEL_V3_QA_REUSE_NAME']
            assert re.fullmatch(r'Компания Browser QA [0-9]{10}',self.name)
        self.c,p=context(browser,self.api,True);self.l=p
        self.mctx,self.m=context(browser,self.api)
        self.pctx,self.partner=context(browser,self.api)
        self.outctx,self.out=context(browser,self.api)
        for p in [self.l,self.m,self.partner,self.out]:p.on('pageerror',lambda e:print('PAGEERROR',self.s.clean(str(e)),flush=True))
        self.kind='Монтаж Browser QA';self.object='Клевер Browser QA'
    def open_lead(self):
        p=self.l;p.goto(BASE+'/team.html?open=lead')
        p.locator('#email').fill(self.email);p.locator('#password').fill(self.password)
        p.locator('#auth-form button[value=signin]').click()
        access=p.locator('#crew-form').or_(p.locator('#dashboard-panel')).filter(visible=True).first
        try:expect(access).to_be_visible(timeout=30000 if self.hosted else 20000)
        except Exception:
            if not self.hosted or not p.locator('#auth-form').is_visible() or 'Сервер входа не ответил' not in p.locator('#status').inner_text():raise
            print('HOSTED QA RETRY explicit login timeout, same existing synthetic account',flush=True)
            p.locator('#auth-form button[value=signin]').click();expect(access).to_be_visible(timeout=35000)
        if p.locator('#dashboard-panel').is_visible() and not p.locator('#crew-form').is_visible():
            btn(p,'Профиль',p.locator('#dashboard-panel')).click()
            # Existing company settings appear in the normal route; don't enable existing crews.
            btn(p,'Управление компаниями').click()
        expect(p.locator('#crew-form')).to_be_visible(timeout=30000 if self.hosted else 15000)
        if not self.reuse:
            p.locator('#crew-name').fill(self.name);p.locator('#crew-form button').click()
            self.open_dashboard(p)
            self.lead=self.lead or self.api.leader_id
            self.crew=self.api.created_companies[(self.lead,self.name)];assert self.crew
        else:
            self.lead=self.api.leader_id
            before=self.db.rpc(self.lead,'crew_app_state',p_crew=self.crew)
            assert len(before['members'])==1 and not before['reports'] and not before['objects'],'only empty synthetic QA company may be reused'
            assert not self.db.rpc(self.lead,'v3_company_state',p_crew=self.crew)['catalog']
            self.open_dashboard(p)
        expect(p.locator('#dashboard-panel')).to_contain_text(self.name)
        expect(btn(p,'Мастера',p.locator('#dashboard-panel nav'))).to_be_visible()
        self.l.reload();self.open_dashboard(p);expect(btn(p,'Мастера',p.locator('#dashboard-panel nav'))).to_be_visible()
    def open_dashboard(self,p):
        dash=p.locator('#dashboard-panel');picker=p.locator('#open-dashboard')
        expect(dash.or_(picker).filter(visible=True).first).to_be_visible(timeout=35000 if self.hosted else 10000)
        if picker.is_visible() and not dash.is_visible():
            try:
                if getattr(self,'crew',None):p.locator('#my-crews').select_option(self.crew,timeout=3000)
                # The post-create handler may automatically open the cabinet
                # while the test is selecting. Accept that successful transition.
                if not dash.is_visible():picker.click(timeout=3000)
            except Exception:
                expect(dash).to_be_visible(timeout=35000 if self.hosted else 10000)
        expect(dash).to_be_visible()
    def dashboard(self,p):
        expect(p.locator('#dashboard-panel')).to_be_visible()
        return p.locator('#dashboard-panel')
    def issue_invite(self,name):
        p=self.l;nav(p,'Мастера')
        # Prefer actual accessible labels; exact fallback via field in master view.
        main=self.dashboard(p);label=main.get_by_label(re.compile('Имя мастера|Имя участника|Имя нового мастера'))
        if label.count()==0:label=main.locator('input:not([type=hidden]):not([readonly])').first
        label.fill(name)
        button=main.get_by_role('button',name=re.compile('Создать.*ссыл|Выдать.*ссыл|Пригласить'))
        button.first.click()
        link_field=main.locator('input[readonly],textarea[readonly],a[href*="#invite="]')
        expect(link_field.first).to_be_visible()
        el=link_field.first
        link=el.get_attribute('href') if el.evaluate("e=>e.tagName")== 'A' else el.input_value()
        assert '#invite=' in link and '?' in link
        return link
    def use_invite(self,p,link):
        p.goto(link)
        # Link claim may auto-submit after explicit claim action, or display form.
        dash=p.locator('#dashboard-panel')
        if not dash.is_visible():
            action=p.get_by_role('button',name=re.compile('Вступить|Принять приглашение|Подключиться'))
            action.first.click()
        expect(dash).to_be_visible()
        expect(dash).to_contain_text(self.name)
        assert 'invite=' not in urlsplit(p.url).fragment,'raw invite token remained in URL'
        # Synthetic identity is not read from browser auth storage; obtain from actual DB.
        return next(x['id'] for x in self.db.rpc(self.lead,'crew_app_state',p_crew=self.crew)['members'] if x['name']=='Влад Browser QA') if p==self.m else None
    def run(self):
        s=self.s;p=self.l;m=self.m
        s.case('B01','Desktop: вход руководителя, '+('переоткрытие ранее созданной синтетической компании' if self.reuse else 'создание одной компании')+', кабинет после reload',self.open_lead)
        def invite():
            self.link=self.issue_invite('Влад Browser QA')
            self.master=self.use_invite(m,self.link);assert self.master
            none_hidden(m)
            box=self.dashboard(m);expect(box.get_by_role('button',name='Настроить восстановление',exact=True)).to_be_visible()
            # First login stays in the work workspace; recovery setup is an
            # obvious extra action, not an email/password blockade.
            expect(box.get_by_role('button',name='Добавить работы',exact=True).first).to_be_visible()
            btn(m,'Профиль',box).click()
            expect(m.locator('#profile-recovery')).to_be_visible()
            m.locator('#profile-recovery').click()
            expect(box.get_by_role('heading',name='Восстановление доступа',exact=True)).to_be_visible()
            nav(m,'Главная')
        s.case('B02','Персональная ссылка из кабинета руководителя открывает мастера на мобильном',invite,['B01'])
        def partner():
            self.link2=self.issue_invite('Денис Browser QA')
            self.use_invite(self.partner,self.link2)
            self.partner_id=next(x['id'] for x in self.db.rpc(self.lead,'crew_app_state',p_crew=self.crew)['members'] if x['name']=='Денис Browser QA')
            assert self.partner_id!=self.master
        s.case('B03','Вторая ссылка создаёт другого мастера в том же пространстве',partner,['B02'])
        def reuse():
            self.out.goto(self.link)
            dash=self.out.locator('#dashboard-panel')
            if not dash.is_visible():
                candidate=self.out.get_by_role('button',name=re.compile('Вступить|Принять приглашение|Подключиться'))
                if candidate.count():candidate.first.click()
            expect(self.out.locator('#status')).to_contain_text(re.compile('Приглашение неверное|Приглашение.*использовано'))
            expect(self.out.get_by_text(self.name,exact=True)).to_have_count(0)
            expect(dash).to_be_hidden()
        s.case('B04','Повтор ссылки в третьем браузере не раскрывает компанию',reuse,['B02'])
        def setup_catalog_object():
            nav(p,'Прайс');box=self.dashboard(p)
            box.get_by_text('Новая работа',exact=True).click()
            box.get_by_label(re.compile('Вид работы|Название работы|Название')).first.fill(self.kind)
            box.get_by_label(re.compile('Единица|Ед. изм.')).first.fill('шт')
            box.get_by_label(re.compile('Цена|Расценка|Тариф')).first.fill('800')
            if box.get_by_label('Категория (необязательно)').count():box.get_by_label('Категория (необязательно)').first.fill('Монтаж QA')
            btn(p,'Добавить работу',box).click()
            row=box.get_by_text(self.kind,exact=True).first
            try:expect(row).to_be_visible()
            except Exception:
                if not self.hosted:raise
                # A network relay 502 may follow a committed request. The exact
                # same upsert is idempotent; check current catalog before retry.
                catalog=self.db.rpc(self.lead,'v3_company_state',p_crew=self.crew)['catalog']
                if not any(x['kind']==self.kind and x['unit']=='шт' for x in catalog):
                    nav(p,'Прайс');box=self.dashboard(p)
                    box.get_by_text('Новая работа',exact=True).click()
                    box.get_by_label(re.compile('Вид работы|Название работы|Название')).first.fill(self.kind)
                    box.get_by_label(re.compile('Единица|Ед. изм.')).first.fill('шт')
                    box.get_by_label(re.compile('Цена|Расценка|Тариф')).first.fill('800')
                    box.get_by_label('Категория (необязательно)').first.fill('Монтаж QA')
                    btn(p,'Добавить работу',box).click()
                else:btn(p,'Обновить',box).click()
                print('HOSTED QA RETRY exact catalog upsert after checking persisted state',flush=True)
                expect(box.get_by_text(self.kind,exact=True).first).to_be_visible(timeout=45000)
            nav(p,'Объекты')
            box.get_by_text('Новый объект',exact=True).click()
            box.get_by_label('Название объекта').fill(self.object)
            btn(p,'+ Добавить вид работы',box).click()
            initial=box.get_by_label('Прайс, план 1',exact=True)
            option=initial.locator('option').filter(has_text=re.compile('^'+re.escape(self.kind)+r' · шт'))
            initial.select_option(option.get_attribute('value'))
            expect(box.get_by_label('Единица, план 1',exact=True)).to_have_value('шт')
            box.get_by_label('Количество, план 1',exact=True).fill('10')
            btn(p,'+ Добавить вид работы',box).click()
            box.get_by_label('Вид работы, план 2',exact=True).fill('Кабель QA')
            box.get_by_label('Единица, план 2',exact=True).fill('м')
            box.get_by_label('Количество, план 2',exact=True).fill('5.125')
            btn(p,'Создать объект',box).click();expect(box.get_by_role('heading',name=self.object)).to_be_visible()
            state=self.db.rpc(self.lead,'crew_app_state',p_crew=self.crew)
            self.obj=next(x['id'] for x in state['objects'] if x['name']==self.object)
            assert {(x['kind'],x['unit'],x['quantity']) for x in state['plans'] if x['object_id']==self.obj}=={(self.kind,'шт',10),('Кабель QA','м',5.125)}
        s.case('B05','Руководитель создаёт общий тариф и объект с двумя планами через интерфейс',setup_catalog_object,['B03'])
        def master_save():
            m.reload();self.open_dashboard(m)
            expect(btn(m,'Добавить работы',self.dashboard(m))).to_be_visible()
            btn(m,'Добавить работы',self.dashboard(m)).click()
            form=m.get_by_test_id('crew-report-form');expect(form).to_be_visible()
            form.get_by_label('Объект',exact=True).select_option(self.obj)
            form.get_by_label('Дата работ',exact=True).fill(DAY)
            select=form.get_by_role('combobox',name='Выбрать работу из прайса, работа 1')
            option=select.locator('option').filter(has_text=re.compile('^'+re.escape(self.kind)+r' · шт · 800'))
            expect(option).to_have_count(1);select.select_option(option.get_attribute('value'))
            assert form.get_by_label('Цена компании за ед., ₽').evaluate('e=>e.readOnly||e.disabled')
            form.get_by_role('spinbutton',name='Количество, работа 1').fill('6')
            form.get_by_label('Денис Browser QA',exact=True).check()
            form.get_by_test_id('crew-save-report').click()
            expect(form).to_be_hidden()
            rows=self.db.rpc(self.master,'crew_app_state',p_crew=self.crew)['reports']
            assert len(rows)==1 and rows[0]['work_date']==DAY and rows[0]['items'][0]['quantity']==6
            self.report_id=rows[0]['id']
            none_hidden(m)
        s.case('B06','Мобильный мастер выбирает общий тариф, напарника, прошлую дату и сохраняет реальные SQL-данные',master_save,['B05'])
        def master_finance():
            nav(m,'Финансы');box=self.dashboard(m)
            expect(box.get_by_text(re.compile(r'2[\s\u00a0\u202f]?400')).first).to_be_visible()
            assert self.db.rpc(self.master,'v3_finance_state',p_crew=self.crew)['members'][0]['earned_kopecks']==240000
            expect(box.get_by_text('Денис Browser QA',exact=True)).to_have_count(0)
        s.case('B07','Финансовый кабинет мастера показывает только его 2 400₽',master_finance,['B06'])
        def personal():
            c,page=context(self.browser,self.api);page.goto(BASE+'/')
            reentry=page.get_by_role('link',name='Уже есть аккаунт мастера? Восстановить доступ',exact=True).filter(visible=True)
            expect(reentry).to_be_visible()
            assert 'open=join&access=recover' in reentry.get_attribute('href')

            page.locator('#firstName').fill('Личный QA');btn(page,'Монтаж дверей').click()
            btn(page,'История').click();page.locator('#historyDate').fill(DAY)
            btn(page,'Добавить работы за этот день').click();expect(page.locator('#date')).to_have_value(DAY)
            page.locator('#site').fill('Личный объект QA');btn(page,'Увеличить: Обычная дверь').click()
            row=page.locator('#rows .entry');row.locator('input[type=number]').nth(0).fill('4');row.locator('input[type=number]').nth(1).fill('800');page.locator('#saveWorks').click()
            expect(page.locator('#records .entry')).to_have_count(1);assert '3200' in ''.join(page.locator('#records .entry b').inner_text().split())
            page.reload();btn(page,'История').click();btn(page,'Все даты').click();expect(page.locator('#records .entry')).to_have_count(1)
            assert page.get_by_role('button',name=re.compile('Диктовать|Голосовой')).count()==0;none_hidden(page);c.close()
        s.case('B08','Личный режим: ввод задним числом 4×800, сохранение после reload, нет диктовки',personal)
        def plan_ui():
            nav(p,'Объекты');box=self.dashboard(p);btn(p,self.object,box).click()
            box.get_by_text('Задать или изменить план',exact=True).click()
            kind=box.get_by_label('Вид работы (как в записи)',exact=True)
            kind.fill(self.kind)
            unit=box.get_by_label('Единица',exact=True);expect(unit).to_have_value('шт');unit.fill('шт');expect(unit).to_have_value('шт')
            box.get_by_label(re.compile('План|Количество')).last.fill('4')
            box.get_by_role('button',name=re.compile('Сохранить план|Задать план')).click()
            expect(box.get_by_text(re.compile('Превыш|Сверх')).first).to_be_visible()
            assert any('plan' in n['kind'] for n in self.db.rpc(self.lead,'v3_notifications',p_crew=self.crew)['notifications'])
        s.case('B09','Руководитель видит превышение плана и получает уведомление',plan_ui,['B06'])
        def register_payment():
            nav(p,'Финансы');box=self.dashboard(p)
            box.get_by_text('Записать произведённую выплату',exact=True).click()
            details=box.locator('.v3-payment-form')
            details.get_by_label('Получатель выплаты',exact=True).select_option(self.master)
            details.get_by_label('Сумма выплаты, ₽').fill('1000')
            details.locator('select').nth(1).select_option('Перевод')
            details.get_by_label('Комментарий (необязательно)').fill('Выплата Browser QA')
            btn(p,'Записать выплату',details).click()
            expect(box.get_by_text('Выплата Browser QA',exact=True)).to_be_visible()
            f=self.db.rpc(self.master,'v3_finance_state',p_crew=self.crew)
            assert f['members'][0]['pending_kopecks']==100000
            assert f['members'][0]['balance_kopecks']==240000
        s.case('B10','Руководитель записывает выплату 1000₽; до подтверждения долг прежний',register_payment,['B07'])
        def confirm_payment():
            m.reload();self.open_dashboard(m)
            nav(m,'Финансы');box=self.dashboard(m)
            btn(m,'Подтвердить получение',box).click()
            expect(btn(m,'Подтвердить получение',box)).to_have_count(0)
            f=self.db.rpc(self.master,'v3_finance_state',p_crew=self.crew)
            assert f['members'][0]['paid_kopecks']==100000
            assert f['members'][0]['balance_kopecks']==140000
            assert f['members'][0]['earned_kopecks']==240000
        s.case('B11','Мастер подтверждает выплату; долг 1400₽, заработок 2400₽',confirm_payment,['B10'])
        def rename_ui():
            nav(p,'Объекты');box=self.dashboard(p);btn(p,self.object,box).click()
            box.get_by_text('Переименовать объект',exact=True).first.click()
            box.get_by_label('Новое название').fill('ЖК Клевер Browser QA')
            btn(p,'Переименовать объект',box).click()
            expect(box.get_by_role('heading',name='ЖК Клевер Browser QA')).to_be_visible()
            assert self.db.rpc(self.master,'crew_app_state',p_crew=self.crew)['reports'][0]['object_id']==self.obj
        s.case('B12','Переименование в кабинете руководителя сохраняет запись мастера',rename_ui,['B06'])
        def mobile_width():
            for title in ('Главная','Объекты','История','Прайс','Финансы'):
                nav(m,title);none_hidden(m)
            assert self.dashboard(m).get_by_role('button',name=re.compile('Диктовать|Голосовой')).count()==0
        s.case('B13','Мобильный кабинет без горизонтального переполнения и голосового ввода',mobile_width,['B07'])
        def four_ui():
            c3,self.third_page=context(self.browser,self.api);c4,self.fourth_page=context(self.browser,self.api)
            self.extra_contexts=[c3,c4]
            self.use_invite(self.third_page,self.issue_invite('Тимур Browser QA'))
            self.use_invite(self.fourth_page,self.issue_invite('Дима Browser QA'))
            q=self.partner;q.reload();self.open_dashboard(q)
            nav(q,'Главная');btn(q,'Добавить работы',self.dashboard(q)).click()
            form=q.get_by_test_id('crew-report-form')
            select=form.get_by_role('combobox',name='Выбрать работу из прайса, работа 1')
            option=select.locator('option').filter(has_text=re.compile('^'+re.escape(self.kind)+r' · шт · 800'))
            expect(option).to_have_count(1);select.select_option(option.get_attribute('value'))
            form.get_by_role('spinbutton',name='Количество, работа 1').fill('4')
            for name in ('Влад Browser QA','Тимур Browser QA','Дима Browser QA'):form.get_by_label(name,exact=True).check()
            form.get_by_test_id('crew-save-report').click();expect(form).to_be_hidden()
            reports=self.db.rpc(self.lead,'crew_app_state',p_crew=self.crew)['reports']
            report=next(r for r in reports if r['owner_id']==self.partner_id)
            self.four_report=report['id']
            assert len(report['participants'])==4 and report['items'][0]['quantity']==4
            accr=[a for a in self.db.rpc(self.lead,'v3_finance_state',p_crew=self.crew)['accruals'] if a['report_id']==self.four_report]
            assert len(accr)==4 and sum(a['amount_kopecks'] for a in accr)==320000
        s.case('B15','Ещё два отдельных мастера; запись четырёх участников, 4×800 = 3200₽, без удвоения',four_ui,['B11','B12'])
        def correction_ui():
            nav(p,'Объекты');box=self.dashboard(p)
            # Refresh explicitly because leader's object page may have stale data after another browser saves.
            btn(p,'Обновить',box).click()
            btn(p,'ЖК Клевер Browser QA',box).click()
            row=box.locator('article').filter(has_text='Монтаж Browser QA — 4 шт')
            btn(p,'Подробнее',row).click()
            expect(btn(p,'Редактировать свою запись',box)).to_have_count(0)
            btn(p,'Предложить исправление',box).click()
            pp=p.get_by_test_id('crew-report-form');pp.get_by_role('spinbutton',name='Количество, работа 1').fill('3')
            pp.get_by_label('Причина исправления (необязательно)').fill('Проверка корректировки QA')
            pp.get_by_test_id('crew-save-report').click();expect(pp).to_be_hidden()
            q=self.partner;q.reload();self.open_dashboard(q);nav(q,'История')
            qbox=self.dashboard(q)
            card=qbox.locator('article').filter(has_text='Монтаж Browser QA — 4 шт')
            btn(q,'Открыть запись',card).click();btn(q,'Принять',qbox).click()
            expect(qbox.get_by_text(re.compile('Монтаж Browser QA — 3 шт')).first).to_be_visible()
            report=next(r for r in self.db.rpc(self.partner_id,'crew_app_state',p_crew=self.crew)['reports'] if r['id']==self.four_report)
            assert report['version']==2 and report['items'][0]['quantity']==3 and len(report['history'])==2
            accr=[a for a in self.db.rpc(self.lead,'v3_finance_state',p_crew=self.crew)['accruals'] if a['report_id']==self.four_report]
            assert sum(a['amount_kopecks'] for a in accr)==240000
        s.case('B16','Руководитель предлагает исправление, автор принимает, доли пересчитываются и версия хранится',correction_ui,['B15'])
        def merge_ui():
            nav(m,'Объекты');box=self.dashboard(m);box.get_by_text('Новый объект',exact=True).click()
            box.get_by_label('Название объекта').fill('Дубликат объекта QA')
            assert not box.get_by_role('button',name='+ Добавить вид работы',exact=True).count()
            btn(m,'Создать объект',box).click();expect(box.get_by_role('heading',name='Дубликат объекта QA')).to_be_visible()
            nav(p,'Объекты');leadbox=self.dashboard(p);btn(p,'Обновить',leadbox).click()
            btn(p,'Дубликат объекта QA',leadbox).click();leadbox.get_by_text('Объединить дубликаты',exact=True).click()
            leadbox.get_by_label('Объединить с объектом').select_option(self.obj)
            leadbox.get_by_label('Подтверждаю объединение объектов').check()
            btn(p,'Объединить объекты',leadbox).click();expect(leadbox.get_by_role('heading',name='ЖК Клевер Browser QA')).to_be_visible()
            state=self.db.rpc(self.lead,'v3_company_state',p_crew=self.crew)
            assert any(x['target_id']==self.obj for x in state['merged_objects'])
        s.case('B17','Мастер создаёт недостающий объект; руководитель явно объединяет дубль',merge_ui,['B12'])
        def recover_ui():
            nav(m,'Главная');box=self.dashboard(m);btn(m,'Настроить восстановление',box).click()
            expect(box.get_by_role('heading',name='Восстановление доступа',exact=True)).to_be_visible()
            btn(m,'Создать код восстановления',box).click()
            field=box.get_by_label('Ссылка восстановления');expect(field).to_be_visible();link=field.input_value()
            assert '#recover=' in link
            token=urlsplit(link).fragment.split('=',1)[1]
            assert token not in m.evaluate('JSON.stringify(localStorage)') and token not in m.evaluate('JSON.stringify(sessionStorage)')
            btn(m,'Я сохранил ссылку',box).click();expect(box.get_by_label('Ссылка восстановления')).to_have_count(0)
            nav(m,'Главная');expect(box.get_by_role('button',name='Настроить восстановление',exact=True)).to_have_count(0)
            # Other-device direct entry works without a mailbox and without
            # entering account identifiers belonging to other masters.
            c,new=context(self.browser,self.api);new.goto(BASE+'/team.html?open=join&access=recover')
            expect(new.locator('#join-mode')).to_have_value('recover')
            new.locator('#v3-token').fill(link)
            new.get_by_role('button',name=re.compile('Вступить|Восстановить')).first.click()
            expect(new.locator('#dashboard-panel')).to_be_visible()
            newbox=self.dashboard(new)
            # A transferred session needs its own fresh backup link.
            expect(newbox.get_by_role('heading',name='Восстановление доступа',exact=True)).to_be_visible()
            expect(newbox.get_by_role('button',name='Создать код восстановления',exact=True)).to_be_visible()
            nav(new,'Финансы');expect(new.locator('#dashboard-panel').get_by_text(re.compile(r'1[\s\u00a0\u202f]?400')).first).to_be_visible()
            denied(lambda:self.db.rpc(self.master,'v3_finance_state',p_crew=self.crew))
            assert token not in new.evaluate('JSON.stringify(localStorage)') and token not in new.evaluate('JSON.stringify(sessionStorage)')
            c.close()
        s.case('B14','Восстановление мастера в новом мобильном браузере возвращает долг и закрывает старый доступ',recover_ui,['B11'])
        def category_filter():
            nav(p,'Прайс');box=self.dashboard(p)
            box.get_by_role('combobox',name='Фильтр по категории').select_option(label='Монтаж QA')
            expect(box.get_by_text(self.kind,exact=True)).to_be_visible()
            row=next(x for x in self.db.rpc(self.partner_id,'v3_company_state',p_crew=self.crew)['catalog'] if x['kind']==self.kind)
            assert row['category']=='Монтаж QA'
            self.partner.reload();self.open_dashboard(self.partner);nav(self.partner,'Прайс')
            expect(self.dashboard(self.partner).get_by_text(re.compile('Монтаж QA · шт')).first).to_be_visible()
        s.case('B18','Категория фильтруется у руководителя и отображается мастеру',category_filter,['B05'])
        def cancel_ui():
            nav(p,'Финансы');box=self.dashboard(p)
            box.get_by_text('Записать произведённую выплату',exact=True).click()
            form=box.locator('.v3-payment-form');form.get_by_label('Получатель выплаты').select_option(self.partner_id)
            form.get_by_label('Сумма выплаты, ₽').fill('123')
            form.get_by_label('Комментарий (необязательно)').fill('Отмена Browser QA')
            btn(p,'Записать выплату',form).click()
            card=box.locator('article').filter(has_text='Отмена Browser QA')
            expect(card.get_by_text(re.compile('На момент записи')).first).to_be_visible()
            card.get_by_text('Отменить запись выплаты',exact=True).click()
            card.get_by_label('Причина отмены').fill('Ошибочный ввод QA')
            card.get_by_label('Подтверждаю отмену этой записи').check()
            btn(p,'Отменить выплату',card).click()
            expect(card.get_by_text('Причина отмены: Ошибочный ввод QA',exact=True)).to_be_visible()
            f=self.db.rpc(self.partner_id,'v3_finance_state',p_crew=self.crew)
            row=next(x for x in f['payments'] if x['note']=='Отмена Browser QA')
            assert row['status']=='cancelled' and row['projected_balance_kopecks']==row['previous_balance_kopecks']-12300
        s.case('B19','Выплата отображает расчётный остаток; руководитель отменяет с причиной',cancel_ui,['B11'])
        def former_ui():
            q=self.partner;nav(p,'Финансы');box=self.dashboard(p)
            box.get_by_text('Записать произведённую выплату',exact=True).click()
            form=box.locator('.v3-payment-form');form.get_by_label('Получатель выплаты').select_option(self.partner_id)
            form.get_by_label('Сумма выплаты, ₽').fill('100')
            form.get_by_label('Комментарий (необязательно)').fill('Расчёт бывшего мастера QA')
            btn(p,'Записать выплату',form).click()
            expect(box.get_by_text('Расчёт бывшего мастера QA',exact=True)).to_be_visible()
            nav(p,'Мастера');card=box.locator('article').filter(has_text='Денис Browser QA').filter(has=p.locator('.v3-membership-change'))
            card.first.get_by_text('Отключить мастера',exact=True).first.click()
            card.first.get_by_label('Подтверждаю отключение мастера').check()
            btn(p,'Отключить мастера',card.first).click()
            expect(box.get_by_text(re.compile('Отключённые мастера')).first).to_be_visible()
            denied(lambda:self.db.rpc(self.partner_id,'crew_app_state',p_crew=self.crew))
            q.goto(BASE+'/former.html');expect(q.locator('#former-company')).to_be_visible()
            q.locator('#former-company').select_option(self.crew)
            expect(q.get_by_text('Расчёт бывшего мастера QA',exact=True)).to_be_visible()
            btn(q,'Деньги получил',q.locator('article').filter(has_text='Расчёт бывшего мастера QA')).click()
            expect(btn(q,'Деньги получил',q.locator('article').filter(has_text='Расчёт бывшего мастера QA'))).to_have_count(0)
            f=self.db.rpc(self.partner_id,'v3_finance_state',p_crew=self.crew);assert f['former']
            assert next(x for x in f['payments'] if x['note']=='Расчёт бывшего мастера QA')['status']=='confirmed'
            box.get_by_text(re.compile('Отключённые мастера')).click()
            old=box.locator('article').filter(has_text='Денис Browser QA')
            old.first.get_by_text('Восстановить доступ',exact=True).first.click()
            old.first.get_by_label('Подтверждаю восстановление доступа').check()
            btn(p,'Восстановить доступ',old.first).click()
            expect(box.get_by_text(re.compile('Отключённые мастера'))).to_have_count(0)
            assert not self.db.rpc(self.partner_id,'v3_finance_state',p_crew=self.crew)['former']
        s.case('B20','Отключённый мастер лишён объектов, подтверждает остаток в бывшей компании; явное восстановление',former_ui,['B19','B16'])
        if self.hosted:
            def feedback():
                q=self.partner;q.goto(BASE+'/feedback.html')
                expect(q.locator('#feedback-form')).to_be_visible()
                q.locator('#feedback-category').select_option('review');q.locator('#feedback-message').fill('Синтетический QA отзыв '+self.name)
                q.locator('#feedback-submit').click();expect(q.locator('#feedback-status')).to_contain_text('Спасибо! Отзыв отправлен.')
                q.goto(BASE+'/feedback.html?admin=1');expect(q.locator('#feedback-status')).to_contain_text('только администратору')
                expect(q.locator('#feedback-admin')).to_be_hidden()
                assert self.db.rpc(self.partner_id,'app_feedback_is_admin') is False
                denied(lambda:self.db.rpc(self.partner_id,'list_app_feedback',p_status=None,p_limit=5,p_offset=0))
                denied(lambda:self.db.rpc(self.partner_id,'list_app_feedback_for_bot',p_status=None,p_limit=5,p_offset=0))
            s.case('B21','Тестовая обратная связь отправляется; обычный мастер не читает закрытые отзывы',feedback,['B03'])
            def screenshot():
                q=self.partner;q.goto(BASE+'/feedback.html')
                expect(q.locator('#feedback-form')).to_be_visible()
                q.locator('#feedback-category').select_option('bug');q.locator('#feedback-message').fill('Синтетический QA PNG '+self.name)
                import struct,zlib
                def chunk(kind,data):return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data)&0xffffffff)
                png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',24,24,8,2,0,0,0))+chunk(b'IDAT',zlib.compress((b'\x00'+bytes([120,180,120])*24)*24))+chunk(b'IEND',b'')
                q.locator('#feedback-image').set_input_files({'name':'synthetic.png','mimeType':'image/png','buffer':png})
                expect(q.locator('#image-confirm')).to_be_visible();q.locator('#image-confirm').check()
                q.locator('#feedback-submit').click();expect(q.locator('#feedback-status')).to_contain_text('Спасибо! Отзыв отправлен.')
            s.case('B22','Синтетический скриншот отправляется после явного согласия через private Storage',screenshot,['B21'])
        for c in [self.c,self.mctx,self.pctx,self.outctx,*getattr(self,'extra_contexts',[])]:c.close()

def synthetic_png():
    import struct,zlib
    def chunk(kind,data):return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data)&0xffffffff)
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',24,24,8,2,0,0,0))+chunk(b'IDAT',zlib.compress((b'\x00'+bytes([120,180,120])*24)*24))+chunk(b'IEND',b'')
def feedback_hosted(browser,api,s):
    ctx,q=context(browser,api)
    try:
        def screenshot():
            q.goto(BASE+'/feedback.html')
            expect(q.locator('#feedback-form')).to_be_visible()
            q.locator('#feedback-category').select_option('bug')
            q.locator('#feedback-message').fill('Синтетический QA PNG отдельный '+str(time.time_ns())[-10:])
            q.locator('#feedback-image').set_input_files({'name':'synthetic.png','mimeType':'image/png','buffer':synthetic_png()})
            expect(q.locator('#image-confirm')).to_be_visible();q.locator('#image-confirm').check()
            expect(q.locator('#device-confirm')).to_be_visible();q.locator('#device-confirm').check()
            q.locator('#feedback-submit').click()
            expect(q.locator('#feedback-status')).to_contain_text('Спасибо! Отзыв отправлен.',timeout=45000)
        s.case('B22','Синтетический скриншот отправляется после явного согласия через private Storage',screenshot)
        def admin_denied():
            q.goto(BASE+'/feedback.html?admin=1');expect(q.locator('#feedback-status')).to_contain_text('только администратору')
            expect(q.locator('#feedback-admin')).to_be_hidden()
            actor=next(iter(api.tokens))
            assert api.rpc(actor,'app_feedback_is_admin') is False
            denied(lambda:api.rpc(actor,'list_app_feedback',p_status=None,p_limit=5,p_offset=0))
            denied(lambda:api.rpc(actor,'list_app_feedback_for_bot',p_status=None,p_limit=5,p_offset=0))
        s.case('B23','Устройство обратной связи не может читать административные и bot списки',admin_denied,['B22'])
    finally:ctx.close()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--db-only',action='store_true');parser.add_argument('--browser-only',action='store_true');parser.add_argument('--report',type=Path);parser.add_argument('--hosted',action='store_true');parser.add_argument('--feedback-only',action='store_true')
    args=parser.parse_args()
    hosted=HostedAPI() if args.hosted else None
    if hosted and (args.db_only or not args.browser_only):parser.error('--hosted requires --browser-only')
    if args.feedback_only and not hosted:parser.error('--feedback-only requires --hosted')
    expect.set_options(timeout=30000 if hosted else 8000)
    db=None if hosted else DB();s=Suite(redact=(hosted.email,hosted.password,hosted.key) if hosted else ())
    try:
        if not args.browser_only:Scenario(db,s).run()
        if not args.db_only:
            assert (DIST/'team.html').is_file(),'Build fixture with VITE_SUPABASE_URL=https://abcdefghijklmno12345.supabase.co'
            with sync_playwright() as pw:
                with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
                    if args.feedback_only:feedback_hosted(b,hosted,s)
                    else:BrowserScenario(db,s,b,hosted).run()
    finally:
        if db:db.close()
        if hosted:hosted.http.close()
    counts=s.report()
    if args.report:
        text='# Приёмочные проверки 3.0 (изолированная БД)\n\n'
        text+=('Chromium + реальный изолированный тестовый Supabase через проверочный HTTP relay. Тестовые аккаунты/компания; production не затрагивается. Не проверяет публичный хостинг, фоновый автоматический опрос (отключён в relay, refresh/reload работают реально), сеть телефона и физический Safari.' if hosted else 'Реальные SQL-миграции PostgreSQL в PGlite; браузер с синтетическим Auth и перехватом HTTP. Не проверяет настоящий Supabase Auth, Turnstile, TLS и физический Safari. Не затрагивает production.')+'\n\n'
        text+='; '.join(f'{k}: {v}' for k,v in counts.items())+'\n\n| Сценарий | Статус | Детали |\n|---|---|---|\n'
        for id,title,status,detail in s.results:text+=f'| {id}: {title} | {status} | {detail.replace(chr(10)," ").replace("|","/")[:500]} |\n'
        args.report.write_text(text,encoding='utf-8')
    return 1 if counts['FAIL'] or counts['SKIP'] else 0
if __name__=='__main__':sys.exit(main())
