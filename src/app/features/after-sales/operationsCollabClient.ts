import type { AfterSaleEvidence, AfterSaleMessage } from "../../../../clients/after-sales/contract";
import { apiRequest, type ApiRequestScope } from "../../services/httpClient";
import { requestPrivateImage } from "../../services/privateImageRequest";
import type { OperationRole } from "./operationsContract";

export async function listAfterSaleCollabEvidence(role: OperationRole, requestId: string): Promise<AfterSaleEvidence[]> {
  const id = encodeURIComponent(requestId);
  const path = role === "merchant"
    ? `/api/merchant/after-sales/${id}/evidence`
    : `/api/admin/after-sales/${id}/evidence`;
  const res = await apiRequest<AfterSaleEvidence[] | { items?: AfterSaleEvidence[] }>(path);
  if (Array.isArray(res)) return res;
  if (res && typeof res === "object" && Array.isArray(res.items)) return res.items;
  throw new Error("售后凭证响应格式无效，请刷新重试");
}

export async function loadAfterSaleEvidenceImage(
  role: OperationRole,
  requestId: string,
  evidenceId: string,
  scope: ApiRequestScope,
  signal: AbortSignal,
): Promise<string> {
  const rid = encodeURIComponent(requestId);
  const eid = encodeURIComponent(evidenceId);
  const { blob } = role === "merchant"
    ? await requestPrivateImage(`/api/merchant/after-sales/${rid}/evidence/${eid}/content`, scope, signal)
    : await requestPrivateImage(`/api/admin/after-sales/${rid}/evidence/${eid}/content`, scope, signal);
  return URL.createObjectURL(blob);
}

export interface AfterSaleCollabMessagePage {
  readonly items: AfterSaleMessage[];
  readonly nextCursor: string | null;
}

export async function listAfterSaleCollabMessagePage(
  role: OperationRole,
  requestId: string,
  options: { readonly cursor?: string | null; readonly limit?: number } = {},
): Promise<AfterSaleCollabMessagePage> {
  const id = encodeURIComponent(requestId);
  const params = new URLSearchParams();
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.limit != null) params.set("limit", String(options.limit));
  const query = params.size ? `?${params.toString()}` : "";
  const path = role === "merchant"
    ? `/api/merchant/after-sales/${id}/messages${query}`
    : `/api/admin/after-sales/${id}/messages${query}`;
  const res = await apiRequest<{ items?: AfterSaleMessage[]; next_cursor?: string | null }>(path);
  if (!res || typeof res !== "object" || !Array.isArray(res.items)) {
    throw new Error("售后留言响应格式无效，请刷新重试");
  }
  return {
    items: res.items,
    nextCursor: typeof res.next_cursor === "string" && res.next_cursor ? res.next_cursor : null,
  };
}

export async function listAfterSaleCollabMessages(role: OperationRole, requestId: string): Promise<AfterSaleMessage[]> {
  const page = await listAfterSaleCollabMessagePage(role, requestId);
  return page.items;
}

export async function postAfterSaleCollabMessage(
  role: OperationRole,
  requestId: string,
  body: string,
  idempotencyKey: string,
): Promise<AfterSaleMessage> {
  const id = encodeURIComponent(requestId);
  if (role === "merchant") {
    return apiRequest<AfterSaleMessage>(`/api/merchant/after-sales/${id}/messages`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ body, idempotency_key: idempotencyKey }),
    });
  }
  return apiRequest<AfterSaleMessage>(`/api/admin/after-sales/${id}/messages`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ body, idempotency_key: idempotencyKey }),
  });
}
