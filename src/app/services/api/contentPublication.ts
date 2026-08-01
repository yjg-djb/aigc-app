import { apiRequest } from "./client";
import type {
  ContentFeedPage,
  ContentPublicationAppeal,
  ContentPublicationInput,
  PrivateContentPublication,
} from "./types";

export function listPublicContentFeed(cursor?: string | null,limit = 10,feed:"recommend" | "following" = "recommend"): Promise<ContentFeedPage> {
  const params = new URLSearchParams({ limit:String(limit) });
  if (cursor) params.set("cursor",cursor);
  if (feed === "following") params.set("feed","following");
  return apiRequest<ContentFeedPage>(`/api/content/feed?${params.toString()}`);
}

export function getPublicContent(creationId:string):Promise<ContentFeedPage["items"][number]> {
  return apiRequest<ContentFeedPage["items"][number]>(`/api/content/creations/${encodeURIComponent(creationId)}`);
}

export async function listMyContentPublications(): Promise<PrivateContentPublication[]> {
  return (await apiRequest<{ items:PrivateContentPublication[] }>("/api/content/publications/mine")).items;
}

export function createContentPublication(
  input:ContentPublicationInput & { creation_id:string },
  idempotencyKey:string = crypto.randomUUID(),
):Promise<PrivateContentPublication> {
  return apiRequest<PrivateContentPublication>("/api/content/publications",{
    method:"POST",
    body:JSON.stringify({ ...input,idempotency_key:idempotencyKey }),
  });
}

export function updateContentPublication(
  creationId:string,
  input:ContentPublicationInput,
  idempotencyKey:string = crypto.randomUUID(),
):Promise<PrivateContentPublication> {
  return apiRequest<PrivateContentPublication>(`/api/content/publications/${encodeURIComponent(creationId)}`,{
    method:"PATCH",
    body:JSON.stringify({ ...input,idempotency_key:idempotencyKey }),
  });
}

export function deleteContentPublication(
  creationId:string,
  expectedVersion:number,
  reason:string,
  idempotencyKey:string = crypto.randomUUID(),
):Promise<PrivateContentPublication> {
  return apiRequest<PrivateContentPublication>(`/api/content/publications/${encodeURIComponent(creationId)}`,{
    method:"DELETE",
    body:JSON.stringify({ expected_version:expectedVersion,reason,idempotency_key:idempotencyKey }),
  });
}

export function reviewContentPublication(
  creationId:string,
  action:"approve" | "reject",
  reason:string,
  idempotencyKey:string = crypto.randomUUID(),
):Promise<PrivateContentPublication> {
  return apiRequest<PrivateContentPublication>(`/api/admin/content-publications/${encodeURIComponent(creationId)}`,{
    method:"PATCH",
    body:JSON.stringify({ action,reason,idempotency_key:idempotencyKey }),
  });
}

export function submitContentPublicationAppeal(
  creationId:string,
  expectedVersion:number,
  reason:string,
  idempotencyKey:string = crypto.randomUUID(),
):Promise<ContentPublicationAppeal> {
  return apiRequest<ContentPublicationAppeal>(`/api/content/publications/${encodeURIComponent(creationId)}/appeals`,{
    method:"POST",
    body:JSON.stringify({ expected_version:expectedVersion,reason,idempotency_key:idempotencyKey }),
  });
}

export function reviewContentPublicationAppeal(
  appealId:string,
  action:"approve" | "reject",
  reason:string,
  idempotencyKey:string = crypto.randomUUID(),
):Promise<ContentPublicationAppeal> {
  return apiRequest<ContentPublicationAppeal>(`/api/admin/content-publication-appeals/${encodeURIComponent(appealId)}`,{
    method:"PATCH",
    body:JSON.stringify({ action,reason,idempotency_key:idempotencyKey }),
  });
}
