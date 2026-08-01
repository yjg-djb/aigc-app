import crypto from "node:crypto";

import { requirePlatformAdmin, requirePlatformPermission } from "../auth.mjs";
import { configured } from "../config.mjs";
import { readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb } from "../repositories/data.mjs";
import { PLATFORM_ROLE_PERMISSIONS } from "../services/platform-access.mjs";
import {
  buildPlatformOverviewFromCollections,
  isPlatformAdminReadSchemaUnavailable,
  normalizePlatformRoleAssignmentCheckedAt,
  normalizePlatformRoleAssignmentScope,
  normalizePlatformTakeoverCheckedAt,
  normalizePlatformTakeoverScope,
  platformAdminReadError,
  platformOverviewMetricsRecord,
  platformRoleAssignmentMatchesScope,
  platformRoleAssignmentRecord,
  platformTakeoverEligibilityRecord,
  platformTakeoverPlanMatchesScope,
  platformTakeoverPlanRecord,
} from "../services/platform-admin-read-model.mjs";
import {
  decodePlatformQueueCursor,
  encodePlatformQueueCursor,
  normalizePlatformQueuePageSize,
  paginatePlatformQueue,
} from "../services/platform-queue-pagination.mjs";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const AUDIT_FILTER_PATTERN = /^[a-z0-9_.:-]{1,80}$/u;
const AUDIT_RESOURCE_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/u;
const TAKEOVER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const AUDIT_REDACTED = "[已脱敏]";
const SENSITIVE_AUDIT_KEY = /(password|passcode|secret|token|authorization|cookie|phone|mobile|email|address|qualification_number|prompt|image|credential|totp|otp|key)$/iu;

function httpError(message, statusCode = 400, code) {
  return Object.assign(new Error(message), { statusCode, code });
}

function parseIsoDate(value, label) {
  if (!value) return "";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw httpError(`${label}不正确`);
  return new Date(timestamp).toISOString();
}

export function sanitizeAuditValue(value, depth = 0) {
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.slice(0, 500);
  if (depth >= 4) return "[内容已截断]";
  if (Array.isArray(value)) return value.slice(0, 20).map(item => sanitizeAuditValue(item, depth + 1));
  if (!value || typeof value !== "object") return String(value).slice(0, 500);
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([key, item]) => [
    key,
    SENSITIVE_AUDIT_KEY.test(key) ? AUDIT_REDACTED : sanitizeAuditValue(item, depth + 1),
  ]));
}

function sanitizeAuditEvent(event) {
  return {
    id:event.id,
    actor_id:event.actor_id || null,
    permission:String(event.permission || ""),
    action:String(event.action || ""),
    resource_type:String(event.resource_type || ""),
    resource_id:event.resource_id ? String(event.resource_id).slice(0, 128) : null,
    reason:String(event.reason || "").slice(0, 500),
    before_state:sanitizeAuditValue(event.before_state || {}),
    after_state:sanitizeAuditValue(event.after_state || {}),
    metadata:sanitizeAuditValue(event.metadata || {}),
    created_at:event.created_at,
  };
}

function encodeAuditCursor(event) {
  return Buffer.from(JSON.stringify({ createdAt:event.created_at, id:event.id }), "utf8").toString("base64url");
}

