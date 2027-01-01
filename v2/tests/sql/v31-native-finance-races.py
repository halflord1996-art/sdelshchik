"""Native PostgreSQL independent connections; all synthetic data and a disposable
loopback-only SCRAM-authenticated cluster. Does not contact Supabase, Auth, or any live data.
Usage: PG_BIN=/path/to/bin PG_SHARE=/path/to/share python .../v31-native-finance-races.py
"""
import json,os,subprocess,tempfile,time,uuid,secrets
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
BIN=Path(os.environ['PG_BIN']);SHARE=Path(os.environ['PG_SHARE'])
def uid():return str(uuid.uuid4())
def q(value):return "'"+str(value).replace("'","''")+"'"
def run():
 with tempfile.TemporaryDirectory(prefix='qa-finance-pg-') as tmp:
  root=Path(tmp);data=root/'data';password=secrets.token_hex(24);pwfile=root/'pg-pass';pwfile.write_text(password+'\n');pwfile.chmod(0o600)
  pg_env={**os.environ,'PGPASSWORD':password}
  subprocess.run([BIN/'initdb','-D',data,'-L',SHARE,'--no-locale','--encoding=UTF8','--username=postgres','--auth-local=reject','--auth-host=scram-sha-256','--pwfile='+str(pwfile)],check=True,stdout=subprocess.DEVNULL)
  try:
   subprocess.run([BIN/'pg_ctl','-D',data,'-l',root/'pg.log','-o',"-h 127.0.0.1 -p 54473 -c unix_socket_directories=''",'-w','start'],check=True,stdout=subprocess.DEVNULL)
  except subprocess.CalledProcessError:
   print((root/'pg.log').read_text(),flush=True);raise
  cmd=[BIN/'psql','-X','-q','-tA','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-h','127.0.0.1','-p','54473','-U','postgres','-d','postgres']
  def sql(stmt,check=True):
   r=subprocess.run(cmd,input=stmt,text=True,capture_output=True,timeout=20,env=pg_env)
   if check and r.returncode:raise RuntimeError(r.stderr)
   return r.stdout.strip() if check else r
  def prefix(actor):
   return f"begin; set local role authenticated; set local request.jwt.claim.sub={q(actor)}; set local request.jwt.claims={q(json.dumps({'sub':actor,'role':'authenticated'}))};"
  def actor(actor,stmt):return sql(prefix(actor)+stmt+';commit;')
  def proc(stmt,name):
   p=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**pg_env,'PGAPPNAME':name})
   p.stdin.write(stmt);p.stdin.close();p.stdin=None
   return p
  def race(a,one,b,two,code=None,lock=True):
   # First connection completes its DML but deliberately holds the transaction.
   # \\echo is a client-side barrier independent of wall-time guesswork.
   pa=proc(prefix(a)+one+";\n\\echo READY\nselect pg_sleep(1.5);commit;\n",'qa-race-A')
   prior=[]
   while True:
    line=pa.stdout.readline()
    if not line:raise RuntimeError('first connection failed '+pa.stderr.read())
    if line.strip()=='READY':break
    if line.strip():prior.append(line.strip())
   pb=proc(prefix(b)+two+';commit;','qa-race-B')
   time.sleep(.15)
   waiting=int(sql("select count(*) from pg_stat_activity where application_name='qa-race-B' and wait_event_type='Lock';"))
   if lock:assert waiting==1,('expected real blocked session',waiting)
   bout,berr=pb.communicate(timeout=12);aout,aerr=pa.communicate(timeout=12)
   assert pa.returncode==0,aerr
   if code:assert pb.returncode!=0 and code in berr,berr
   else:assert pb.returncode==0,berr
   return prior[-1] if prior else '',bout.strip()
  try:
   print(sql('select version();'),flush=True)
   sql("""create role anon; create role authenticated; create schema auth;
   create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean default false,raw_user_meta_data jsonb default '{}'::jsonb,raw_app_meta_data jsonb default '{}'::jsonb);
   create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
   grant usage on schema auth to authenticated,anon;""")
   for m in sorted((ROOT/'supabase/migrations').glob('*.sql')):sql(m.read_text())
   lead,worker,partner=uid(),uid(),uid()
   sql(f"insert into auth.users(id,email,email_confirmed_at,is_anonymous) values ({q(lead)},{q(lead+'@example.invalid')},now(),false),({q(worker)},null,null,true),({q(partner)},null,null,true); insert into public.profiles values ({q(lead)},'QA lead'),({q(worker)},'QA worker'),({q(partner)},'QA partner');")
   crew=actor(lead,"select public.v3_create_company('Synthetic native race QA')")
   obj=actor(lead,f"select public.v3_create_object({q(crew)},'QA object')")
   actor(lead,f"select public.v3_catalog_upsert({q(crew)},'Door','unit',80000,true)")
   for who in [worker,partner]:
    token=actor(lead,f"select public.v3_issue_invite({q(crew)},'QA worker')")
    assert json.loads(actor(who,f"select public.v3_claim_invite({q(token)})"))['status']=='joined'
   def report(k,n=6):return f"select public.v3_save_report({q(crew)},{q(obj)},'2026-12-31',{q(json.dumps([{'kind':'Door','unit':'unit','quantity':n,'expected_rate_kopecks':80000}]))},array[]::uuid[],'',{q(k)})"
   def payment(k,amount=4000000):return f"select public.v3_register_payment({q(crew)},{q(worker)},{amount},'2026-12-31','Transfer','',{q(k)})"
   key=uid();rid,replayed=race(worker,report(key),worker,report(key));assert rid==replayed and len(rid)==36
   assert sql(f"select count(*) from sdel_private.crew_reports where client_key={q(key)};")=='1'
   print('PASS 1 simultaneous identical reports: real lock wait, one report UUID',flush=True)
   key2=uid();rid2,_=race(worker,report(key2,1),worker,report(key2,2),'22023')
   assert sql(f"select (items->0->>'quantity') from sdel_private.crew_reports where id={q(rid2)};")=='1'
   print('PASS 2 concurrent different-payload report with same key rejected 22023',flush=True)
   pk=uid();pay,replay=race(lead,payment(pk),lead,payment(pk));assert pay==replay
   assert sql(f"select count(*) from sdel_private.v3_payments where client_key={q(pk)};")=='1'
   print('PASS 3 concurrent identical payout registrations: advisory lock and one payout UUID',flush=True)
   pk2=uid();pay2,_=race(lead,payment(pk2,2000000),lead,payment(pk2,2100000),'22023')
   assert sql(f"select amount_kopecks from sdel_private.v3_payments where id={q(pay2)};")=='2000000'
   print('PASS 4 concurrent changed payout amount same key rejected 22023',flush=True)
   confirm=lambda id:f"select public.v3_resolve_payment({q(id)},true,'')"
   race(worker,confirm(pay),worker,confirm(pay))
   assert sql(f"select count(*) from sdel_private.v3_payment_history where payment_id={q(pay)};")=='2'
   assert sql(f"select status from sdel_private.v3_payments where id={q(pay)};")=='confirmed'
   print('PASS 5 concurrent payout confirmation: one confirmed audit transition',flush=True)
   race(worker,confirm(pay2),lead,f"select public.v3_cancel_payment({q(pay2)},'QA cancel')",'40001')
   assert sql(f"select status from sdel_private.v3_payments where id={q(pay2)};")=='confirmed'
   assert sql(f"select count(*) from sdel_private.v3_payment_history where payment_id={q(pay2)};")=='2'
   print('PASS 6 confirm vs cancellation: committed confirmed payout immutable, 40001',flush=True)
   def edit(n):return f"select public.crew_update_report({q(rid)},1,{q(json.dumps([{'kind':'Door','unit':'unit','quantity':n}]))},'','2026-12-31')"
   race(worker,edit(7),worker,edit(8),'40001')
   assert sql(f"select version||':'||(items->0->>'quantity') from sdel_private.crew_reports where id={q(rid)};")=='2:7'
   print('PASS 7 concurrent same-version report edit: stale update 40001, version and qty atomic',flush=True)
   # Explicit rolled-back operations leave no report/payee/history/notifications or payment.
   key3=uid();pk3=uid()
   before=sql("select (select count(*) from sdel_private.crew_reports)||':'||(select count(*) from sdel_private.v3_report_payees)||':'||(select count(*) from sdel_private.v3_payment_history)||':'||(select count(*) from sdel_private.v3_payments)||':'||(select count(*) from sdel_private.v3_notices);")
   sql(prefix(worker)+report(key3,3)+';rollback;')
   sql(prefix(lead)+payment(pk3,12300)+';rollback;')
   after=sql("select (select count(*) from sdel_private.crew_reports)||':'||(select count(*) from sdel_private.v3_report_payees)||':'||(select count(*) from sdel_private.v3_payment_history)||':'||(select count(*) from sdel_private.v3_payments)||':'||(select count(*) from sdel_private.v3_notices);")
   assert before==after
   print('PASS 8 explicit rollback leaves financial and notice row counts unchanged',flush=True)
   expected=7*80000+80000-4000000-2000000
   fs=json.loads(actor(worker,f"select public.v3_finance_state({q(crew)})"))
   assert fs['members'][0]['balance_kopecks']==expected
   print('PASS 9 final debt/advance exact after all concurrent operations: '+str(expected)+' kopecks',flush=True)
  finally:
   subprocess.run([BIN/'pg_ctl','-D',data,'-m','immediate','-w','stop'],check=True,stdout=subprocess.DEVNULL)
if __name__=='__main__':run()
