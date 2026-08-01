import { decodeBearerClaims,requestUser } from "../auth.mjs";
import { configured,PRESENTATION_DEMO_ENABLED } from "../config.mjs";
import { readJsonBody,send } from "../http.mjs";
import { readLocalDb,supabaseRequest,supabaseRpc,writeLocalDb } from "../repositories/data.mjs";
import {
  accountPublicError,
  assertRecentAccountSession,
  cancelLocalAccountDeletion,
  getLocalAccountCenter,
  isAccountSchemaCompatibilityError,
  normalizeAccountPreferencesInput,
  normalizeAccountProfileInput,
  publicAccountCenter,
  publicAccountDeletion,
  publicAccountExport,
  publicAccountPreferences,
  publicAccountProfile,
  requestLocalAccountDeletion,
  requestLocalAccountExport,
  requireAccountUuid,
  updateLocalAccountPreferences,
  updateLocalAccountProfile,
} from "../services/account-lifecycle.mjs";
import { createAccountExportSignedUrl } from "../services/account-worker.mjs";

function isPresentationDemoRequest(req) {
  return PRESENTATION_DEMO_ENABLED && req.headers["x-zdy-presentation-demo"] === "1";
}

function firstRecord(value) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

function mappedAccountError(error) {
  const code=String(error?.message || error?.code || "").match(/ACCOUNT_[A-Z_]+/u)?.[0];
  const map={
    ACCOUNT_PROFILE_INVALID:["个人资料格式无效",400],
    ACCOUNT_AVATAR_URL_INVALID:["头像地址不安全",400],
    ACCOUNT_AVATAR_PATH_INVALID:["头像不属于当前账号",403],
    ACCOUNT_PROFILE_VERSION_CONFLICT:["个人资料已在其他设备更新，请重新载入",409],
    ACCOUNT_PREFERENCES_VERSION_CONFLICT:["偏好已在其他设备更新，请重新载入",409],
    ACCOUNT_IDEMPOTENCY_CONFLICT:["重复请求内容不一致，请重新操作",409],
    ACCOUNT_EXPORT_RATE_LIMITED:["24 小时内最多创建 3 次数据导出",429],
    ACCOUNT_DELETION_NOT_CANCELLABLE:["注销申请状态已变化，请重新载入",409],
    ACCOUNT_DELETION_STORE_OWNER:["请先完成店铺移交或关闭店铺，再注销账号",409],
    ACCOUNT_DELETION_PRIVILEGED_ACCOUNT:["请先撤销平台权限与备用接管资格，再注销账号",409],
    ACCOUNT_INACTIVE:["账号正在注销或已停用",409],
  };
  if (!code || !map[code]) return error;
  return accountPublicError(map[code][0],map[code][1],code);
}

async function withDemoSchemaFallback(req,operation,fallback) {
  try { return await operation(); }
  catch (error) {
    if (!(isPresentationDemoRequest(req) && isAccountSchemaCompatibilityError(error))) throw mappedAccountError(error);
    return fallback();
  }
}

async function getAccountCenter(req) {
  const user=await requestUser(req);
  if (configured.database) {
    return withDemoSchemaFallback(req,async()=>{
      const result=firstRecord(await supabaseRpc("get_account_center",{ p_user_id:user.id }));
      if (!result) throw accountPublicError("账号资料不存在",404,"ACCOUNT_PROFILE_NOT_FOUND");
      return publicAccountCenter(result);
    },async()=>getLocalAccountCenter(await readLocalDb(),user));
  }
  return getLocalAccountCenter(await readLocalDb(),user);
}

