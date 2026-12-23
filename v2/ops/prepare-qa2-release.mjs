// Offline only: emit a production migration rehearsal script to stdout.
// Never connects to any database. Apply only after separate owner approval.
import {readFile} from 'node:fs/promises';
const allFiles=['202612230009_v3_object_labels.sql','202612230010_v3_retry_recovery.sql','202612230011_v3_dashboard_snapshot.sql','202612230012_v3_confirmed_quote.sql'];
const files=process.argv.includes('--test-only')?allFiles.slice(-1):allFiles;
const sql=(await Promise.all(files.map(f=>readFile(new URL('../supabase/migrations/'+f,import.meta.url),'utf8')))).map(s=>s.replace(/^(begin|commit);\s*$/gmi,'')).join('\n');
console.log(`begin;
set local lock_timeout='10s';
set local statement_timeout='120s';
-- Compare original columns of every existing application/auth table; only hashes and counts.
create temporary table qa2_preservation(schema_name text,table_name text,columns_sql text,n bigint,fingerprint text,primary key(schema_name,table_name)) on commit drop;
do $$ declare r record; n bigint; digest text; begin
 for r in select c.table_schema,c.table_name,string_agg(quote_ident(c.column_name),',' order by c.ordinal_position) cols
 from information_schema.columns c join information_schema.tables t using(table_schema,table_name)
 where c.table_schema in ('public','sdel_private','auth') and t.table_type='BASE TABLE'
 group by c.table_schema,c.table_name order by 1,2 loop
 execute format('select count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),'''')) from (select %s from %I.%I) x',r.cols,r.table_schema,r.table_name) into n,digest;
 insert into qa2_preservation values(r.table_schema,r.table_name,r.cols,n,digest);
 end loop;
end $$;
${sql}
do $$ declare r record; n bigint; digest text; begin
 for r in select * from qa2_preservation loop
 execute format('select count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),'''')) from (select %s from %I.%I) x',r.columns_sql,r.schema_name,r.table_name) into n,digest;
 if n<>r.n or digest<>r.fingerprint then raise exception 'Preservation failed: %.%',r.schema_name,r.table_name; end if;
 end loop;
 if has_function_privilege('anon','public.v3_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid)','execute') or has_function_privilege('anon','public.v3_dashboard_state(uuid)','execute') or has_function_privilege('authenticated','sdel_private.crew_app_state_before_labels(uuid)','execute') then raise exception 'Unexpected execute privilege';end if;
end $$;
commit;`);
