import type { AfterSaleEvidence, AfterSaleMessage } from "../../../../clients/after-sales/contract";
import { apiRequest, type ApiRequestScope } from "../../services/httpClient";
import { requestPrivateImage } from "../../services/privateImageRequest";
import type { OperationRole } from "./operationsContract";

export async function listAfterSaleCollabEvidence(role: OperationRole, requestId: string): Promise<AfterSaleEvidence[]> {
  const id = encodeURIComponent(requestId);
  const res = role === "merchant"
    ? await apiRequest<{ items?: AfterSaleEvidence[] }>(`/api/merchant/after-sales/${id}/evidence`)
    : await apiRequest<{ items?: AfterSaleEvidence[] }>(`/api/admin/after-sales/${id}/evidence`);
  return Array.isArray(res.items) ? res.items : [];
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

export async function listAfterSaleCollabMessages(role: OperationRole, requestId: string): Promise<AfterSaleMessage[]> {
  const id = encodeURIComponent(requestId);
  const res = role === "merchant"
    ? await apiRequest<{ items?: AfterSaleMessage[] }>(`/api/merchant/after-sales/${id}/messages`)
    : await apiRequest<{ items?: AfterSaleMessage[] }>(`/api/admin/after-sales/${id}/messages`);
  return Array.isArray(res.items) ? res.items : [];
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
