const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const HTTPS_URL_PATTERN=/^https:\/\/[^\s]{1,2039}$/iu;
const AVATAR_PATH_PATTERN=/^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,120}$/u;

export const DEFAULT_ACCOUNT_PREFERENCES=Object.freeze({
  auto_save_creations:true,
  publish_public_by_default:false,
  personalized_recommendations:true,
  analytics_consent:false,
  discoverable_profile:true,
  version:1,
  updated_at:null,
});

export function accountPublicError(message,statusCode=400,code="ACCOUNT_INPUT_INVALID") {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

export function requireAccountUuid(value,label="请求标识") {
  const normalized=String(value || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) throw accountPublicError(`${label}无效`,400,"ACCOUNT_ID_INVALID");
  return normalized;
}

function boundedText(value,{ label,max,required=false }) {
  const normalized=String(value ?? "").trim();
  if ((required && !normalized) || normalized.length>max) {
    throw accountPublicError(`${label}${required ? `需填写且不超过 ${max} 个字符` : `不能超过 ${max} 个字符`}`,400,"ACCOUNT_PROFILE_INVALID");
  }
  return normalized || null;
}

function requiredBoolean(value,label) {
  if (typeof value !== "boolean") throw accountPublicError(`${label}设置无效`,400,"ACCOUNT_PREFERENCES_INVALID");
  return value;
}

export function normalizeAccountProfileInput(body,userId) {
  const avatarUrl=boundedText(body?.avatar_url,{ label:"头像地址",max:2048 });
  const avatarObjectPath=boundedText(body?.avatar_object_path,{ label:"头像对象路径",max:160 });
  if (avatarUrl && !HTTPS_URL_PATTERN.test(avatarUrl)) {
    throw accountPublicError("头像必须使用安全的 HTTPS 地址",400,"ACCOUNT_AVATAR_URL_INVALID");
  }
  if (avatarObjectPath && (!AVATAR_PATH_PATTERN.test(avatarObjectPath) || !avatarObjectPath.startsWith(`${userId}/`))) {
    throw accountPublicError("头像必须保存在当前账号目录",400,"ACCOUNT_AVATAR_PATH_INVALID");
  }
  return {
    expected_version:Math.max(1,Math.trunc(Number(body?.expected_version || 0))),
    display_name:boundedText(body?.display_name,{ label:"昵称",max:40,required:true }),
    bio:boundedText(body?.bio,{ label:"个人简介",max:160 }),
    avatar_url:avatarUrl,
    avatar_object_path:avatarObjectPath,
    idempotency_key:requireAccountUuid(body?.idempotency_key,"幂等键"),
  };
}

export function normalizeAccountPreferencesInput(body) {
  return {
    expected_version:Math.max(1,Math.trunc(Number(body?.expected_version || 0))),
    auto_save_creations:requiredBoolean(body?.auto_save_creations,"自动保存"),
    publish_public_by_default:requiredBoolean(body?.publish_public_by_default,"默认公开"),
    personalized_recommendations:requiredBoolean(body?.personalized_recommendations,"个性化推荐"),
    analytics_consent:requiredBoolean(body?.analytics_consent,"使用分析"),
    discoverable_profile:requiredBoolean(body?.discoverable_profile,"公开搜索"),
    idempotency_key:requireAccountUuid(body?.idempotency_key,"幂等键"),
  };
}

function isoOrNull(value) {
  if (!value) return null;
  const parsed=new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

export function publicAccountProfile(record={}) {
  return {
    display_name:String(record.display_name || "用户").slice(0,40),
    bio:record.bio ? String(record.bio).slice(0,160) : null,
    avatar_url:record.avatar_url ? String(record.avatar_url).slice(0,2048) : null,
    avatar_object_path:record.avatar_object_path ? String(record.avatar_object_path).slice(0,160) : null,
    version:Math.max(1,Number(record.version ?? record.profile_version ?? 1)),
    account_status:["active","deletion_scheduled","deletion_executing","deleted"].includes(record.account_status) ? record.account_status : "active",
    updated_at:isoOrNull(record.updated_at),
  };
}

export function publicAccountPreferences(record={}) {
  return {
    auto_save_creations:record.auto_save_creations ?? true,
    publish_public_by_default:record.publish_public_by_default ?? false,
    personalized_recommendations:record.personalized_recommendations ?? true,
    analytics_consent:record.analytics_consent ?? false,
    discoverable_profile:record.discoverable_profile ?? true,
    version:Math.max(1,Number(record.version || 1)),
    updated_at:isoOrNull(record.updated_at),
  };
}

export function publicAccountExport(record={}) {
  const status=["pending","processing","ready","failed","cancelled","expired"].includes(record.status) ? record.status : "failed";
  return {
    id:requireAccountUuid(record.id,"导出任务"),
    status,
    format:"json",
    requested_at:isoOrNull(record.requested_at),
    completed_at:isoOrNull(record.completed_at),
    expires_at:isoOrNull(record.expires_at),
    size_bytes:record.size_bytes == null ? null : Math.max(0,Number(record.size_bytes)),
    error_code:record.error_code ? String(record.error_code).slice(0,120) : null,
  };
}

export function publicAccountDeletion(record) {
  if (!record?.id) return null;
  return {
    id:requireAccountUuid(record.id,"注销申请"),
    status:["scheduled","executing","cancelled","completed","failed"].includes(record.status) ? record.status : "failed",
    version:Math.max(1,Number(record.version || 1)),
    requested_at:isoOrNull(record.requested_at),
    scheduled_for:isoOrNull(record.scheduled_for),
    cancelled_at:isoOrNull(record.cancelled_at),
  };
}

export function publicAccountCenter(record={}) {
  return {
    profile:publicAccountProfile(record.profile || {}),
    preferences:publicAccountPreferences(record.preferences || {}),
    exports:Array.isArray(record.exports) ? record.exports.slice(0,5).map(publicAccountExport) : [],
    deletion:publicAccountDeletion(record.deletion),
  };
}

export function assertRecentAccountSession(user,claims,{ maxAgeSeconds=600,allowDemo=false }={}) {
  if (allowDemo) return;
  const subjectMatches=claims?.sub === user?.id;
  const acceptedMethods=new Set(["password","otp","totp","oauth","magiclink","sso/saml","email/signup"]);
  const latestAuthentication=Array.isArray(claims?.amr)
    ? Math.max(0,...claims.amr
      .filter(item=>item && acceptedMethods.has(String(item.method || "")))
      .map(item=>Number(item.timestamp || 0))
      .filter(Number.isFinite))
    : 0;
  const recentlyAuthenticated=latestAuthentication>0
    && Math.floor(Date.now()/1000)-latestAuthentication<=maxAgeSeconds;
  if (!subjectMatches || !recentlyAuthenticated) {
    throw accountPublicError("此操作需要最近 10 分钟内完成重新登录、验证码或 MFA 验证",403,"ACCOUNT_RECENT_AUTH_REQUIRED");
  }
}

export function isAccountSchemaCompatibilityError(error) {
  return ["PGRST202","PGRST205","42P01","42703","42883"].includes(String(error?.code || ""));
}

export function getLocalAccountCenter(db,user) {
  const userId=user.id;
  const profile=(db.accountProfiles || []).find(item=>item.id===userId) || {
    id:userId,
    display_name:user?.user_metadata?.display_name || user?.email?.split("@")[0] || "演示用户",
    avatar_url:user?.user_metadata?.avatar_url || null,
    avatar_object_path:null,
    bio:null,
    profile_version:1,
    account_status:"active",
    updated_at:new Date().toISOString(),
  };
  const preferences=(db.accountPreferences || []).find(item=>item.user_id===userId) || DEFAULT_ACCOUNT_PREFERENCES;
  const exports=(db.accountDataExportJobs || []).filter(item=>item.user_id===userId).sort((a,b)=>String(b.requested_at).localeCompare(String(a.requested_at))).slice(0,5);
  const deletion=(db.accountDeletionRequests || []).filter(item=>item.user_id===userId).sort((a,b)=>String(b.requested_at).localeCompare(String(a.requested_at)))[0] || null;
  return publicAccountCenter({ profile,preferences,exports,deletion });
}

export function updateLocalAccountProfile(db,user,input) {
  db.accountProfiles ||= [];
  const center=getLocalAccountCenter(db,user);
  if (center.profile.version!==input.expected_version) throw accountPublicError("资料已在其他设备更新，请重新载入",409,"ACCOUNT_PROFILE_VERSION_CONFLICT");
  const record={
    id:user.id,display_name:input.display_name,bio:input.bio,avatar_url:input.avatar_url,
    avatar_object_path:input.avatar_object_path,profile_version:center.profile.version+1,
    account_status:center.profile.account_status,updated_at:new Date().toISOString(),
  };
  const index=db.accountProfiles.findIndex(item=>item.id===user.id);
  if (index>=0) db.accountProfiles[index]={ ...db.accountProfiles[index],...record };
  else db.accountProfiles.unshift(record);
  return publicAccountProfile(record);
}

export function updateLocalAccountPreferences(db,userId,input) {
  db.accountPreferences ||= [];
  const current=db.accountPreferences.find(item=>item.user_id===userId) || DEFAULT_ACCOUNT_PREFERENCES;
  if (Number(current.version || 1)!==input.expected_version) throw accountPublicError("偏好已在其他设备更新，请重新载入",409,"ACCOUNT_PREFERENCES_VERSION_CONFLICT");
  const record={ user_id:userId,...input,version:Number(current.version || 1)+1,updated_at:new Date().toISOString() };
  delete record.expected_version;delete record.idempotency_key;
  const index=db.accountPreferences.findIndex(item=>item.user_id===userId);
  if (index>=0) db.accountPreferences[index]={ ...db.accountPreferences[index],...record };
  else db.accountPreferences.unshift(record);
  return publicAccountPreferences(record);
}

export function requestLocalAccountExport(db,userId) {
  db.accountDataExportJobs ||= [];
  const existing=db.accountDataExportJobs.find(item=>item.user_id===userId && ["pending","processing"].includes(item.status));
  if (existing) return publicAccountExport(existing);
  const now=new Date().toISOString();
  const record={ id:crypto.randomUUID(),user_id:userId,status:"ready",format:"json",requested_at:now,completed_at:now,expires_at:new Date(Date.now()+86400000).toISOString(),size_bytes:null,error_code:null };
  db.accountDataExportJobs.unshift(record);
  return publicAccountExport(record);
}

export function requestLocalAccountDeletion(db,userId) {
  db.accountDeletionRequests ||= [];
  const existing=db.accountDeletionRequests.find(item=>item.user_id===userId && ["scheduled","executing"].includes(item.status));
  if (existing) return publicAccountDeletion(existing);
  const now=new Date();
  const record={ id:crypto.randomUUID(),user_id:userId,status:"scheduled",version:1,requested_at:now.toISOString(),scheduled_for:new Date(now.getTime()+7*86400000).toISOString(),cancelled_at:null };
  db.accountDeletionRequests.unshift(record);
  return publicAccountDeletion(record);
}

export function cancelLocalAccountDeletion(db,userId,requestId,expectedVersion) {
  const index=(db.accountDeletionRequests || []).findIndex(item=>item.id===requestId && item.user_id===userId);
  const current=db.accountDeletionRequests?.[index];
  if (!current || current.status!=="scheduled" || Number(current.version)!==expectedVersion) throw accountPublicError("注销申请状态已变化，请重新载入",409,"ACCOUNT_DELETION_NOT_CANCELLABLE");
  const record={ ...current,status:"cancelled",version:Number(current.version)+1,cancelled_at:new Date().toISOString() };
  db.accountDeletionRequests[index]=record;
  return publicAccountDeletion(record);
}
