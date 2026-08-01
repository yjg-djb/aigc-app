import crypto from "node:crypto";
import { requestUserId, requirePlatformPermission } from "../auth.mjs";
import { configured } from "../config.mjs";
import { readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb } from "../repositories/data.mjs";
import { requireSocialResourceId } from "../services/content-interactions.mjs";
import { publicationAppealRecord } from "../services/content-publication.mjs";
import {
  decodePlatformQueueCursor,
  encodePlatformQueueCursor,
  normalizePlatformQueuePageSize,
  paginatePlatformQueue,
} from "../services/platform-queue-pagination.mjs";

const RESOURCE_TYPES = new Set(["creation","comment"]);
const REPORT_CATEGORIES = new Set(["illegal","abuse","infringement","spam","privacy","misleading","other"]);
const MODERATION_STATUSES = new Set(["active","reviewing","hidden"]);
const PUBLICATION_STATUSES = new Set(["private","pending_review","published","rejected","deleted"]);
const MODERATION_ACTIONS = new Set(["start_review","hide","dismiss","restore","appeal_reject"]);
const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9:_-]{8,120}$/u;
const CASE_RESOURCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const CONTENT_SAFETY_SCHEMA_ERROR_CODES = new Set(["PGRST202","PGRST204","PGRST205","42P01","42703","42883"]);
let localSafetyMutationTail=Promise.resolve();

