import { createHash,randomUUID } from "node:crypto";
import { mkdir,readFile,stat,writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DeleteObjectCommand,PutObjectCommand,S3Client } from "@aws-sdk/client-s3";

import type { QueryExecutor } from "../server/core/database.ts";
import { createPostgresRuntime,loadPostgresRuntimeConfiguration } from "../server/bootstrap.ts";
import { postgresSchemaMigrations } from "../server/storage/postgres/schema-migrations.ts";

type JsonObject=Record<string,unknown>;
type LegacyManifest={version:number;source:string;exportedAt:string;usersFile:string;tables?:Record<string,string>;tablesFile?:string;storageFile?:string;checksumsFile?:string;sourceSchemaFile?:string;consistency?:string};
type StorageEntry={sourceUrl?:string;sourceBucket?:string;sourceKey?:string;sourceReferences?:string[];targetBucket:string;targetKey:string;contentType?:string;localPath?:string;dataBase64?:string;visibility:"public"|"private";size?:number;sha256?:string};
type LoadedExport={root:string;manifest:LegacyManifest;manifestHash:string;users:JsonObject[];tables:Record<string,JsonObject[]>;storage:StorageEntry[]};
type TargetColumns=Map<string,string>;

const SOURCE_ORDER=[
  "profiles","stores","product_categories","category_attributes","products","product_variants","manufacturing_profiles","product_templates",
  "product_review_versions","inventory_movements","merchant_catalog_tasks","merchant_catalog_task_items","creation_projects","generation_jobs",
  "creation_assets","display_scenes","design_sessions","display_generation_sessions","ai_worker_heartbeats","addresses","cart_items","orders",
  "order_fulfillments","order_items","payments","notifications","favorites","ai_generation_admissions","generation_cost_events","ai_content_safety_events",
] as const;
const PRIMARY_TARGET:Record<string,string>={
  profiles:"profiles",stores:"stores",product_categories:"product_categories",category_attributes:"category_attributes",products:"products",
  product_variants:"product_variants",manufacturing_profiles:"manufacturing_profiles",product_templates:"product_templates",
  product_review_versions:"product_review_versions",inventory_movements:"inventory_movements",merchant_catalog_tasks:"merchant_catalog_tasks",
  merchant_catalog_task_items:"merchant_catalog_task_items",creation_projects:"creation_projects",generation_jobs:"generation_jobs",
  creation_assets:"creation_assets",display_scenes:"display_scenes",design_sessions:"ai_design_sessions",
  display_generation_sessions:"ai_display_sessions",ai_worker_heartbeats:"ai_worker_heartbeats",addresses:"addresses",cart_items:"cart_items",
  orders:"orders",order_fulfillments:"order_fulfillments",order_items:"order_items",payments:"payments",notifications:"notifications",favorites:"product_favorites",
};
const SAFE_TABLES=new Set(SOURCE_ORDER);

function sha256(value:string|Buffer):string{return createHash("sha256").update(value).digest("hex");}
function stableUuid(seed:string):string{const value=sha256(seed);return `${value.slice(0,8)}-${value.slice(8,12)}-4${value.slice(13,16)}-8${value.slice(17,20)}-${value.slice(20,32)}`;}
function asObjects(value:unknown,label:string):JsonObject[]{if(!Array.isArray(value)||value.some(item=>!item||typeof item!=="object"||Array.isArray(item)))throw new Error(`${label} must be an array of objects`);return value as JsonObject[];}
async function readJson(file:string):Promise<unknown>{return JSON.parse(await readFile(file,"utf8"));}
async function requireFile(root:string,relative:string):Promise<string>{const resolved=path.resolve(root,relative),difference=path.relative(root,resolved);if(!difference||difference.startsWith(`..${path.sep}`)||difference===".."||path.isAbsolute(difference))throw new Error(`Export path escapes its root: ${relative}`);if(!(await stat(resolved)).isFile())throw new Error(`Export file is missing: ${relative}`);return resolved;}

