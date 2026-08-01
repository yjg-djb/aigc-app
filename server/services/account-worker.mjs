import { createHash } from "node:crypto";

import { configured,SUPABASE_SECRET_KEY,SUPABASE_URL } from "../config.mjs";
import { supabaseRequest,supabaseRpc } from "../repositories/data.mjs";

function firstRecord(value) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

const ACCOUNT_EXPORT_PAGE_SIZE=500;

async function readAllAccountRows(table,{ select="*",filter,order }) {
  const rows=[];
  for (let offset=0;;offset+=ACCOUNT_EXPORT_PAGE_SIZE) {
    const page=await supabaseRequest(table,{
      query:`?select=${select}${filter ? `&${filter}` : ""}${order ? `&order=${order}` : ""}&limit=${ACCOUNT_EXPORT_PAGE_SIZE}&offset=${offset}`,
    });
    const records=Array.isArray(page) ? page : [];
    rows.push(...records);
    if (records.length<ACCOUNT_EXPORT_PAGE_SIZE) return rows;
  }
}

async function trustedRequest(path,{ method="GET",body,headers={} }={}) {
  const response=await fetch(`${SUPABASE_URL}${path}`,{
    method,
    headers:{ apikey:SUPABASE_SECRET_KEY,Authorization:`Bearer ${SUPABASE_SECRET_KEY}`,...headers },
    body,
  });
  if (!response.ok) {
    const payload=await response.json().catch(()=>null);
    const error=new Error(payload?.message || `Supabase trusted request failed (${response.status})`);
    error.statusCode=response.status;error.code=payload?.code;error.expose=false;
    throw error;
  }
  if (response.status===204) return null;
  return response.json().catch(()=>null);
}