function publicError(message,statusCode=400,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function fingerprint(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function reportSourceEventKey(userId,idempotencyKey) {
  return `content-report:${crypto.createHash("sha256").update(`${userId}|${idempotencyKey}`).digest("hex")}`;
}

function withLocalSafetyMutation(work) {
  const current=localSafetyMutationTail.then(work,work);
  localSafetyMutationTail=current.catch(() => undefined);
  return current;
}

export function publicReportRecord(report) {
  return {
    id:report.id,
    resource_type:report.resource_type,
    resource_id:report.resource_id,
    category:report.category,
    status:report.status,
    created_at:report.created_at,
  };
}

function translateReportFailure(error) {
  const message=String(error?.message || "");
  if (message.includes("CONTENT_REPORT_IDEMPOTENCY_CONFLICT")) return publicError("幂等键已用于其他举报",409,"CONTENT_REPORT_IDEMPOTENCY_CONFLICT");
  if (message.includes("CONTENT_REPORT_ALREADY_PENDING")) return publicError("你已举报过该内容，平台正在处理",409,"CONTENT_REPORT_ALREADY_PENDING");
  if (message.includes("CONTENT_REPORT_SELF_INVALID")) return publicError("不能举报自己发布的内容",400,"CONTENT_REPORT_SELF_INVALID");
  if (message.includes("CONTENT_RESOURCE_NOT_REPORTABLE")) return publicError("内容不存在或当前不可举报",404,"CONTENT_RESOURCE_NOT_REPORTABLE");
  if (message.includes("CONTENT_REPORT_RATE_LIMITED")) return Object.assign(publicError("举报提交过于频繁，请稍后重试",429,"CONTENT_REPORT_RATE_LIMITED"),{ retryable:true,retryAfterSeconds:3600 });
  if (message.includes("CONTENT_REPORT_INVALID")) return publicError("举报类型、内容或幂等键不完整",400,"CONTENT_REPORT_INVALID");
  return error;
}

function publicImage(value) {
  const image = String(value || "").trim();
  return /^https?:\/\//i.test(image) ? image : null;
}

function requireCaseResourceId(value) {
  let id;
  try { id=decodeURIComponent(String(value || "")); }
  catch { throw publicError("内容标识无效",400,"CONTENT_CASE_RESOURCE_INVALID"); }
  if (!CASE_RESOURCE_ID_PATTERN.test(id)) throw publicError("内容标识无效",400,"CONTENT_CASE_RESOURCE_INVALID");
  return id;
}

function publicModerationEvent(item) {
  return {
    id:item.id,
    resource_type:item.resource_type,
    resource_id:item.resource_id,
    actor_role:["consumer","platform","system"].includes(item.actor_role) ? item.actor_role : "system",
    action:item.action,
    from_status:String(item.from_status || ""),
    to_status:String(item.to_status || ""),
    reason:String(item.reason || "").slice(0,2000),
    created_at:item.created_at,
  };
}

function contentCaseSummary(item) {
  return { ...item,events:[] };
}

function publicActiveReport(report) {
  if (!report || typeof report !== "object" || Array.isArray(report)) return null;
  return {
    id:String(report.id || ""),
    resource_type:String(report.resource_type || ""),
    resource_id:String(report.resource_id || ""),
    category:String(report.category || "other"),
    details:String(report.details || "").slice(0,1000),
    status:String(report.status || ""),
    resolution:report.resolution ? String(report.resolution).slice(0,1000) : null,
    created_at:report.created_at,
    updated_at:report.updated_at,
    resolved_at:report.resolved_at || null,
  };
}

function publicActiveAppeal(appeal) {
  if (!appeal || typeof appeal !== "object" || Array.isArray(appeal)) return null;
  return {
    id:String(appeal.id || ""),
    resource_type:String(appeal.resource_type || ""),
    resource_id:String(appeal.resource_id || ""),
    reason:String(appeal.reason || "").slice(0,1000),
    status:String(appeal.status || ""),
    resolution_note:appeal.resolution_note ? String(appeal.resolution_note).slice(0,1000) : null,
    reviewed_at:appeal.reviewed_at || null,
    created_at:appeal.created_at,
    updated_at:appeal.updated_at,
  };
}

function contentSafetyQueueUnavailable(cause) {
  const code=String(cause?.code || "");
  const message=String(cause?.message || "");
  return CONTENT_SAFETY_SCHEMA_ERROR_CODES.has(code)
    || (/list_content_safety_cases_v1|content safety/i.test(message) && /does not exist|schema cache/i.test(message));
}

async function contentSafetyQueueRpc(body) {
  try {
    return await supabaseRequest("rpc/list_content_safety_cases_v1",{ method:"POST",body });
  } catch (cause) {
    if (contentSafetyQueueUnavailable(cause)) {
      throw publicError("内容安全队列正在升级，请稍后重试",503,"CONTENT_SAFETY_QUEUE_SCHEMA_UNAVAILABLE");
    }
    throw cause;
  }
}

function contentSafetyCaseFromQueueRow(row) {
  const resourceType=String(row?.resource_type || "");
  const resourceId=String(row?.resource_id || "");
  const id=`${resourceType}:${resourceId}`;
  const createdAt=String(row?.created_at || "");
  const moderationStatus=String(row?.moderation_status || "");
  const publicationStatus=row?.publication_status === null || row?.publication_status === undefined ? null : String(row.publication_status);
  if (!RESOURCE_TYPES.has(resourceType) || !CASE_RESOURCE_ID_PATTERN.test(resourceId)
    || String(row?.case_id || "") !== id || !Number.isFinite(new Date(createdAt).getTime())
    || !MODERATION_STATUSES.has(moderationStatus)
    || (publicationStatus !== null && !PUBLICATION_STATUSES.has(publicationStatus))) {
    throw publicError("内容安全队列返回了不兼容的数据",503,"CONTENT_SAFETY_QUEUE_SCHEMA_UNAVAILABLE");
  }
  const activeReport=publicActiveReport(row.active_report);
  const activeAppeal=publicActiveAppeal(row.active_appeal);
  const activePublicationAppeal=publicationAppealRecord(row.active_publication_appeal);
  if ((activeReport && (
      activeReport.resource_type !== resourceType || activeReport.resource_id !== resourceId
      || !REPORT_CATEGORIES.has(activeReport.category) || !["pending","under_review"].includes(activeReport.status)
    )) || (activeAppeal && (
      activeAppeal.resource_type !== resourceType || activeAppeal.resource_id !== resourceId || activeAppeal.status !== "pending"
    )) || (activePublicationAppeal && (
      resourceType !== "creation" || activePublicationAppeal.creation_id !== resourceId || activePublicationAppeal.status !== "pending"
    ))) {
    throw publicError("内容安全队列返回了不兼容的数据",503,"CONTENT_SAFETY_QUEUE_SCHEMA_UNAVAILABLE");
  }
  return {
    id,
    resource_type:resourceType,
    resource_id:resourceId,
    owner_id:row.owner_id || null,
    title:String(row.title || "未命名内容").slice(0,200),
    body:String(row.body || "").slice(0,1000),
    image_url:publicImage(row.image_url),
    publication_status:publicationStatus,
    moderation_status:moderationStatus,
    moderation_reason:row.moderation_reason ? String(row.moderation_reason).slice(0,1000) : null,
    created_at:createdAt,
    reports:activeReport ? [activeReport] : [],
    appeals:activeAppeal ? [activeAppeal] : [],
    publication_appeals:activePublicationAppeal ? [activePublicationAppeal] : [],
    events:[],
    active_report:activeReport,
    active_appeal:activeAppeal,
    active_publication_appeal:activePublicationAppeal,
  };
}

function resourceSnapshot(resource, resourceType, creationsById) {
  if (resourceType === "creation") {
    const payload = resource.payload && typeof resource.payload === "object" ? resource.payload : {};
    const item = payload.item && typeof payload.item === "object" ? payload.item : {};
    return {
      title:String(resource.public_title || resource.title || item.title || "未命名作品"),
      body:String(resource.public_body || item.story || item.desc || payload.story || "").slice(0,500),
      image_url:publicImage(item.img || payload.imageUrl),
    };
  }
  return { title:`评论 · ${creationsById.get(resource.creation_id)?.title || "关联作品"}`, body:String(resource.body || "").slice(0,1000), image_url:null };
}

function groupByResource(items) {
  const grouped = new Map();
  for (const item of items || []) {
    const key = `${item.resource_type}:${item.resource_id}`;
    const rows = grouped.get(key) || [];
    rows.push(item);
    grouped.set(key,rows);
  }
  return grouped;
}

export function buildContentSafetyCases({ creations = [], comments = [], reports = [], appeals = [], events = [], publicationAppeals = [] }) {
  const creationsById = new Map(creations.map(item => [item.id,item]));
  const reportsByResource = groupByResource(reports);
  const appealsByResource = groupByResource(appeals);
  const eventsByResource = groupByResource(events);
  const publicationAppealsByCreation = new Map();
  for (const appeal of publicationAppeals || []) {
    const rows=publicationAppealsByCreation.get(appeal.creation_id) || [];
    rows.push(publicationAppealRecord(appeal));
    publicationAppealsByCreation.set(appeal.creation_id,rows);
  }
  const resources = [...creations.map(item => ({ ...item,resource_type:"creation" })),...comments.map(item => ({ ...item,resource_type:"comment" }))];
  return resources.map(resource => {
    const key = `${resource.resource_type}:${resource.id}`;
    const resourceReports = [...(reportsByResource.get(key) || [])].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)));
    const resourceAppeals = [...(appealsByResource.get(key) || [])].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)));
    const history = [...(eventsByResource.get(key) || [])].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)));
    const publicationAppealRows=resource.resource_type === "creation" ? [...(publicationAppealsByCreation.get(resource.id) || [])].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at))) : [];
    return { id:key,resource_type:resource.resource_type,resource_id:resource.id,owner_id:resource.user_id || null,publication_status:resource.publication_status || null,moderation_status:resource.moderation_status || "active",moderation_reason:resource.moderation_reason || null,created_at:resource.created_at,...resourceSnapshot(resource,resource.resource_type,creationsById),reports:resourceReports,appeals:resourceAppeals,publication_appeals:publicationAppealRows,events:history,active_report:resourceReports.find(item => ["pending","under_review"].includes(item.status)) || null,active_appeal:resourceAppeals.find(item => item.status === "pending") || null,active_publication_appeal:publicationAppealRows.find(item => item.status === "pending") || null };
  }).filter(item => item.reports.length || item.appeals.length || item.publication_appeals.length || item.moderation_status !== "active" || item.publication_status === "pending_review");
}