async function verifyChecksums(root:string,relative:string):Promise<void>{
  const checksums=await readJson(await requireFile(root,relative));
  if(!checksums||typeof checksums!=="object"||Array.isArray(checksums))throw new Error("checksumsFile must contain an object");
  for(const[file,expected]of Object.entries(checksums as JsonObject)){
    if(typeof expected!=="string"||!/^[a-f0-9]{64}$/u.test(expected))throw new Error(`Invalid checksum for ${file}`);
    const bytes=await readFile(await requireFile(root,file));if(sha256(bytes)!==expected)throw new Error(`Export checksum mismatch: ${file}`);
  }
}

export async function loadLegacyExport(inputDirectory:string):Promise<LoadedExport>{
  const root=path.resolve(inputDirectory),manifestFile=await requireFile(root,"manifest.json");
  const manifestText=await readFile(manifestFile,"utf8"),manifest=JSON.parse(manifestText) as LegacyManifest;
  if(manifest.version!==1||!manifest.source||!manifest.usersFile||(!manifest.tables&&!manifest.tablesFile))throw new Error("Unsupported or incomplete legacy export manifest");
  if(manifest.checksumsFile)await verifyChecksums(root,manifest.checksumsFile);
  const users=asObjects(await readJson(await requireFile(root,manifest.usersFile)),"users"),tables:Record<string,JsonObject[]>={};
  for(const[source,relative]of Object.entries(manifest.tables||{})){
    if(!SAFE_TABLES.has(source as (typeof SOURCE_ORDER)[number]))throw new Error(`Unsupported legacy table: ${source}`);
    tables[source]=asObjects(await readJson(await requireFile(root,relative)),source);
  }
  if(manifest.tablesFile){
    const bundled=await readJson(await requireFile(root,manifest.tablesFile));
    if(!bundled||typeof bundled!=="object"||Array.isArray(bundled))throw new Error("tablesFile must contain an object of table arrays");
    for(const[source,rows]of Object.entries(bundled as JsonObject)){
      if(!SAFE_TABLES.has(source as (typeof SOURCE_ORDER)[number]))throw new Error(`Unsupported legacy table: ${source}`);
      tables[source]=asObjects(rows,source);
    }
  }
  const storage=manifest.storageFile?asObjects(await readJson(await requireFile(root,manifest.storageFile)),"storage") as StorageEntry[]:[];
  for(const entry of storage){
    if(!entry.targetBucket||!entry.targetKey||!entry.visibility||(!entry.localPath&&!entry.dataBase64))throw new Error("Storage manifest entry is incomplete");
    if(entry.localPath){const bytes=await readFile(await requireFile(root,entry.localPath));if(entry.size!==undefined&&bytes.length!==entry.size)throw new Error(`Storage size mismatch: ${entry.localPath}`);if(entry.sha256&&sha256(bytes)!==entry.sha256)throw new Error(`Storage checksum mismatch: ${entry.localPath}`);}
  }
  return{root,manifest,manifestHash:sha256(manifestText),users,tables,storage};
}

function roleFor(user:JsonObject,storeOwners:Set<string>):"consumer"|"merchant"|"admin"{
  const metadata=(user.raw_app_meta_data||user.app_metadata||{}) as JsonObject,role=String(metadata.role||"");
  if(role==="admin")return"admin";if(role==="merchant"||storeOwners.has(String(user.id)))return"merchant";return"consumer";
}

export function buildKeycloakUsers(users:JsonObject[],profiles:JsonObject[],stores:JsonObject[]=[]):JsonObject[]{
  const profileById=new Map(profiles.map(profile=>[String(profile.id),profile])),sourceById=new Map(users.map(user=>[String(user.id),user])),storeOwners=new Set(stores.map(store=>String(store.owner_id)).filter(Boolean));
  for(const profile of profiles)if(!sourceById.has(String(profile.id)))sourceById.set(String(profile.id),{id:profile.id});
  return[...sourceById.values()].map(user=>{
    const id=String(user.id||""),profile=profileById.get(id)||{},metadata=(user.raw_user_meta_data||user.user_metadata||{}) as JsonObject;
    if(!id)throw new Error("Identity export contains a user without id");
    const email=String(user.email||"").trim().toLowerCase(),displayName=String(metadata.display_name||metadata.full_name||profile.display_name||email.split("@")[0]||`migrated-${id.slice(0,8)}`);
    return{id,username:email||`migrated-${id}`,...(email?{email}:{}),emailVerified:Boolean(user.email_confirmed_at||user.email_verified),enabled:Boolean(email),firstName:displayName,attributes:{account_id:[id]},realmRoles:[roleFor(user,storeOwners)],requiredActions:["UPDATE_PASSWORD","CONFIGURE_TOTP"]};
  });
}

