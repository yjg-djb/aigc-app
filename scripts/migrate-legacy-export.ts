import { createHash,randomUUID } from "node:crypto";
import { mkdir,readFile,stat,writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DeleteObjectCommand,PutObjectCommand,S3Client } from "@aws-sdk/client-s3";

import type { QueryExecutor } from "../server/core/database.ts";
import { createPostgresRuntime,loadPostgresRuntimeConfiguration } from "../server/bootstrap.ts";
import { postgresSchemaMigrations } from "../server/storage/postgres/schema-migrations.ts";

type JsonObject=Record<string,unknown>;
type LegacyManifest={version:number;source:string;exportedAt:string;usersFile:string;tables?:Record<string,string>;tablesFile?:string;storageFile?:string};
type StorageEntry={sourceUrl?:string;targetBucket:string;targetKey:string;contentType?:string;localPath?:string;dataBase64?:string;visibility:"public"|"private"};
type LoadedExport={root:string;manifest:LegacyManifest;manifestHash:string;users:JsonObject[];tables:Record<string,JsonObject[]>;storage:StorageEntry[]};

const TABLE_ORDER=["profiles","stores","products","product_variants","creation_projects","generation_jobs","creation_assets","display_scenes","addresses","cart_items","orders","order_fulfillments","order_items","payments","notifications","favorites"] as const;
const TARGET_TABLE:Record<string,string>={favorites:"product_favorites"};
const SAFE_TABLES=new Set([...TABLE_ORDER,...Object.values(TARGET_TABLE)]);

function sha256(value:string|Buffer):string{return createHash("sha256").update(value).digest("hex");}
function stableUuid(seed:string):string{const value=sha256(seed);return `${value.slice(0,8)}-${value.slice(8,12)}-4${value.slice(13,16)}-8${value.slice(17,20)}-${value.slice(20,32)}`;}
function asObjects(value:unknown,label:string):JsonObject[]{if(!Array.isArray(value)||value.some(item=>!item||typeof item!=="object"||Array.isArray(item)))throw new Error(`${label} must be an array of objects`);return value as JsonObject[];}
async function readJson(file:string):Promise<unknown>{return JSON.parse(await readFile(file,"utf8"));}
async function requireFile(root:string,relative:string):Promise<string>{const resolved=path.resolve(root,relative);if(!resolved.startsWith(`${root}${path.sep}`))throw new Error(`Export path escapes its root: ${relative}`);if(!(await stat(resolved)).isFile())throw new Error(`Export file is missing: ${relative}`);return resolved;}

export async function loadLegacyExport(inputDirectory:string):Promise<LoadedExport>{
  const root=path.resolve(inputDirectory),manifestFile=await requireFile(root,"manifest.json");
  const manifestText=await readFile(manifestFile,"utf8"),manifest=JSON.parse(manifestText) as LegacyManifest;
  if(manifest.version!==1||!manifest.source||!manifest.usersFile||(!manifest.tables&&!manifest.tablesFile))throw new Error("Unsupported or incomplete legacy export manifest");
  const users=asObjects(await readJson(await requireFile(root,manifest.usersFile)),"users");
  const tables:Record<string,JsonObject[]>={};
  const tableFiles=manifest.tables||{};
  for(const[source,relative]of Object.entries(tableFiles)){
    if(!SAFE_TABLES.has(source))throw new Error(`Unsupported legacy table: ${source}`);
    tables[source]=asObjects(await readJson(await requireFile(root,relative)),source);
  }
  if(manifest.tablesFile){
    const bundled=await readJson(await requireFile(root,manifest.tablesFile));
    if(!bundled||typeof bundled!=="object"||Array.isArray(bundled))throw new Error("tablesFile must contain an object of table arrays");
    for(const[source,rows]of Object.entries(bundled as JsonObject)){
      if(!SAFE_TABLES.has(source))throw new Error(`Unsupported legacy table: ${source}`);
      tables[source]=asObjects(rows,source);
    }
  }
  const storage=manifest.storageFile?asObjects(await readJson(await requireFile(root,manifest.storageFile)),"storage") as StorageEntry[]:[];
  for(const entry of storage){
    if(!entry.targetBucket||!entry.targetKey||!entry.visibility||(!entry.localPath&&!entry.dataBase64))throw new Error("Storage manifest entry is incomplete");
    if(entry.localPath)await requireFile(root,entry.localPath);
  }
  return{root,manifest,manifestHash:sha256(manifestText),users,tables,storage};
}

function roleFor(user:JsonObject):"consumer"|"merchant"|"admin"{
  const metadata=(user.raw_app_meta_data||user.app_metadata||{}) as JsonObject,role=String(metadata.role||"consumer");
  return role==="admin"?"admin":role==="merchant"?"merchant":"consumer";
}

