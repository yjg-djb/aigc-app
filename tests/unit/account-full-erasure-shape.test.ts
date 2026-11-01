import { describe,it,expect } from "vitest";
import { readFile } from "node:fs/promises";
import type { QueryExecutor } from "../../server/core/database.ts";
import { verifyAccountFullSchemaShape } from "../../server/storage/postgres/account-full-erasure-shape.ts";
import { fullErasureRelationShape } from "../../server/storage/postgres/account-full-erasure-catalog.ts";
type Row={name:string;kind:string;columns:unknown[][]};
const fixture=async()=>JSON.parse(await readFile(new URL('../fixtures/account-full-erasure-shape.json',import.meta.url),'utf8')) as Row[];
function metadata(rows:Row[]){const statements:string[]=[];const tx:QueryExecutor={async query<T=Record<string,unknown>>(sql:string){statements.push(sql);
 if(sql.startsWith('set local search_path='))return {rows:[],rowCount:0};
 expect(sql).toContain('from pg_class');expect(sql).not.toMatch(/\b(?:insert|delete|update|truncate)\b/iu);
 return {rows:rows as unknown as T[],rowCount:rows.length};}};return {tx,statements};}
describe('complete supplied relation-shape observation',()=>{
 it('accounts for all 222 observed relations without querying any business value',async()=>{
  expect(fullErasureRelationShape).toHaveLength(222);const f=metadata(await fixture());await verifyAccountFullSchemaShape(f.tx);expect(f.statements).toHaveLength(3);
 });
 it('rejects an unknown relation even if it claims to belong to the erasure namespace',async()=>{
  const rows=await fixture();rows.push({name:'account_erasure.unreviewed_private_archive',kind:'r',columns:[]});await expect(verifyAccountFullSchemaShape(metadata(rows).tx)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_FULL_CATALOG_UNKNOWN_RELATION'});
 });
 it('requires every observed relation and rejects foreign-table substitutions',async()=>{
  const rows=await fixture();rows.pop();await expect(verifyAccountFullSchemaShape(metadata(rows).tx)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_FULL_CATALOG_RELATION_MISSING'});
  const swapped=await fixture();swapped[0]!.kind='f';await expect(verifyAccountFullSchemaShape(metadata(swapped).tx)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_FULL_CATALOG_COLUMN_OR_KIND_CHANGED'});
 });
 it.each(['name','type','required','default','position','extra'])('rejects changed %s rather than silently considering it covered',async change=>{
  const rows=await fixture(),row=rows.find(r=>r.name==='public.profiles')!,column=row.columns[0]!;
  if(change==='name')column[1]='unexpected_private_field';if(change==='type')column[2]='jsonb';if(change==='required')column[3]=!column[3];if(change==='default')column[4]='a'.repeat(64);if(change==='position')column[0]=999;if(change==='extra')row.columns.push([999,'extra_private','text',false,null]);
  await expect(verifyAccountFullSchemaShape(metadata(rows).tx)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_FULL_CATALOG_COLUMN_OR_KIND_CHANGED'});
 });
 it('permits only explicit ordinary-table candidate extensions, without claiming their row coverage',async()=>{
  const rows=await fixture();rows.push({name:'account_erasure.photo_batches',kind:'r',columns:[]});await verifyAccountFullSchemaShape(metadata(rows).tx);
  rows.at(-1)!.kind='v';await expect(verifyAccountFullSchemaShape(metadata(rows).tx)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_FULL_CATALOG_UNKNOWN_RELATION'});
 });
});
