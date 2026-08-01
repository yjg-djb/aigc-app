import { apiRequest } from "./client";
import type {
  ContentComment,
  ContentCommentPage,
  ContentReactionKind,
  ContentShareChannel,
} from "./types";

export function setContentFollow(creatorId:string,active:boolean,idempotencyKey:string=crypto.randomUUID()) {
  return apiRequest<{ active:boolean }>(`/api/content/creators/${encodeURIComponent(creatorId)}/follow`,{
    method:"PUT",
    body:JSON.stringify({ active,idempotency_key:idempotencyKey }),
  });
}

export function setContentReaction(creationId:string,kind:ContentReactionKind,active:boolean,idempotencyKey:string=crypto.randomUUID()) {
  return apiRequest<{ kind:ContentReactionKind;active:boolean }>(`/api/content/creations/${encodeURIComponent(creationId)}/reactions/${kind}`,{
    method:"PUT",
    body:JSON.stringify({ active,idempotency_key:idempotencyKey }),
  });
}

export function listPublicContentComments(creationId:string,cursor?:string | null,limit=20) {
  const params=new URLSearchParams({ limit:String(limit) });
  if (cursor) params.set("cursor",cursor);
  return apiRequest<ContentCommentPage>(`/api/content/creations/${encodeURIComponent(creationId)}/comments?${params.toString()}`);
}

export function createContentComment(creationId:string,body:string,parentId?:string | null,idempotencyKey:string=crypto.randomUUID()) {
  return apiRequest<ContentComment>(`/api/content/creations/${encodeURIComponent(creationId)}/comments`,{
    method:"POST",
    body:JSON.stringify({ body,parent_id:parentId || null,idempotency_key:idempotencyKey }),
  });
}

export function deleteContentComment(commentId:string,idempotencyKey:string=crypto.randomUUID()) {
  return apiRequest<{ id:string;creation_id:string;status:"deleted" }>(`/api/content/comments/${encodeURIComponent(commentId)}`,{
    method:"DELETE",
    body:JSON.stringify({ idempotency_key:idempotencyKey }),
  });
}

export function recordContentShare(creationId:string,channel:ContentShareChannel,idempotencyKey:string=crypto.randomUUID()) {
  return apiRequest<{ recorded:true;channel:ContentShareChannel }>(`/api/content/creations/${encodeURIComponent(creationId)}/shares`,{
    method:"POST",
    body:JSON.stringify({ channel,idempotency_key:idempotencyKey }),
  });
}