export function parseAuditQuery(searchParams) {
  const parsedLimit = Number(searchParams.get("limit") || 40);
  if (!Number.isInteger(parsedLimit)) throw httpError("分页数量不正确");
  const limit = Math.min(100, Math.max(1, parsedLimit));
  const readFilter = (name, pattern, label) => {
    const value = String(searchParams.get(name) || "").trim();
    if (value && !pattern.test(value)) throw httpError(`${label}筛选值不正确`);
    return value;
  };
  const filters = {
    permission:readFilter("permission", AUDIT_FILTER_PATTERN, "权限"),
    action:readFilter("action", AUDIT_FILTER_PATTERN, "操作"),
    resourceType:readFilter("resource_type", AUDIT_FILTER_PATTERN, "资源类型"),
    resourceId:readFilter("resource_id", AUDIT_RESOURCE_PATTERN, "资源 ID"),
    actorId:readFilter("actor_id", UUID_PATTERN, "操作者"),
    from:parseIsoDate(searchParams.get("from"), "开始时间"),
    to:parseIsoDate(searchParams.get("to"), "结束时间"),
  };
  if (filters.from && filters.to && Date.parse(filters.from) > Date.parse(filters.to)) throw httpError("开始时间不能晚于结束时间");
  let cursor = null;
  const rawCursor = String(searchParams.get("cursor") || "").trim();
  if (rawCursor) {
    try {
      const decoded = JSON.parse(Buffer.from(rawCursor, "base64url").toString("utf8"));
      if (!UUID_PATTERN.test(String(decoded?.id || "")) || !Number.isFinite(Date.parse(decoded?.createdAt))) throw new Error("invalid");
      cursor = { id:String(decoded.id).toLowerCase(), createdAt:new Date(decoded.createdAt).toISOString() };
    } catch {
      throw httpError("审计分页游标不正确");
    }
  }
  return { limit, filters, cursor };
}

function auditQueryString({ limit, filters, cursor }) {
  const params = new URLSearchParams();
  params.set("select", "id,actor_id,permission,action,resource_type,resource_id,reason,before_state,after_state,metadata,created_at");
  params.set("order", "created_at.desc,id.desc");
  params.set("limit", String(limit + 1));
  if (filters.permission) params.set("permission", `eq.${filters.permission}`);
  if (filters.action) params.set("action", `eq.${filters.action}`);
  if (filters.resourceType) params.set("resource_type", `eq.${filters.resourceType}`);
  if (filters.resourceId) params.set("resource_id", `eq.${filters.resourceId}`);
  if (filters.actorId) params.set("actor_id", `eq.${filters.actorId}`);
  if (filters.from) params.append("created_at", `gte.${filters.from}`);
  if (filters.to) params.append("created_at", `lte.${filters.to}`);
  if (cursor) params.set("or", `(created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id}))`);
  return `?${params.toString()}`;
}

function filterLocalAuditEvents(items, { filters, cursor }) {
  return [...items].filter(item => {
    if (filters.permission && item.permission !== filters.permission) return false;
    if (filters.action && item.action !== filters.action) return false;
    if (filters.resourceType && item.resource_type !== filters.resourceType) return false;
    if (filters.resourceId && item.resource_id !== filters.resourceId) return false;
    if (filters.actorId && item.actor_id !== filters.actorId) return false;
    if (filters.from && Date.parse(item.created_at) < Date.parse(filters.from)) return false;
    if (filters.to && Date.parse(item.created_at) > Date.parse(filters.to)) return false;
    if (cursor) {
      const created = Date.parse(item.created_at);
      const cursorCreated = Date.parse(cursor.createdAt);
      if (created > cursorCreated || (created === cursorCreated && String(item.id) >= cursor.id)) return false;
    }
    return true;
  }).sort((left,right) => Date.parse(right.created_at) - Date.parse(left.created_at) || String(right.id).localeCompare(String(left.id)));
}

function hashTakeoverToken(token) {
  return crypto.createHash("sha256").update(token,"utf8").digest("hex");
}

async function loadPlatformOverview() {
  if (!configured.database) {
    const db = await readLocalDb();
    return buildPlatformOverviewFromCollections({
      stores:db.stores || [],
      products:db.products || [],
      orders:db.orders || [],
      afterSales:db.afterSaleRequests || [],
      adjustments:db.settlementAdjustments || [],
      generations:db.generations || [],
      contentReports:db.contentReports || [],
    });
  }
  try {
    const rows=await supabaseRequest("rpc/get_platform_overview_metrics_v1",{ method:"POST",body:{} });
    return platformOverviewMetricsRecord(Array.isArray(rows) ? rows[0] : rows);
  } catch (error) {
    if (isPlatformAdminReadSchemaUnavailable(error)) {
      throw platformAdminReadError("平台总览数据库读模型尚未就绪",503,"PLATFORM_OVERVIEW_SCHEMA_UNAVAILABLE");
    }
    throw error;
  }
}