export function buildKeycloakUsers(users:JsonObject[],profiles:JsonObject[]):JsonObject[]{
  const profileById=new Map(profiles.map(profile=>[String(profile.id),profile]));
  const sourceById=new Map(users.map(user=>[String(user.id),user]));
  for(const profile of profiles)if(!sourceById.has(String(profile.id)))sourceById.set(String(profile.id),{id:profile.id});
  return[...sourceById.values()].map(user=>{
    const id=String(user.id||""),profile=profileById.get(id)||{},metadata=(user.raw_user_meta_data||user.user_metadata||{}) as JsonObject;
    if(!id)throw new Error("Identity export contains a user without id");
    const email=String(user.email||"").trim().toLowerCase(),displayName=String(metadata.display_name||metadata.full_name||profile.display_name||email.split("@")[0]||`migrated-${id.slice(0,8)}`);
    return{
      id,username:email||`migrated-${id}`,...(email?{email}:{}),emailVerified:Boolean(user.email_confirmed_at||user.email_verified),enabled:Boolean(email),
      firstName:displayName,attributes:{account_id:[id]},realmRoles:[roleFor(user)],requiredActions:["UPDATE_PASSWORD","CONFIGURE_TOTP"],
    };
  });
}

function rewriteUrls(value:unknown,urlMap:Map<string,string>):unknown{
  if(typeof value==="string")return urlMap.get(value)||value;
  if(Array.isArray(value))return value.map(item=>rewriteUrls(item,urlMap));
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value as JsonObject).map(([key,item])=>[key,rewriteUrls(item,urlMap)]));
  return value;
}

function transformRow(source:string,input:JsonObject,urlMap:Map<string,string>):JsonObject{
  const row=rewriteUrls(input,urlMap) as JsonObject;
  if(source==="products"||source==="product_variants")return{...row,price_version:row.price_version||stableUuid(`${source}:${row.id}:price`),price_updated_at:row.price_updated_at||row.updated_at||row.created_at};
  if(source==="creation_projects"){
    const status=String(row.status||"draft");
    return{...row,public_title:row.public_title||row.title||"",publication_status:status==="published"?"published":"draft",visibility:status==="published"?"public":"private",cover_asset_ref:row.cover_asset_ref||((row.payload as JsonObject|undefined)?.cover_url??null)};
  }
  if(source==="orders")return{...row,idempotency_key:row.idempotency_key||stableUuid(`orders:${row.id}:idempotency`),checkout_request_fingerprint:row.checkout_request_fingerprint||row.idempotency_fingerprint||sha256(JSON.stringify(row))};
  if(source==="order_items")return{...row,price_version:row.price_version||stableUuid(`order_items:${row.id}:price`)};
  return row;
}

async function targetColumns(transaction:QueryExecutor,table:string):Promise<Set<string>>{
  const result=await transaction.query<{column_name:string}>("select column_name from information_schema.columns where table_schema=current_schema() and table_name=$1 order by ordinal_position",[table]);
  if(!result.rows.length)throw new Error(`Target table is missing: ${table}`);
  return new Set(result.rows.map(row=>row.column_name));
}

async function insertRow(transaction:QueryExecutor,table:string,row:JsonObject,columns:Set<string>):Promise<void>{
  const entries=Object.entries(row).filter(([key,value])=>columns.has(key)&&value!==undefined);
  if(!entries.length)throw new Error(`No compatible columns for ${table}`);
  const names=entries.map(([key])=>`"${key}"`).join(","),values=entries.map(([,value])=>value),parameters=entries.map((_,index)=>`$${index+1}`).join(",");
  const result=await transaction.query(`insert into "${table}" (${names}) values (${parameters}) on conflict do nothing returning 1`,values);
  if(result.rowCount!==1)throw new Error(`Target conflict while importing ${table}`);
}

async function uploadStorage(exported:LoadedExport,environment:NodeJS.ProcessEnv,urlMap:Map<string,string>):Promise<()=>Promise<void>>{
  if(!exported.storage.length)return async()=>{};
  const endpoint=String(environment.S3_ENDPOINT||""),accessKeyId=String(environment.S3_ACCESS_KEY_ID||""),secretAccessKey=String(environment.S3_SECRET_ACCESS_KEY||"");
  if(!endpoint||!accessKeyId||!secretAccessKey)throw new Error("S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required for storage migration");
  const client=new S3Client({endpoint,region:String(environment.S3_REGION||"us-east-1"),forcePathStyle:String(environment.S3_FORCE_PATH_STYLE||"true")!=="false",credentials:{accessKeyId,secretAccessKey}});
  const uploaded:StorageEntry[]=[];
  try{
    for(const entry of exported.storage){
      const bytes=entry.dataBase64?Buffer.from(entry.dataBase64,"base64"):await readFile(await requireFile(exported.root,String(entry.localPath)));
      await client.send(new PutObjectCommand({Bucket:entry.targetBucket,Key:entry.targetKey,Body:bytes,ContentType:entry.contentType||"application/octet-stream",CacheControl:entry.visibility==="public"?"public, max-age=31536000, immutable":"private, no-store",IfNoneMatch:"*"}));
      uploaded.push(entry);
      if(entry.sourceUrl){
        const encodedKey=entry.targetKey.split("/").map(encodeURIComponent).join("/");
        const targetUrl=entry.visibility==="public"?`${String(environment.S3_PUBLIC_BASE_URL||`${endpoint}/${entry.targetBucket}`).replace(/\/+$/u,"")}/${encodedKey}`:`s3://${entry.targetBucket}/${encodedKey}`;
        urlMap.set(entry.sourceUrl,targetUrl);
      }
    }
  }catch(error){
    await Promise.allSettled(uploaded.map(entry=>client.send(new DeleteObjectCommand({Bucket:entry.targetBucket,Key:entry.targetKey}))));
    throw error;
  }
  return async()=>{await Promise.allSettled(uploaded.map(entry=>client.send(new DeleteObjectCommand({Bucket:entry.targetBucket,Key:entry.targetKey}))));};
}

