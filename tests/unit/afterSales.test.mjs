import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  afterSaleActionFingerprint,
  afterSaleRequestFingerprint,
  assertAfterSaleEligibility,
  findLocalAfterSaleReplay,
  transitionAfterSaleRequest,
} from "../../server/services/after-sales.mjs";

const baseRequest = {
  id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  user_id:"consumer-1",
  store_id:"store-1",
  request_type:"refund_only",
  status:"pending_merchant",
  requested_amount:699,
  approved_amount:null,
  consumer_evidence:{},
  merchant_response:"",
  platform_decision:"",
  version:1,
};

describe("after-sale workflow", () => {
  it("only offers request types that match fulfillment progress", () => {
    expect(() => assertAfterSaleEligibility("paid", "refund_only")).not.toThrow();
    expect(() => assertAfterSaleEligibility("paid", "cancel_refund")).not.toThrow();
    expect(() => assertAfterSaleEligibility("processing", "refund_only")).not.toThrow();
    expect(() => assertAfterSaleEligibility("shipped", "return_refund")).not.toThrow();
    expect(() => assertAfterSaleEligibility("completed", "exchange")).not.toThrow();
    expect(() => assertAfterSaleEligibility("shipped", "refund_only")).toThrow("仅待生产或生产中的履约单可申请取消或仅退款");
    expect(() => assertAfterSaleEligibility("paid", "reship")).toThrow("仅适用于已发货或已完成");
  });

  it("keeps fingerprints stable and rejects one key reused with different data", () => {
    const left = afterSaleRequestFingerprint({ fulfillmentId:"f-1", requestType:"refund_only", reason:"尺码信息错误", evidence:{ b:2, a:1 } });
    const right = afterSaleRequestFingerprint({ evidence:{ a:1, b:2 }, reason:"尺码信息错误", requestType:"refund_only", fulfillmentId:"f-1" });
    expect(left).toBe(right);
    expect(afterSaleActionFingerprint({ requestId:"a", role:"merchant", action:"accept", evidence:{} }))
      .toBe(afterSaleActionFingerprint({ action:"accept", evidence:{}, role:"merchant", requestId:"a" }));
    expect(findLocalAfterSaleReplay([{ actor_id:"u", idempotency_key:"k", request_fingerprint:left, request_id:"r" }], "u", "k", left)).toMatchObject({ request_id:"r" });
    expect(() => findLocalAfterSaleReplay([{ actor_id:"u", idempotency_key:"k", request_fingerprint:left }], "u", "k", "different")).toThrow("同一售后幂等键不能用于不同请求");
  });

  it("routes monetary requests through platform approval before actual refund confirmation", () => {
    const merchant = transitionAfterSaleRequest(baseRequest, {
      role:"merchant", actorId:"merchant-1", storeId:"store-1", action:"accept", note:"同意退款申请",
      now:"2026-07-28T10:00:00.000Z",
    });
    expect(merchant.updated.status).toBe("pending_platform");
    expect(merchant.event).toMatchObject({ actor_role:"merchant", from_status:"pending_merchant", to_status:"pending_platform" });

    const approved = transitionAfterSaleRequest(merchant.updated, {
      role:"platform", actorId:"admin-1", action:"approve", note:"凭证完整，同意退款", approvedAmount:699,
      now:"2026-07-28T10:01:00.000Z",
    });
    expect(approved.updated).toMatchObject({ status:"approved_pending_refund", approved_amount:699 });
    expect(() => transitionAfterSaleRequest(approved.updated, {
      role:"merchant", actorId:"merchant-1", storeId:"store-1", action:"complete", note:"商家尝试确认退款",
    })).toThrow("当前操作不可执行");

    const prepared = transitionAfterSaleRequest(approved.updated, {
      role:"platform", actorId:"admin-1", action:"prepare_refund", note:"", now:"2026-07-28T10:02:00.000Z",
    });
    expect(prepared.updated.status).toBe("refund_processing");
    expect(prepared.refundOperation).toMatchObject({ action:"prepare_refund", status:"processing", amount:699 });

    const refunded = transitionAfterSaleRequest(prepared.updated, {
      role:"platform", actorId:"admin-1", action:"confirm_refund", note:"支付渠道退款结果已核对", refundReference:"RF20260728001", now:"2026-07-28T10:03:00.000Z",
    });
    expect(refunded.updated.status).toBe("refund_confirmed");
    expect(refunded.updated.refund_reference).toBe("RF20260728001");
    expect(refunded.updated.resolved_at).toBe("2026-07-28T10:03:00.000Z");
    expect(refunded.refundOperation).toMatchObject({ action:"confirm_refund", status:"succeeded", reference:"RF20260728001" });
  });

  it("lets merchants complete non-monetary resolutions without claiming a refund", () => {
    const exchange = { ...baseRequest, request_type:"exchange" };
    const accepted = transitionAfterSaleRequest(exchange, {
      role:"merchant", actorId:"merchant-1", storeId:"store-1", action:"accept", note:"同意换货",
    });
    expect(accepted.updated.status).toBe("replacement_pending");
    const shipped = transitionAfterSaleRequest(accepted.updated, {
      role:"merchant", actorId:"merchant-1", storeId:"store-1", action:"ship_replacement", note:"",
      logistics:{ trackingCarrier:"顺丰速运", trackingNo:"SF123456789" },
    });
    expect(shipped.updated).toMatchObject({ status:"replacement_shipped", replacement_tracking_no:"SF123456789" });
    const completed = transitionAfterSaleRequest(shipped.updated, {
      role:"consumer", actorId:"consumer-1", action:"confirm_resolution", note:"",
    });
    expect(completed.updated.status).toBe("resolved");
  });

  it("tracks return logistics, merchant inspection and processing deadlines", () => {
    const returnRequest = { ...baseRequest, request_type:"return_refund" };
    expect(() => transitionAfterSaleRequest(returnRequest, {
      role:"merchant", actorId:"merchant-1", storeId:"store-1", action:"accept", note:"同意退货退款",
    })).toThrow("退货地址");
    const merchant = transitionAfterSaleRequest(returnRequest, {
      role:"merchant", actorId:"merchant-1", storeId:"store-1", action:"accept", note:"同意退货退款",
      logistics:{ returnAddress:"上海市徐汇区测试路 1 号，张三，13800000000" }, now:"2026-07-28T10:00:00.000Z",
    });
    const approved = transitionAfterSaleRequest(merchant.updated, {
      role:"platform", actorId:"admin-1", action:"approve", note:"凭证完整，同意退货退款", approvedAmount:699,
      now:"2026-07-28T11:00:00.000Z",
    });
    expect(approved.updated).toMatchObject({ status:"awaiting_consumer_return", return_due_at:"2026-08-04T11:00:00.000Z" });
    const shipped = transitionAfterSaleRequest(approved.updated, {
      role:"consumer", actorId:"consumer-1", action:"submit_return", note:"",
      logistics:{ trackingCarrier:"顺丰速运", trackingNo:"SF987654321" }, now:"2026-07-28T12:00:00.000Z",
    });
    expect(shipped.updated).toMatchObject({ status:"return_in_transit", return_tracking_no:"SF987654321" });
    const received = transitionAfterSaleRequest(shipped.updated, {
      role:"merchant", actorId:"merchant-1", storeId:"store-1", action:"receive_return", note:"", now:"2026-07-29T10:00:00.000Z",
    });
    const inspected = transitionAfterSaleRequest(received.updated, {
      role:"merchant", actorId:"merchant-1", storeId:"store-1", action:"approve_inspection", note:"商品完整，验货通过", now:"2026-07-29T11:00:00.000Z",
    });
    expect(inspected.updated).toMatchObject({ status:"approved_pending_refund", inspection_note:"商品完整，验货通过" });
  });

  it("retains failed refund attempts and requires a real reference before success", () => {
    const approved = { ...baseRequest, status:"approved_pending_refund", approved_amount:699 };
    const prepared = transitionAfterSaleRequest(approved, { role:"platform", actorId:"admin-1", action:"prepare_refund", note:"" });
    const failed = transitionAfterSaleRequest(prepared.updated, { role:"platform", actorId:"admin-1", action:"fail_refund", note:"渠道暂时返回失败" });
    expect(failed.refundOperation).toMatchObject({ status:"failed" });
    const retried = transitionAfterSaleRequest(failed.updated, { role:"platform", actorId:"admin-1", action:"retry_refund", note:"渠道恢复后重新处理" });
    expect(retried.updated.status).toBe("refund_processing");
    expect(() => transitionAfterSaleRequest(retried.updated, {
      role:"platform", actorId:"admin-1", action:"confirm_refund", note:"人工退款已核对", refundReference:"123",
    })).toThrow("凭证号");
  });

  it("enforces consumer and store ownership on every transition", () => {
    expect(() => transitionAfterSaleRequest(baseRequest, {
      role:"consumer", actorId:"other-user", action:"withdraw", note:"",
    })).toThrow("不存在或无权访问");
    expect(() => transitionAfterSaleRequest(baseRequest, {
      role:"merchant", actorId:"merchant-2", storeId:"other-store", action:"accept", note:"",
    })).toThrow("不能处理其他店铺");
  });

  it("keeps database writes atomic, replay-safe and server-only", () => {
    const migration = readFileSync(path.resolve(process.cwd(), "supabase/migrations/20260728235930_add_after_sales_workflow.sql"), "utf8");
    expect(migration).toContain("create table if not exists public.after_sale_requests");
    expect(migration).toContain("create table if not exists public.after_sale_events");
    expect(migration).toContain("create table if not exists private.after_sale_idempotency");
    expect(migration).toContain("primary key (actor_id, idempotency_key)");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(migration).toContain("approved_pending_refund");
    expect(migration).toContain("after_sale_fulfillment_active_unique_idx");
    expect(migration).toContain("AFTER_SALE_TRANSITION_CONFLICT");
    expect(migration).toContain("insert into public.after_sale_events");
    expect(migration).toContain("after_sale_events_immutable_trigger");
    expect(migration).toContain("before update or delete on public.after_sale_events");
    expect(migration).toContain("insert into public.notifications");
    expect(migration).toContain("from public, anon, authenticated, service_role");
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/i);
  });

  it("stores return logistics and refund outcomes in append-only ledgers", () => {
    const migration = readFileSync(path.resolve(process.cwd(), "supabase/migrations/20260729003000_add_after_sale_logistics_and_refund_ledger.sql"), "utf8");
    expect(migration).toContain("create table if not exists public.payment_refunds");
    expect(migration).toContain("create table if not exists public.payment_refund_events");
    expect(migration).toContain("transition_after_sale_operation_idempotent");
    expect(migration).toContain("payment_refund_events_immutable_trigger");
    expect(migration).toContain("signature_verified");
    expect(migration).toContain("extensions.digest");
    expect(migration).toContain("inventory_restored_at is null");
    expect(migration).toContain("fulfillment_id = v_request.fulfillment_id");
    expect(migration).toMatch(/revoke execute on function public\.transition_after_sale_request_idempotent[\s\S]+from service_role/i);
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/i);
  });
});
