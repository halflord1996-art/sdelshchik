// Sdelshchik 3.1 backup candidate; read-only source SQL, ciphertext only.
// No credentials or private keys. Do not run on production until key custody and
// owner-private destination have independently been verified.
import { createHash } from 'node:crypto';
export const APP_SCHEMAS=['public','sdel_private','sdel_feedback_private'];
export const APP_TABLES=[
'public.crews','public.profiles','public.crew_members','public.work_objects',
'public.work_entries','public.work_history','public.personal_finance',
'sdel_feedback_private.admins','sdel_feedback_private.bot_readers','sdel_feedback_private.feedback','sdel_feedback_private.status_history',
'sdel_private.crew_comments','sdel_private.crew_invites','sdel_private.crew_notifications','sdel_private.crew_plans','sdel_private.crew_proposals','sdel_private.crew_report_history','sdel_private.crew_report_people','sdel_private.crew_reports',
'sdel_private.device_invite_attempts','sdel_private.device_invites','sdel_private.v3_accrual_history','sdel_private.v3_catalog','sdel_private.v3_companies','sdel_private.v3_company_audit','sdel_private.v3_company_reports','sdel_private.v3_member_blocks','sdel_private.v3_notices','sdel_private.v3_object_create_requests','sdel_private.v3_payment_history','sdel_private.v3_payments','sdel_private.v3_personal_invites','sdel_private.v3_plan_observations','sdel_private.v3_rate_proposals','sdel_private.v3_recovery_keys','sdel_private.v3_recovery_transfers','sdel_private.v3_report_payees','sdel_private.v3_report_rates','sdel_private.v3_secret_attempts','sdel_private.v3_unknown_work_notified'].sort();
export const USERS='instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,is_super_admin,created_at,updated_at,is_sso_user,deleted_at,is_anonymous,banned_until';
export const IDENTITIES='provider_id,user_id,identity_data,provider,created_at,updated_at,id';
export const BUCKETS='id,name,public,file_size_limit,allowed_mime_types';
export const ALL_TABLES=[...APP_TABLES,'auth.users','auth.identities','storage.buckets'].sort();
export const SCOPE='sdel-atomic-app-auth-v2';
export const MIGRATION_SHA='6eb43e6f540f7febfd5139cbf06252bfd62cb4d6';
export const INTERVAL_HOURS=4, RETENTION_DAYS=7, MAX_CIPHER_BYTES=768*1024;
const valid=(x,re)=>typeof x==='string'&&re.test(x);
const quote=(s)=>"'"+s.replaceAll("'","''")+"'";
const list=APP_SCHEMAS.map(quote).join(',');
const sha=(x)=>createHash('sha256').update(x).digest('hex');
export function metadataCTE(){
 const rel="n.nspname in ("+list+")";
 return "meta AS (SELECT jsonb_build_object("+
 "'columns',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.n,q.t,q.pos),'[]') FROM (SELECT n.nspname n,c.relname t,a.attnum pos,a.attname name,pg_catalog.format_type(a.atttypid,a.atttypmod) type,a.attnotnull nn,a.attgenerated gen,a.attidentity ident,pg_get_expr(d.adbin,d.adrelid) def FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE a.attnum>0 AND NOT a.attisdropped AND c.relkind IN ('r','p','v','m') AND "+rel+")q),"+
 "'managed_columns',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.n,q.t,q.pos),'[]') FROM (SELECT n.nspname n,c.relname t,a.attnum pos,a.attname name,pg_catalog.format_type(a.atttypid,a.atttypmod) type,a.attnotnull nn,a.attgenerated gen,a.attidentity ident,pg_get_expr(d.adbin,d.adrelid) def FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE a.attnum>0 AND NOT a.attisdropped AND ((n.nspname='auth' AND c.relname IN ('users','identities')) OR (n.nspname='storage' AND c.relname='buckets')))q),"+
 "'relations',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.n,q.t),'[]') FROM (SELECT n.nspname n,c.relname t,c.relkind kind,c.relrowsecurity rls,c.relforcerowsecurity force,pg_get_userbyid(c.relowner) owner,c.relacl acl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE "+rel+" AND c.relkind IN ('r','p','v','m','S'))q),"+
 "'constraints',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.n,q.t,q.name),'[]') FROM (SELECT n.nspname n,c.relname t,k.conname name,pg_get_constraintdef(k.oid) def,k.convalidated valid FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE "+rel+")q),"+
 "'indexes',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.schemaname,q.tablename,q.indexname),'[]') FROM (SELECT * FROM pg_indexes WHERE schemaname IN ("+list+"))q),"+
 "'policies',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.schemaname,q.tablename,q.policyname),'[]') FROM (SELECT * FROM pg_policies WHERE schemaname IN ("+list+",'storage','auth'))q),"+
 "'views',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.n,q.t),'[]') FROM (SELECT n.nspname n,c.relname t,pg_get_viewdef(c.oid) def FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE "+rel+" AND c.relkind IN ('v','m'))q),"+
 "'functions',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.n,q.name,q.args),'[]') FROM (SELECT n.nspname n,p.proname name,pg_get_function_identity_arguments(p.oid) args,pg_get_functiondef(p.oid) def,pg_get_userbyid(p.proowner) owner,p.proacl acl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE "+rel+" AND p.prokind IN ('f','p'))q),"+
 "'triggers',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.n,q.t,q.name),'[]') FROM (SELECT n.nspname n,c.relname t,k.tgname name,k.tgenabled enabled,pg_get_triggerdef(k.oid) def FROM pg_trigger k JOIN pg_class c ON c.oid=k.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ("+rel+" OR n.nspname IN ('auth','storage')) AND NOT k.tgisinternal)q),"+
 "'enums',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.n,q.name,q.pos),'[]') FROM (SELECT n.nspname n,t.typname name,e.enumsortorder pos,e.enumlabel label FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE "+rel+")q),"+
 "'sequence_defs',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.schemaname,q.sequencename),'[]') FROM (SELECT schemaname,sequencename,data_type,start_value,min_value,max_value,increment_by,cycle,cache_size FROM pg_sequences WHERE schemaname IN ("+list+"))q),"+
 "'schemas',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name),'[]') FROM (SELECT nspname name,pg_get_userbyid(nspowner) owner,nspacl acl FROM pg_namespace WHERE nspname IN ("+list+"))q)"+
 ") AS doc), meta_hash AS (SELECT doc,encode(sha256(convert_to(doc::text,'UTF8')),'hex') AS hash FROM meta)";
}
export function metadataSQL(){return "WITH "+metadataCTE()+" SELECT hash AS schema_sha256 FROM meta_hash;";}
function aggregate(name,select){return "SELECT "+quote(name)+" AS tbl,coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS data FROM ("+select+") t";}
export function snapshotSQL({source,publicKeyBase64,expectedSchemaSha256,maxCipherBytes=MAX_CIPHER_BYTES}){
 if(!valid(source,/^[a-z][a-z0-9-]{5,80}$/)||!valid(publicKeyBase64,/^[A-Za-z0-9+/]+={0,2}$/)||publicKeyBase64.length<256||publicKeyBase64.length>16384||!valid(expectedSchemaSha256,/^[a-f0-9]{64}$/)||!Number.isInteger(maxCipherBytes)||maxCipherBytes<100||maxCipherBytes>MAX_CIPHER_BYTES)throw Error('invalid or unverified backup configuration');
 const rows=APP_TABLES.map(t=>aggregate(t,'SELECT * FROM '+t)).concat([aggregate('auth.users','SELECT '+USERS+' FROM auth.users'),aggregate('auth.identities','SELECT '+IDENTITIES+' FROM auth.identities'),aggregate('storage.buckets','SELECT '+BUCKETS+' FROM storage.buckets')]).join(' UNION ALL ');
 const badUsers="coalesce(u.is_sso_user,false) OR u.is_super_admin IS TRUE OR u.role IS DISTINCT FROM 'authenticated' OR u.aud IS DISTINCT FROM 'authenticated' OR coalesce(u.phone,'')<>'' OR (u.instance_id IS NOT NULL AND u.instance_id <> '00000000-0000-0000-0000-000000000000') OR u.is_anonymous IS NULL OR (u.is_anonymous AND (coalesce(u.email,'')<>'' OR coalesce(u.encrypted_password,'')<>'')) OR (NOT u.is_anonymous AND (coalesce(u.email,'')='' OR coalesce(u.encrypted_password,'') !~ '^\\$2[aby]\\$')) OR (SELECT count(*) FROM auth.identities i WHERE i.user_id=u.id) <> CASE WHEN u.is_anonymous THEN 0 ELSE 1 END";
 return "WITH "+metadataCTE()+", gate AS (SELECT "+
 "mh.hash="+quote(expectedSchemaSha256)+" AS schema_ok, "+
 "(SELECT coalesce(array_agg(n.nspname||'.'||c.relname ORDER BY n.nspname||'.'||c.relname COLLATE \"C\"),ARRAY[]::text[]) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ("+list+") AND c.relkind IN ('r','p'))=ARRAY["+APP_TABLES.map(quote).join(',')+"]::text[] AS tables_ok, "+
 "(SELECT count(*)=40 AND bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ("+list+") AND c.relkind='r') AS rls_ok, "+
 "NOT EXISTS(SELECT 1 FROM auth.users u WHERE "+badUsers+") AND NOT EXISTS(SELECT 1 FROM auth.identities i WHERE i.provider<>'email' OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=i.user_id)) AND NOT EXISTS(SELECT 1 FROM auth.mfa_factors) AS auth_ok, "+
 "NOT EXISTS(SELECT 1 FROM storage.objects) AS storage_ok, "+
 "(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) AS privileged_ok, current_setting('TimeZone') IN ('UTC','Etc/UTC') AS timezone_ok, mh.hash AS schema_sha256 FROM meta_hash mh),"+
 " scope AS (SELECT *,coalesce(schema_ok AND tables_ok AND rls_ok AND auth_ok AND storage_ok AND privileged_ok AND timezone_ok,false) AS safe FROM gate),"+
 " rows AS ("+rows+"),"+
 " payload AS (SELECT jsonb_build_object('source',"+quote(source)+",'scope',"+quote(SCOPE)+",'schema_sha256',mh.hash,'schema_manifest',mh.doc,'migration_sha',"+quote(MIGRATION_SHA)+",'snapshot_utc',statement_timestamp(),'tables',(SELECT jsonb_object_agg(tbl,jsonb_build_object('rows',data,'sha256',encode(sha256(convert_to(data::text,'UTF8')),'hex'))) FROM rows),'inventory',(SELECT jsonb_object_agg(tbl,jsonb_array_length(data)) FROM rows)) AS doc FROM meta_hash mh),"+
 " encrypted AS (SELECT CASE WHEN scope.safe THEN extensions.pgp_pub_encrypt(payload.doc::text,decode("+quote(publicKeyBase64)+",'base64'),'cipher-algo=aes256,compress-algo=1') END AS cipher FROM payload CROSS JOIN scope)"+
 " SELECT scope.safe AND octet_length(encrypted.cipher) BETWEEN 1 AND "+maxCipherBytes+" AS ok, scope.schema_ok,scope.tables_ok,scope.rls_ok,scope.auth_ok,scope.storage_ok,scope.privileged_ok,scope.timezone_ok,scope.schema_sha256,statement_timestamp() AS snapshot_utc,octet_length(cipher) AS cipher_bytes,CASE WHEN scope.safe AND octet_length(cipher) BETWEEN 1 AND "+maxCipherBytes+" THEN replace(encode(cipher,'base64'),chr(10),'') END AS ciphertext FROM scope CROSS JOIN encrypted;";
}
// Metadata and boolean preflight only: no credential fields/records are returned.
// Reuses exactly the gate prefix of the snapshot statement.
export function preflightSQL({source,expectedSchemaSha256}){
 const q=snapshotSQL({source,expectedSchemaSha256,publicKeyBase64:'A'.repeat(256)});
 const p=q.indexOf(' rows AS (');if(p<0)throw Error('snapshot gate marker missing');
 return q.slice(0,p).replace(/,\s*$/,'')+' SELECT * FROM scope;';
}
// The caller must deliver only encrypted binary bytes to an owner-private
// folder. No plaintext, key, user identifiers or output payload in logs.
export function validateEnvelope(row,{expectedSchemaSha256,maxCipherBytes=MAX_CIPHER_BYTES}={}){
 if(!row||row.ok!==true||['schema_ok','tables_ok','rls_ok','auth_ok','storage_ok','privileged_ok','timezone_ok'].some(k=>row[k]!==true)||row.schema_sha256!==expectedSchemaSha256||!valid(row.ciphertext,/^[A-Za-z0-9+/]+={0,2}$/))throw Error('backup source refused or malformed; preserve older copies');
 const b=Buffer.from(row.ciphertext,'base64');
 if(!b.length||b.length!==Number(row.cipher_bytes)||b.length>maxCipherBytes||b.toString('base64')!==row.ciphertext)throw Error('backup envelope invalid');
 const t=new Date(row.snapshot_utc);if(!Number.isFinite(t.getTime()))throw Error('invalid timestamp');
 const digest=sha(b);const utc=t.toISOString();
 return {cipher:b,sha256:digest,snapshot_utc:utc,filename:'sdel-backup-'+utc.replaceAll(':','-')+'-'+digest.slice(0,12)+'.pgp'};
}
export function retentionPlan(files,{now=Date.now(),verifiedNewUpload=false}={}){
 if(!verifiedNewUpload)return [];
 // Only files created by this exact backup job and not manually protected.
 // Keep newest two even when all are old. Never delete on failed upload.
 const validFiles=files.filter(f=>f.verified===true&&!f.pinned&&valid(f.name,/^sdel-backup-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[a-f0-9]{12}\.pgp$/)&&valid(f.id,/^[A-Za-z0-9_-]+$/)&&Number.isFinite(new Date(f.snapshot_utc).getTime())).sort((a,b)=>new Date(b.snapshot_utc)-new Date(a.snapshot_utc));
 return validFiles.slice(2).filter(f=>now-new Date(f.snapshot_utc).getTime()>RETENTION_DAYS*86400000).map(f=>f.id);
}
export function validateDocument(doc,{source,schemaSha256}){
 if(!doc||doc.source!==source||doc.scope!==SCOPE||doc.migration_sha!==MIGRATION_SHA||doc.schema_sha256!==schemaSha256||!doc.schema_manifest||!Number.isFinite(new Date(doc.snapshot_utc).getTime()))throw Error('invalid archive metadata');
 if(JSON.stringify(Object.keys(doc.tables||{}).sort())!==JSON.stringify(ALL_TABLES)||JSON.stringify(Object.keys(doc.inventory||{}).sort())!==JSON.stringify(ALL_TABLES))throw Error('missing/extra table');
 for(const name of ALL_TABLES){const v=doc.tables[name];if(!Array.isArray(v.rows)||!Number.isSafeInteger(doc.inventory[name])||doc.inventory[name]<0||v.rows.length!==doc.inventory[name]||!valid(v.sha256,/^[a-f0-9]{64}$/))throw Error('invalid table inventory');}
 return {tables:ALL_TABLES.length,accounts:doc.inventory['auth.users'],identities:doc.inventory['auth.identities']};
}