export async function migrateLegacyExport(exported:LoadedExport,environment:NodeJS.ProcessEnv=process.env):Promise<JsonObject>{
  const runtime=createPostgresRuntime(loadPostgresRuntimeConfiguration(environment),postgresSchemaMigrations),runId=randomUUID(),urlMap=new Map<string,string>();
  try{
    await runtime.initialize();
    const rollbackStorage=await uploadStorage(exported,environment,urlMap);
    const keycloakUsers=buildKeycloakUsers(exported.users,exported.tables.profiles||[]),profileById=new Map((exported.tables.profiles||[]).map(profile=>[String(profile.id),profile]));
    for(const user of exported.users){
      const id=String(user.id),metadata=(user.raw_user_meta_data||user.user_metadata||{}) as JsonObject,current=profileById.get(id)||{id};
      profileById.set(id,{...current,email:user.email||current.email,display_name:current.display_name||metadata.display_name||metadata.full_name||String(user.email||"").split("@")[0]||""});
    }
    const tables:Record<string,JsonObject[]>={...exported.tables,profiles:[...profileById.values()]};
    const rowCounts=Object.fromEntries(Object.entries(tables).map(([name,rows])=>[name,rows.length]));
    try{await runtime.database.run(async transaction=>{
      await transaction.query("insert into legacy_import_runs(id,source,source_manifest_sha256,started_at,status,row_counts,storage_counts) values($1,$2,$3,now(),'running',$4,$5)",[runId,exported.manifest.source,exported.manifestHash,rowCounts,{objects:exported.storage.length}]);
      for(const source of TABLE_ORDER){
        const rows=tables[source]||[],target=TARGET_TABLE[source]||source;
        if(!rows.length)continue;
        const columns=await targetColumns(transaction,target);
        for(const raw of rows){
          const sourceId=String(raw.id||`${raw.user_id||""}:${raw.product_id||""}`);
          if(!sourceId)throw new Error(`${source} contains a row without an identity`);
          await insertRow(transaction,target,transformRow(source,raw,urlMap),columns);
          await transaction.query("insert into legacy_import_records(run_id,source_table,source_id,payload) values($1,$2,$3,$4)",[runId,source,sourceId,raw]);
        }
        if(source==="profiles")for(const user of keycloakUsers){
          const attributes=user.attributes as {account_id:string[]},roles=user.realmRoles as string[];
          await transaction.query("insert into account_roles(user_id,role,source) values($1,$2,'identity_provider') on conflict(user_id,role) do update set active=true,source='identity_provider',updated_at=now()",[attributes.account_id[0],roles[0]||"consumer"]);
        }
      }
      await transaction.query("update legacy_import_runs set status='completed',completed_at=now() where id=$1",[runId]);
    });}catch(error){await rollbackStorage();throw error;}
    return{runId,rowCounts,storageObjects:exported.storage.length,manifestHash:exported.manifestHash};
  }finally{await runtime.close();}
}

function option(name:string):string|undefined{const index=process.argv.indexOf(name);return index>=0?process.argv[index+1]:undefined;}
async function main(){
  const input=option("--input"),output=path.resolve(option("--output")||".tmp/legacy-migration"),apply=process.argv.includes("--apply");
  if(!input)throw new Error("Usage: node scripts/migrate-legacy-export.ts --input <export-directory> [--output <directory>] [--apply]");
  const exported=await loadLegacyExport(input),keycloakUsers=buildKeycloakUsers(exported.users,exported.tables.profiles||[]);
  await mkdir(output,{recursive:true});
  await writeFile(path.join(output,"keycloak-users.json"),JSON.stringify({realm:"ido",users:keycloakUsers},null,2),"utf8");
  const report=apply?await migrateLegacyExport(exported):{dryRun:true,manifestHash:exported.manifestHash,users:keycloakUsers.length,rowCounts:Object.fromEntries(Object.entries(exported.tables).map(([name,rows])=>[name,rows.length])),storageObjects:exported.storage.length};
  await writeFile(path.join(output,"migration-report.json"),JSON.stringify(report,null,2),"utf8");
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(error=>{process.stderr.write(`${error instanceof Error?error.message:String(error)}\n`);process.exitCode=1;});