function matchesQueue(item,queue) {
  if (queue === "reported") return item.active_report?.status === "pending";
  if (queue === "reviewing") return item.publication_status === "pending_review" || item.active_report?.status === "under_review" || item.moderation_status === "reviewing";
  if (queue === "hidden") return item.moderation_status === "hidden";
  if (queue === "appealed") return Boolean(item.active_appeal || item.active_publication_appeal);
  if (queue === "resolved") return !item.active_report && !item.active_appeal && !item.active_publication_appeal && (item.reports.some(report => ["resolved","dismissed"].includes(report.status)) || item.publication_appeals.some(appeal => ["approved","rejected","superseded"].includes(appeal.status)));
  return true;
}

async function loadContentSafetyData({ includeEvents=false }={}) {
  const db = await readLocalDb();
  return { creations:db.creations || [],comments:db.contentComments || [],reports:db.contentReports || [],appeals:db.contentModerationAppeals || [],events:includeEvents ? db.contentModerationEvents || [] : [],publicationAppeals:db.contentPublicationAppeals || [] };
}

async function loadContentSafetyCases(options) {
  return buildContentSafetyCases(await loadContentSafetyData(options));
}

async function loadDatabaseContentSafetyPage({ queue,resourceType,resourceId=null,cursor=null,limit }) {
  const rows=await contentSafetyQueueRpc({
    p_queue:queue,
    p_resource_type:resourceType,
    p_resource_id:resourceId,
    p_before_at:cursor?.at ?? null,
    p_before_id:cursor?.id ?? null,
    p_limit:limit + (resourceId ? 0 : 1),
  });
  if (!Array.isArray(rows)) throw publicError("内容安全队列返回了不兼容的数据",503,"CONTENT_SAFETY_QUEUE_SCHEMA_UNAVAILABLE");
  const hasMore=!resourceId && rows.length > limit;
  const items=rows.slice(0,limit).map(contentSafetyCaseFromQueueRow);
  return { items,hasMore };
}