function rewriteString(value:string,urlMap:Map<string,string>):string{
  const exact=urlMap.get(value);if(exact)return exact;
  try{const url=new URL(value),canonical=`${url.origin}${url.pathname}`;return urlMap.get(canonical)||value;}catch{return value;}
}
function rewriteUrls(value:unknown,urlMap:Map<string,string>):unknown{
  if(typeof value==="string")return rewriteString(value,urlMap);
  if(Array.isArray(value))return value.map(item=>rewriteUrls(item,urlMap));
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value as JsonObject).map(([key,item])=>[key,rewriteUrls(item,urlMap)]));
  return value;
}

function transformRow(source:string,input:JsonObject,urlMap:Map<string,string>,migrationTimestamp=new Date().toISOString()):JsonObject|null{
  const row=rewriteUrls(input,urlMap) as JsonObject;
  if(source==="stores"&&row.status==="active"&&!row.qualification_expires_at){
    const reviewedAt=new Date(migrationTimestamp),validUntil=new Date(reviewedAt.getTime()+30*24*60*60*1000).toISOString(),application=row.application&&typeof row.application==="object"&&!Array.isArray(row.application)?row.application as JsonObject:{};
    return{...row,application:{...application,migration_qualification:{source:"legacy_supabase",reviewed_at:reviewedAt.toISOString(),valid_until:validUntil,requires_review:true}},qualification_type:row.qualification_type||"legacy_migration",qualification_verified_at:row.qualification_verified_at||reviewedAt.toISOString(),qualification_expires_at:validUntil};
  }
  if(source==="products"){
    const product={...row};delete product.current_review_version_id;delete product.approved_review_version_id;
    return{...product,price_version:row.price_version||stableUuid(`products:${row.id}:price`),price_updated_at:row.price_updated_at||row.updated_at||row.created_at};
  }
  if(source==="product_variants")return{...row,price_version:row.price_version||stableUuid(`product_variants:${row.id}:price`),price_updated_at:row.price_updated_at||row.updated_at||row.created_at};
  if(source==="manufacturing_profiles")return{...row,store_id:row.store_id||row.shop_id,version:row.version||1};
  if(source==="product_templates"&&(!row.store_id||!row.product_id))return null;
  if(source==="creation_projects"){
    if(!row.user_id)return null;const status=String(row.status||"draft");
    return{...row,public_title:row.public_title||row.title||"",publication_status:status==="published"?"published":"draft",visibility:status==="published"?"public":"private",cover_asset_ref:row.cover_asset_ref||((row.payload as JsonObject|undefined)?.cover_url??null)};
  }
  if(source==="design_sessions")return{id:row.id,user_id:row.user_id,status:row.status,current_stage:row.current_stage,template:{templateId:row.template_id,input:row.input,snapshot:row.template_snapshot,match:row.template_match},manufacturing_profile:{manufacturingProfileId:row.manufacturing_profile_id,validation:row.manufacturing_validation},intent:row.design_intent||{},strategies:row.ai_strategy||[],final_design:row.final_design||{},version:1,created_at:row.created_at,updated_at:row.updated_at};
  if(source==="display_generation_sessions")return{...row,generation_input:row.generation_input||{}};
  if(source==="ai_worker_heartbeats")return{worker_id:String(row.worker_id),runtime_name:row.runtime_name,deployment_scope:row.deployment_scope||"legacy-supabase",release_sha:row.release_sha,status:row.status,processed_count:row.processed_count,failed_count:row.failed_count,last_job_at:row.last_job_at,last_error_at:row.last_error_at,heartbeat_at:row.heartbeat_at};
  if(source==="inventory_movements"&&!row.product_id)return null;
  if(source==="merchant_catalog_tasks"){
    if(!row.store_id||!row.created_by)return null;
    return{id:row.id,store_id:row.store_id,created_by:row.created_by,deployment_scope:row.deployment_scope,task_type:row.task_type,status:row.status,idempotency_key:row.idempotency_key||stableUuid(`merchant_catalog_tasks:${row.id}`),request_fingerprint:row.request_fingerprint||sha256(JSON.stringify(row.input||{})),item_count:row.total_items||0,success_count:row.succeeded_items||0,failure_count:row.failed_items||0,result:{input:row.input,processedItems:row.processed_items,rollbackSupported:row.rollback_supported,rollbackDeadline:row.rollback_deadline,startedAt:row.started_at,completedAt:row.completed_at,rolledBackAt:row.rolled_back_at,lastError:row.last_error},lease_owner:row.lease_owner?String(row.lease_owner):null,lease_expires_at:row.lease_expires_at,attempt_count:row.attempt_count||0,max_attempts:row.max_attempts||3,created_at:row.created_at,updated_at:row.updated_at};
  }
  if(source==="merchant_catalog_task_items")return{id:row.id,task_id:row.task_id,source_row:row.source_row,target_type:row.target_type,target_id:row.product_id||row.variant_id||null,payload:row.source_data||{},before_state:row.before_value,after_state:row.after_value,status:row.status,error_message:row.error_message,attempt_count:row.attempt_count||0,created_at:row.created_at,updated_at:row.updated_at};
  if(source==="orders")return{...row,idempotency_key:row.idempotency_key||stableUuid(`orders:${row.id}:idempotency`),checkout_request_fingerprint:row.checkout_request_fingerprint||row.idempotency_fingerprint||sha256(JSON.stringify(row))};
  if(source==="order_items")return{...row,price_version:row.price_version||stableUuid(`order_items:${row.id}:price`)};
  return row;
}