async function getDatabasePlatformRoleAssignment(assignmentId) {
  try {
    const rows=await supabaseRequest("rpc/get_platform_admin_role_assignment_v1",{
      method:"POST",body:{ p_assignment_id:assignmentId },
    });
    const assignment=Array.isArray(rows) ? rows[0] : rows;
    if (!assignment) {
      throw platformAdminReadError("管理员授权记录不存在",503,"PLATFORM_ROLE_ASSIGNMENT_READ_MODEL_INVALID");
    }
    return platformRoleAssignmentRecord(assignment);
  } catch (error) {
    if (isPlatformAdminReadSchemaUnavailable(error)) {
      throw platformAdminReadError("管理员授权数据库读模型尚未就绪",503,"PLATFORM_ROLE_ASSIGNMENT_SCHEMA_UNAVAILABLE");
    }
    throw error;
  }
}

async function getDatabasePlatformTakeoverPlan(planId) {
  try {
    const rows=await supabaseRequest("rpc/get_platform_admin_takeover_plan_v1",{
      method:"POST",body:{ p_plan_id:planId },
    });
    const plan=Array.isArray(rows) ? rows[0] : rows;
    if (!plan) {
      throw platformAdminReadError("备用接管计划不存在",503,"PLATFORM_TAKEOVER_READ_MODEL_INVALID");
    }
    return platformTakeoverPlanRecord(plan);
  } catch (error) {
    if (isPlatformAdminReadSchemaUnavailable(error)) {
      throw platformAdminReadError("备用接管数据库读模型尚未就绪",503,"PLATFORM_TAKEOVER_SCHEMA_UNAVAILABLE");
    }
    throw error;
  }
}

