/** Catalog fingerprints compare privileges, not PostgreSQL's choice to materialize
 * an owner-default ACL array during REVOKE/pg_dump. Preserve every grantor, grantee,
 * privilege and grant option; resolve role names so a real restore may allocate new OIDs.
 * This helper is ONLY for the explicitly reviewed authority SELECTs, never DDL/guards. */
export function canonicalErasurePrivilegeSql(sql:string):string {
 const qualified=/\b([a-z][a-z0-9_]*)\.(proacl|relacl|attacl|proowner|relowner)\b/gu;
 return sql.replace(qualified,(_whole:string,alias:string,column:string)=>{
  if(column==='proowner'||column==='relowner')return `pg_get_userbyid(${alias}.${column})`;
  const acl=column==='attacl'?`coalesce(${alias}.attacl,'{}'::aclitem[])`:`coalesce(${alias}.${column},acldefault('${column==='proacl'?'f':'r'}',${alias}.${column==='proacl'?'proowner':'relowner'}))`;
  return `(select coalesce(jsonb_agg(jsonb_build_array(pg_get_userbyid(erasure_acl.grantor),case when erasure_acl.grantee=0 then 'PUBLIC' else pg_get_userbyid(erasure_acl.grantee)::text end,erasure_acl.privilege_type,erasure_acl.is_grantable) order by pg_get_userbyid(erasure_acl.grantor),case when erasure_acl.grantee=0 then 'PUBLIC' else pg_get_userbyid(erasure_acl.grantee)::text end,erasure_acl.privilege_type,erasure_acl.is_grantable),'[]'::jsonb) from aclexplode(nullif(${acl},'{}'::aclitem[])) erasure_acl)`;
 });
}