function orderByParent(rows:JsonObject[],parentField:string):JsonObject[]{
  const pending=new Map(rows.map(row=>[String(row.id),row])),ordered:JsonObject[]=[];
  while(pending.size){let progressed=false;for(const[id,row]of pending){const parent=String(row[parentField]||"");if(!parent||!pending.has(parent)){ordered.push(row);pending.delete(id);progressed=true;}}if(!progressed)throw new Error(`Cyclic ${parentField} relationship in legacy export`);}
  return ordered;
}
function orderedRows(source:string,rows:JsonObject[]):JsonObject[]{if(source==="product_categories")return orderByParent(rows,"parent_id");if(source==="product_review_versions")return orderByParent(rows,"base_version_id");return rows;}
function sourceIdentity(source:string,row:JsonObject):string{
  if(row.id)return String(row.id);if(source==="ai_worker_heartbeats"&&row.worker_id)return String(row.worker_id);if(source==="favorites"&&row.user_id&&row.product_id)return `${row.user_id}:${row.product_id}`;throw new Error(`${source} contains a row without an identity`);
}

function mergedProfiles(exported:LoadedExport):JsonObject[]{
  const profileById=new Map((exported.tables.profiles||[]).map(profile=>[String(profile.id),profile]));
  for(const user of exported.users){const id=String(user.id),metadata=(user.raw_user_meta_data||user.user_metadata||{}) as JsonObject,current=profileById.get(id)||{id};profileById.set(id,{...current,email:user.email||current.email,display_name:current.display_name||metadata.display_name||metadata.full_name||String(user.email||"").split("@")[0]||""});}
  return[...profileById.values()];
}

