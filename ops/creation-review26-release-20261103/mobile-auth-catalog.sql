SELECT json_build_object(
 'tables',(SELECT coalesce(json_agg(json_build_object('name',c.relname,'owner',pg_get_userbyid(c.relowner),'rls',c.relrowsecurity,
   'columns',(SELECT json_agg(json_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull) ORDER BY a.attnum)
              FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
   'constraints',(SELECT coalesce(json_agg(pg_get_constraintdef(k.oid) ORDER BY pg_get_constraintdef(k.oid)),'[]') FROM pg_constraint k WHERE k.conrelid=c.oid),
   'indexes',(SELECT coalesce(json_agg(pg_get_indexdef(i.indexrelid) ORDER BY pg_get_indexdef(i.indexrelid)),'[]') FROM pg_index i WHERE i.indrelid=c.oid))
   ORDER BY c.relname),'[]')
   FROM pg_class c WHERE c.relnamespace='mobile_auth'::regnamespace AND c.relkind='r'),
 'otherObjects',(SELECT count(*) FROM pg_class c WHERE c.relnamespace='mobile_auth'::regnamespace AND c.relkind NOT IN ('r','i')),
 'publicSchemaAccess',(SELECT has_schema_privilege('public','mobile_auth','USAGE')));