async function accountExportDataset(userId) {
  const encoded=encodeURIComponent(userId);
  const [profile,preferences,addresses,favorites,cart,creations,generations,scenes,orders,notifications,notificationPreferences,searchHistory,comments,reactions,reports,followsAsFollower,followsAsCreator]=await Promise.all([
    supabaseRequest("profiles",{ query:`?select=id,display_name,avatar_url,bio,created_at,updated_at&id=eq.${encoded}&limit=1` }),
    supabaseRequest("account_preferences",{ query:`?select=auto_save_creations,publish_public_by_default,personalized_recommendations,analytics_consent,discoverable_profile,created_at,updated_at&user_id=eq.${encoded}&limit=1` }),
    readAllAccountRows("addresses",{ filter:`user_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    readAllAccountRows("favorites",{ select:"product_id,created_at",filter:`user_id=eq.${encoded}`,order:"created_at.asc,product_id.asc" }),
    readAllAccountRows("cart_items",{ select:"id,product_id,variant_id,quantity,created_at,updated_at",filter:`user_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    readAllAccountRows("creation_projects",{ filter:`user_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    readAllAccountRows("generation_jobs",{ select:"id,project_id,status,mode,model,prompt,input,image_url,error_message,created_at,completed_at",filter:`user_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    readAllAccountRows("display_scenes",{ filter:`user_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    readAllAccountRows("orders",{ select:"*,order_items(*)",filter:`user_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    readAllAccountRows("notifications",{ select:"id,type,category,title,body,data,is_read,created_at,read_at",filter:`user_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    supabaseRequest("notification_preferences",{ query:`?select=follow_enabled,interaction_enabled,include_message_preview,created_at,updated_at&user_id=eq.${encoded}&limit=1` }),
    readAllAccountRows("account_search_history",{ select:"id,query_text,resource_type,filters,searched_at",filter:`user_id=eq.${encoded}`,order:"searched_at.asc,id.asc" }),
    readAllAccountRows("content_comments",{ select:"id,creation_id,parent_id,body,moderation_status,created_at,updated_at",filter:`user_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    readAllAccountRows("content_reactions",{ select:"creation_id,reaction_kind,created_at",filter:`user_id=eq.${encoded}`,order:"created_at.asc,creation_id.asc,reaction_kind.asc" }),
    readAllAccountRows("content_reports",{ select:"id,resource_type,resource_id,category,details,status,created_at,updated_at",filter:`reporter_id=eq.${encoded}`,order:"created_at.asc,id.asc" }),
    readAllAccountRows("content_follows",{ select:"creator_id,created_at",filter:`follower_id=eq.${encoded}`,order:"created_at.asc,creator_id.asc" }),
    readAllAccountRows("content_follows",{ select:"follower_id,created_at",filter:`creator_id=eq.${encoded}`,order:"created_at.asc,follower_id.asc" }),
  ]);
  return {
    schema:"ido-account-export/v1",
    generated_at:new Date().toISOString(),
    subject:{ user_id:userId },
    profile:firstRecord(profile),
    preferences:firstRecord(preferences),
    addresses:addresses || [],
    favorites:favorites || [],
    cart_items:cart || [],
    creation_projects:creations || [],
    generation_jobs:generations || [],
    display_scenes:scenes || [],
    orders:orders || [],
    notifications:notifications || [],
    notification_preferences:firstRecord(notificationPreferences),
    search_history:searchHistory || [],
    content:{ comments:comments || [],reactions:reactions || [],reports:reports || [],following:followsAsFollower || [],followers:followsAsCreator || [] },
  };
}

async function uploadAccountExport(userId,jobId,json) {
  const objectPath=`${userId}/${jobId}.json`;
  await trustedRequest(`/storage/v1/object/account-exports/${objectPath}`,{
    method:"POST",
    headers:{ "Content-Type":"application/json; charset=utf-8","x-upsert":"false" },
    body:json,
  });
  return objectPath;
}

export async function createAccountExportSignedUrl(userId,jobId) {
  const rows=await supabaseRequest("account_data_export_jobs",{
    query:`?select=id,object_path,status,expires_at&user_id=eq.${encodeURIComponent(userId)}&id=eq.${encodeURIComponent(jobId)}&status=eq.ready&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`,
  });
  const job=rows?.[0];
  if (!job?.object_path) throw Object.assign(new Error("导出文件尚未准备好或已过期"),{ statusCode:409,code:"ACCOUNT_EXPORT_NOT_READY",expose:true });
  const result=await trustedRequest(`/storage/v1/object/sign/account-exports/${job.object_path}`,{
    method:"POST",headers:{ "Content-Type":"application/json" },body:JSON.stringify({ expiresIn:60 }),
  });
  const signedPath=result?.signedURL || result?.signedUrl;
  if (!signedPath) throw new Error("Account export signing returned no URL");
  return {
    url:signedPath.startsWith("http") ? signedPath : `${SUPABASE_URL}/storage/v1${signedPath.startsWith("/") ? "" : "/"}${signedPath}`,
    expires_at:new Date(Date.now()+60000).toISOString(),
  };
}

export async function processNextAccountExport({ workerId }) {
  if (!configured.database) return null;
  const job=firstRecord(await supabaseRpc("claim_account_data_export",{ p_worker_id:workerId,p_lease_seconds:300 }));
  if (!job) return null;
  try {
    const payload=await accountExportDataset(job.user_id);
    const json=JSON.stringify(payload,null,2);
    const sizeBytes=Buffer.byteLength(json,"utf8");
    const checksum=createHash("sha256").update(json,"utf8").digest("hex");
    const objectPath=await uploadAccountExport(job.user_id,job.id,json);
    await supabaseRpc("finish_account_data_export",{
      p_job_id:job.id,p_worker_id:workerId,p_object_path:objectPath,p_size_bytes:sizeBytes,p_checksum_sha256:checksum,p_error_code:null,
    });
    return { jobId:job.id,userId:job.user_id,status:"ready",sizeBytes };
  } catch (error) {
    await supabaseRpc("finish_account_data_export",{
      p_job_id:job.id,p_worker_id:workerId,p_object_path:null,p_size_bytes:null,p_checksum_sha256:null,p_error_code:String(error?.code || "ACCOUNT_EXPORT_FAILED").slice(0,120),
    }).catch(()=>undefined);
    error.accountExportJobId=job.id;
    throw error;
  }
}

async function removeStorageObject(bucket,objectPath) {
  if (!objectPath) return;
  const response=await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${objectPath}`,{
    method:"DELETE",headers:{ apikey:SUPABASE_SECRET_KEY,Authorization:`Bearer ${SUPABASE_SECRET_KEY}` },
  });
  if (!response.ok && response.status!==404) throw new Error(`Storage cleanup failed (${response.status})`);
}

async function deleteAccountOwnedObjects(userId) {
  const [profiles,exports]=await Promise.all([
    supabaseRequest("profiles",{ query:`?select=avatar_object_path&id=eq.${encodeURIComponent(userId)}&limit=1` }),
    readAllAccountRows("account_data_export_jobs",{ select:"object_path",filter:`user_id=eq.${encodeURIComponent(userId)}&object_path=not.is.null`,order:"requested_at.asc,id.asc" }),
  ]);
  const removals=[];
  if (profiles?.[0]?.avatar_object_path) removals.push(removeStorageObject("profile-avatars",profiles[0].avatar_object_path));
  for (const item of exports || []) if (item.object_path) removals.push(removeStorageObject("account-exports",item.object_path));
  await Promise.all(removals);
}

async function softDeleteAuthUser(userId) {
  const response=await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(userId)}`,{
    method:"DELETE",
    headers:{ apikey:SUPABASE_SECRET_KEY,Authorization:`Bearer ${SUPABASE_SECRET_KEY}`,"Content-Type":"application/json" },
    body:JSON.stringify({ should_soft_delete:true }),
  });
  if (!response.ok && response.status!==404) {
    const payload=await response.json().catch(()=>null);
    const error=new Error(payload?.message || `Auth user deletion failed (${response.status})`);
    error.statusCode=response.status;error.code=payload?.code;throw error;
  }
}

export async function processNextAccountDeletion({ workerId }) {
  if (!configured.database) return null;
  const request=firstRecord(await supabaseRpc("claim_due_account_deletion",{ p_worker_id:workerId,p_lease_seconds:300 }));
  if (!request) return null;
  let authDisabled=false;
  try {
    await deleteAccountOwnedObjects(request.user_id);
    await softDeleteAuthUser(request.user_id);
    authDisabled=true;
    await supabaseRpc("finish_account_deletion",{ p_request_id:request.id,p_worker_id:workerId,p_error_code:null });
    return { requestId:request.id,status:"completed" };
  } catch (error) {
    if (!authDisabled) {
      await supabaseRpc("finish_account_deletion",{ p_request_id:request.id,p_worker_id:workerId,p_error_code:String(error?.code || "ACCOUNT_DELETION_FAILED").slice(0,120) }).catch(()=>undefined);
    }
    error.accountDeletionRequestId=request.id;
    throw error;
  }
}