async function targetColumns(transaction:QueryExecutor,table:string):Promise<TargetColumns>{
  const result=await transaction.query<{column_name:string;data_type:string}>("select column_name,data_type from information_schema.columns where table_schema=current_schema() and table_name=$1 order by ordinal_position",[table]);
  if(!result.rows.length)throw new Error(`Target table is missing: ${table}`);return new Map(result.rows.map(row=>[row.column_name,row.data_type]));
}
async function insertRow(transaction:QueryExecutor,table:string,row:JsonObject,columns:TargetColumns):Promise<void>{
  const entries=Object.entries(row).filter(([key,value])=>columns.has(key)&&value!==undefined);
  if(!entries.length)throw new Error(`No compatible columns for ${table}`);
  const names=entries.map(([key])=>`"${key}"`).join(","),values=entries.map(([key,value])=>["json","jsonb"].includes(String(columns.get(key)))?JSON.stringify(value):value),parameters=entries.map((_,index)=>`$${index+1}`).join(",");
  try{const result=await transaction.query(`insert into "${table}" (${names}) values (${parameters}) on conflict do nothing returning 1`,values);if(result.rowCount!==1)throw new Error(`Target conflict while importing ${table}`);}catch(error){throw new Error(`Import into ${table} failed: ${error instanceof Error?error.message:String(error)}`,{cause:error});}
}

async function uploadStorage(exported:LoadedExport,environment:NodeJS.ProcessEnv,urlMap:Map<string,string>):Promise<()=>Promise<void>>{
  if(!exported.storage.length)return async()=>{};
  const endpoint=String(environment.S3_ENDPOINT||""),accessKeyId=String(environment.S3_ACCESS_KEY_ID||""),secretAccessKey=String(environment.S3_SECRET_ACCESS_KEY||"");
  if(!endpoint||!accessKeyId||!secretAccessKey)throw new Error("S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required for storage migration");
  const client=new S3Client({endpoint,region:String(environment.S3_REGION||"us-east-1"),forcePathStyle:String(environment.S3_FORCE_PATH_STYLE||"true")!=="false",credentials:{accessKeyId,secretAccessKey}}),uploaded:StorageEntry[]=[];
  try{
    for(const entry of exported.storage){
      const bytes=entry.dataBase64?Buffer.from(entry.dataBase64,"base64"):await readFile(await requireFile(exported.root,String(entry.localPath)));
      if(entry.sha256&&sha256(bytes)!==entry.sha256)throw new Error(`Storage checksum mismatch before upload: ${entry.localPath}`);
      await client.send(new PutObjectCommand({Bucket:entry.targetBucket,Key:entry.targetKey,Body:bytes,ContentType:entry.contentType||"application/octet-stream",CacheControl:entry.visibility==="public"?"public, max-age=31536000, immutable":"private, no-store",IfNoneMatch:"*"}));uploaded.push(entry);
      const encodedKey=entry.targetKey.split("/").map(encodeURIComponent).join("/"),targetUrl=entry.visibility==="public"?`${String(environment.S3_PUBLIC_BASE_URL||`${endpoint}/${entry.targetBucket}`).replace(/\/+$/u,"")}/${encodedKey}`:`s3://${entry.targetBucket}/${encodedKey}`;
      const aliases=new Set([entry.sourceUrl,entry.sourceKey,entry.sourceBucket&&entry.sourceKey?`${entry.sourceBucket}/${entry.sourceKey}`:undefined,entry.sourceBucket&&entry.sourceKey?`s3://${entry.sourceBucket}/${entry.sourceKey}`:undefined,...(entry.sourceReferences||[])]);
      for(const alias of aliases)if(alias)urlMap.set(alias,targetUrl);
    }
  }catch(error){await Promise.allSettled(uploaded.map(entry=>client.send(new DeleteObjectCommand({Bucket:entry.targetBucket,Key:entry.targetKey}))));throw error;}
  return async()=>{await Promise.allSettled(uploaded.map(entry=>client.send(new DeleteObjectCommand({Bucket:entry.targetBucket,Key:entry.targetKey}))));};
}

