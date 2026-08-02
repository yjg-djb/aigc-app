import { createHash,randomUUID } from "node:crypto";
import { mkdir,stat,writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

type JsonObject=Record<string,unknown>;
type Bucket={id:string;name?:string;public?:boolean};
type StorageListEntry={name:string;id?:string|null;updated_at?:string;metadata?:{mimetype?:string;size?:number}|null};
type StorageObject={bucket:string;isPublic:boolean;key:string;updatedAt?:string;size:number;contentType?:string};

const SOURCE_TABLES=[
  "addresses","ai_content_safety_events","ai_generation_admissions","ai_worker_heartbeats","cart_items","category_attributes",
  "creation_assets","creation_projects","design_sessions","display_generation_sessions","display_scenes","favorites",
  "generation_cost_events","generation_jobs","inventory_movements","manufacturing_profiles","merchant_catalog_task_items",
  "merchant_catalog_tasks","notifications","order_fulfillments","order_items","orders","payments","product_categories",
  "product_review_versions","product_templates","product_variants","products","profiles","stores",
] as const;
const PAGE_SIZE=1000;
const ORDER_BY:Partial<Record<(typeof SOURCE_TABLES)[number],string>>={favorites:"user_id.asc,product_id.asc",ai_worker_heartbeats:"worker_id.asc"};
const VOLATILE_TABLES=new Set<(typeof SOURCE_TABLES)[number]>(["ai_worker_heartbeats"]);

function sha256(value:string|Buffer):string{return createHash("sha256").update(value).digest("hex");}
function option(name:string):string|undefined{const index=process.argv.indexOf(name);return index>=0?process.argv[index+1]:undefined;}
function asObjects(value:unknown,label:string):JsonObject[]{if(!Array.isArray(value)||value.some(item=>!item||typeof item!=="object"||Array.isArray(item)))throw new Error(`${label} must be an array of objects`);return value as JsonObject[];}
function safeRelative(root:string,relative:string):string{const resolved=path.resolve(root,relative),difference=path.relative(root,resolved);if(!difference||difference.startsWith(`..${path.sep}`)||difference===".."||path.isAbsolute(difference))throw new Error(`Unsafe export path: ${relative}`);return resolved;}
function encodeObjectPath(value:string):string{return value.split("/").map(encodeURIComponent).join("/");}
function jsonText(value:unknown):string{return `${JSON.stringify(value,null,2)}\n`;}

function sourceConfiguration(environment:NodeJS.ProcessEnv):{baseUrl:string;key:string;projectRef:string}{
  const baseUrl=String(environment.SUPABASE_URL||"").replace(/\/+$/u,""),key=String(environment.SUPABASE_SECRET_KEY||environment.SUPABASE_SERVICE_ROLE_KEY||"");
  if(!baseUrl||!key)throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) are required");
  const hostname=new URL(baseUrl).hostname,projectRef=hostname.split(".")[0]||"unknown-project";
  return{baseUrl,key,projectRef};
}

function requestHeaders(key:string,extra:Record<string,string>={}):Record<string,string>{return{apikey:key,Authorization:`Bearer ${key}`,"User-Agent":"aigc-migration-server/1.0",...extra};}
async function responseJson(response:Response,label:string):Promise<unknown>{if(!response.ok)throw new Error(`${label} failed with HTTP ${response.status}`);return response.json();}

async function fetchOpenApi(baseUrl:string,key:string):Promise<JsonObject>{
  const response=await fetch(`${baseUrl}/rest/v1/`,{headers:requestHeaders(key,{Accept:"application/openapi+json"})});
  const body=await responseJson(response,"Supabase OpenAPI");
  if(!body||typeof body!=="object"||Array.isArray(body))throw new Error("Supabase OpenAPI response is invalid");
  return body as JsonObject;
}

async function fetchTable(baseUrl:string,key:string,table:(typeof SOURCE_TABLES)[number]):Promise<JsonObject[]>{
  const rows:JsonObject[]=[];
  const order=ORDER_BY[table]||"id.asc";
  for(let offset=0;;offset+=PAGE_SIZE){
    const query=new URLSearchParams({select:"*",order});
    const response=await fetch(`${baseUrl}/rest/v1/${table}?${query}`,{headers:requestHeaders(key,{Prefer:"count=exact",Range:`${offset}-${offset+PAGE_SIZE-1}`,"Range-Unit":"items"})});
    const page=asObjects(await responseJson(response,`Supabase table ${table}`),table);
    rows.push(...page);
    if(page.length<PAGE_SIZE)break;
  }
  return rows;
}

function selectAuthUser(user:JsonObject):JsonObject{
  const allowed=["id","aud","role","email","email_confirmed_at","phone","phone_confirmed_at","confirmed_at","last_sign_in_at","app_metadata","user_metadata","raw_app_meta_data","raw_user_meta_data","created_at","updated_at","banned_until","deleted_at","is_anonymous"];
  return Object.fromEntries(allowed.filter(key=>user[key]!==undefined).map(key=>[key,user[key]]));
}

