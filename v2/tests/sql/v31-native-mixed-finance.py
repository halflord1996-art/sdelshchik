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
   # Two independent masters concurrently save distinct physical reports.
   pkA,pkB=uid(),uid()
   first,second=race(worker,report(pkA,10),partner,report(pkB,3),lock=False)
   assert first!=second and len(first)==len(second)==36
   assert sql(f"select count(*) from sdel_private.crew_reports where client_key in ({q(pkA)},{q(pkB)});")=='2'
   print('PASS 1 two masters concurrently record work: two physical reports, no lost updates',flush=True)
   def snap(who=worker):return json.loads(actor(who,f"select public.v3_dashboard_state({q(crew)})"))
   def member(s,who=worker):return next(x for x in s['finance']['members'] if x['user_id']==who)
   def vals(s,who=worker):
    m=member(s,who);return [m['accrued_kopecks'],m['paid_kopecks'],m['balance_kopecks']]
   assert vals(snap())==[800000,0,800000]
   pay=actor(lead,payment(uid(),800000))
   assert vals(snap())==[800000,0,800000]
   def edit(rid,n,version=1):return f"select public.crew_update_report({q(rid)},{version},{q(json.dumps([{'kind':'Door','unit':'unit','quantity':n}]))},'','2026-12-31')"
   confirm=lambda id:f"select public.v3_resolve_payment({q(id)},true,'')"
   # Same master two connections: hold edit transaction open while
   # confirmation independently commits. Separate statement snapshots.
   a=proc(prefix(worker)+edit(first,8)+";\n\\echo READY\nselect pg_sleep(3);commit;\n",'qa-edit-hold')
   while True:
    line=a.stdout.readline()
    if not line:raise RuntimeError(a.stderr.read())
    if line.strip()=='READY':break
   before=snap(lead);assert vals(before)==[800000,0,800000]
   assert before['state']['reports'][next(i for i,r in enumerate(before['state']['reports']) if r['id']==first)]['version']==1
   b=proc(prefix(worker)+confirm(pay)+';commit;','qa-confirm-other-tab')
   out,err=b.communicate(timeout=2);assert b.returncode==0,err
   interim=snap(lead);assert vals(interim)==[800000,800000,0]
   assert next(r for r in interim['state']['reports'] if r['id']==first)['version']==1
   out,err=a.communicate(timeout=5);assert a.returncode==0,err
   for who in [lead,worker]:
    final=snap(who);assert vals(final)==[640000,800000,-160000]
    r=next(r for r in final['state']['reports'] if r['id']==first)
    assert r['version']==2 and r['items'][0]['quantity']==8
    assert [x['amount_kopecks'] for x in final['finance']['accrual_history'] if x['report_id']==first]==[800000,640000]
    assert next(x for x in final['finance']['payments'] if x['id']==pay)['history'][-1]['status']=='confirmed'
   print('PASS 2 concurrent edit/confirm, actual committed snapshots: 8000/0/8000 -> 8000/8000/0 -> 6400/8000/-1600; both role views and both histories',flush=True)
   # Leader's stale correction request waits for worker's newer version then rejects.
   quoted=q(json.dumps([{'kind':'Door','unit':'unit','quantity':2}]))
   race(partner,edit(second,4),lead,f"select public.crew_propose_report({q(second)},1,{quoted},'Concurrent proposal',{q(uid())})",'40001')
   assert sql(f"select version||':'||(items->0->>'quantity') from sdel_private.crew_reports where id={q(second)};")=='2:4'
   assert sql(f"select count(*) from sdel_private.crew_proposals where report_id={q(second)};")=='0'
   print('PASS 3 leader stale proposal concurrent with master correction: actual lock, 40001, no proposal/history side effect',flush=True)
  finally:
   subprocess.run([BIN/'pg_ctl','-D',data,'-m','immediate','-w','stop'],check=True,stdout=subprocess.DEVNULL)
if __name__=='__main__':run()