function activeAiJob(raw:JsonObject,costs:JsonObject[],urlMap:Map<string,string>):JsonObject|null{
  if(!raw.id||!raw.user_id)return null;
  const row=rewriteUrls(raw,urlMap) as JsonObject,input=(row.input&&typeof row.input==="object"&&!Array.isArray(row.input)?row.input:{}) as JsonObject,kind=String(input.generationKind||input.kind||"")==="scene"?"scene":"product",status=["queued","processing","completed","failed","cancel_requested","cancelled"].includes(String(row.status))?String(row.status):"failed",attemptCount=Math.min(3,Math.max(0,Number(row.attempt_count||0))),cost=costs.find(item=>String(item.generation_id)===String(row.id));
  return{id:row.id,user_id:row.user_id,project_id:row.project_id,kind,status,provider:cost?.provider||input.provider||(String(row.model).startsWith("doubao")?"doubao":"legacy"),model:row.model,mode:row.mode==="demo"?"demo":"live",prompt:row.prompt,input,input_fingerprint:sha256(JSON.stringify({prompt:row.prompt,input})),billing_price_version:"legacy-supabase-v1",estimated_credits:1,provider_invoked:Boolean(cost?.provider_invoked||["completed","failed"].includes(status)),attempt_count:attemptCount,max_attempts:3,available_at:row.created_at,image_url:row.image_url,storage_path:typeof row.image_url==="string"&&row.image_url.startsWith("s3://")?row.image_url:null,error_message:row.error_message,retryable:false,cancel_requested_at:row.cancel_requested_at,started_at:row.started_at,completed_at:row.completed_at,created_at:row.created_at,updated_at:row.updated_at||row.completed_at||row.created_at};
}

async function materializeLegacyAi(transaction:QueryExecutor,tables:Record<string,JsonObject[]>,urlMap:Map<string,string>,counts:Record<string,number>):Promise<void>{
  const jobs=tables.generation_jobs||[],costs=tables.generation_cost_events||[],activeJobs=jobs.map(row=>activeAiJob(row,costs,urlMap)).filter((row):row is JsonObject=>Boolean(row)),jobById=new Map(activeJobs.map(row=>[String(row.id),row]));
  if(activeJobs.length){const columns=await targetColumns(transaction,"ai_generation_jobs");for(const row of activeJobs)await insertRow(transaction,"ai_generation_jobs",row,columns);counts["generation_jobs->ai_generation_jobs"]=activeJobs.length;}
  const admissions=(tables.ai_generation_admissions||[]).filter(row=>jobById.has(String(row.generation_id))).sort((left,right)=>String(left.created_at).localeCompare(String(right.created_at)));
  if(admissions.length){const columns=await targetColumns(transaction,"ai_credit_reservations"),attempts=new Map<string,number>();for(const row of admissions){const generationId=String(row.generation_id),attempt=(attempts.get(generationId)||0)+1;attempts.set(generationId,attempt);if(attempt>3)throw new Error(`Legacy AI admission exceeds three attempts: ${generationId}`);const job=jobById.get(generationId)!,cost=costs.find(item=>String(item.generation_id)===generationId&&Number(item.attempt_count||1)===attempt),providerInvoked=Boolean(cost?.provider_invoked||job.provider_invoked),finalStatus=String(job.status),terminal=["completed","failed","cancelled"].includes(finalStatus);await insertRow(transaction,"ai_credit_reservations",{id:row.id,generation_id:generationId,user_id:row.user_id,attempt_count:attempt,credits:1,price_version:"legacy-supabase-v1",status:providerInvoked?"charged":terminal?"released":"reserved",provider_invoked:providerInvoked,final_status:terminal?finalStatus:null,created_at:row.created_at,settled_at:terminal?job.completed_at||row.created_at:null},columns);}counts["ai_generation_admissions->ai_credit_reservations"]=admissions.length;}
  const compatibleCosts=costs.filter(row=>row.user_id&&jobById.has(String(row.generation_id)));
  if(compatibleCosts.length){const columns=await targetColumns(transaction,"ai_generation_cost_events");for(const row of compatibleCosts)await insertRow(transaction,"ai_generation_cost_events",{...row,finished_at:row.completed_at||row.updated_at},columns);counts["generation_cost_events->ai_generation_cost_events"]=compatibleCosts.length;}
  const safety=(tables.ai_content_safety_events||[]).filter(row=>row.user_id);
  if(safety.length){const columns=await targetColumns(transaction,"ai_generation_safety_events");for(const row of safety)await insertRow(transaction,"ai_generation_safety_events",{id:row.id,generation_id:jobById.has(String(row.request_id))?row.request_id:null,user_id:row.user_id,request_type:row.request_type,stage:row.stage,decision:row.decision,policy_version:row.policy_version,categories:row.categories,rule_ids:row.rule_ids,input_fingerprint:row.input_fingerprint,created_at:row.created_at},columns);counts["ai_content_safety_events->ai_generation_safety_events"]=safety.length;}
}

