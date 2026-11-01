BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='10s';
SET LOCAL lock_timeout='2s';
SET LOCAL search_path=pg_catalog;
WITH relations AS (
 SELECT c.oid,n.nspname schema,c.relname name,c.relkind kind,c.relrowsecurity rls,c.relforcerowsecurity force_rls
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname<>'information_schema' AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','p','v','m')
), columns AS (
 SELECT r.schema,r.name relation,a.attnum position,a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,
 CASE WHEN d.oid IS NULL THEN NULL ELSE encode(sha256(convert_to(pg_get_expr(d.adbin,d.adrelid),'UTF8')),'hex') END default_sha256
 FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped
 LEFT JOIN pg_attrdef d ON d.adrelid=r.oid AND d.adnum=a.attnum
), constraints AS (
 SELECT r.schema,r.name relation,k.conname name,k.contype type,k.conkey columns,k.confkey referenced_columns,k.confrelid::regclass::text referenced_relation,
 k.confdeltype on_delete,k.convalidated validated,encode(sha256(convert_to(pg_get_constraintdef(k.oid,true),'UTF8')),'hex') definition_sha256
 FROM pg_constraint k JOIN relations r ON r.oid=k.conrelid
), triggers AS (
 SELECT r.schema,r.name relation,t.tgname name,t.tgenabled enabled,p.proname function,p.prosecdef security_definer,
 encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') function_sha256,
 encode(sha256(convert_to(pg_get_triggerdef(t.oid,true),'UTF8')),'hex') trigger_sha256
 FROM pg_trigger t JOIN relations r ON r.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid WHERE NOT t.tgisinternal
), policies AS (
 SELECT r.schema,r.name relation,p.polname name,p.polcmd command,p.polpermissive permissive,p.polroles roles,
 encode(sha256(convert_to(coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''),'UTF8')),'hex') expression_sha256
 FROM pg_policy p JOIN relations r ON r.oid=p.polrelid
)
SELECT jsonb_build_object(
 'format','ido-account-erasure-catalog-v1','observedAt',clock_timestamp(),'database',current_database(),
 'readOnly',current_setting('transaction_read_only')='on','serverVersion',current_setting('server_version_num'),
 'businessRowsRead',0,'coverageVerified',false,'readyForDeletion',false,
 'limitsExceeded',(SELECT count(*)>5000 FROM relations) OR (SELECT count(*)>30000 FROM columns)
   OR (SELECT count(*)>30000 FROM constraints) OR (SELECT count(*)>10000 FROM triggers) OR (SELECT count(*)>10000 FROM policies),
 'relations',(SELECT coalesce(jsonb_agg(to_jsonb(r)-'oid' ORDER BY r.schema,r.name),'[]'::jsonb) FROM (SELECT * FROM relations ORDER BY schema,name LIMIT 5000) r),
 'columns',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.schema,c.relation,c.position),'[]'::jsonb) FROM (SELECT * FROM columns ORDER BY schema,relation,position LIMIT 30000) c),
 'constraints',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.schema,c.relation,c.name),'[]'::jsonb) FROM (SELECT * FROM constraints ORDER BY schema,relation,name LIMIT 30000) c),
 'triggers',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.schema,t.relation,t.name),'[]'::jsonb) FROM (SELECT * FROM triggers ORDER BY schema,relation,name LIMIT 10000) t),
 'policies',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.schema,p.relation,p.name),'[]'::jsonb) FROM (SELECT * FROM policies ORDER BY schema,relation,name LIMIT 10000) p),
 'executorRoles',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',rolname,'login',rolcanlogin,'superuser',rolsuper,'bypassRls',rolbypassrls) ORDER BY rolname),'[]'::jsonb)
 FROM pg_roles WHERE rolname IN ('ido_account_erasure_worker','ido_material_storage_operator')),
 'limits','Metadata only; excludes object destinations, supplier copies, business JSON, actual retention and complete erasure coverage.'
);
COMMIT;