async function fetchAuthUsers(baseUrl:string,key:string):Promise<JsonObject[]>{
  const users:JsonObject[]=[];
  for(let page=1;;page+=1){
    const response=await fetch(`${baseUrl}/auth/v1/admin/users?page=${page}&per_page=${PAGE_SIZE}`,{headers:requestHeaders(key)});
    const body=await responseJson(response,"Supabase Auth users");
    if(!body||typeof body!=="object"||Array.isArray(body))throw new Error("Supabase Auth response is invalid");
    const pageUsers=asObjects((body as JsonObject).users,"auth users");
    users.push(...pageUsers.map(selectAuthUser));
    if(pageUsers.length<PAGE_SIZE)break;
  }
  users.sort((left,right)=>String(left.id).localeCompare(String(right.id)));
  if(new Set(users.map(user=>String(user.id))).size!==users.length)throw new Error("Supabase Auth export contains duplicate user ids");
  return users;
}

async function listStoragePage(baseUrl:string,key:string,bucket:string,prefix:string,offset:number):Promise<StorageListEntry[]>{
  const response=await fetch(`${baseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`,{
    method:"POST",headers:requestHeaders(key,{"Content-Type":"application/json"}),
    body:JSON.stringify({prefix,limit:PAGE_SIZE,offset,sortBy:{column:"name",order:"asc"}}),
  });
  return asObjects(await responseJson(response,`Supabase Storage list ${bucket}`),"storage entries") as StorageListEntry[];
}

async function listStorageObjects(baseUrl:string,key:string,bucket:string,isPublic:boolean,prefix=""):Promise<StorageObject[]>{
  const entries:StorageListEntry[]=[];
  for(let offset=0;;offset+=PAGE_SIZE){const page=await listStoragePage(baseUrl,key,bucket,prefix,offset);entries.push(...page);if(page.length<PAGE_SIZE)break;}
  const objects:StorageObject[]=[];
  for(const entry of entries){
    if(!entry.name||entry.name==="."||entry.name==="..")throw new Error(`Supabase Storage returned an unsafe name in ${bucket}`);
    const objectKey=prefix?`${prefix}/${entry.name}`:entry.name;
    if(entry.id)objects.push({bucket,isPublic,key:objectKey,updatedAt:entry.updated_at,size:Number(entry.metadata?.size||0),contentType:entry.metadata?.mimetype});
    else objects.push(...await listStorageObjects(baseUrl,key,bucket,isPublic,objectKey));
  }
  return objects;
}

async function fetchStorageInventory(baseUrl:string,key:string):Promise<StorageObject[]>{
  const response=await fetch(`${baseUrl}/storage/v1/bucket`,{headers:requestHeaders(key)}),buckets=asObjects(await responseJson(response,"Supabase Storage buckets"),"storage buckets") as Bucket[];
  const objects:StorageObject[]=[];
  for(const bucket of buckets.sort((left,right)=>left.id.localeCompare(right.id)))objects.push(...await listStorageObjects(baseUrl,key,bucket.id,Boolean(bucket.public)));
  return objects.sort((left,right)=>`${left.bucket}/${left.key}`.localeCompare(`${right.bucket}/${right.key}`));
}

async function downloadStorageObject(baseUrl:string,key:string,object:StorageObject):Promise<{bytes:Buffer;contentType:string}>{
  const response=await fetch(`${baseUrl}/storage/v1/object/${encodeURIComponent(object.bucket)}/${encodeObjectPath(object.key)}`,{headers:requestHeaders(key)});
  if(!response.ok)throw new Error(`Supabase Storage download failed with HTTP ${response.status}`);
  const bytes=Buffer.from(await response.arrayBuffer()),contentType=response.headers.get("content-type")||object.contentType||"application/octet-stream";
  if(object.size&&bytes.length!==object.size)throw new Error(`Supabase Storage size changed during export (${object.bucket})`);
  return{bytes,contentType};
}

async function ensureNewExternalDirectory(output:string):Promise<void>{
  const relative=path.relative(process.cwd(),output);
  if(!relative.startsWith(`..${path.sep}`)&&relative!=="..")throw new Error("Migration exports must be written outside the Git repository");
  try{await stat(output);throw new Error(`Export directory already exists: ${output}`);}catch(error){if(error instanceof Error&&"code" in error&&(error as NodeJS.ErrnoException).code==="ENOENT"){await mkdir(output,{recursive:true});return;}throw error;}
}

