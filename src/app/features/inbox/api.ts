import { apiRequest } from "../../services/httpClient";

export type StoreInboxFilter = "all" | "unread" | "after_sale";

export interface StoreInboxConversation {
  id: string;
  buyer_id: string;
  buyer_name: string;
  context_type: "product" | "order";
  context_id: string;
  context_title: string;
  context_image: string | null;
  order_id: string | null;
  order_no: string | null;
  order_status: string | null;
  after_sale_id: string | null;
  after_sale_no: string | null;
  after_sale_status: string | null;
  last_message: string;
  unread_count: number;
  next_sequence: number;
  read_sequence: number;
  can_send: boolean;
  updated_at: string;
}

export interface StoreInboxListResponse {
  items: StoreInboxConversation[];
  unread_total: number;
  total: number;
  schema_ready: boolean;
}

export interface StoreInboxMessage {
  id: string;
  conversation_id: string;
  sequence: number;
  sender_role: "merchant" | "customer";
  mine: boolean;
  body: string;
  created_at: string;
}

export interface StoreInboxOrderContext {
  order_id: string;
  order_no: string;
  fulfillment_id: string | null;
  fulfillment_status: string | null;
  total_amount: number;
  tracking_company: string | null;
  tracking_number: string | null;
  created_at: string;
  items: {
    product_name: string;
    product_image: string | null;
    quantity: number;
    line_total: number;
    has_customization: boolean;
  }[];
}

export interface StoreInboxAfterSaleContext {
  id: string;
  request_no: string;
  request_type: string;
  status: string;
  requested_amount: number;
  reason_code: string;
  created_at: string;
}

export interface StoreInboxThreadResponse {
  conversation: StoreInboxConversation;
  items: StoreInboxMessage[];
  through_sequence: number;
  next_before: number | null;
  order_context: StoreInboxOrderContext | null;
  after_sale_context: StoreInboxAfterSaleContext | null;
}

export type StoreReviewFilter = "all" | "unreplied" | "low";

export interface StoreReviewItem {
  id: string;
  order_id: string;
  order_no: string;
  order_item_id: string;
  product_id: string;
  product_name: string;
  product_image: string | null;
  variant_name: string | null;
  reviewer_name: string;
  rating: number;
  body: string;
  status: string;
  merchant_reply: string | null;
  merchant_replied_at: string | null;
  published_at: string;
}

export interface StoreReviewsPage {
  items: StoreReviewItem[];
  summary: {
    total: number;
    avg_rating: number;
    unreplied_count: number;
    positive_rate: number;
  };
}

export async function listStoreInboxConversations(params: {
  filter?: StoreInboxFilter;
  q?: string;
  limit?: number;
} = {}): Promise<StoreInboxListResponse> {
  const qs = new URLSearchParams();
  if (params.filter) qs.set("filter", params.filter);
  if (params.q && params.q.trim()) qs.set("q", params.q.trim());
  qs.set("limit", String(params.limit ?? 30));
  return apiRequest<StoreInboxListResponse>(`/api/merchant/inbox/conversations?${qs.toString()}`);
}

export async function getStoreInboxThread(
  conversationId: string,
  before?: number | null,
): Promise<StoreInboxThreadResponse> {
  const base = `/api/merchant/inbox/conversations/${encodeURIComponent(conversationId)}/messages`;
  if (before) {
    return apiRequest<StoreInboxThreadResponse>(
      `/api/merchant/inbox/conversations/${encodeURIComponent(conversationId)}/messages?before=${encodeURIComponent(String(before))}`,
    );
  }
  return apiRequest<StoreInboxThreadResponse>(base);
}

export async function sendStoreInboxReply(
  conversationId: string,
  body: string,
  idempotencyKey: string,
): Promise<StoreInboxMessage> {
  return apiRequest<StoreInboxMessage>(
    `/api/merchant/inbox/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ body, idempotency_key: idempotencyKey }),
    },
  );
}

export async function markStoreInboxRead(
  conversationId: string,
  throughSequence?: number,
): Promise<{ id: string; read_sequence: number }> {
  return apiRequest<{ id: string; read_sequence: number }>(
    `/api/merchant/inbox/conversations/${encodeURIComponent(conversationId)}/read`,
    {
      method: "POST",
      body: JSON.stringify(throughSequence === undefined ? {} : { through_sequence: throughSequence }),
    },
  );
}

export async function openStoreOrderConversation(
  orderId: string,
  idempotencyKey: string,
): Promise<{ id: string }> {
  return apiRequest<{ id: string }>("/api/merchant/inbox/conversations/open-order", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ order_id: orderId, idempotency_key: idempotencyKey }),
  });
}

export async function listStoreReviews(params: {
  filter?: StoreReviewFilter;
  limit?: number;
} = {}): Promise<StoreReviewsPage> {
  const qs = new URLSearchParams();
  if (params.filter) qs.set("filter", params.filter);
  qs.set("limit", String(params.limit ?? 30));
  return apiRequest<StoreReviewsPage>(`/api/merchant/reviews?${qs.toString()}`);
}

export async function replyStoreReview(
  reviewId: string,
  reply: string,
  idempotencyKey: string,
): Promise<StoreReviewItem> {
  return apiRequest<StoreReviewItem>(`/api/merchant/reviews/${encodeURIComponent(reviewId)}/reply`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ reply, idempotency_key: idempotencyKey }),
  });
}