// Drive receipts must be collected in owner-only storage, not public Git.
// Access is checked both before and after each upload. The exact owner account
// must be verified from the selected connection and received authorization.
function ownerOnly(meta,ownerEmail){
 return meta?.shared===false&&meta.source_visibility_status==='permission_metadata_available'&&Array.isArray(meta.permissions)&&meta.permissions.length===1&&meta.permissions[0].type==='user'&&meta.permissions[0].role==='owner'&&meta.permissions[0].emailAddress?.toLowerCase()===ownerEmail.toLowerCase();
}
export function verifyPrivateFolder(meta,{folderId,ownerEmail}){
 if(meta?.id!==folderId||meta.mime_type!=='application/vnd.google-apps.folder'||meta.drive_id||!ownerOnly(meta,ownerEmail))throw Error('unsafe backup folder');
 return true;
}
export function verifyDriveFile(meta,archive,{folderId,ownerEmail}){
 if(!meta||!ownerOnly(meta,ownerEmail)||meta.drive_id||meta.parent_ids?.length!==1||meta.parent_ids[0]!==folderId||meta.mime_type!=='application/pgp-encrypted'||meta.title!==archive.filename||meta.sha256_checksum!==archive.sha256||Number(meta.size)!==archive.cipher.length)throw Error('upload verification failed; retain older copies');
 return {id:meta.id,name:meta.title,snapshot_utc:archive.snapshot_utc,sha256:archive.sha256,size:Number(meta.size),verified:true};
}
// Prior receipts come from the private scheduler's acknowledged uploads,
// independently of a mutable filename. Mismatches are not deletion candidates.
export function reconcileReceipt(receipt,meta,{folderId,ownerEmail}){
 if(!receipt?.verified||meta?.id!==receipt.id||!ownerOnly(meta,ownerEmail)||meta.drive_id||meta.parent_ids?.length!==1||meta.parent_ids[0]!==folderId||meta.mime_type!=='application/pgp-encrypted'||meta.title!==receipt.name||meta.sha256_checksum!==receipt.sha256||Number(meta.size)!==receipt.size)return null;
 return receipt;
}