async function updateProductReviewPointers(transaction:QueryExecutor,products:JsonObject[]):Promise<number>{
  let updated=0;for(const product of products){if(!product.current_review_version_id&&!product.approved_review_version_id)continue;const result=await transaction.query("update products set current_review_version_id=$2::uuid,approved_review_version_id=$3::uuid where id=$1::uuid",[product.id,product.current_review_version_id||null,product.approved_review_version_id||null]);if(result.rowCount!==1)throw new Error(`Unable to restore review pointers for product ${product.id}`);updated+=1;}return updated;
}

export function buildMigrationPlan(exported:LoadedExport):JsonObject{
  const materialized:Record<string,number>={},skipped:Record<string,number>={};
  for(const source of SOURCE_ORDER){const rows=source==="profiles"?mergedProfiles(exported):exported.tables[source]||[],target=PRIMARY_TARGET[source];if(!target)continue;const compatible=rows.filter(row=>transformRow(source,row,new Map(),exported.manifest.exportedAt)!==null).length;materialized[`${source}->${target}`]=compatible;if(compatible!==rows.length)skipped[source]=rows.length-compatible;}
  const jobs=(exported.tables.generation_jobs||[]).filter(row=>row.id&&row.user_id);materialized["generation_jobs->ai_generation_jobs"]=jobs.length;
  materialized["ai_generation_admissions->ai_credit_reservations"]=(exported.tables.ai_generation_admissions||[]).filter(row=>jobs.some(job=>String(job.id)===String(row.generation_id))).length;
  materialized["generation_cost_events->ai_generation_cost_events"]=(exported.tables.generation_cost_events||[]).filter(row=>row.user_id&&jobs.some(job=>String(job.id)===String(row.generation_id))).length;
  materialized["ai_content_safety_events->ai_generation_safety_events"]=(exported.tables.ai_content_safety_events||[]).filter(row=>row.user_id).length;
  return{sourceRows:Object.fromEntries(Object.entries(exported.tables).map(([name,rows])=>[name,rows.length])),materialized,skipped,archivedRows:Object.values(exported.tables).reduce((total,rows)=>total+rows.length,0)+exported.users.length};
}

