import crypto from "node:crypto";

import { optionalRequestUser, requestUserId, requirePlatformPermission } from "../auth.mjs";
import { configured } from "../config.mjs";
import { readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb } from "../repositories/data.mjs";
import {
  decodeContentCursor,
  encodeContentCursor,
  normalizePublicationInput,
  paginateLocalContent,
  privatePublicationRecord,
  publicationAppealRecord,
  publicationPolicyText,
  publicationStatusForDecision,
  publicContentRecord,
  requirePublicationId,
} from "../services/content-publication.mjs";
import { evaluateSensitivePolicy, normalizePolicyText } from "../services/policy-governance.mjs";
import { isPolicyGovernanceSchemaUnavailable } from "../services/policy-governance-read-model.mjs";

const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9:_-]{8,200}$/u;

function publicError(message,statusCode=400,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function requireIdempotencyKey(value) {
  const key = String(value || "").trim();
  if (!IDEMPOTENCY_PATTERN.test(key)) {
    throw publicError("请求幂等键不完整",400,"CONTENT_IDEMPOTENCY_KEY_INVALID");
  }
  return key;
}

function requestFingerprint(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function rpcFailure(error) {
  const message = String(error?.message || "");
  if (isPolicyGovernanceSchemaUnavailable(error)) return publicError("策略执行数据库正在升级，请稍后重试",503,"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE");
  if (message.includes("POLICY_SNAPSHOT_CHANGED")) return publicError("平台策略已更新，请重新核对后提交",409,"POLICY_SNAPSHOT_CHANGED");
  if (message.includes("SENSITIVE_POLICY_BLOCKED")) return publicError("内容命中平台禁止规则，请修改后再提交",422,"SENSITIVE_POLICY_BLOCKED");
  if (message.includes("CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT")) return publicError("幂等键已用于其他发布内容",409,"CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT");
  if (message.includes("CONTENT_PUBLICATION_VERSION_CONFLICT")) return publicError("作品已在其他页面更新，请刷新后重试",409,"CONTENT_PUBLICATION_VERSION_CONFLICT");
  if (message.includes("CONTENT_PUBLICATION_NOT_FOUND")) return publicError("作品不存在或无权访问",404,"CONTENT_PUBLICATION_NOT_FOUND");
  if (message.includes("CONTENT_PUBLICATION_NOT_EDITABLE")) return publicError("作品当前不可编辑，请先处理平台治理结果",409,"CONTENT_PUBLICATION_NOT_EDITABLE");
  if (message.includes("CONTENT_PUBLICATION_CREATION_INCOMPLETE")) return publicError("作品尚未完成，不能发布",409,"CONTENT_PUBLICATION_CREATION_INCOMPLETE");
  if (message.includes("CONTENT_PUBLICATION_REVIEW_CONFLICT")) return publicError("审核状态已经变化，请刷新后重试",409,"CONTENT_PUBLICATION_REVIEW_CONFLICT");
  if (message.includes("CONTENT_PUBLICATION_APPEAL_ALREADY_PENDING")) return publicError("该作品已有待处理的发布申诉",409,"CONTENT_PUBLICATION_APPEAL_ALREADY_PENDING");
  if (message.includes("CONTENT_PUBLICATION_APPEAL_ALREADY_DECIDED")) return publicError("当前发布版本已经申诉过，请修改作品并重新提交审核",409,"CONTENT_PUBLICATION_APPEAL_ALREADY_DECIDED");
  if (message.includes("CONTENT_PUBLICATION_APPEAL_STATE_CONFLICT") || message.includes("CONTENT_PUBLICATION_APPEAL_REVIEW_CONFLICT")) return publicError("发布申诉状态已经变化，请刷新后重试",409,"CONTENT_PUBLICATION_APPEAL_STATE_CONFLICT");
  if (message.includes("CONTENT_PUBLICATION_APPEAL_NOT_FOUND")) return publicError("发布申诉不存在",404,"CONTENT_PUBLICATION_APPEAL_NOT_FOUND");
  if (message.includes("CONTENT_PUBLICATION_APPEAL_IDEMPOTENCY_CONFLICT")) return publicError("幂等键已用于其他发布申诉",409,"CONTENT_PUBLICATION_APPEAL_IDEMPOTENCY_CONFLICT");
  return error;
}

async function ownedCreation(creationId,userId) {
  if (configured.database) {
    return (await supabaseRequest("creation_projects",{
      query:`?select=*&id=eq.${encodeURIComponent(creationId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    }))?.[0] || null;
  }
  return (await readLocalDb()).creations.find(item => item.id === creationId && item.user_id === userId) || null;
}

async function privateCreation(creationId,userId) {
  const creation = await ownedCreation(creationId,userId);
  if (!creation) throw publicError("作品不存在或无权访问",404,"CONTENT_PUBLICATION_NOT_FOUND");
  return creation;
}

async function loadPrivatePublication(creationId,userId) {
  const creation = await privateCreation(creationId,userId);
  return privatePublicationRecord(creation,await latestPublicationAppeal(creationId,userId));
}

async function latestPublicationAppeal(creationId,userId) {
  const rows = configured.database
    ? await supabaseRequest("content_publication_appeals",{ query:`?select=id,creation_id,publication_version,reason,status,resolution_note,reviewed_at,created_at,updated_at&creation_id=eq.${encodeURIComponent(creationId)}&submitted_by=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=1` })
    : (await readLocalDb()).contentPublicationAppeals.filter(item => item.creation_id === creationId && item.submitted_by === userId).sort((left,right) => String(right.created_at).localeCompare(String(left.created_at))).slice(0,1);
  return rows?.[0] || null;
}

async function listFeed(req,url) {
  const limit = Math.min(30,Math.max(1,Number(url.searchParams.get("limit") || 10)));
  const cursor = decodeContentCursor(url.searchParams.get("cursor"));
  const followingOnly = url.searchParams.get("feed") === "following";
  const viewer = await optionalRequestUser(req);
  if (followingOnly && !viewer) {
    throw publicError("请先登录后查看关注内容",401,"CONTENT_FEED_AUTH_REQUIRED");
  }
  let rows;
  if (configured.database) {
    rows = await supabaseRequest("rpc/list_public_content_feed_v2",{
      method:"POST",
      body:{ p_viewer_id:viewer?.id || null,p_following_only:followingOnly,p_before_at:cursor?.at || null,p_before_id:cursor?.id || null,p_limit:limit + 1 },
    });
  } else {
    const db = await readLocalDb();
    const profileById = new Map((db.profiles || []).map(item => [item.id,item]));
    const follows = db.contentFollows || [];
    const reactions = db.contentReactions || [];
    const shares = db.contentShareEvents || [];
    const comments = db.contentComments || [];
    const visibleCreations = followingOnly
      ? db.creations.filter(item => follows.some(follow => follow.follower_id === viewer.id && follow.creator_id === item.user_id))
      : db.creations;
    rows = paginateLocalContent(visibleCreations,cursor,limit).map(item => ({
      ...item,
      profiles:profileById.get(item.user_id) || null,
      product:null,
      like_count:reactions.filter(reaction => reaction.creation_id === item.id && reaction.reaction_kind === "like").length,
      comment_count:comments.filter(comment => comment.creation_id === item.id && comment.status === "published" && comment.moderation_status === "active").length,
      share_count:shares.filter(share => share.creation_id === item.id && share.channel !== "download").length,
      viewer_liked:reactions.some(reaction => reaction.creation_id === item.id && reaction.user_id === viewer?.id && reaction.reaction_kind === "like"),
      viewer_saved:reactions.some(reaction => reaction.creation_id === item.id && reaction.user_id === viewer?.id && reaction.reaction_kind === "save"),
      viewer_following:follows.some(follow => follow.follower_id === viewer?.id && follow.creator_id === item.user_id),
    }));
  }
  const hasMore = (rows || []).length > limit;
  const pageRows = (rows || []).slice(0,limit);
  const items = await Promise.all(pageRows.map(publicContentRecord));
  return {
    items,
    next_cursor:hasMore ? encodeContentCursor(pageRows.at(-1)) : null,
  };
}

async function getPublicContent(req,creationId) {
  const viewer=await optionalRequestUser(req);
  let row;
  if (configured.database) {
    const result=await supabaseRequest("rpc/get_public_content_v2",{
      method:"POST",body:{ p_creation_id:creationId,p_viewer_id:viewer?.id || null },
    });
    row=result?.[0] || null;
  } else {
    const db=await readLocalDb();
    const creation=(db.creations || []).find(item => item.id === creationId
      && item.publication_status === "published" && item.moderation_status === "active"
      && item.visibility === "public" && item.published_at);
    if (creation) {
      const reactions=db.contentReactions || [];
      const comments=db.contentComments || [];
      const shares=db.contentShareEvents || [];
      const follows=db.contentFollows || [];
      row={
        ...creation,
        profiles:(db.profiles || []).find(item => item.id === creation.user_id) || null,
        product:null,
        like_count:reactions.filter(item => item.creation_id === creationId && item.reaction_kind === "like").length,
        comment_count:comments.filter(item => item.creation_id === creationId && item.status === "published" && item.moderation_status === "active").length,
        share_count:shares.filter(item => item.creation_id === creationId && item.channel !== "download").length,
        viewer_liked:reactions.some(item => item.creation_id === creationId && item.user_id === viewer?.id && item.reaction_kind === "like"),
        viewer_saved:reactions.some(item => item.creation_id === creationId && item.user_id === viewer?.id && item.reaction_kind === "save"),
        viewer_following:follows.some(item => item.follower_id === viewer?.id && item.creator_id === creation.user_id),
      };
    }
  }
  if (!row) throw publicError("作品不存在或已停止公开展示",404,"PUBLIC_CONTENT_NOT_FOUND");
  return publicContentRecord(row);
}

async function persistLocalPublication({ creationId,userId,input,assessment,sourceEventKey,fingerprint }) {
  const db = await readLocalDb();
  db.contentPublicationEvents ||= [];db.contentPublicationAppeals ||= [];
  const replay = db.contentPublicationEvents.find(item => item.source_event_key === sourceEventKey);
  if (replay) {
    if (replay.creation_id !== creationId || replay.metadata?.request_fingerprint !== fingerprint) {
      throw publicError("幂等键已用于其他发布内容",409,"CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT");
    }
    return db.creations.find(item => item.id === creationId && item.user_id === userId);
  }
  const index = db.creations.findIndex(item => item.id === creationId && item.user_id === userId);
  if (index < 0) throw publicError("作品不存在或无权访问",404,"CONTENT_PUBLICATION_NOT_FOUND");
  const current = db.creations[index];
  if (current.publication_status === "deleted" || current.moderation_status === "hidden") {
    throw publicError("作品当前不可编辑，请先处理平台治理结果",409,"CONTENT_PUBLICATION_NOT_EDITABLE");
  }
  if (!["completed","published"].includes(current.status)) {
    throw publicError("作品尚未完成，不能发布",409,"CONTENT_PUBLICATION_CREATION_INCOMPLETE");
  }
  if (Number(current.publication_version || 0) !== input.expectedVersion) {
    throw publicError("作品已在其他页面更新，请刷新后重试",409,"CONTENT_PUBLICATION_VERSION_CONFLICT");
  }
  const now = new Date().toISOString();
  const fromStatus = current.publication_status || "private";
  const fromVersion = Number(current.publication_version || 0);
  const toStatus = publicationStatusForDecision(assessment.decision);
  const toVersion = fromVersion + 1;
  const updated = {
    ...current,
    content_kind:input.payload.content_kind,
    publication_status:toStatus,
    public_title:input.payload.title,
    public_body:input.payload.body,
    cover_asset_ref:input.payload.cover_asset_ref,
    video_asset_ref:input.payload.video_asset_ref,
    related_product_ids:input.payload.related_product_ids,
    visibility:"public",
    publication_version:toVersion,
    publication_policy_decision:assessment.decision,
    publication_policy_rule_ids:assessment.ruleIds,
    publication_policy_version:assessment.policyVersion,
    publication_policy_matched_count:assessment.matchedCount,
    publication_policy_rule_ids_truncated:assessment.ruleIdsTruncated,
    publication_review_note:null,
    publication_reviewed_by:null,
    publication_reviewed_at:null,
    published_at:toStatus === "published" ? current.published_at || now : null,
    deleted_at:null,
    status:toStatus === "published" ? "published" : "completed",
    moderation_status:current.moderation_status || "active",
    updated_at:now,
  };
  if (fromStatus === "rejected") {
    db.contentPublicationAppeals = db.contentPublicationAppeals.map(item => item.creation_id === creationId && item.status === "pending" ? { ...item,status:"superseded",updated_at:now } : item);
  }
  db.creations[index]=updated;
  db.contentPublicationEvents.unshift({
    id:crypto.randomUUID(),creation_id:creationId,actor_id:userId,actor_role:"consumer",
    action:fromVersion ? "edit" : "submit",from_status:fromStatus,to_status:toStatus,
    from_version:fromVersion,to_version:toVersion,reason:"内容发布资料已提交",
    policy_decision:assessment.decision,policy_rule_ids:assessment.ruleIds,
    policy_version:assessment.policyVersion,policy_matched_count:assessment.matchedCount,
    policy_rule_ids_truncated:assessment.ruleIdsTruncated,
    source_event_key:sourceEventKey,metadata:{
      request_fingerprint:fingerprint,content_kind:input.payload.content_kind,
      policy_version:assessment.policyVersion,policy_matched_count:assessment.matchedCount,
      policy_rule_ids_truncated:assessment.ruleIdsTruncated,
    },
    created_at:now,
  });
  await writeLocalDb(db);
  return updated;
}

async function upsertPublication(req,creationId,providedBody) {
  const userId = await requestUserId(req);
  const body = providedBody || await readJsonBody(req);
  const idempotencyKey = requireIdempotencyKey(body.idempotency_key);
  const creation = await privateCreation(creationId,userId);
  const input = normalizePublicationInput(creation,body);
  const policyText = publicationPolicyText(input);
  const assessment = await evaluateSensitivePolicy({ scope:"content",text:policyText });
  const sourceEventKey = `content-publication:${userId}:${idempotencyKey}`;
  const fingerprint = requestFingerprint({ creationId,input });
  let updated;
  if (configured.database) {
    try {
      await supabaseRequest("rpc/upsert_content_publication_idempotent_v2",{
        method:"POST",
        body:{
          p_creation_id:creationId,
          p_owner_id:userId,
          p_expected_version:input.expectedVersion,
          p_payload:input.payload,
          p_normalized_policy_text:normalizePolicyText(policyText),
          p_policy_decision:assessment.decision,
          p_policy_rule_ids:assessment.ruleIds,
          p_policy_matched_count:assessment.matchedCount,
          p_policy_rule_ids_truncated:assessment.ruleIdsTruncated,
          p_policy_version:assessment.policyVersion,
          p_request_fingerprint:fingerprint,
          p_source_event_key:sourceEventKey,
        },
      });
    } catch (error) { throw rpcFailure(error); }
    updated = await privateCreation(creationId,userId);
  } else {
    publicationStatusForDecision(assessment.decision);
    updated = await persistLocalPublication({ creationId,userId,input,assessment,sourceEventKey,fingerprint });
  }
  return privatePublicationRecord(updated,await latestPublicationAppeal(creationId,userId));
}

async function deletePublication(req,creationId) {
  const userId = await requestUserId(req);
  const body = await readJsonBody(req);
  const expectedVersion = Number(body.expected_version);
  const reason = String(body.reason || "").trim();
  const idempotencyKey = requireIdempotencyKey(body.idempotency_key);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1 || reason.length < 4 || reason.length > 500) {
    throw publicError("删除版本或原因不完整",400,"CONTENT_PUBLICATION_DELETE_INVALID");
  }
  const fingerprint = requestFingerprint({ creationId,expectedVersion,reason });
  const sourceEventKey = `content-publication-delete:${userId}:${idempotencyKey}`;
  if (configured.database) {
    try {
      await supabaseRequest("rpc/delete_content_publication_idempotent",{
        method:"POST",
        body:{ p_creation_id:creationId,p_owner_id:userId,p_expected_version:expectedVersion,p_reason:reason,p_request_fingerprint:fingerprint,p_source_event_key:sourceEventKey },
      });
    } catch (error) { throw rpcFailure(error); }
  } else {
    const db = await readLocalDb();
    db.contentPublicationEvents ||= [];db.contentPublicationAppeals ||= [];
    const replay = db.contentPublicationEvents.find(item => item.source_event_key === sourceEventKey);
    if (replay) {
      if (replay.creation_id !== creationId || replay.metadata?.request_fingerprint !== fingerprint) throw publicError("幂等键已用于其他发布内容",409,"CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT");
    } else {
      const index = db.creations.findIndex(item => item.id === creationId && item.user_id === userId);
      const current = index >= 0 ? db.creations[index] : null;
      if (!current) throw publicError("作品不存在或无权访问",404,"CONTENT_PUBLICATION_NOT_FOUND");
      if (Number(current.publication_version || 0) !== expectedVersion) throw publicError("作品已在其他页面更新，请刷新后重试",409,"CONTENT_PUBLICATION_VERSION_CONFLICT");
      const now = new Date().toISOString(),toVersion=expectedVersion+1;
      if (current.publication_status === "rejected") db.contentPublicationAppeals = db.contentPublicationAppeals.map(item => item.creation_id === creationId && item.status === "pending" ? { ...item,status:"superseded",updated_at:now } : item);
      db.creations[index]={ ...current,publication_status:"deleted",public_title:null,public_body:null,cover_asset_ref:null,video_asset_ref:null,related_product_ids:[],publication_version:toVersion,published_at:null,deleted_at:now,status:"completed",updated_at:now };
      db.contentPublicationEvents.unshift({ id:crypto.randomUUID(),creation_id:creationId,actor_id:userId,actor_role:"consumer",action:"delete",from_status:current.publication_status,to_status:"deleted",from_version:expectedVersion,to_version:toVersion,reason,policy_decision:current.publication_policy_decision,policy_rule_ids:current.publication_policy_rule_ids || [],source_event_key:sourceEventKey,metadata:{ request_fingerprint:fingerprint },created_at:now });
      await writeLocalDb(db);
    }
  }
  return loadPrivatePublication(creationId,userId);
}

async function reviewPublication(req,creationId) {
  const { user:actor } = await requirePlatformPermission(req,"platform.content.moderate");
  const body = await readJsonBody(req);
  const action = String(body.action || "");
  const reason = String(body.reason || "").trim();
  const idempotencyKey = requireIdempotencyKey(body.idempotency_key);
  if (!["approve","reject"].includes(action) || reason.length < 4 || reason.length > 500) {
    throw publicError("审核动作或结论不完整",400,"CONTENT_PUBLICATION_REVIEW_INVALID");
  }
  const fingerprint = requestFingerprint({ creationId,action,reason });
  const sourceEventKey = `content-publication-review:${actor.id}:${idempotencyKey}`;
  if (configured.database) {
    try {
      await supabaseRequest("rpc/review_content_publication_idempotent",{
        method:"POST",
        body:{ p_creation_id:creationId,p_actor_id:actor.id,p_action:action,p_reason:reason,p_request_fingerprint:fingerprint,p_source_event_key:sourceEventKey },
      });
    } catch (error) { throw rpcFailure(error); }
    const reviewed = (await supabaseRequest("creation_projects",{ query:`?select=id,user_id,title,status,content_kind,publication_status,public_title,public_body,publication_version,publication_policy_decision,moderation_status,publication_review_note,moderation_reason,published_at,updated_at&id=eq.${encodeURIComponent(creationId)}&limit=1` }))?.[0];
    if (!reviewed) throw publicError("作品不存在",404,"CONTENT_PUBLICATION_NOT_FOUND");
    return privatePublicationRecord(reviewed,await latestPublicationAppeal(creationId,reviewed.user_id));
  }
  const db = await readLocalDb();
  db.contentPublicationEvents ||= [];db.contentPublicationAppeals ||= [];
  const replay = db.contentPublicationEvents.find(item => item.source_event_key === sourceEventKey);
  if (!replay) {
    const index = db.creations.findIndex(item => item.id === creationId && item.publication_status === "pending_review");
    if (index < 0) throw publicError("审核状态已经变化，请刷新后重试",409,"CONTENT_PUBLICATION_REVIEW_CONFLICT");
    const current = db.creations[index],now=new Date().toISOString(),toStatus=action === "approve" ? "published" : "rejected";
    db.creations[index]={ ...current,publication_status:toStatus,publication_review_note:reason,publication_reviewed_by:actor.id,publication_reviewed_at:now,published_at:action === "approve" ? now : null,status:action === "approve" ? "published" : "completed",updated_at:now };
    db.contentPublicationEvents.unshift({ id:crypto.randomUUID(),creation_id:creationId,actor_id:actor.id,actor_role:"platform",action:`review_${action}`,from_status:"pending_review",to_status:toStatus,from_version:current.publication_version,to_version:current.publication_version,reason,policy_decision:current.publication_policy_decision,policy_rule_ids:current.publication_policy_rule_ids || [],source_event_key:sourceEventKey,metadata:{ request_fingerprint:fingerprint },created_at:now });
    db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission:"platform.content.moderate",action:`content.publication_${action}`,resource_type:"creation",resource_id:creationId,source_event_key:`${sourceEventKey}:audit`,reason,before_state:{ publication_status:"pending_review" },after_state:{ publication_status:toStatus },metadata:{},created_at:now });
    if (current.user_id) db.notifications.unshift({ id:crypto.randomUUID(),user_id:current.user_id,type:"content_publication",title:action === "approve" ? "你的作品已通过发布审核" : "你的作品发布审核未通过",body:reason,data:{ creation_id:creationId,action },is_read:false,created_at:now });
    await writeLocalDb(db);
  } else if (replay.creation_id !== creationId || replay.metadata?.request_fingerprint !== fingerprint) {
    throw publicError("幂等键已用于其他发布审核",409,"CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT");
  }
  const reviewed = db.creations.find(item => item.id === creationId);
  const appeal = db.contentPublicationAppeals.filter(item => item.creation_id === creationId).sort((left,right) => String(right.created_at).localeCompare(String(left.created_at)))[0] || null;
  return privatePublicationRecord(reviewed,appeal);
}

async function submitPublicationAppeal(req,creationId) {
  const userId=await requestUserId(req);
  const body=await readJsonBody(req);
  const expectedVersion=Number(body.expected_version);
  const reason=String(body.reason || "").normalize("NFKC").trim();
  const idempotencyKey=requireIdempotencyKey(body.idempotency_key);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1 || reason.length < 4 || reason.length > 1000) {
    throw publicError("申诉版本或理由不完整",400,"CONTENT_PUBLICATION_APPEAL_INVALID");
  }
  const fingerprint=requestFingerprint({ creationId,expectedVersion,reason });
  const sourceEventKey=`content-publication-appeal:${userId}:${idempotencyKey}`;
  let appeal;
  if (configured.database) {
    let result;
    try {
      result=await supabaseRequest("rpc/submit_content_publication_appeal_idempotent",{ method:"POST",body:{ p_creation_id:creationId,p_submitter_id:userId,p_expected_version:expectedVersion,p_reason:reason,p_request_fingerprint:fingerprint,p_source_event_key:sourceEventKey } });
    } catch (error) { throw rpcFailure(error); }
    const appealId=Array.isArray(result) ? result[0] : result;
    appeal=(await supabaseRequest("content_publication_appeals",{ query:`?select=id,creation_id,publication_version,reason,status,resolution_note,reviewed_at,created_at,updated_at&id=eq.${encodeURIComponent(appealId)}&submitted_by=eq.${encodeURIComponent(userId)}&limit=1` }))?.[0];
  } else {
    const db=await readLocalDb();
    db.contentPublicationAppeals ||= [];db.contentPublicationEvents ||= [];
    appeal=db.contentPublicationAppeals.find(item => item.source_event_key === sourceEventKey);
    if (appeal) {
      if (appeal.creation_id !== creationId || appeal.submitted_by !== userId || appeal.publication_version !== expectedVersion || appeal.request_fingerprint !== fingerprint) throw publicError("幂等键已用于其他发布申诉",409,"CONTENT_PUBLICATION_APPEAL_IDEMPOTENCY_CONFLICT");
    } else {
      const creation=db.creations.find(item => item.id === creationId && item.user_id === userId);
      if (!creation) throw publicError("作品不存在或无权访问",404,"CONTENT_PUBLICATION_NOT_FOUND");
      if (creation.publication_status !== "rejected" || Number(creation.publication_version || 0) !== expectedVersion) throw publicError("发布申诉状态已经变化，请刷新后重试",409,"CONTENT_PUBLICATION_APPEAL_STATE_CONFLICT");
      if (db.contentPublicationAppeals.some(item => item.creation_id === creationId && item.status === "pending")) throw publicError("该作品已有待处理的发布申诉",409,"CONTENT_PUBLICATION_APPEAL_ALREADY_PENDING");
      if (db.contentPublicationAppeals.some(item => item.creation_id === creationId && item.publication_version === expectedVersion && item.status !== "superseded")) throw publicError("当前发布版本已经申诉过，请修改作品并重新提交审核",409,"CONTENT_PUBLICATION_APPEAL_ALREADY_DECIDED");
      const now=new Date().toISOString();
      appeal={ id:crypto.randomUUID(),creation_id:creationId,publication_version:expectedVersion,submitted_by:userId,reason,status:"pending",reviewed_by:null,reviewed_at:null,resolution_note:null,request_fingerprint:fingerprint,source_event_key:sourceEventKey,created_at:now,updated_at:now };
      db.contentPublicationAppeals.unshift(appeal);
      db.contentPublicationEvents.unshift({ id:crypto.randomUUID(),creation_id:creationId,actor_id:userId,actor_role:"consumer",action:"appeal_submit",from_status:"rejected",to_status:"rejected",from_version:expectedVersion,to_version:expectedVersion,reason,policy_decision:creation.publication_policy_decision,policy_rule_ids:creation.publication_policy_rule_ids || [],source_event_key:sourceEventKey,metadata:{ appeal_id:appeal.id,request_fingerprint:fingerprint },created_at:now });
      await writeLocalDb(db);
    }
  }
  if (!appeal) throw publicError("发布申诉暂时无法读取",503,"CONTENT_PUBLICATION_APPEAL_READ_FAILED");
  return publicationAppealRecord(appeal);
}

async function reviewPublicationAppeal(req,appealId) {
  const { user:actor }=await requirePlatformPermission(req,"platform.content.moderate");
  const body=await readJsonBody(req);
  const action=String(body.action || ""),reason=String(body.reason || "").normalize("NFKC").trim();
  const idempotencyKey=requireIdempotencyKey(body.idempotency_key);
  if (!["approve","reject"].includes(action) || reason.length < 4 || reason.length > 1000) throw publicError("申诉裁决动作或结论不完整",400,"CONTENT_PUBLICATION_APPEAL_REVIEW_INVALID");
  const fingerprint=requestFingerprint({ appealId,action,reason });
  const sourceEventKey=`content-publication-appeal-review:${actor.id}:${idempotencyKey}`;
  let appeal;
  if (configured.database) {
    try {
      await supabaseRequest("rpc/review_content_publication_appeal_idempotent",{ method:"POST",body:{ p_appeal_id:appealId,p_actor_id:actor.id,p_action:action,p_reason:reason,p_request_fingerprint:fingerprint,p_source_event_key:sourceEventKey } });
    } catch (error) { throw rpcFailure(error); }
    appeal=(await supabaseRequest("content_publication_appeals",{ query:`?select=id,creation_id,publication_version,reason,status,resolution_note,reviewed_at,created_at,updated_at&id=eq.${encodeURIComponent(appealId)}&limit=1` }))?.[0];
  } else {
    const db=await readLocalDb();db.contentPublicationAppeals ||= [];db.contentPublicationEvents ||= [];
    const replay=db.contentPublicationEvents.find(item => item.source_event_key === sourceEventKey);
    if (replay) {
      if (replay.action !== `appeal_${action}` || replay.metadata?.appeal_id !== appealId || replay.metadata?.request_fingerprint !== fingerprint) throw publicError("幂等键已用于其他发布申诉",409,"CONTENT_PUBLICATION_APPEAL_IDEMPOTENCY_CONFLICT");
    } else {
      const appealIndex=db.contentPublicationAppeals.findIndex(item => item.id === appealId);
      const currentAppeal=appealIndex >= 0 ? db.contentPublicationAppeals[appealIndex] : null;
      const creationIndex=currentAppeal ? db.creations.findIndex(item => item.id === currentAppeal.creation_id) : -1;
      const creation=creationIndex >= 0 ? db.creations[creationIndex] : null;
      if (!currentAppeal) throw publicError("发布申诉不存在",404,"CONTENT_PUBLICATION_APPEAL_NOT_FOUND");
      if (currentAppeal.status !== "pending" || !creation || creation.publication_status !== "rejected" || Number(creation.publication_version || 0) !== currentAppeal.publication_version) throw publicError("发布申诉状态已经变化，请刷新后重试",409,"CONTENT_PUBLICATION_APPEAL_STATE_CONFLICT");
      const now=new Date().toISOString(),toStatus=action === "approve" ? "published" : "rejected";
      db.contentPublicationAppeals[appealIndex]={ ...currentAppeal,status:action === "approve" ? "approved" : "rejected",reviewed_by:actor.id,reviewed_at:now,resolution_note:reason,updated_at:now };
      if (action === "approve") db.creations[creationIndex]={ ...creation,publication_status:"published",publication_review_note:reason,publication_reviewed_by:actor.id,publication_reviewed_at:now,published_at:now,status:"published",updated_at:now };
      db.contentPublicationEvents.unshift({ id:crypto.randomUUID(),creation_id:creation.id,actor_id:actor.id,actor_role:"platform",action:`appeal_${action}`,from_status:"rejected",to_status:toStatus,from_version:creation.publication_version,to_version:creation.publication_version,reason,policy_decision:creation.publication_policy_decision,policy_rule_ids:creation.publication_policy_rule_ids || [],source_event_key:sourceEventKey,metadata:{ appeal_id:appealId,request_fingerprint:fingerprint },created_at:now });
      db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission:"platform.content.moderate",action:`content.publication_appeal_${action}`,resource_type:"creation",resource_id:creation.id,source_event_key:`${sourceEventKey}:audit`,reason,before_state:{ publication_status:"rejected",appeal_status:"pending" },after_state:{ publication_status:toStatus,appeal_status:action === "approve" ? "approved" : "rejected" },metadata:{ appealId,publicationVersion:creation.publication_version },created_at:now });
      if (creation.user_id) db.notifications.unshift({ id:crypto.randomUUID(),user_id:creation.user_id,type:"content_publication",title:action === "approve" ? "你的发布申诉已通过" : "你的发布申诉未通过",body:reason,data:{ creation_id:creation.id,appeal_id:appealId,action },is_read:false,created_at:now });
      await writeLocalDb(db);
    }
    appeal=db.contentPublicationAppeals.find(item => item.id === appealId);
  }
  if (!appeal) throw publicError("发布申诉暂时无法读取",503,"CONTENT_PUBLICATION_APPEAL_READ_FAILED");
  return publicationAppealRecord(appeal);
}

export async function handleContentPublicationRoutes(req,res,url) {
  if (url.pathname === "/api/content/feed" && req.method === "GET") {
    return send(res,200,await listFeed(req,url));
  }
  const publicContentMatch=url.pathname.match(/^\/api\/content\/creations\/([0-9a-f-]{36})$/iu);
  if (publicContentMatch && req.method === "GET") {
    return send(res,200,await getPublicContent(req,requirePublicationId(publicContentMatch[1])));
  }
  if (url.pathname === "/api/content/publications/mine" && req.method === "GET") {
    const userId = await requestUserId(req);
    const db=configured.database ? null : await readLocalDb();
    const [rows,appeals] = configured.database
      ? await Promise.all([
          supabaseRequest("creation_projects",{ query:`?select=id,title,status,content_kind,publication_status,public_title,public_body,publication_version,publication_policy_decision,moderation_status,publication_review_note,moderation_reason,published_at,updated_at&user_id=eq.${encodeURIComponent(userId)}&order=updated_at.desc&limit=100` }),
          supabaseRequest("content_publication_appeals",{ query:`?select=id,creation_id,publication_version,reason,status,resolution_note,reviewed_at,created_at,updated_at&submitted_by=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=200` }),
        ])
      : [db.creations.filter(item => item.user_id === userId).sort((left,right) => String(right.updated_at).localeCompare(String(left.updated_at))).slice(0,100),(db.contentPublicationAppeals || []).filter(item => item.submitted_by === userId).sort((left,right) => String(right.created_at).localeCompare(String(left.created_at))).slice(0,200)];
    const latestAppealByCreation=new Map();
    for (const appeal of appeals || []) if (!latestAppealByCreation.has(appeal.creation_id)) latestAppealByCreation.set(appeal.creation_id,appeal);
    return send(res,200,{ items:rows.map(row => privatePublicationRecord(row,latestAppealByCreation.get(row.id))) });
  }
  if (url.pathname === "/api/content/publications" && req.method === "POST") {
    const body = await readJsonBody(req);
    const creationId = requirePublicationId(body.creation_id);
    return send(res,201,await upsertPublication(req,creationId,body));
  }
  const publicationMatch = url.pathname.match(/^\/api\/content\/publications\/([0-9a-f-]{36})$/iu);
  if (publicationMatch && req.method === "PATCH") return send(res,200,await upsertPublication(req,requirePublicationId(publicationMatch[1])));
  if (publicationMatch && req.method === "DELETE") return send(res,200,await deletePublication(req,requirePublicationId(publicationMatch[1])));
  const appealSubmitMatch=url.pathname.match(/^\/api\/content\/publications\/([0-9a-f-]{36})\/appeals$/iu);
  if (appealSubmitMatch && req.method === "POST") return send(res,201,await submitPublicationAppeal(req,requirePublicationId(appealSubmitMatch[1])));
  const reviewMatch = url.pathname.match(/^\/api\/admin\/content-publications\/([0-9a-f-]{36})$/iu);
  if (reviewMatch && req.method === "PATCH") return send(res,200,await reviewPublication(req,requirePublicationId(reviewMatch[1])));
  const appealReviewMatch=url.pathname.match(/^\/api\/admin\/content-publication-appeals\/([0-9a-f-]{36})$/iu);
  if (appealReviewMatch && req.method === "PATCH") return send(res,200,await reviewPublicationAppeal(req,requirePublicationId(appealReviewMatch[1])));
  return false;
}