function localResource(db,resourceType,resourceId) {
  const collection = resourceType === "creation" ? db.creations : db.contentComments;
  const index = collection.findIndex(item => item.id === resourceId);
  return { collection,index,item:index >= 0 ? collection[index] : null };
}

async function loadContentCaseEventPage(resourceType,resourceId,{ cursor,limit,scope }) {
  if (configured.database) {
    const table=resourceType === "creation" ? "creation_projects" : "content_comments";
    const resource=(await supabaseRequest(table,{ query:`?select=id&id=eq.${encodeURIComponent(resourceId)}&limit=1` }))?.[0];
    if (!resource) throw publicError("内容案件不存在",404,"CONTENT_CASE_NOT_FOUND");
    const cursorFilter=cursor
      ? `&or=${encodeURIComponent(`(created_at.lt.${cursor.at},and(created_at.eq.${cursor.at},id.lt.${cursor.id}))`)}`
      : "";
    const rows=await supabaseRequest("content_moderation_events",{
      query:`?select=id,resource_type,resource_id,actor_role,action,from_status,to_status,reason,created_at&resource_type=eq.${resourceType}&resource_id=eq.${encodeURIComponent(resourceId)}${cursorFilter}&order=created_at.desc,id.desc&limit=${limit + 1}`,
    });
    const hasMore=(rows || []).length > limit;
    const items=(rows || []).slice(0,limit).map(publicModerationEvent);
    return { items,hasMore,nextCursor:hasMore && items.length ? encodePlatformQueueCursor({ scope,at:items.at(-1).created_at,id:items.at(-1).id }) : null };
  }
  const db=await readLocalDb();
  if (!localResource(db,resourceType,resourceId).item) throw publicError("内容案件不存在",404,"CONTENT_CASE_NOT_FOUND");
  const matching=(db.contentModerationEvents || []).filter(item => item.resource_type === resourceType && item.resource_id === resourceId);
  const page=paginatePlatformQueue(matching,{ cursor,limit,getAt:item => item.created_at });
  const items=page.items.map(publicModerationEvent);
  return { items,hasMore:page.hasMore,nextCursor:page.hasMore && items.length ? encodePlatformQueueCursor({ scope,at:items.at(-1).created_at,id:items.at(-1).id }) : null };
}