export async function migrateLegacyExport(exported:LoadedExport,environment:NodeJS.ProcessEnv=process.env):Promise<JsonObject>{
  const runtime=createPostgresRuntime(loadPostgresRuntimeConfiguration(environment),postgresSchemaMigrations),runId=randomUUID(),urlMap=new Map<string,string>();
  try{
    await runtime.initialize();const rollbackStorage=await uploadStorage(exported,environment,urlMap),keycloakUsers=buildKeycloakUsers(exported.users,exported.tables.profiles||[],exported.tables.stores||[]),profiles=mergedProfiles(exported),rowCounts={...Object.fromEntries(Object.entries(exported.tables).map(([name,rows])=>[name,rows.length])),"auth.users":exported.users.length},materializedCounts:Record<string,number>={};
    try{await runtime.database.run(async transaction=>{
      await transaction.query("insert into legacy_import_runs(id,source,source_manifest_sha256,started_at,status,row_counts,storage_counts) values($1,$2,$3,now(),'running',$4::jsonb,$5::jsonb)",[runId,exported.manifest.source,exported.manifestHash,JSON.stringify(rowCounts),JSON.stringify({objects:exported.storage.length})]);
      for(const user of exported.users)await transaction.query("insert into legacy_import_records(run_id,source_table,source_id,payload) values($1,'auth.users',$2,$3::jsonb)",[runId,sourceIdentity("auth.users",user),JSON.stringify(user)]);
      for(const source of SOURCE_ORDER){
        const rawRows=exported.tables[source]||[];for(const raw of rawRows)await transaction.query("insert into legacy_import_records(run_id,source_table,source_id,payload) values($1,$2,$3,$4::jsonb)",[runId,source,sourceIdentity(source,raw),JSON.stringify(raw)]);
        const target=PRIMARY_TARGET[source];if(!target)continue;const sourceRows=source==="profiles"?profiles:rawRows;if(!sourceRows.length)continue;
        const columns=await targetColumns(transaction,target);let inserted=0;for(const raw of orderedRows(source,sourceRows)){const transformed=transformRow(source,raw,urlMap,exported.manifest.exportedAt);if(!transformed)continue;await insertRow(transaction,target,transformed,columns);inserted+=1;}materializedCounts[`${source}->${target}`]=inserted;
      }
      for(const user of keycloakUsers){const attributes=user.attributes as {account_id:string[]},roles=user.realmRoles as string[];await transaction.query("insert into account_roles(user_id,role,source) values($1,$2,'identity_provider') on conflict(user_id,role) do update set active=true,source='identity_provider',updated_at=now()",[attributes.account_id[0],roles[0]||"consumer"]);}
      materializedCounts["products.review_pointers"]=await updateProductReviewPointers(transaction,exported.tables.products||[]);
      await materializeLegacyAi(transaction,exported.tables,urlMap,materializedCounts);
      await transaction.query("update legacy_import_runs set status='completed',completed_at=now() where id=$1",[runId]);
    });}catch(error){await rollbackStorage();throw error;}
    return{runId,rowCounts,materializedCounts,archivedRows:Object.values(exported.tables).reduce((total,rows)=>total+rows.length,0)+exported.users.length,storageObjects:exported.storage.length,manifestHash:exported.manifestHash};
  }finally{await runtime.close();}
}

function option(name:string):string|undefined{const index=process.argv.indexOf(name);return index>=0?process.argv[index+1]:undefined;}
async function main(){
  const input=option("--input"),output=path.resolve(option("--output")||".tmp/legacy-migration"),apply=process.argv.includes("--apply"),realm=option("--realm")||"ido",databaseName=option("--database-name");
  if(!input)throw new Error("Usage: node scripts/migrate-legacy-export.ts --input <export-directory> [--output <directory>] [--realm <realm>] [--database-name <name>] [--apply]");
  if(databaseName){if(!/^[a-z][a-z0-9_]{0,62}$/u.test(databaseName))throw new Error("Invalid PostgreSQL database name");const databaseUrl=new URL(String(process.env.DATABASE_URL||""));databaseUrl.pathname=`/${databaseName}`;process.env.DATABASE_URL=databaseUrl.toString();}
  const exported=await loadLegacyExport(input),keycloakUsers=buildKeycloakUsers(exported.users,exported.tables.profiles||[],exported.tables.stores||[]);await mkdir(output,{recursive:true});await writeFile(path.join(output,"keycloak-users.json"),`${JSON.stringify({realm,users:keycloakUsers},null,2)}\n`,"utf8");
  const report=apply?await migrateLegacyExport(exported):{dryRun:true,manifestHash:exported.manifestHash,users:keycloakUsers.length,storageObjects:exported.storage.length,...buildMigrationPlan(exported)};await writeFile(path.join(output,"migration-report.json"),`${JSON.stringify(report,null,2)}\n`,"utf8");process.stdout.write(`${JSON.stringify(report)}\n`);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(error=>{process.stderr.write(`${error instanceof Error?error.message:String(error)}\n`);process.exitCode=1;});
