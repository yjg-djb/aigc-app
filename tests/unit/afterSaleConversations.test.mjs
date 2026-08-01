import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  afterSaleMessageFingerprint,
  decodeAfterSaleMessageCursor,
  encodeAfterSaleMessageCursor,
  findLocalAfterSaleMessageReplay,
  markLocalAfterSaleConversationRead,
  normalizeAfterSaleMessageInput,
  paginateLocalAfterSaleMessages,
  publicAfterSaleMessage,
} from "../../server/services/after-sale-conversations.mjs";
import {
  projectAfterSaleRequest,
  publicRefundReceipt,
} from "../../server/services/after-sales.mjs";

const requestId = "11111111-1111-4111-8111-111111111111";
const consumerId = "22222222-2222-4222-8222-222222222222";
const merchantId = "33333333-3333-4333-8333-333333333333";

const participantMessage = {
  id:"44444444-4444-4444-8444-444444444444",
  request_id:requestId,
  sender_id:merchantId,
  sender_role:"merchant",
  audience:"participants",
  body:"我们已经收到材料，正在核对。",
  attachment_refs:[],
  created_at:"2026-07-31T03:20:00.000Z",
};

describe("after-sale participant conversation", () => {
  it("keeps message fingerprints stable and rejects replay conflicts", () => {
    const left = afterSaleMessageFingerprint({
      requestId,
      role:"consumer",
      body:" 请问什么时候处理？ ",
      audience:"participants",
      attachments:[],
    });
    const right = afterSaleMessageFingerprint({
      attachments:[],
      audience:"participants",
      body:"请问什么时候处理？",
      role:"consumer",
      requestId,
    });
    expect(left).toBe(right);
    expect(findLocalAfterSaleMessageReplay([{
      actor_id:consumerId,
      idempotency_key:"same-key",
      request_id:requestId,
      request_fingerprint:left,
      message_id:participantMessage.id,
    }], consumerId, "same-key", requestId, left)).toMatchObject({
      message_id:participantMessage.id,
    });
    expect(() => findLocalAfterSaleMessageReplay([{
      actor_id:consumerId,
      idempotency_key:"same-key",
      request_id:requestId,
      request_fingerprint:left,
    }], consumerId, "same-key", requestId, "different")).toThrow("不能用于不同内容");
  });

  it("enforces audience and bounded private attachment references", () => {
    expect(normalizeAfterSaleMessageInput({
      body:"补充一张商品细节图",
      attachments:[{
        file_name:"detail.webp",
        mime_type:"image/webp",
        size_bytes:1024,
        storage_key:`after-sales/${requestId}/evidence/detail.webp`,
      }],
    }, { requestId, role:"consumer" })).toMatchObject({
      audience:"participants",
      body:"补充一张商品细节图",
    });
    expect(() => normalizeAfterSaleMessageInput({
      body:"内部说明",
      audience:"platform_internal",
    }, { requestId, role:"consumer" })).toThrow("只能发送给售后参与方");
    expect(() => normalizeAfterSaleMessageInput({
      body:"附件",
      attachments:[{
        file_name:"payload.svg",
        mime_type:"image/svg+xml",
        size_bytes:1024,
        storage_key:`after-sales/${requestId}/payload.svg`,
      }],
    }, { requestId, role:"merchant" })).toThrow("JPG、PNG 或 WebP");
  });

  it("uses stable cursors, audience filters and per-account read high-water marks", () => {
    const cursor = encodeAfterSaleMessageCursor(participantMessage);
    expect(decodeAfterSaleMessageCursor(cursor)).toEqual({
      at:participantMessage.created_at,
      id:participantMessage.id,
    });
    const internalMessage = {
      ...participantMessage,
      id:"55555555-5555-4555-8555-555555555555",
      audience:"platform_internal",
      body:"渠道原始错误信息",
      created_at:"2026-07-31T03:21:00.000Z",
    };
    const db = {
      afterSaleMessages:[participantMessage, internalMessage],
      afterSaleMessageReads:[],
    };
    const consumerPage = paginateLocalAfterSaleMessages(db.afterSaleMessages, {
      actorId:consumerId,
      cursor:null,
      limit:30,
      reads:db.afterSaleMessageReads,
      requestId,
      role:"consumer",
    });
    expect(consumerPage.items).toEqual([participantMessage]);
    expect(consumerPage.unreadCount).toBe(1);
    expect(markLocalAfterSaleConversationRead(db, {
      actorId:consumerId,
      messageId:participantMessage.id,
      requestId,
      role:"consumer",
    })).toBe(0);
    expect(() => markLocalAfterSaleConversationRead(db, {
      actorId:consumerId,
      messageId:internalMessage.id,
      requestId,
      role:"consumer",
    })).toThrow("不存在或无权访问");
  });

  it("never returns private storage keys, provider payloads or operational notes to consumers", () => {
    const publicMessage = publicAfterSaleMessage({
      ...participantMessage,
      attachment_refs:[{
        file_name:"detail.webp",
        mime_type:"image/webp",
        size_bytes:1024,
        storage_key:`after-sales/${requestId}/secret/detail.webp`,
      }],
    });
    expect(publicMessage.attachments[0]).not.toHaveProperty("storage_key");

    const refund = {
      refund_no:"RF202607310001",
      provider:"stripe",
      provider_refund_id:"re_secret_provider_12345678",
      amount:699,
      currency:"CNY",
      status:"failed",
      failure_code:"raw_provider_code",
      failure_message:"raw provider payload",
      requested_at:"2026-07-31T03:00:00.000Z",
      updated_at:"2026-07-31T03:20:00.000Z",
    };
    expect(publicRefundReceipt(refund)).toMatchObject({
      channel_label:"原支付渠道",
      reference_masked:"•••• 5678",
      failure_summary:"退款暂未完成，平台已保留失败记录并会继续处理。",
    });
    const projected = projectAfterSaleRequest({
      id:requestId,
      refund_reference:"re_secret_provider_12345678",
      platform_decision:"平台内部调查备注",
      merchant_response:"商家运营备注",
      inspection_note:"仓库内部验货细节",
      consumer_evidence:{ private_storage_key:"secret" },
      after_sale_events:[{
        id:"66666666-6666-4666-8666-666666666666",
        request_id:requestId,
        actor_role:"platform",
        actor_id:"77777777-7777-4777-8777-777777777777",
        action:"fail_refund",
        from_status:"refund_processing",
        to_status:"refund_failed",
        note:"raw provider payload",
        evidence:{ payload_hash:"secret" },
        created_at:"2026-07-31T03:20:00.000Z",
      }],
      payment_refunds:[refund],
    }, "consumer");
    expect(projected).not.toHaveProperty("payment_refunds");
    expect(projected).not.toHaveProperty("refund_reference");
    expect(projected).not.toHaveProperty("platform_decision");
    expect(projected).not.toHaveProperty("merchant_response");
    expect(projected.after_sale_events[0]).not.toHaveProperty("actor_id");
    expect(projected.after_sale_events[0]).not.toHaveProperty("evidence");
    expect(projected.after_sale_events[0].note).not.toContain("provider");
  });

  it("keeps the database conversation append-only, rate-limited and service-only", () => {
    const migration = readFileSync(path.resolve(
      process.cwd(),
      "supabase/migrations/20260731031748_add_after_sale_conversations_and_public_refund_receipts.sql",
    ), "utf8");
    expect(migration).toContain("create table if not exists public.after_sale_messages");
    expect(migration).toContain("create table if not exists private.after_sale_message_reads");
    expect(migration).toContain("after_sale_messages_immutable_trigger");
    expect(migration).toContain("before update or delete on public.after_sale_messages");
    expect(migration).toContain("append_after_sale_message_idempotent");
    expect(migration).toContain("list_after_sale_conversation");
    expect(migration).toContain("mark_after_sale_conversation_read");
    expect(migration).toContain("after_sale_messages_request_cursor_idx");
    expect(migration).toContain("created_at > v_now - interval '1 minute'");
    expect(migration).toContain("jsonb_array_length(attachment_refs) <= 3");
    expect(migration).toContain("revoke all on public.after_sale_messages from public, anon, authenticated");
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/i);
  });
});