export async function handleContentSafetyRoutes(req,res,url) {
  if (url.pathname === "/api/content/reports" && req.method === "POST") {
    const reporterId = await requestUserId(req);
    const body = await readJsonBody(req);
    const resourceType = String(body.resource_type || ""), resourceId = requireSocialResourceId(body.resource_id,"内容"), category = String(body.category || ""), details = String(body.details || "").normalize("NFKC").trim().slice(0,1000), idempotencyKey = String(body.idempotency_key || "").trim();
    if (!RESOURCE_TYPES.has(resourceType) || !REPORT_CATEGORIES.has(category) || !IDEMPOTENCY_PATTERN.test(idempotencyKey) || (category === "other" && details.length < 4)) throw publicError("举报类型、内容或幂等键不完整",400,"CONTENT_REPORT_INVALID");
    const requestFingerprint=fingerprint({ action:"content_report",resourceType,resourceId,category,details });
    const sourceEventKey = reportSourceEventKey(reporterId,idempotencyKey);
    let report;
    if (configured.database) {
      try {
        const result = await supabaseRequest("rpc/submit_content_report_v2_idempotent",{ method:"POST",body:{ p_resource_type:resourceType,p_resource_id:resourceId,p_reporter_id:reporterId,p_category:category,p_details:details,p_request_fingerprint:requestFingerprint,p_source_event_key:sourceEventKey } });
        const reportId = Array.isArray(result) ? result[0] : result;
        report = (await supabaseRequest("content_reports",{ query:`?select=id,resource_type,resource_id,category,status,created_at&id=eq.${encodeURIComponent(reportId)}&limit=1` }))?.[0];
      } catch (error) { throw translateReportFailure(error); }
    } else {
      report=await withLocalSafetyMutation(async () => {
        const db = await readLocalDb();
        db.contentReports ||= [];db.contentModerationEvents ||= [];
        const replay = db.contentReports.find(item => item.source_event_key === sourceEventKey);
        if (replay) {
          if (replay.reporter_id !== reporterId || replay.resource_type !== resourceType || replay.resource_id !== resourceId || replay.request_fingerprint !== requestFingerprint) throw publicError("幂等键已用于其他举报",409,"CONTENT_REPORT_IDEMPOTENCY_CONFLICT");
          return replay;
        }
        const resource = localResource(db,resourceType,resourceId);
        const reportable=resource.item && (resourceType === "creation" ? resource.item.publication_status === "published" : resource.item.status === "published") && resource.item.moderation_status === "active";
        if (!reportable) throw publicError("内容不存在或当前不可举报",404,"CONTENT_RESOURCE_NOT_REPORTABLE");
        if (resource.item.user_id === reporterId) throw publicError("不能举报自己发布的内容",400,"CONTENT_REPORT_SELF_INVALID");
        if (db.contentReports.some(item => item.reporter_id === reporterId && item.resource_type === resourceType && item.resource_id === resourceId && ["pending","under_review"].includes(item.status))) throw publicError("你已举报过该内容，平台正在处理",409,"CONTENT_REPORT_ALREADY_PENDING");
        const now = new Date();
        if (db.contentReports.filter(item => item.reporter_id === reporterId && now.getTime()-new Date(item.created_at).getTime() <= 3600000).length >= 20) throw Object.assign(publicError("举报提交过于频繁，请稍后重试",429,"CONTENT_REPORT_RATE_LIMITED"),{ retryable:true,retryAfterSeconds:3600 });
        const timestamp=now.toISOString();
        const created = { id:crypto.randomUUID(),reporter_id:reporterId,resource_type:resourceType,resource_id:resourceId,category,details,status:"pending",assigned_to:null,resolution:null,request_fingerprint:requestFingerprint,source_event_key:sourceEventKey,created_at:timestamp,updated_at:timestamp,resolved_at:null };
        db.contentReports.unshift(created);
        db.contentModerationEvents.unshift({ id:crypto.randomUUID(),resource_type:resourceType,resource_id:resourceId,actor_id:reporterId,actor_role:"consumer",action:"report_submit",from_status:resource.item.moderation_status || "active",to_status:resource.item.moderation_status || "active",reason:category,report_id:created.id,appeal_id:null,source_event_key:`${sourceEventKey}:event`,metadata:{ category },created_at:timestamp });
        await writeLocalDb(db);
        return created;
      });
    }
    return send(res,201,publicReportRecord(report));
  }

  if (url.pathname === "/api/content/appeals" && req.method === "POST") {
    const submitterId = await requestUserId(req);
    const body = await readJsonBody(req);
    const resourceType = String(body.resource_type || ""),resourceId = String(body.resource_id || ""),reason = String(body.reason || "").trim(),idempotencyKey = String(body.idempotency_key || "").trim();
    if (!RESOURCE_TYPES.has(resourceType) || !resourceId || reason.length < 4 || !idempotencyKey) throw Object.assign(new Error("申诉内容或幂等键不完整"),{ statusCode:400 });
    const sourceEventKey = `content-appeal:${submitterId}:${idempotencyKey}`;
    let appeal;
    if (configured.database) {
      const result = await supabaseRequest("rpc/submit_content_appeal_idempotent",{ method:"POST",body:{ p_resource_type:resourceType,p_resource_id:resourceId,p_submitter_id:submitterId,p_reason:reason,p_source_event_key:sourceEventKey } });
      const appealId = Array.isArray(result) ? result[0] : result;
      appeal = (await supabaseRequest("content_moderation_appeals",{ query:`?select=*&id=eq.${encodeURIComponent(appealId)}&limit=1` }))?.[0];
    } else {
      const db = await readLocalDb();
      const replay = db.contentModerationAppeals.find(item => item.source_event_key === sourceEventKey);
      if (replay) return send(res,200,replay);
      const resource = localResource(db,resourceType,resourceId);
      if (!resource.item || resource.item.user_id !== submitterId || resource.item.moderation_status !== "hidden" || db.contentModerationAppeals.some(item => item.resource_type === resourceType && item.resource_id === resourceId && item.status === "pending")) throw Object.assign(new Error("当前内容不能申诉或已有待处理申诉"),{ statusCode:409 });
      const now = new Date().toISOString();
      appeal = { id:crypto.randomUUID(),resource_type:resourceType,resource_id:resourceId,submitted_by:submitterId,reason,status:"pending",reviewed_by:null,reviewed_at:null,resolution_note:null,source_event_key:sourceEventKey,created_at:now,updated_at:now };
      db.contentModerationAppeals.unshift(appeal);
      db.contentModerationEvents.unshift({ id:crypto.randomUUID(),resource_type:resourceType,resource_id:resourceId,actor_id:submitterId,actor_role:"consumer",action:"appeal_submit",from_status:"hidden",to_status:"hidden",reason,report_id:null,appeal_id:appeal.id,source_event_key:`${sourceEventKey}:event`,metadata:{},created_at:now });
      await writeLocalDb(db);
    }
    return send(res,201,appeal);
  }

  if (url.pathname === "/api/admin/content-cases" && req.method === "GET") {
    await requirePlatformPermission(req,"platform.content.read");
    const queue = String(url.searchParams.get("queue") || "reported"),resourceType = String(url.searchParams.get("type") || "all");
    if (!["reported","reviewing","hidden","appealed","resolved","all"].includes(queue) || !["all","creation","comment"].includes(resourceType)) throw Object.assign(new Error("内容安全队列筛选不正确"),{ statusCode:400 });
    const scope=`content-cases:${queue}:${resourceType}`;
    const limit=normalizePlatformQueuePageSize(url.searchParams.get("limit"));
    const cursor=decodePlatformQueueCursor(url.searchParams.get("cursor"),scope);
    let page;
    if (configured.database) {
      page=await loadDatabaseContentSafetyPage({ queue,resourceType,cursor,limit });
    } else {
      const matching=(await loadContentSafetyCases()).filter(item => matchesQueue(item,queue) && (resourceType === "all" || item.resource_type === resourceType));
      page=paginatePlatformQueue(matching,{ cursor,limit,getAt:item => item.created_at });
    }
    return send(res,200,{
      items:page.items.map(contentCaseSummary),
      has_more:page.hasMore,
      next_cursor:page.hasMore && page.items.length ? encodePlatformQueueCursor({ scope,at:page.items.at(-1).created_at,id:page.items.at(-1).id }) : null,
    });
  }

  const eventHistoryRoute=url.pathname.match(/^\/api\/admin\/content-cases\/(creation|comment)\/([^/]+)\/events$/);
  if (eventHistoryRoute && req.method === "GET") {
    await requirePlatformPermission(req,"platform.content.read");
    const resourceType=eventHistoryRoute[1],resourceId=requireCaseResourceId(eventHistoryRoute[2]);
    const scope=`content-case-events:${resourceType}:${resourceId}`;
    const limit=normalizePlatformQueuePageSize(url.searchParams.get("limit"));
    const cursor=decodePlatformQueueCursor(url.searchParams.get("cursor"),scope);
    const page=await loadContentCaseEventPage(resourceType,resourceId,{ cursor,limit,scope });
    return send(res,200,{ items:page.items,has_more:page.hasMore,next_cursor:page.nextCursor });
  }

  const moderationRoute = url.pathname.match(/^\/api\/admin\/content-cases\/(creation|comment)\/([^/]+)$/);
  if (moderationRoute && req.method === "PATCH") {
    const { user:actor } = await requirePlatformPermission(req,"platform.content.moderate");
    const resourceType = moderationRoute[1],resourceId = requireCaseResourceId(moderationRoute[2]);
    const body = await readJsonBody(req);
    const action = String(body.action || ""),reason = String(body.reason || "").trim(),reportId = body.report_id ? String(body.report_id) : null,appealId = body.appeal_id ? String(body.appeal_id) : null,idempotencyKey = String(body.idempotency_key || "").trim();
    if (!MODERATION_ACTIONS.has(action) || reason.length < 4 || !idempotencyKey) throw Object.assign(new Error("复核动作、结论或幂等键不完整"),{ statusCode:400 });
    const sourceEventKey = `content-moderation:${actor.id}:${idempotencyKey}`;
    if (configured.database) {
      try { await supabaseRequest("rpc/transition_content_moderation_idempotent",{ method:"POST",body:{ p_resource_type:resourceType,p_resource_id:resourceId,p_actor_id:actor.id,p_action:action,p_reason:reason,p_report_id:reportId,p_appeal_id:appealId,p_source_event_key:sourceEventKey } }); }
      catch (error) { if (String(error?.message || "").includes("CONTENT_MODERATION_")) throw Object.assign(new Error("内容状态已变化，请刷新后重试"),{ statusCode:409,code:"CONTENT_MODERATION_STATE_CONFLICT" }); throw error; }
    } else {
      const db = await readLocalDb();
      const replay = db.contentModerationEvents.find(item => item.source_event_key === sourceEventKey);
      if (replay) {
        if (replay.resource_type !== resourceType || replay.resource_id !== resourceId || ![action,action === "restore" ? "appeal_approve" : ""].includes(replay.action)) throw Object.assign(new Error("幂等键已用于其他内容复核"),{ statusCode:409 });
      } else {
        const resource = localResource(db,resourceType,resourceId);
        if (!resource.item) throw Object.assign(new Error("内容不存在"),{ statusCode:404 });
        const report = reportId ? db.contentReports.find(item => item.id === reportId && item.resource_type === resourceType && item.resource_id === resourceId) : null;
        const appeal = appealId ? db.contentModerationAppeals.find(item => item.id === appealId && item.resource_type === resourceType && item.resource_id === resourceId) : null;
        const fromStatus = resource.item.moderation_status || "active";
        let toStatus;
        if (action === "start_review" && report?.status === "pending" && ["active","reviewing"].includes(fromStatus)) { toStatus="reviewing"; report.status="under_review"; report.assigned_to=actor.id; }
        else if (action === "hide" && ["active","reviewing"].includes(fromStatus) && report && ["pending","under_review"].includes(report.status)) { toStatus="hidden"; report.status="resolved"; report.resolution=reason; report.resolved_at=new Date().toISOString(); }
        else if (action === "dismiss" && ["active","reviewing"].includes(fromStatus) && report && ["pending","under_review"].includes(report.status)) { toStatus="active"; report.status="dismissed"; report.resolution=reason; report.resolved_at=new Date().toISOString(); }
        else if (action === "restore" && fromStatus === "hidden" && (!appealId || appeal?.status === "pending")) { toStatus="active"; if (appeal) { appeal.status="approved"; appeal.resolution_note=reason; appeal.reviewed_by=actor.id; appeal.reviewed_at=new Date().toISOString(); } }
        else if (action === "appeal_reject" && fromStatus === "hidden" && appeal?.status === "pending") { toStatus="hidden"; appeal.status="rejected"; appeal.resolution_note=reason; appeal.reviewed_by=actor.id; appeal.reviewed_at=new Date().toISOString(); }
        else throw Object.assign(new Error("内容状态已变化，请刷新后重试"),{ statusCode:409,code:"CONTENT_MODERATION_STATE_CONFLICT" });
        const now = new Date().toISOString();
        resource.collection[resource.index] = { ...resource.item,moderation_status:toStatus,moderation_reason:toStatus === "active" ? null : reason,moderated_by:actor.id,moderated_at:now,updated_at:now };
        if (report) report.updated_at=now; if (appeal) appeal.updated_at=now;
        const eventAction = action === "restore" && appeal ? "appeal_approve" : action;
        db.contentModerationEvents.unshift({ id:crypto.randomUUID(),resource_type:resourceType,resource_id:resourceId,actor_id:actor.id,actor_role:"platform",action:eventAction,from_status:fromStatus,to_status:toStatus,reason,report_id:reportId,appeal_id:appealId,source_event_key:sourceEventKey,metadata:{},created_at:now });
        db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission:"platform.content.moderate",action:`content.${action}`,resource_type:resourceType,resource_id:resourceId,source_event_key:`${sourceEventKey}:audit`,reason,before_state:{ moderation_status:fromStatus },after_state:{ moderation_status:toStatus },metadata:{ report_id:reportId,appeal_id:appealId },created_at:now });
        if (resource.item.user_id && ["hide","restore","appeal_reject"].includes(action)) db.notifications.unshift({ id:crypto.randomUUID(),user_id:resource.item.user_id,type:"content_moderation",title:action === "hide" ? "你的内容已被平台屏蔽" : action === "restore" ? "你的内容已恢复展示" : "内容申诉未通过",body:reason,data:{ resource_type:resourceType,resource_id:resourceId,action },is_read:false,created_at:now });
        await writeLocalDb(db);
      }
    }
    const updated = configured.database
      ? (await loadDatabaseContentSafetyPage({ queue:"all",resourceType,resourceId,limit:1 })).items[0]
      : (await loadContentSafetyCases()).find(item => item.resource_type === resourceType && item.resource_id === resourceId);
    return send(res,200,updated ? contentCaseSummary(updated) : { resource_type:resourceType,resource_id:resourceId,events:[] });
  }
  return false;
}