async function getPreferences(req) {
  const user=await requestUser(req);
  if (configured.database) {
    return withDemoSchemaFallback(req,async()=>{
      const rows=await supabaseRequest("account_preferences",{
        query:`?select=auto_save_creations,publish_public_by_default,personalized_recommendations,analytics_consent,discoverable_profile,version,updated_at&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      });
      return publicAccountPreferences(rows?.[0] || {});
    },async()=>getLocalAccountCenter(await readLocalDb(),user).preferences);
  }
  return getLocalAccountCenter(await readLocalDb(),user).preferences;
}

async function updateProfile(req) {
  const user=await requestUser(req);
  const input=normalizeAccountProfileInput(await readJsonBody(req),user.id);
  if (configured.database) {
    return withDemoSchemaFallback(req,async()=>publicAccountProfile(firstRecord(await supabaseRpc("update_account_profile",{
      p_user_id:user.id,p_expected_version:input.expected_version,p_display_name:input.display_name,p_bio:input.bio,
      p_avatar_url:input.avatar_url,p_avatar_object_path:input.avatar_object_path,p_idempotency_key:input.idempotency_key,
    }))),async()=>{
      const db=await readLocalDb();const result=updateLocalAccountProfile(db,user,input);await writeLocalDb(db);return result;
    });
  }
  const db=await readLocalDb();const result=updateLocalAccountProfile(db,user,input);await writeLocalDb(db);return result;
}

async function updatePreferences(req) {
  const user=await requestUser(req);
  const input=normalizeAccountPreferencesInput(await readJsonBody(req));
  if (configured.database) {
    return withDemoSchemaFallback(req,async()=>publicAccountPreferences(firstRecord(await supabaseRpc("update_account_preferences",{
      p_user_id:user.id,p_expected_version:input.expected_version,p_auto_save_creations:input.auto_save_creations,
      p_publish_public_by_default:input.publish_public_by_default,p_personalized_recommendations:input.personalized_recommendations,
      p_analytics_consent:input.analytics_consent,p_discoverable_profile:input.discoverable_profile,p_idempotency_key:input.idempotency_key,
    }))),async()=>{
      const db=await readLocalDb();const result=updateLocalAccountPreferences(db,user.id,input);await writeLocalDb(db);return result;
    });
  }
  const db=await readLocalDb();const result=updateLocalAccountPreferences(db,user.id,input);await writeLocalDb(db);return result;
}

async function requestExport(req) {
  const user=await requestUser(req);const body=await readJsonBody(req);
  assertRecentAccountSession(user,decodeBearerClaims(req),{ allowDemo:!configured.database || isPresentationDemoRequest(req) });
  const idempotencyKey=requireAccountUuid(body.idempotency_key,"幂等键");
  if (configured.database) return withDemoSchemaFallback(req,async()=>publicAccountExport(firstRecord(await supabaseRpc("request_account_data_export",{ p_user_id:user.id,p_idempotency_key:idempotencyKey }))),async()=>{
    const db=await readLocalDb();const result=requestLocalAccountExport(db,user.id);await writeLocalDb(db);return result;
  });
  const db=await readLocalDb();const result=requestLocalAccountExport(db,user.id);await writeLocalDb(db);return result;
}

async function downloadExport(req,jobId) {
  const user=await requestUser(req);
  assertRecentAccountSession(user,decodeBearerClaims(req),{ allowDemo:!configured.database || isPresentationDemoRequest(req) });
  if (configured.database) return createAccountExportSignedUrl(user.id,jobId);
  const center=getLocalAccountCenter(await readLocalDb(),user);
  const job=center.exports.find(item=>item.id===jobId && item.status==="ready");
  if (!job) throw accountPublicError("导出文件尚未准备好或已过期",409,"ACCOUNT_EXPORT_NOT_READY");
  return { filename:`ido-demo-account-${jobId}.json`,inline_data:{ schema:"ido-demo-account-export/v1",generated_at:new Date().toISOString(),account:center } };
}

async function requestDeletion(req) {
  const user=await requestUser(req);const body=await readJsonBody(req);
  assertRecentAccountSession(user,decodeBearerClaims(req),{ allowDemo:!configured.database || isPresentationDemoRequest(req) });
  const idempotencyKey=requireAccountUuid(body.idempotency_key,"幂等键");
  if (configured.database) return withDemoSchemaFallback(req,async()=>publicAccountDeletion(firstRecord(await supabaseRpc("request_account_deletion",{ p_user_id:user.id,p_idempotency_key:idempotencyKey }))),async()=>{
    const db=await readLocalDb();const result=requestLocalAccountDeletion(db,user.id);await writeLocalDb(db);return result;
  });
  const db=await readLocalDb();const result=requestLocalAccountDeletion(db,user.id);await writeLocalDb(db);return result;
}

async function cancelDeletion(req,requestId) {
  const user=await requestUser(req);const body=await readJsonBody(req);
  const expectedVersion=Math.max(1,Math.trunc(Number(body.expected_version || 0)));
  const idempotencyKey=requireAccountUuid(body.idempotency_key,"幂等键");
  if (configured.database) return withDemoSchemaFallback(req,async()=>publicAccountDeletion(firstRecord(await supabaseRpc("cancel_account_deletion",{ p_user_id:user.id,p_request_id:requestId,p_expected_version:expectedVersion,p_idempotency_key:idempotencyKey }))),async()=>{
    const db=await readLocalDb();const result=cancelLocalAccountDeletion(db,user.id,requestId,expectedVersion);await writeLocalDb(db);return result;
  });
  const db=await readLocalDb();const result=cancelLocalAccountDeletion(db,user.id,requestId,expectedVersion);await writeLocalDb(db);return result;
}

export async function handleAccountRoutes(req,res,url) {
  if (url.pathname==="/api/account" && req.method==="GET") return send(res,200,await getAccountCenter(req));
  if (url.pathname==="/api/account/profile" && req.method==="PATCH") return send(res,200,await updateProfile(req));
  if (url.pathname==="/api/account/preferences" && req.method==="GET") return send(res,200,await getPreferences(req));
  if (url.pathname==="/api/account/preferences" && req.method==="PATCH") return send(res,200,await updatePreferences(req));
  if (url.pathname==="/api/account/exports" && req.method==="POST") return send(res,202,await requestExport(req));
  const exportDownload=url.pathname.match(/^\/api\/account\/exports\/([0-9a-f-]{36})\/download$/iu);
  if (exportDownload && req.method==="POST") return send(res,200,await downloadExport(req,requireAccountUuid(exportDownload[1],"导出任务")));
  if (url.pathname==="/api/account/deletion" && req.method==="POST") return send(res,202,await requestDeletion(req));
  const deletion=url.pathname.match(/^\/api\/account\/deletion\/([0-9a-f-]{36})$/iu);
  if (deletion && req.method==="DELETE") return send(res,200,await cancelDeletion(req,requireAccountUuid(deletion[1],"注销申请")));
  return false;
}