export async function exportSupabaseLegacy(outputDirectory:string,environment:NodeJS.ProcessEnv=process.env):Promise<JsonObject>{
  const output=path.resolve(outputDirectory),{baseUrl,key,projectRef}=sourceConfiguration(environment),exportId=randomUUID(),exportedAt=new Date().toISOString();
  await ensureNewExternalDirectory(output);
  const checksums:Record<string,string>={};
  const writeTracked=async(relative:string,value:string|Buffer):Promise<void>=>{const file=safeRelative(output,relative);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,value);checksums[relative.replace(/\\/gu,"/")]=sha256(value);};
  const openApi=await fetchOpenApi(baseUrl,key),definitions=(openApi.definitions||{}) as JsonObject,remoteTables=Object.keys(definitions).sort(),expected=[...SOURCE_TABLES].sort();
  if(JSON.stringify(remoteTables)!==JSON.stringify(expected))throw new Error(`Supabase table drift detected: expected ${expected.length}, received ${remoteTables.length}`);
  const sourceSchema=Object.fromEntries(SOURCE_TABLES.map(table=>{const definition=definitions[table] as JsonObject;return[table,{required:definition?.required||[],properties:definition?.properties||{}}];}));
  await writeTracked("source-schema.json",jsonText(sourceSchema));
  const users=await fetchAuthUsers(baseUrl,key);await writeTracked("auth-users.json",jsonText(users));
  const tables:Record<string,JsonObject[]>={},tableFiles:Record<string,string>={};
  for(const table of SOURCE_TABLES){const rows=await fetchTable(baseUrl,key,table);tables[table]=rows;const relative=`tables/${table}.json`;tableFiles[table]=relative;await writeTracked(relative,jsonText(rows));}
  const storageInventory=await fetchStorageInventory(baseUrl,key),storageManifest:JsonObject[]=[];
  for(const object of storageInventory){
    const downloaded=await downloadStorageObject(baseUrl,key,object),extension=path.extname(object.key).replace(/[^.a-zA-Z0-9]/gu,"").slice(0,16),relative=`storage/${object.bucket}/${sha256(object.key)}${extension}`;
    await writeTracked(relative,downloaded.bytes);
    const encoded=encodeObjectPath(object.key),canonical=`${baseUrl}/storage/v1/object`,sourceReferences=[object.key,`${object.bucket}/${object.key}`,`s3://${object.bucket}/${object.key}`,`${canonical}/public/${encodeURIComponent(object.bucket)}/${encoded}`,`${canonical}/authenticated/${encodeURIComponent(object.bucket)}/${encoded}`,`${canonical}/sign/${encodeURIComponent(object.bucket)}/${encoded}`];
    storageManifest.push({sourceBucket:object.bucket,sourceKey:object.key,sourceReferences,targetBucket:object.bucket,targetKey:`legacy/${projectRef}/${exportId}/${object.key}`,contentType:downloaded.contentType,localPath:relative,visibility:object.isPublic?"public":"private",size:downloaded.bytes.length,sha256:sha256(downloaded.bytes)});
  }
  await writeTracked("storage-manifest.json",jsonText(storageManifest));
  for(const table of SOURCE_TABLES){
    const latest=await fetchTable(baseUrl,key,table);
    if(VOLATILE_TABLES.has(table)){tables[table]=latest;await writeTracked(tableFiles[table],jsonText(latest));continue;}
    if(sha256(jsonText(latest))!==sha256(jsonText(tables[table])))throw new Error(`Supabase table changed during export: ${table}`);
  }
  const verificationUsers=await fetchAuthUsers(baseUrl,key);if(sha256(jsonText(verificationUsers))!==sha256(jsonText(users)))throw new Error("Supabase Auth users changed during export");
  const verificationStorage=await fetchStorageInventory(baseUrl,key);if(sha256(jsonText(verificationStorage))!==sha256(jsonText(storageInventory)))throw new Error("Supabase Storage inventory changed during export");
  const manifest={version:1,source:`supabase:${projectRef}`,exportedAt,exportId,usersFile:"auth-users.json",tables:tableFiles,storageFile:"storage-manifest.json",sourceSchemaFile:"source-schema.json",checksumsFile:"checksums.json",consistency:"optimistic-read-twice",volatileTables:[...VOLATILE_TABLES]};
  await writeTracked("manifest.json",jsonText(manifest));
  await writeFile(safeRelative(output,"checksums.json"),jsonText(checksums),"utf8");
  const report={source:`supabase:${projectRef}`,exportId,exportedAt,consistency:"optimistic-read-twice",volatileTables:[...VOLATILE_TABLES],users:users.length,rowCounts:Object.fromEntries(SOURCE_TABLES.map(table=>[table,tables[table].length])),storage:{objects:storageManifest.length,bytes:storageManifest.reduce((total,item)=>total+Number(item.size||0),0)},filesVerified:Object.keys(checksums).length};
  await writeFile(safeRelative(output,"export-report.json"),jsonText(report),"utf8");
  return report;
}

async function main(){const output=option("--output");if(!output)throw new Error("Usage: node --env-file=.env.local scripts/export-supabase-legacy.ts --output <external-directory>");const report=await exportSupabaseLegacy(output);process.stdout.write(`${JSON.stringify(report)}\n`);}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(error=>{process.stderr.write(`${error instanceof Error?error.message:String(error)}\n`);process.exitCode=1;});
