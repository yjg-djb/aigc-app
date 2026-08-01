import crypto from "node:crypto";

import { optionalRequestUser, requestUserId } from "../auth.mjs";
import { configured } from "../config.mjs";
import { readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb } from "../repositories/data.mjs";
import {
  assertLocalActionRate,
  decodeCommentCursor,
  encodeCommentCursor,
  normalizeCommentBody,
  paginateLocalComments,
  publicCommentRecord,
  requireSocialResourceId,
} from "../services/content-interactions.mjs";
import { evaluateSensitivePolicy, normalizePolicyText } from "../services/policy-governance.mjs";
import { isPolicyGovernanceSchemaUnavailable } from "../services/policy-governance-read-model.mjs";
import { enqueueLocalInteractionNotification } from "../services/notifications.mjs";

const IDEMPOTENCY_PATTERN=/^[A-Za-z0-9:_-]{8,120}$/u;
const REACTION_KINDS=new Set(["like","save"]);
const SHARE_CHANNELS=new Set(["wechat","poster","link","download"]);
let localMutationTail=Promise.resolve();

function publicError(message,statusCode=400,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function requireIdempotencyKey(value) {
  const key=String(value || "").trim();
  if (!IDEMPOTENCY_PATTERN.test(key)) {
    throw publicError("请求幂等键不完整",400,"CONTENT_INTERACTION_IDEMPOTENCY_KEY_INVALID");
  }
  return key;
}

function requireBoolean(value) {
  if (typeof value !== "boolean") throw publicError("互动状态无效",400,"CONTENT_INTERACTION_STATE_INVALID");
  return value;
}

function fingerprint(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function sourceEventKey(userId,idempotencyKey) {
  return `content-social:${crypto.createHash("sha256").update(`${userId}|${idempotencyKey}`).digest("hex")}`;
}

function notificationSourceKey(eventKey) {
  return `notify:${crypto.createHash("sha256").update(eventKey).digest("hex")}`;
}

function translateRpcFailure(error) {
  const message=String(error?.message || "");
  if (isPolicyGovernanceSchemaUnavailable(error)) return publicError("策略执行数据库正在升级，请稍后重试",503,"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE");
  if (message.includes("POLICY_SNAPSHOT_CHANGED")) return publicError("平台策略已更新，请重新核对后提交",409,"POLICY_SNAPSHOT_CHANGED");
  if (message.includes("SENSITIVE_POLICY_BLOCKED")) return publicError("评论包含不可发布内容，请修改后重试",422,"SENSITIVE_POLICY_BLOCKED");
  if (message.includes("CONTENT_COMMENT_RATE_LIMITED")) {
    return Object.assign(publicError("评论过于频繁，请稍后重试",429,"CONTENT_COMMENT_RATE_LIMITED"),{ retryable:true,retryAfterSeconds:60 });
  }
  if (message.includes("CONTENT_FOLLOW_RATE_LIMITED")) return Object.assign(publicError("关注操作过于频繁，请稍后重试",429,"CONTENT_FOLLOW_RATE_LIMITED"),{ retryable:true,retryAfterSeconds:3600 });
  if (message.includes("CONTENT_REACTION_RATE_LIMITED")) return Object.assign(publicError("点赞或收藏操作过于频繁，请稍后重试",429,"CONTENT_REACTION_RATE_LIMITED"),{ retryable:true,retryAfterSeconds:3600 });
  if (message.includes("CONTENT_SHARE_RATE_LIMITED")) return Object.assign(publicError("分享操作过于频繁，请稍后重试",429,"CONTENT_SHARE_RATE_LIMITED"),{ retryable:true,retryAfterSeconds:3600 });
  if (message.includes("CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT")) return publicError("幂等键已用于其他互动",409,"CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT");
  if (message.includes("CONTENT_INTERACTION_NOT_AVAILABLE")) return publicError("该内容当前不可互动",409,"CONTENT_INTERACTION_NOT_AVAILABLE");
  if (message.includes("CONTENT_PUBLICATION_NOT_FOUND") || message.includes("CONTENT_CREATOR_NOT_FOUND")) return publicError("内容或创作者不存在",404,"CONTENT_INTERACTION_RESOURCE_NOT_FOUND");
  if (message.includes("CONTENT_COMMENT_PARENT_NOT_FOUND")) return publicError("回复的评论已不可用",409,"CONTENT_COMMENT_PARENT_NOT_FOUND");
  if (message.includes("CONTENT_COMMENT_NOT_FOUND")) return publicError("评论不存在",404,"CONTENT_COMMENT_NOT_FOUND");
  if (message.includes("CONTENT_COMMENT_DELETE_FORBIDDEN")) return publicError("只能删除自己发布的评论",403,"CONTENT_COMMENT_DELETE_FORBIDDEN");
  if (message.includes("CONTENT_COMMENT_DELETE_STATE_CONFLICT")) return publicError("评论状态已变化，请刷新后重试",409,"CONTENT_COMMENT_DELETE_STATE_CONFLICT");
  if (message.includes("CONTENT_COMMENT_INVALID") || message.includes("CONTENT_REACTION_INVALID") || message.includes("CONTENT_FOLLOW_INVALID") || message.includes("CONTENT_SHARE_INVALID")) return publicError("互动参数无效",400,"CONTENT_INTERACTION_INPUT_INVALID");
  return error;
}

function withLocalMutation(work) {
  const current=localMutationTail.then(work,work);
  localMutationTail=current.catch(() => undefined);
  return current;
}

function availableCreation(db,creationId) {
  const creation=(db.creations || []).find(item => item.id === creationId);
  if (!creation) throw publicError("内容不存在",404,"CONTENT_INTERACTION_RESOURCE_NOT_FOUND");
  if (creation.publication_status !== "published" || creation.moderation_status !== "active" || creation.visibility !== "public") {
    throw publicError("该内容当前不可互动",409,"CONTENT_INTERACTION_NOT_AVAILABLE");
  }
  return creation;
}

function commentWithProfiles(db,comment) {
  const parent=comment.parent_id ? (db.contentComments || []).find(item => item.id === comment.parent_id) : null;
  return {
    ...comment,
    profiles:(db.profiles || []).find(item => item.id === comment.user_id) || null,
    parent_author_id:parent?.user_id || null,
    parent_profiles:parent ? (db.profiles || []).find(item => item.id === parent.user_id) || null : null,
    parent_author_name:parent && (parent.status !== "published" || parent.moderation_status === "hidden") ? "已隐藏评论" : null,
  };
}

function assertLocalReplay(event,{ userId,creationId,targetUserId,action,requestFingerprint }) {
  if (!event) return false;
  if (event.user_id !== userId || event.creation_id !== (creationId || null) || event.target_user_id !== (targetUserId || null) || event.action !== action || event.request_fingerprint !== requestFingerprint) {
    throw publicError("幂等键已用于其他互动",409,"CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT");
  }
  return true;
}

async function setFollow(req,creatorId) {
  const userId=await requestUserId(req);
  if (creatorId === userId) throw publicError("不能关注自己",400,"CONTENT_FOLLOW_SELF_INVALID");
  const body=await readJsonBody(req);
  const active=requireBoolean(body.active);
  const key=requireIdempotencyKey(body.idempotency_key);
  const requestFingerprint=fingerprint({ action:active ? "follow" : "unfollow",creatorId });
  const eventKey=sourceEventKey(userId,key);
  if (configured.database) {
    try {
      await supabaseRequest("rpc/set_content_follow_idempotent",{ method:"POST",body:{ p_follower_id:userId,p_creator_id:creatorId,p_active:active,p_request_fingerprint:requestFingerprint,p_source_event_key:eventKey } });
    } catch (error) { throw translateRpcFailure(error); }
  } else {
    await withLocalMutation(async () => {
      const db=await readLocalDb();
      db.contentFollows ||= [];db.contentInteractionEvents ||= [];
      const action=active ? "follow" : "unfollow";
      const replay=db.contentInteractionEvents.find(item => item.source_event_key === eventKey);
      if (assertLocalReplay(replay,{ userId,creationId:null,targetUserId:creatorId,action,requestFingerprint })) return;
      const creatorExists=(db.profiles || []).some(item => item.id === creatorId) || (db.creations || []).some(item => item.user_id === creatorId);
      if (!creatorExists) throw publicError("创作者不存在",404,"CONTENT_INTERACTION_RESOURCE_NOT_FOUND");
      if (active) assertLocalActionRate(db.contentInteractionEvents,{ userId,action:"follow",max:30,windowMs:3600000,code:"CONTENT_FOLLOW_RATE_LIMITED",message:"关注操作过于频繁，请稍后重试" });
      db.contentFollows=db.contentFollows.filter(item => item.follower_id !== userId || item.creator_id !== creatorId);
      if (active) db.contentFollows.unshift({ follower_id:userId,creator_id:creatorId,created_at:new Date().toISOString() });
      db.contentInteractionEvents.unshift({ id:crypto.randomUUID(),user_id:userId,creation_id:null,target_user_id:creatorId,action,request_fingerprint:requestFingerprint,source_event_key:eventKey,metadata:{ active },created_at:new Date().toISOString() });
      if (active) enqueueLocalInteractionNotification(db,{ recipientId:creatorId,actorId:userId,kind:"follow",sourceEventKey:notificationSourceKey(eventKey) });
      await writeLocalDb(db);
    });
  }
  return { active };
}

async function setReaction(req,creationId,reactionKind) {
  const userId=await requestUserId(req);
  const body=await readJsonBody(req);
  const active=requireBoolean(body.active);
  const key=requireIdempotencyKey(body.idempotency_key);
  const action=reactionKind === "like" ? (active ? "like" : "unlike") : (active ? "save" : "unsave");
  const requestFingerprint=fingerprint({ action,creationId,reactionKind });
  const eventKey=sourceEventKey(userId,key);
  if (configured.database) {
    try {
      await supabaseRequest("rpc/set_content_reaction_idempotent",{ method:"POST",body:{ p_creation_id:creationId,p_user_id:userId,p_reaction_kind:reactionKind,p_active:active,p_request_fingerprint:requestFingerprint,p_source_event_key:eventKey } });
    } catch (error) { throw translateRpcFailure(error); }
  } else {
    await withLocalMutation(async () => {
      const db=await readLocalDb();
      db.contentReactions ||= [];db.contentInteractionEvents ||= [];
      const replay=db.contentInteractionEvents.find(item => item.source_event_key === eventKey);
      if (assertLocalReplay(replay,{ userId,creationId,targetUserId:null,action,requestFingerprint })) return;
      const creation=active ? availableCreation(db,creationId) : (db.creations || []).find(item => item.id === creationId);
      if (!creation) throw publicError("内容不存在",404,"CONTENT_INTERACTION_RESOURCE_NOT_FOUND");
      if (active) assertLocalActionRate(db.contentInteractionEvents,{ userId,action:["like","save"],max:120,windowMs:3600000,code:"CONTENT_REACTION_RATE_LIMITED",message:"点赞或收藏操作过于频繁，请稍后重试" });
      db.contentReactions=db.contentReactions.filter(item => item.user_id !== userId || item.creation_id !== creationId || item.reaction_kind !== reactionKind);
      if (active) db.contentReactions.unshift({ user_id:userId,creation_id:creationId,reaction_kind:reactionKind,created_at:new Date().toISOString() });
      db.contentInteractionEvents.unshift({ id:crypto.randomUUID(),user_id:userId,creation_id:creationId,target_user_id:null,action,request_fingerprint:requestFingerprint,source_event_key:eventKey,metadata:{ reaction_kind:reactionKind,active },created_at:new Date().toISOString() });
      if (active) enqueueLocalInteractionNotification(db,{ recipientId:creation.user_id,actorId:userId,kind:reactionKind,creationId,sourceEventKey:notificationSourceKey(eventKey) });
      await writeLocalDb(db);
    });
  }
  return { kind:reactionKind,active };
}

async function listComments(req,url,creationId) {
  const viewer=await optionalRequestUser(req);
  const limit=Math.min(30,Math.max(1,Number(url.searchParams.get("limit") || 20)));
  const cursor=decodeCommentCursor(url.searchParams.get("cursor"));
  const viewerId=viewer?.id || null;
  let rows;
  if (configured.database) {
    rows=await supabaseRequest("rpc/list_public_content_comments_v2",{ method:"POST",body:{ p_creation_id:creationId,p_viewer_id:viewerId,p_before_at:cursor?.at || null,p_before_id:cursor?.id || null,p_limit:limit + 1 } });
  } else {
    const db=await readLocalDb();
    availableCreation(db,creationId);
    rows=paginateLocalComments(db.contentComments,creationId,cursor,limit,viewerId).map(item => commentWithProfiles(db,item));
  }
  const hasMore=(rows || []).length > limit;
  const pageRows=(rows || []).slice(0,limit);
  return { items:pageRows.map(item => publicCommentRecord(item,{ viewerId })),next_cursor:hasMore ? encodeCommentCursor(pageRows.at(-1)) : null };
}

async function loadCreatedComment(commentId,viewerId) {
  const rows=await supabaseRequest("content_comments",{ query:`?select=id,creation_id,parent_id,user_id,body,status,moderation_status,created_at&id=eq.${encodeURIComponent(commentId)}&limit=1` });
  const row=rows?.[0];
  if (!row) throw publicError("评论暂时无法读取",503,"CONTENT_COMMENT_READ_FAILED");
  const profile=(await supabaseRequest("profiles",{ query:`?select=display_name,avatar_url&id=eq.${encodeURIComponent(row.user_id)}&limit=1` }))?.[0] || null;
  let parent=null,parentProfile=null;
  if (row.parent_id) {
    parent=(await supabaseRequest("content_comments",{ query:`?select=id,user_id,status,moderation_status&id=eq.${encodeURIComponent(row.parent_id)}&limit=1` }))?.[0] || null;
    if (parent?.user_id) parentProfile=(await supabaseRequest("profiles",{ query:`?select=display_name&id=eq.${encodeURIComponent(parent.user_id)}&limit=1` }))?.[0] || null;
  }
  return publicCommentRecord({ ...row,profiles:profile,parent_author_id:parent?.user_id || null,parent_profiles:parentProfile },{ viewerId });
}

async function createComment(req,creationId) {
  const userId=await requestUserId(req);
  const input=await readJsonBody(req);
  const body=normalizeCommentBody(input.body);
  const parentId=input.parent_id ? requireSocialResourceId(input.parent_id,"评论") : null;
  const key=requireIdempotencyKey(input.idempotency_key);
  const requestFingerprint=fingerprint({ action:"comment",creationId,parentId,body });
  const eventKey=sourceEventKey(userId,key);
  const assessment=await evaluateSensitivePolicy({ scope:"content",text:body });
  const moderationStatus=assessment.decision === "review" ? "reviewing" : "active";
  if (configured.database) {
    try {
      const result=await supabaseRequest("rpc/create_content_comment_idempotent_v2",{ method:"POST",body:{
        p_creation_id:creationId,p_user_id:userId,p_parent_id:parentId,p_body:body,
        p_normalized_policy_text:normalizePolicyText(body),
        p_policy_decision:assessment.decision,p_policy_rule_ids:assessment.ruleIds,
        p_policy_matched_count:assessment.matchedCount,
        p_policy_rule_ids_truncated:assessment.ruleIdsTruncated,
        p_policy_version:assessment.policyVersion,
        p_request_fingerprint:requestFingerprint,p_source_event_key:eventKey,
      } });
      const commentId=Array.isArray(result) ? result[0] : result;
      return loadCreatedComment(commentId,userId);
    } catch (error) { throw translateRpcFailure(error); }
  }
  if (assessment.decision === "block") throw publicError("评论包含不可发布内容，请修改后重试",422,"SENSITIVE_POLICY_BLOCKED");
  return withLocalMutation(async () => {
    const db=await readLocalDb();
    db.contentComments ||= [];db.contentInteractionEvents ||= [];
    const replay=db.contentInteractionEvents.find(item => item.source_event_key === eventKey);
    if (assertLocalReplay(replay,{ userId,creationId,targetUserId:null,action:"comment",requestFingerprint })) {
      const existing=db.contentComments.find(item => item.id === replay.metadata?.comment_id);
      if (!existing) throw publicError("评论暂时无法读取",503,"CONTENT_COMMENT_READ_FAILED");
      return publicCommentRecord(commentWithProfiles(db,existing),{ viewerId:userId });
    }
    assertLocalActionRate(db.contentInteractionEvents,{ userId,action:"comment",max:12,windowMs:60000,code:"CONTENT_COMMENT_RATE_LIMITED",message:"评论过于频繁，请稍后重试" });
    const creation=availableCreation(db,creationId);
    const parent=parentId ? db.contentComments.find(item => item.id === parentId && item.creation_id === creationId && item.status === "published" && item.moderation_status === "active") : null;
    if (parentId && !parent) {
      throw publicError("回复的评论已不可用",409,"CONTENT_COMMENT_PARENT_NOT_FOUND");
    }
    const now=new Date().toISOString();
    const comment={
      id:crypto.randomUUID(),creation_id:creationId,user_id:userId,parent_id:parentId,
      body,status:"published",moderation_status:moderationStatus,source_event_key:eventKey,
      policy_decision:assessment.decision,policy_rule_ids:assessment.ruleIds,
      policy_version:assessment.policyVersion,policy_matched_count:assessment.matchedCount,
      policy_rule_ids_truncated:assessment.ruleIdsTruncated,created_at:now,updated_at:now,
    };
    db.contentComments.unshift(comment);
    db.contentInteractionEvents.unshift({ id:crypto.randomUUID(),user_id:userId,creation_id:creationId,target_user_id:null,action:"comment",request_fingerprint:requestFingerprint,source_event_key:eventKey,metadata:{ comment_id:comment.id,parent_id:parentId,moderation_status:moderationStatus,policy_version:assessment.policyVersion,policy_matched_count:assessment.matchedCount,policy_rule_ids_truncated:assessment.ruleIdsTruncated },created_at:now });
    if (moderationStatus === "active") enqueueLocalInteractionNotification(db,{ recipientId:parent?.user_id || creation.user_id,actorId:userId,kind:parent ? "reply" : "comment",creationId,commentId:comment.id,sourceEventKey:notificationSourceKey(eventKey) });
    await writeLocalDb(db);
    return publicCommentRecord(commentWithProfiles(db,comment),{ viewerId:userId });
  });
}

async function deleteComment(req,commentId) {
  const userId=await requestUserId(req);
  const input=await readJsonBody(req);
  const key=requireIdempotencyKey(input.idempotency_key);
  const requestFingerprint=fingerprint({ action:"comment_delete",commentId });
  const eventKey=sourceEventKey(userId,key);
  let creationId;
  if (configured.database) {
    try {
      const result=await supabaseRequest("rpc/delete_content_comment_idempotent",{ method:"POST",body:{ p_comment_id:commentId,p_user_id:userId,p_request_fingerprint:requestFingerprint,p_source_event_key:eventKey } });
      creationId=Array.isArray(result) ? result[0] : result;
    } catch (error) { throw translateRpcFailure(error); }
  } else {
    creationId=await withLocalMutation(async () => {
      const db=await readLocalDb();
      db.contentComments ||= [];db.contentInteractionEvents ||= [];
      const replay=db.contentInteractionEvents.find(item => item.source_event_key === eventKey);
      if (replay) {
        if (replay.user_id !== userId || replay.action !== "comment_delete" || replay.request_fingerprint !== requestFingerprint || replay.metadata?.comment_id !== commentId) {
          throw publicError("幂等键已用于其他互动",409,"CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT");
        }
        return replay.creation_id;
      }
      const index=db.contentComments.findIndex(item => item.id === commentId);
      if (index < 0) throw publicError("评论不存在",404,"CONTENT_COMMENT_NOT_FOUND");
      const comment=db.contentComments[index];
      if (comment.user_id !== userId) throw publicError("只能删除自己发布的评论",403,"CONTENT_COMMENT_DELETE_FORBIDDEN");
      if (comment.status !== "published") throw publicError("评论状态已变化，请刷新后重试",409,"CONTENT_COMMENT_DELETE_STATE_CONFLICT");
      const now=new Date().toISOString();
      db.contentComments[index]={ ...comment,status:"deleted",body:"[已删除]",deleted_at:now,updated_at:now };
      db.contentInteractionEvents.unshift({ id:crypto.randomUUID(),user_id:userId,creation_id:comment.creation_id,target_user_id:null,action:"comment_delete",request_fingerprint:requestFingerprint,source_event_key:eventKey,metadata:{ comment_id:commentId,parent_id:comment.parent_id || null },created_at:now });
      await writeLocalDb(db);
      return comment.creation_id;
    });
  }
  return { id:commentId,creation_id:creationId,status:"deleted" };
}

async function recordShare(req,creationId) {
  const userId=await requestUserId(req);
  const body=await readJsonBody(req);
  const channel=String(body.channel || "");
  if (!SHARE_CHANNELS.has(channel)) throw publicError("分享渠道无效",400,"CONTENT_SHARE_CHANNEL_INVALID");
  const key=requireIdempotencyKey(body.idempotency_key);
  const requestFingerprint=fingerprint({ action:"share",creationId,channel });
  const eventKey=sourceEventKey(userId,key);
  if (configured.database) {
    try {
      await supabaseRequest("rpc/record_content_share_idempotent",{ method:"POST",body:{ p_creation_id:creationId,p_user_id:userId,p_channel:channel,p_request_fingerprint:requestFingerprint,p_source_event_key:eventKey } });
    } catch (error) { throw translateRpcFailure(error); }
  } else {
    await withLocalMutation(async () => {
      const db=await readLocalDb();
      db.contentShareEvents ||= [];db.contentInteractionEvents ||= [];
      const replay=db.contentShareEvents.find(item => item.source_event_key === eventKey);
      if (replay) {
        if (replay.creation_id !== creationId || replay.user_id !== userId || replay.channel !== channel || replay.request_fingerprint !== requestFingerprint) throw publicError("幂等键已用于其他互动",409,"CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT");
        return;
      }
      availableCreation(db,creationId);
      assertLocalActionRate(db.contentShareEvents,{ userId,action:null,max:60,windowMs:3600000,code:"CONTENT_SHARE_RATE_LIMITED",message:"分享操作过于频繁，请稍后重试" });
      const now=new Date().toISOString();
      const shareId=crypto.randomUUID();
      db.contentShareEvents.unshift({ id:shareId,creation_id:creationId,user_id:userId,channel,request_fingerprint:requestFingerprint,source_event_key:eventKey,created_at:now });
      db.contentInteractionEvents.unshift({ id:crypto.randomUUID(),user_id:userId,creation_id:creationId,target_user_id:null,action:"share",request_fingerprint:requestFingerprint,source_event_key:`${eventKey}:interaction`,metadata:{ share_id:shareId,channel },created_at:now });
      await writeLocalDb(db);
    });
  }
  return { recorded:true,channel };
}

export async function handleContentInteractionRoutes(req,res,url) {
  const followMatch=url.pathname.match(/^\/api\/content\/creators\/([0-9a-f-]{36})\/follow$/iu);
  if (followMatch && req.method === "PUT") return send(res,200,await setFollow(req,requireSocialResourceId(followMatch[1],"创作者")));
  const reactionMatch=url.pathname.match(/^\/api\/content\/creations\/([0-9a-f-]{36})\/reactions\/(like|save)$/iu);
  if (reactionMatch && req.method === "PUT") {
    const kind=String(reactionMatch[2]).toLowerCase();
    if (!REACTION_KINDS.has(kind)) return false;
    return send(res,200,await setReaction(req,requireSocialResourceId(reactionMatch[1]),kind));
  }
  const commentsMatch=url.pathname.match(/^\/api\/content\/creations\/([0-9a-f-]{36})\/comments$/iu);
  if (commentsMatch && req.method === "GET") return send(res,200,await listComments(req,url,requireSocialResourceId(commentsMatch[1])));
  if (commentsMatch && req.method === "POST") return send(res,201,await createComment(req,requireSocialResourceId(commentsMatch[1])));
  const commentMatch=url.pathname.match(/^\/api\/content\/comments\/([0-9a-f-]{36})$/iu);
  if (commentMatch && req.method === "DELETE") return send(res,200,await deleteComment(req,requireSocialResourceId(commentMatch[1],"评论")));
  const sharesMatch=url.pathname.match(/^\/api\/content\/creations\/([0-9a-f-]{36})\/shares$/iu);
  if (sharesMatch && req.method === "POST") return send(res,201,await recordShare(req,requireSocialResourceId(sharesMatch[1])));
  return false;
}
