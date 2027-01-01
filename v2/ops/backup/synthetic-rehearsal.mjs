// Sdelshchik backup integration rehearsal: entirely synthetic, local PGlite.
// Run from a checkout with node_modules installed; SDEL_OPENPGP_MODULE points
// to the separately verified OpenPGP.js package (never a secret/key file).
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {APP_TABLES,ALL_TABLES,USERS,IDENTITIES,BUCKETS,MIGRATION_SHA,metadataSQL,snapshotSQL,validateEnvelope,validateDocument,retentionPlan,verifyPrivateFolder,verifyDriveFile,reconcileReceipt} from './snapshot-core.mjs';
const cwd=process.env.SDEL_SOURCE_CHECKOUT;
const pgpPath=process.env.SDEL_OPENPGP_MODULE;
if(!cwd||!pgpPath)throw Error('SDEL_SOURCE_CHECKOUT and SDEL_OPENPGP_MODULE required');
const {PGlite}=await import(pathToFileURL(resolve(cwd,'v2/node_modules/@electric-sql/pglite/dist/index.js')));
const {pgcrypto}=await import(pathToFileURL(resolve(cwd,'v2/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js')));
const pgp=await import(pathToFileURL(resolve(pgpPath)));
const git=(args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
const migrations=git(['ls-tree','-r','--name-only',MIGRATION_SHA,'v2/supabase/migrations','v2/supabase/feedback']).trim().split('\n').filter(x=>x.endsWith('.sql'));
const paths=migrations.filter(x=>x.includes('/migrations/')).sort().concat(migrations.filter(x=>x.includes('/feedback/')).sort());
const sourceId='synthetic-backup-fixture';
const one=async(db,q,ps=[])=> (await db.query(q,ps)).rows[0];
const as=async(db,id)=>{await db.exec('RESET ROLE');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);if(id)await db.exec('SET ROLE authenticated');};
const rpc=async(db,n,...a)=>(await one(db,'SELECT public.'+n+'('+a.map((_,i)=>'$'+(i+1)).join(',')+') AS value',a)).value;
const clock=()=>performance.now(), timing={};
const mark=(name,start)=>timing[name]=Math.round(clock()-start);
let src,dst,folder,stage='bootstrap';
async function bootstrap(){
 const db=new PGlite({extensions:{pgcrypto}});
 await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions; CREATE SCHEMA auth;"+
 "CREATE TABLE auth.users(instance_id uuid,id uuid PRIMARY KEY,aud text,role text,email text,encrypted_password text,email_confirmed_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb,is_super_admin boolean,created_at timestamptz,updated_at timestamptz,is_sso_user boolean NOT NULL DEFAULT false,deleted_at timestamptz,is_anonymous boolean NOT NULL DEFAULT false,banned_until timestamptz,phone text,confirmation_token text default '',recovery_token text default '',email_change_token_new text default '',email_change_token_current text default '',phone_change_token text default '',reauthentication_token text default '');"+
 "CREATE TABLE auth.identities(provider_id text,user_id uuid REFERENCES auth.users(id),identity_data jsonb,provider text,created_at timestamptz,updated_at timestamptz,id uuid PRIMARY KEY);"+
 "CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY); CREATE TABLE auth.sessions(id uuid PRIMARY KEY); CREATE TABLE auth.refresh_tokens(id bigint PRIMARY KEY); CREATE TABLE auth.one_time_tokens(id uuid PRIMARY KEY);"+
 "CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; GRANT USAGE ON SCHEMA auth TO authenticated,anon;"+
 "CREATE SCHEMA storage; GRANT USAGE ON SCHEMA storage TO authenticated,anon; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);"+
 "CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets,name text,owner_id text,metadata jsonb,created_at timestamptz NOT NULL DEFAULT now(),unique(bucket_id,name)); GRANT select,insert,update,delete ON storage.objects TO authenticated,anon; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; SET TIME ZONE 'UTC';");
 for(const f of paths)await db.exec(git(['show',MIGRATION_SHA+':'+f]));return db;
}
async function makeAccount(db,id,{password,email,confirmed=true}={}){
 const anon=!email;
 await db.query("INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,is_super_admin,is_anonymous,created_at,updated_at) VALUES($1::uuid,'authenticated','authenticated',$2::text,CASE WHEN $3::text IS NULL THEN NULL ELSE extensions.crypt($3::text,extensions.gen_salt('bf',5)) END,CASE WHEN $4::boolean THEN now() ELSE NULL END,CASE WHEN $5::boolean THEN '{}'::jsonb ELSE '{\"provider\":\"email\",\"providers\":[\"email\"]}'::jsonb END,'{}'::jsonb,false,$5::boolean,now(),now())",[id,email??null,password??null,!anon&&confirmed,anon]);
 if(!anon)await db.query("INSERT INTO auth.identities VALUES($1::uuid::text,$1::uuid,jsonb_build_object('sub',$1::uuid::text,'email',$2::text,'email_verified',$3::boolean,'phone_verified',false),'email',now(),now(),gen_random_uuid())",[id,email,confirmed]);
}
// Restore only to freshly constructed in-process database, no remote URL.
// Uses pristine schema migrations; a different schema digest blocks import.
// Original JSON text goes into SQL unchanged (no JS numeric reserialization).
async function restoreFresh(db,plaintext,schemaSha){
 assert.equal((await one(db,metadataSQL())).schema_sha256,schemaSha,'schema/RLS manifest mismatch');
 const doc=JSON.parse(plaintext);validateDocument(doc,{source:sourceId,schemaSha256:schemaSha});
 await db.exec('CREATE TEMP TABLE backup_doc(doc jsonb NOT NULL)');
 await db.query('INSERT INTO backup_doc VALUES($1::jsonb)',[plaintext]);
 const manifestOK=await one(db,"SELECT encode(sha256(convert_to((doc->'schema_manifest')::text,'UTF8')),'hex')=doc->>'schema_sha256' AS ok FROM backup_doc");assert.equal(manifestOK.ok,true);
 // Topological ordering of all existing application foreign keys, excluding
 // self-references (single INSERT statement checks them together). No FK bypass.
 const edges=(await db.query("SELECT a.nspname||'.'||x.relname child,b.nspname||'.'||y.relname parent FROM pg_constraint c JOIN pg_class x ON x.oid=c.conrelid JOIN pg_class y ON y.oid=c.confrelid JOIN pg_namespace a ON a.oid=x.relnamespace JOIN pg_namespace b ON b.oid=y.relnamespace WHERE c.contype='f' AND x.oid<>y.oid")).rows;
 const deps=new Map(APP_TABLES.map(t=>[t,new Set(edges.filter(e=>e.child===t&&APP_TABLES.includes(e.parent)).map(e=>e.parent))]));
 const order=[],todo=new Set(APP_TABLES);
 while(todo.size){const ready=[...todo].filter(t=>[...deps.get(t)].every(d=>!todo.has(d)));if(!ready.length)throw Error('unsupported cross-table FK cycle');for(const t of ready){order.push(t);todo.delete(t);}}
 await db.exec('BEGIN');
 try {
  for(const tbl of ['auth.users','auth.identities',...APP_TABLES]){assert.equal(Number((await one(db,'SELECT count(*) AS n FROM '+tbl)).n),0,'not a fresh database');}
  for(const tbl of APP_TABLES)await db.exec('ALTER TABLE '+tbl+' DISABLE TRIGGER USER');
  for(const [tbl,cols] of [['auth.users',USERS],['auth.identities',IDENTITIES]])await db.query('INSERT INTO '+tbl+'('+cols+') SELECT '+cols.split(',').map(x=>'r.'+x).join(',')+" FROM backup_doc b CROSS JOIN LATERAL jsonb_populate_recordset(NULL::"+tbl+",b.doc->'tables'->$1->'rows') r",[tbl]);
  for(const tbl of order)await db.query("INSERT INTO "+tbl+" OVERRIDING SYSTEM VALUE SELECT r.* FROM backup_doc b CROSS JOIN LATERAL jsonb_populate_recordset(NULL::"+tbl+",b.doc->'tables'->$1->'rows') r",[tbl]);
  for(const tbl of APP_TABLES)await db.exec('ALTER TABLE '+tbl+' ENABLE TRIGGER USER');
  let checks=0,nonempty=0;
  for(const tbl of ALL_TABLES){
   const cols=tbl==='auth.users'?USERS:tbl==='auth.identities'?IDENTITIES:tbl==='storage.buckets'?BUCKETS:'*';
   const rs=await one(db,"SELECT count(*)=(SELECT (doc->'inventory'->>$1)::bigint FROM backup_doc) AS count_ok,encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text,'UTF8')),'hex')=(SELECT doc->'tables'->$1->>'sha256' FROM backup_doc) AS hash_ok FROM (SELECT "+cols+" FROM "+tbl+") t",[tbl]);
   assert.equal(rs.count_ok,true,'count mismatch '+tbl);assert.equal(rs.hash_ok,true,'hash mismatch '+tbl);checks++;if(doc.inventory[tbl]>0)nonempty++;
  }
  for(const tbl of ['sdel_private.v3_accrual_history','sdel_private.v3_payment_history'])await db.exec("SELECT setval(pg_get_serial_sequence('"+tbl+"','id'),greatest(coalesce((SELECT max(id) FROM "+tbl+"),0),1),EXISTS(SELECT 1 FROM "+tbl+"))");
  const fk=await one(db,"SELECT count(*)::int AS n,bool_and(convalidated) AS ok FROM pg_constraint c JOIN pg_class x ON x.oid=c.conrelid JOIN pg_namespace n ON n.oid=x.relnamespace WHERE c.contype='f' AND n.nspname IN ('auth','public','sdel_private','sdel_feedback_private')");
  assert.equal(fk.ok,true);await db.exec('COMMIT');
  const n=await one(db,"SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r' AND n.nspname IN ('public','sdel_private','sdel_feedback_private') AND c.relrowsecurity");assert.equal(n.n,40);
  assert.equal((await one(db,metadataSQL())).schema_sha256,schemaSha,'restore changed schema fingerprint');
  return {checks,nonempty,rls:n.n,fk:fk.n};
 }catch(e){await db.exec('ROLLBACK');throw e;}
}
try {
 let t=clock();src=await bootstrap();mark('source_bootstrap_ms',t);
 stage='seed email, anonymous master and finance fixture';
 const [lead,a,b,out,unconfirmed,newMaster]=Array.from({length:6},randomUUID);const password=randomBytes(24).toString('base64url');
 await makeAccount(src,lead,{email:'leader@example.invalid',password});
 await makeAccount(src,unconfirmed,{email:'pending@example.invalid',password,confirmed:false});
 for(const id of [a,b,out,newMaster])await makeAccount(src,id);
 await src.query("INSERT INTO public.profiles VALUES($1,'QA leader')",[lead]);
 await as(src,lead);const crew=await rpc(src,'v3_create_company','QA automatic backup'),object=await rpc(src,'v3_create_object',crew,'QA object');
 await rpc(src,'v3_catalog_upsert',crew,'Дверь','шт',80000,true);await rpc(src,'crew_set_plan',object,'Дверь',15,'шт');
 for(const m of [a,b]){await as(src,lead);const token=await rpc(src,'v3_issue_invite',crew,'QA master');await as(src,m);assert.equal((await rpc(src,'v3_claim_invite',token)).status,'joined');}
 await as(src,a);const recovery=await rpc(src,'v3_issue_recovery',crew);
 const reportKey=randomUUID(),items=JSON.stringify([{kind:'Дверь',unit:'шт',quantity:6,expected_rate_kopecks:80000}]);
 const report=await rpc(src,'v3_save_report',crew,object,'2026-12-31',items,[b],'restore-check',reportKey);
 await as(src,b);await rpc(src,'crew_review_report',report,1);
 await as(src,lead);const payment=await rpc(src,'v3_register_payment',crew,a,100000,'2026-12-31','Перевод','restore-check',randomUUID());
 await as(src,a);await rpc(src,'v3_resolve_payment',payment,true,'');
 const balance=Number((await rpc(src,'v3_finance_state',crew)).members.find(x=>x.user_id===a).balance_kopecks);assert.equal(balance,140000);
 await as(src,null);await src.exec("INSERT INTO auth.sessions VALUES(gen_random_uuid()); INSERT INTO auth.refresh_tokens VALUES(1); INSERT INTO auth.one_time_tokens VALUES(gen_random_uuid()); UPDATE auth.users SET recovery_token='fixture-token-not-in-backup'");
 stage='generate owner fixture key (memory only)';
 t=clock();const pass=randomBytes(32).toString('base64url');
 const pair=await pgp.generateKey({type:'rsa',rsaBits:3072,userIDs:[{name:'Synthetic owner'}],passphrase:pass,format:'binary',config:{v6Keys:false}});
 const pub=await pgp.readKey({binaryKey:pair.publicKey});assert.equal(pub.isPrivate(),false);mark('key_generation_ms',t);
 stage='automated snapshot from one encrypted source query';
 const schemaSha=(await one(src,metadataSQL())).schema_sha256;
 const sql=snapshotSQL({source:sourceId,publicKeyBase64:Buffer.from(pair.publicKey).toString('base64'),expectedSchemaSha256:schemaSha});
 t=clock();const row=await one(src,sql);const archive=validateEnvelope(row,{expectedSchemaSha256:schemaSha});mark('snapshot_encrypt_validate_ms',t);
 assert.equal(archive.cipher.includes(Buffer.from('leader@example.invalid')),false);
 // Separate local fixture storage simulates external ciphertext handoff only.
 // Backend Drive upload and schedule are not asserted by this test.
 t=clock();folder=mkdtempSync('/tmp/sdel-auto-backup-fixture-');mkdirSync(resolve(folder,'archive'),{mode:0o700});writeFileSync(resolve(folder,'archive',archive.filename),archive.cipher,{mode:0o600,flag:'wx'});
 const bytes=readFileSync(resolve(folder,'archive',archive.filename));assert.deepEqual(bytes,archive.cipher);mark('local_ciphertext_store_verify_ms',t);
 if(process.env.SDEL_QA_CIPHERTEXT_OUT)writeFileSync(process.env.SDEL_QA_CIPHERTEXT_OUT,bytes,{mode:0o600,flag:'wx'});
 const wrong=Buffer.from(bytes);wrong[wrong.length-10]^=1;
 const pk=await pgp.readPrivateKey({binaryKey:pair.privateKey});assert.equal(pk.isDecrypted(),false);
 const decryptedKey=await pgp.decryptKey({privateKey:pk,passphrase:pass});
 await assert.rejects(async()=>pgp.decrypt({message:await pgp.readMessage({binaryMessage:wrong}),decryptionKeys:decryptedKey}));
 const bad=await one(src,snapshotSQL({source:sourceId,publicKeyBase64:Buffer.from(pair.publicKey).toString('base64'),expectedSchemaSha256:'0'.repeat(64)}));assert.notEqual(bad.ok,true);assert.equal(bad.ciphertext,null);
 await src.exec("INSERT INTO auth.mfa_factors VALUES(gen_random_uuid())");const mfa=await one(src,sql);assert.notEqual(mfa.ok,true);assert.equal(mfa.ciphertext,null);await src.exec("DELETE FROM auth.mfa_factors");
 await src.exec("INSERT INTO storage.objects(bucket_id,name) SELECT id,'fixture.png' FROM storage.buckets LIMIT 1");const blob=await one(src,sql);assert.notEqual(blob.ok,true);assert.equal(blob.ciphertext,null);await src.exec("DELETE FROM storage.objects");
 await src.exec("CREATE TABLE public.unknown_fixture(id int)");const drift=await one(src,sql);assert.notEqual(drift.ok,true);assert.equal(drift.ciphertext,null);await src.exec("DROP TABLE public.unknown_fixture");
 const oversize=await one(src,snapshotSQL({source:sourceId,publicKeyBase64:Buffer.from(pair.publicKey).toString('base64'),expectedSchemaSha256:schemaSha,maxCipherBytes:100}));assert.notEqual(oversize.ok,true);assert.equal(oversize.ciphertext,null);
 stage='isolated restore from saved ciphertext';
 t=clock();const plaintext=(await pgp.decrypt({message:await pgp.readMessage({binaryMessage:bytes}),decryptionKeys:decryptedKey,format:'utf8'})).data;
 assert(!plaintext.includes('fixture-token-not-in-backup'),'session token leaked');const summary=validateDocument(JSON.parse(plaintext),{source:sourceId,schemaSha256:schemaSha});assert.equal(summary.accounts,6);assert.equal(summary.identities,2);mark('decrypt_validate_ms',t);
 const restoreStart=clock();t=clock();dst=await bootstrap();mark('destination_bootstrap_ms',t);
 t=clock();const verified=await restoreFresh(dst,plaintext,schemaSha);mark('restore_and_verify_ms',t);
 stage='restored login hash, RLS, financial/recovery checks';
 const creds=await one(dst,"SELECT encrypted_password=extensions.crypt($1,encrypted_password) correct, encrypted_password=extensions.crypt($2,encrypted_password) wrong FROM auth.users WHERE id=$3",[password,'wrong-password',lead]);assert.equal(creds.correct,true);assert.equal(creds.wrong,false);
 assert.equal(Number((await one(dst,"SELECT (SELECT count(*) FROM auth.sessions)+(SELECT count(*) FROM auth.refresh_tokens)+(SELECT count(*) FROM auth.one_time_tokens) AS total")).total),0);
 await as(dst,a);const restoredFinance=await rpc(dst,'v3_finance_state',crew);assert.equal(Number(restoredFinance.members.find(x=>x.user_id===a).balance_kopecks),140000);
 assert.equal(await rpc(dst,'v3_save_report',crew,object,'2026-12-31',items,[b],'restore-check',reportKey),report);
 await as(dst,out);await assert.rejects(rpc(dst,'v3_finance_state',crew),{code:'42501'});
 await as(dst,newMaster);assert.equal((await rpc(dst,'v3_recover',recovery)).status,'recovered');
 const recoveredFinance=await rpc(dst,'v3_finance_state',crew);assert.equal(Number(recoveredFinance.members.find(x=>x.user_id===newMaster).balance_kopecks),140000);
 await as(dst,a);await assert.rejects(rpc(dst,'v3_finance_state',crew),{code:'42501'});
 await as(dst,null);mark('isolated_recovery_total_ms',restoreStart);
 stage='Drive ACL, receipt and failed-upload/retention behavior';
 const ownerEmail='qa@example.invalid',folderId='fake_owner_folder',permission=[{type:'user',role:'owner',emailAddress:ownerEmail}];
 const acl={shared:false,source_visibility_status:'permission_metadata_available',permissions:permission,drive_id:null};
 assert.equal(verifyPrivateFolder({...acl,id:folderId,mime_type:'application/vnd.google-apps.folder'},{folderId,ownerEmail}),true);
 assert.throws(()=>verifyPrivateFolder({...acl,shared:true,id:folderId,mime_type:'application/vnd.google-apps.folder'},{folderId,ownerEmail}));
 const stored={...acl,id:'fake_file',mime_type:'application/pgp-encrypted',parent_ids:[folderId],title:archive.filename,sha256_checksum:archive.sha256,size:archive.cipher.length};
 const receipt=verifyDriveFile(stored,archive,{folderId,ownerEmail});assert.equal(receipt.verified,true);
 assert.throws(()=>verifyDriveFile({...stored,sha256_checksum:'0'.repeat(64)},archive,{folderId,ownerEmail}));
 assert.equal(reconcileReceipt(receipt,{...stored,permissions:[...permission,{type:'anyone',role:'reader'}]},{folderId,ownerEmail}),null);
 assert.deepEqual(reconcileReceipt(receipt,stored,{folderId,ownerEmail}),receipt);
 const now=Date.parse('2027-01-01T12:00:00Z');
 const files=[0,1,8,9].map((days,i)=>{const utc=new Date(now-days*86400000).toISOString();return {id:'backup'+i,name:'sdel-backup-'+utc.replaceAll(':','-')+'-123456abcdef.pgp',snapshot_utc:utc,verified:true};});
 assert.deepEqual(retentionPlan(files,{now,verifiedNewUpload:false}),[]);assert.deepEqual(retentionPlan(files,{now,verifiedNewUpload:true}),['backup2','backup3']);
 assert.deepEqual(retentionPlan([files[2],files[3]],{now,verifiedNewUpload:true}),[]);
 console.log(JSON.stringify({pass:true,timings:timing,archive_bytes:archive.cipher.length,schema_manifest:true,read_only_source:true,exact_migrations:paths.length,...summary,...verified,leader_bcrypt_works:true,anonymous_recovery_transfers_finance:true,balance_kopecks:140000,duplicate_report_same_id:true,foreign_company_denied:true,old_recovered_master_denied:true,session_tokens_excluded:true,wrong_key_or_tamper_rejected:true,schema_drift_denied:true,mfa_denied:true,blob_denied:true,oversize_denied:true,retention_test:true,real_users:false,scheduled_remote_run:false,external_storage:false}));
}catch(e){console.log(JSON.stringify({pass:false,stage,error:[e?.code,e?.message,e?.constraint].filter(Boolean).join(' ')}));process.exitCode=1;}
finally{if(src)await src.close();if(dst)await dst.close();if(folder)rmSync(folder,{recursive:true,force:true});}