export async function handlePlatformAdminRoutes(req, res, url) {
  if (url.pathname === "/api/admin/access" && req.method === "GET") {
    const { user, access } = await requirePlatformPermission(req, "platform.dashboard.read");
    return send(res, 200, {
      ...access,
      aal:"aal2",
      authenticatedAt:user.last_sign_in_at || null,
    });
  }
  if (url.pathname === "/api/admin/overview" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.dashboard.read");
    return send(res, 200, await loadPlatformOverview());
  }
  if (url.pathname === "/api/admin/roles" && req.method === "GET") {
    const { user } = await requirePlatformPermission(req, "platform.roles.manage");
    const scope=normalizePlatformRoleAssignmentScope(url.searchParams.get("scope"));
    const limit=normalizePlatformQueuePageSize(url.searchParams.get("limit"));
    const checkedAt=normalizePlatformRoleAssignmentCheckedAt(url.searchParams.get("checked_at"));
    const cursorScope=`platform-role-assignments:${scope}:${checkedAt}`;
    const cursor=decodePlatformQueueCursor(url.searchParams.get("cursor"),cursorScope);
    if (configured.database) {
      try {
        const rows=await supabaseRequest("rpc/list_platform_admin_role_assignments_v1",{
          method:"POST",
          body:{
            p_scope:scope,p_checked_at:checkedAt,p_before_at:cursor?.at || null,
            p_before_id:cursor?.id || null,p_limit:limit + 1,
          },
        });
        const page=(rows || []).map(platformRoleAssignmentRecord);
        const hasMore=page.length > limit;
        const items=page.slice(0,limit);
        const last=hasMore ? items.at(-1) : null;
        return send(res,200,{
          items,has_more:hasMore,checked_at:checkedAt,
          next_cursor:last ? encodePlatformQueueCursor({ scope:cursorScope,at:last.created_at,id:last.id }) : null,
        });
      } catch (error) {
        if (isPlatformAdminReadSchemaUnavailable(error)) {
          throw platformAdminReadError("管理员授权数据库读模型尚未就绪",503,"PLATFORM_ROLE_ASSIGNMENT_SCHEMA_UNAVAILABLE");
        }
        throw error;
      }
    }
    const db = await readLocalDb();
    const rawItems = db.platformAdminRoleAssignments?.length ? db.platformAdminRoleAssignments : [{
      id:`local-super-admin:${user.id}`,
      user_id:user.id,
      role:"super_admin",
      status:"active",
      reason:"本地开发管理员",
      expires_at:null,
      created_at:checkedAt,
      revoked_at:null,
      profiles:{ display_name:"本地超级管理员", avatar_url:null },
    }];
    const scopedItems=rawItems.map(platformRoleAssignmentRecord)
      .filter(item => platformRoleAssignmentMatchesScope(item,scope,checkedAt));
    const page=paginatePlatformQueue(scopedItems,{ cursor,limit,getAt:item => item.created_at });
    return send(res,200,{
      items:page.items,has_more:page.hasMore,checked_at:checkedAt,
      next_cursor:page.last ? encodePlatformQueueCursor({ scope:cursorScope,at:page.last.created_at,id:page.last.id }) : null,
    });
  }
  if (url.pathname === "/api/admin/roles" && req.method === "POST") {
    const { user:actor } = await requirePlatformPermission(req, "platform.roles.manage");
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    const role = String(body.role || "");
    const targetUserId = String(body.user_id || "").trim();
    const reason = String(body.reason || "").trim();
    const rawExpiresAt = body.expires_at ? String(body.expires_at) : "";
    const sourceEventKey = String(body.idempotency_key || "").trim();
    if (!UUID_PATTERN.test(targetUserId) || !UUID_PATTERN.test(sourceEventKey)) throw Object.assign(new Error("用户 ID 或幂等键不正确"), { statusCode:400 });
    if (!Object.hasOwn(PLATFORM_ROLE_PERMISSIONS, role) || !["assign","revoke"].includes(action)) throw Object.assign(new Error("管理员角色操作不正确"), { statusCode:400 });
    if (reason.length < 4 || reason.length > 500) throw Object.assign(new Error("请填写 4 至 500 个字符的操作原因"), { statusCode:400 });
    if (rawExpiresAt && Number.isNaN(Date.parse(rawExpiresAt))) throw Object.assign(new Error("角色到期时间不正确"), { statusCode:400 });
    const expiresAt = rawExpiresAt ? new Date(rawExpiresAt).toISOString() : null;
    if (action === "assign" && expiresAt && Date.parse(expiresAt) <= Date.now()) throw Object.assign(new Error("角色到期时间必须晚于当前时间"), { statusCode:400 });
    let assignment;
    if (configured.database) {
      const assignmentId = await supabaseRequest("rpc/change_platform_admin_role_idempotent", { method:"POST", body:{
        p_actor_id:actor.id, p_target_user_id:targetUserId, p_role:role, p_action:action,
        p_reason:reason, p_expires_at:expiresAt, p_source_event_key:sourceEventKey,
      } });
      const id = Array.isArray(assignmentId) ? assignmentId[0] : assignmentId;
      assignment = await getDatabasePlatformRoleAssignment(id);
    } else {
      const db = await readLocalDb();
      db.platformAdminRoleAssignments ||= [];
      db.platformAdminAuditEvents ||= [];
      const replay = db.platformAdminAuditEvents.find(item => item.source_event_key === sourceEventKey);
      if (replay) {
        if (replay.action !== `admin_role.${action}` || replay.resource_id !== targetUserId || replay.metadata?.role !== role) throw Object.assign(new Error("幂等键已用于其他角色操作"), { statusCode:409 });
        assignment = db.platformAdminRoleAssignments.find(item => item.id === replay.after_state?.assignment_id);
        return send(res, 200, platformRoleAssignmentRecord(assignment));
      }
      const index = db.platformAdminRoleAssignments.findIndex(item => item.user_id === targetUserId && item.role === role);
      const current = index >= 0 ? db.platformAdminRoleAssignments[index] : null;
      if (action === "revoke") {
        if (!current || current.status !== "active") throw Object.assign(new Error("角色状态已变化，请刷新后重试"), { statusCode:409 });
        const activeSuperAdmins = db.platformAdminRoleAssignments.filter(item => item.role === "super_admin" && item.status === "active" && (!item.expires_at || Date.parse(item.expires_at) > Date.now())).length;
        if (role === "super_admin" && activeSuperAdmins <= 1) throw Object.assign(new Error("不能撤销最后一名有效超级管理员"), { statusCode:409 });
        assignment = { ...current, status:"revoked", revoked_at:new Date().toISOString(), reason };
        db.platformAdminRoleAssignments[index] = assignment;
      } else {
        assignment = { ...(current || {}), id:current?.id || crypto.randomUUID(), user_id:targetUserId, role, status:"active", assigned_by:actor.id, reason, expires_at:expiresAt, created_at:current?.created_at || new Date().toISOString(), revoked_at:null, profiles:current?.profiles || null };
        if (index >= 0) db.platformAdminRoleAssignments[index] = assignment;
        else db.platformAdminRoleAssignments.unshift(assignment);
      }
      db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(), actor_id:actor.id, permission:"platform.roles.manage", action:`admin_role.${action}`, resource_type:"platform_admin", resource_id:targetUserId, source_event_key:sourceEventKey, reason, before_state:current || {}, after_state:{ assignment_id:assignment.id, status:assignment.status, expires_at:assignment.expires_at }, metadata:{ role }, created_at:new Date().toISOString() });
      await writeLocalDb(db);
    }
    return send(res, 200, platformRoleAssignmentRecord(assignment));
  }
  if (url.pathname === "/api/admin/takeover-plans" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.roles.manage");
    const scope=normalizePlatformTakeoverScope(url.searchParams.get("scope"));
    const limit=normalizePlatformQueuePageSize(url.searchParams.get("limit"));
    const checkedAt=normalizePlatformTakeoverCheckedAt(url.searchParams.get("checked_at"));
    const cursorScope=`platform-takeover-plans:${scope}:${checkedAt}`;
    const cursor=decodePlatformQueueCursor(url.searchParams.get("cursor"),cursorScope);
    if (configured.database) {
      try {
        const rows=await supabaseRequest("rpc/list_platform_admin_takeover_plans_v1",{
          method:"POST",
          body:{
            p_scope:scope,p_checked_at:checkedAt,p_before_at:cursor?.at || null,
            p_before_id:cursor?.id || null,p_limit:limit + 1,
          },
        });
        const page=(rows || []).map(platformTakeoverPlanRecord);
        const hasMore=page.length > limit;
        const items=page.slice(0,limit);
        const last=hasMore ? items.at(-1) : null;
        return send(res,200,{
          items,has_more:hasMore,checked_at:checkedAt,
          next_cursor:last ? encodePlatformQueueCursor({ scope:cursorScope,at:last.created_at,id:last.id }) : null,
        });
      } catch (error) {
        if (isPlatformAdminReadSchemaUnavailable(error)) {
          throw platformAdminReadError("备用接管数据库读模型尚未就绪",503,"PLATFORM_TAKEOVER_SCHEMA_UNAVAILABLE");
        }
        throw error;
      }
    }
    const db = await readLocalDb();
    const scopedItems=(db.platformAdminTakeoverPlans || []).map(platformTakeoverPlanRecord)
      .filter(item => platformTakeoverPlanMatchesScope(item,scope,checkedAt));
    const page=paginatePlatformQueue(scopedItems,{ cursor,limit,getAt:item => item.created_at });
    return send(res,200,{
      items:page.items,has_more:page.hasMore,checked_at:checkedAt,
      next_cursor:page.last ? encodePlatformQueueCursor({ scope:cursorScope,at:page.last.created_at,id:page.last.id }) : null,
    });
  }
  if (url.pathname === "/api/admin/takeover-plans" && req.method === "POST") {
    const { user:actor } = await requirePlatformPermission(req, "platform.roles.manage");
    const body = await readJsonBody(req, 32 * 1024);
    const action = String(body.action || "");
    const sourceEventKey = String(body.idempotency_key || "").trim();
    const reason = String(body.reason || "").trim();
    if (!UUID_PATTERN.test(sourceEventKey)) throw httpError("幂等键不正确");
    if (reason.length < 4 || reason.length > 500) throw httpError("请填写 4 至 500 个字符的操作原因");
    if (action === "arm") {
      const candidateUserId = String(body.candidate_user_id || "").trim().toLowerCase();
      const token = String(body.activation_token || "").trim();
      const expiresAt = parseIsoDate(body.expires_at, "接管计划到期时间");
      if (!UUID_PATTERN.test(candidateUserId)) throw httpError("备用管理员用户 ID 不正确");
      if (candidateUserId === actor.id) throw httpError("备用接管人不能是当前操作者本人");
      if (!TAKEOVER_TOKEN_PATTERN.test(token)) throw httpError("一次性接管凭证不正确");
      const expiresMs = Date.parse(expiresAt) - Date.now();
      if (expiresMs < 15 * 60 * 1000 || expiresMs > 30 * 24 * 60 * 60 * 1000) throw httpError("接管计划有效期必须在 15 分钟至 30 天之间");
      const tokenHash = hashTakeoverToken(token);
      const tokenLast4 = token.slice(-4);
      let plan;
      if (configured.database) {
        const planId = await supabaseRequest("rpc/create_platform_admin_takeover_plan_idempotent", { method:"POST", body:{
          p_actor_id:actor.id,p_candidate_user_id:candidateUserId,p_token_hash:tokenHash,p_token_last4:tokenLast4,
          p_reason:reason,p_expires_at:expiresAt,p_source_event_key:sourceEventKey,
        } });
        const id = Array.isArray(planId) ? planId[0] : planId;
        plan = await getDatabasePlatformTakeoverPlan(id);
      } else {
        const db = await readLocalDb();
        db.platformAdminTakeoverPlans ||= [];
        db.platformAdminAuditEvents ||= [];
        const replay = db.platformAdminAuditEvents.find(item => item.source_event_key === sourceEventKey);
        if (replay) {
          const replayPlan = db.platformAdminTakeoverPlans.find(item => item.id === replay.after_state?.plan_id);
          if (replay.action !== "backup_takeover.arm" || replay.resource_id !== candidateUserId || replay.metadata?.token_last4 !== tokenLast4 || replayPlan?.token_hash !== tokenHash) throw httpError("幂等键已用于其他接管操作",409,"BACKUP_TAKEOVER_IDEMPOTENCY_CONFLICT");
          plan = replayPlan;
        } else {
          if (db.platformAdminTakeoverPlans.some(item => item.candidate_user_id === candidateUserId && item.status === "armed")) throw httpError("该备用管理员已有待生效的接管计划",409,"BACKUP_TAKEOVER_ALREADY_ARMED");
          plan = { id:crypto.randomUUID(),candidate_user_id:candidateUserId,status:"armed",token_hash:tokenHash,token_last4:tokenLast4,created_by:actor.id,reason,expires_at:expiresAt,source_event_key:sourceEventKey,created_at:new Date().toISOString(),activated_at:null,activated_by:null,revoked_at:null,revoked_by:null,profiles:null };
          db.platformAdminTakeoverPlans.unshift(plan);
          db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission:"platform.roles.manage",action:"backup_takeover.arm",resource_type:"backup_takeover",resource_id:candidateUserId,source_event_key:sourceEventKey,reason,before_state:{},after_state:{plan_id:plan.id,status:"armed",expires_at:expiresAt},metadata:{token_last4:tokenLast4},created_at:new Date().toISOString() });
          await writeLocalDb(db);
        }
      }
      return send(res, 200, { ...(configured.database ? plan : platformTakeoverPlanRecord(plan)), activation_token:token });
    }
    if (action === "revoke") {
      const planId = String(body.plan_id || "").trim().toLowerCase();
      if (!UUID_PATTERN.test(planId)) throw httpError("接管计划 ID 不正确");
      let plan;
      if (configured.database) {
        await supabaseRequest("rpc/revoke_platform_admin_takeover_plan_idempotent", { method:"POST", body:{ p_actor_id:actor.id,p_plan_id:planId,p_reason:reason,p_source_event_key:sourceEventKey } });
        plan = await getDatabasePlatformTakeoverPlan(planId);
      } else {
        const db = await readLocalDb();
        db.platformAdminTakeoverPlans ||= [];
        db.platformAdminAuditEvents ||= [];
        const replay = db.platformAdminAuditEvents.find(item => item.source_event_key === sourceEventKey);
        if (replay) {
          if (replay.action !== "backup_takeover.revoke" || replay.resource_id !== planId) throw httpError("幂等键已用于其他接管操作",409,"BACKUP_TAKEOVER_IDEMPOTENCY_CONFLICT");
          plan = db.platformAdminTakeoverPlans.find(item => item.id === planId);
        } else {
          const index = db.platformAdminTakeoverPlans.findIndex(item => item.id === planId);
          if (index < 0 || db.platformAdminTakeoverPlans[index].status !== "armed") throw httpError("接管计划状态已变化，请刷新后重试",409,"BACKUP_TAKEOVER_STATE_CONFLICT");
          plan = { ...db.platformAdminTakeoverPlans[index],status:"revoked",revoked_at:new Date().toISOString(),revoked_by:actor.id };
          db.platformAdminTakeoverPlans[index] = plan;
          db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission:"platform.roles.manage",action:"backup_takeover.revoke",resource_type:"backup_takeover",resource_id:planId,source_event_key:sourceEventKey,reason,before_state:{status:"armed",candidate_user_id:plan.candidate_user_id,expires_at:plan.expires_at},after_state:{status:"revoked"},metadata:{},created_at:new Date().toISOString() });
          await writeLocalDb(db);
        }
      }
      return send(res, 200, configured.database ? plan : platformTakeoverPlanRecord(plan));
    }
    throw httpError("备用接管操作不正确");
  }
  if (url.pathname === "/api/admin/takeover-eligibility" && req.method === "GET") {
    const user = await requirePlatformAdmin(req);
    const checkedAt=normalizePlatformTakeoverCheckedAt(url.searchParams.get("checked_at"));
    if (configured.database) {
      try {
        const rows=await supabaseRequest("rpc/list_platform_admin_takeover_eligibility_v1",{
          method:"POST",body:{ p_candidate_user_id:user.id,p_checked_at:checkedAt,p_limit:3 },
        });
        return send(res,200,{ items:(rows || []).map(row => platformTakeoverEligibilityRecord(row,checkedAt)),checked_at:checkedAt });
      } catch (error) {
        if (isPlatformAdminReadSchemaUnavailable(error)) {
          throw platformAdminReadError("备用接管资格读模型尚未就绪",503,"PLATFORM_TAKEOVER_SCHEMA_UNAVAILABLE");
        }
        throw error;
      }
    }
    const db = await readLocalDb();
    const items=(db.platformAdminTakeoverPlans || [])
      .filter(item => item.candidate_user_id === user.id && item.status === "armed" && Date.parse(item.expires_at) > Date.parse(checkedAt))
      .sort((left,right) => String(right.created_at).localeCompare(String(left.created_at)) || String(right.id).localeCompare(String(left.id)))
      .slice(0,3)
      .map(item => platformTakeoverEligibilityRecord(item,checkedAt));
    return send(res,200,{ items,checked_at:checkedAt });
  }
  if (url.pathname === "/api/admin/takeover-activate" && req.method === "POST") {
    const user = await requirePlatformAdmin(req);
    const body = await readJsonBody(req, 8 * 1024);
    const token = String(body.activation_token || "").trim();
    const sourceEventKey = String(body.idempotency_key || "").trim();
    if (!TAKEOVER_TOKEN_PATTERN.test(token) || !UUID_PATTERN.test(sourceEventKey)) throw httpError("接管凭证或幂等键不正确");
    const tokenHash = hashTakeoverToken(token);
    let plan;
    if (configured.database) {
      try {
        const planId=await supabaseRequest("rpc/activate_platform_admin_takeover_idempotent_v2", { method:"POST", body:{ p_candidate_user_id:user.id,p_token_hash:tokenHash,p_source_event_key:sourceEventKey } });
        const id=Array.isArray(planId) ? planId[0] : planId;
        plan=await getDatabasePlatformTakeoverPlan(id);
      } catch (error) {
        if (isPlatformAdminReadSchemaUnavailable(error)) {
          throw platformAdminReadError("备用接管数据库读模型尚未就绪",503,"PLATFORM_TAKEOVER_SCHEMA_UNAVAILABLE");
        }
        throw error;
      }
    } else {
      const db = await readLocalDb();
      db.platformAdminTakeoverPlans ||= [];
      db.platformAdminRoleAssignments ||= [];
      db.platformAdminAuditEvents ||= [];
      const replay = db.platformAdminAuditEvents.find(item => item.source_event_key === sourceEventKey);
      if (!replay) {
        const index = db.platformAdminTakeoverPlans.findIndex(item => item.candidate_user_id === user.id && item.token_hash === tokenHash);
        const currentPlan = db.platformAdminTakeoverPlans[index];
        if (!currentPlan || currentPlan.status !== "armed" || Date.parse(currentPlan.expires_at) <= Date.now()) throw httpError("接管凭证无效、已使用或已过期",403,"BACKUP_TAKEOVER_NOT_AVAILABLE");
        const assignmentIndex = db.platformAdminRoleAssignments.findIndex(item => item.user_id === user.id && item.role === "super_admin");
        const assignment = { ...(assignmentIndex >= 0 ? db.platformAdminRoleAssignments[assignmentIndex] : {}),id:assignmentIndex >= 0 ? db.platformAdminRoleAssignments[assignmentIndex].id : crypto.randomUUID(),user_id:user.id,role:"super_admin",status:"active",assigned_by:user.id,reason:"备用管理员一次性接管",expires_at:null,revoked_at:null,created_at:assignmentIndex >= 0 ? db.platformAdminRoleAssignments[assignmentIndex].created_at : new Date().toISOString() };
        if (assignmentIndex >= 0) db.platformAdminRoleAssignments[assignmentIndex] = assignment;
        else db.platformAdminRoleAssignments.unshift(assignment);
        db.platformAdminTakeoverPlans[index] = { ...currentPlan,status:"activated",activated_at:new Date().toISOString(),activated_by:user.id,activation_event_key:sourceEventKey };
        db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:user.id,permission:"platform.roles.takeover",action:"backup_takeover.activate",resource_type:"backup_takeover",resource_id:currentPlan.id,source_event_key:sourceEventKey,reason:currentPlan.reason,before_state:{status:"armed",expires_at:currentPlan.expires_at},after_state:{status:"activated",assignment_id:assignment.id},metadata:{token_last4:currentPlan.token_last4},created_at:new Date().toISOString() });
        await writeLocalDb(db);
      } else if (replay.action !== "backup_takeover.activate" || replay.actor_id !== user.id) throw httpError("幂等键已用于其他接管操作",409,"BACKUP_TAKEOVER_IDEMPOTENCY_CONFLICT");
      const planId=replay?.resource_id || db.platformAdminAuditEvents.find(item => item.source_event_key === sourceEventKey)?.resource_id;
      plan=platformTakeoverPlanRecord(db.platformAdminTakeoverPlans.find(item => item.id === planId));
    }
    return send(res, 200, { activated:true,plan });
  }
  if (url.pathname === "/api/admin/audit-events" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.audit.read");
    const query = parseAuditQuery(url.searchParams);
    let rows;
    if (configured.database) rows = await supabaseRequest("platform_admin_audit_events", { query:auditQueryString(query) });
    else {
      const db = await readLocalDb();
      rows = filterLocalAuditEvents(db.platformAdminAuditEvents || [],query).slice(0,query.limit + 1);
    }
    const hasMore = rows.length > query.limit;
    const items = rows.slice(0,query.limit).map(sanitizeAuditEvent);
    return send(res, 200, { items, nextCursor:hasMore && items.length ? encodeAuditCursor(items.at(-1)) : null });
  }
  return false;
}
