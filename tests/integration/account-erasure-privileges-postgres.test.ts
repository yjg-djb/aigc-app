import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import type {Database} from '../../server/core/database.ts';
import {createPostgresDatabase} from '../../server/storage/postgres/database.ts';
import {canonicalErasurePrivilegeSql} from '../../server/storage/postgres/account-erasure-privilege-sql.ts';
const url=process.env.PRIVILEGE_CANONICAL_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_LOCAL_PRIVILEGE_DATABASE_REQUIRED');}
const suite=url?describe:describe.skip;
suite.sequential('actual PostgreSQL privilege semantics across dump/default representation',()=>{
 let db:Database;const one='synthetic_acl_'+randomUUID().replaceAll('-',''),two='synthetic_acl_'+randomUUID().replaceAll('-','');
 beforeAll(async()=>{db=createPostgresDatabase({connectionString:url!});await db.query(`create role ${one} nologin;create role ${two} nologin;create schema synthetic_acl;create table synthetic_acl.example(id integer,private_note text);create function synthetic_acl.example() returns integer language sql as $$select 1$$`);});
 afterAll(async()=>{await db?.close();});
 const table=async()=>(await db.query(canonicalErasurePrivilegeSql("select c.relacl acl,c.relowner owner from pg_class c where c.oid='synthetic_acl.example'::regclass"))).rows[0];
 const columns=async()=>(await db.query(canonicalErasurePrivilegeSql("select a.attname,a.attacl acl from pg_attribute a where a.attrelid='synthetic_acl.example'::regclass and a.attnum>0 order by a.attnum"))).rows;
 const fn=async()=>(await db.query(canonicalErasurePrivilegeSql("select p.proacl acl,p.proowner owner from pg_proc p where p.oid='synthetic_acl.example()'::regprocedure"))).rows[0];
 it('treats the table owner default and its explicitly materialized ACL identically',async()=>{const before=await table();await db.query('revoke all on synthetic_acl.example from public');expect(await table()).toEqual(before);});
 it('still detects an added public table privilege and returns only when it is actually revoked',async()=>{const before=await table();await db.query('grant select on synthetic_acl.example to public');expect(await table()).not.toEqual(before);await db.query('revoke select on synthetic_acl.example from public');expect(await table()).toEqual(before);});
 it('distinguishes the default PUBLIC function EXECUTE from owner-only execution',async()=>{const before=await fn();await db.query('revoke execute on function synthetic_acl.example() from public');expect(await fn()).not.toEqual(before);await db.query('grant execute on function synthetic_acl.example() to public');expect(await fn()).toEqual(before);});
 it('handles empty column ACLs without losing a real sensitive-column grant',async()=>{const before=await columns();await db.query(`grant select(private_note) on synthetic_acl.example to ${one}`);expect(await columns()).not.toEqual(before);await db.query(`revoke select(private_note) on synthetic_acl.example from ${one}`);expect(await columns()).toEqual(before);});
 it('ignores grant-array insertion order, preserves role names and detects grant options',async()=>{
  await db.query(`grant select on synthetic_acl.example to ${one};grant select on synthetic_acl.example to ${two}`);const before=await table();
  await db.query(`revoke select on synthetic_acl.example from ${one},${two};grant select on synthetic_acl.example to ${two};grant select on synthetic_acl.example to ${one}`);expect(await table()).toEqual(before);
  await db.query(`grant select on synthetic_acl.example to ${one} with grant option`);expect(await table()).not.toEqual(before);await db.query(`revoke grant option for select on synthetic_acl.example from ${one}`);expect(await table()).toEqual(before);
 });
});
