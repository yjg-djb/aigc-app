import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildSettlementReport,
  materializeLocalSettlementEntries,
} from "../../server/services/settlements.mjs";
import {
  assertRefundProviderConfigured,
  resolveRefundProviderState,
} from "../../server/services/refund-provider.mjs";

describe("merchant settlement ledger", () => {
  it("balances completed sales, commission, refunds and commission refunds", () => {
    const db = {
      stores:[{ id:"store-1", commission_rate:0.08, settlement_delay_days:7 }],
      orders:[{ id:"order-1", currency:"CNY" }],
      orderFulfillments:[{
        id:"fulfillment-1", store_id:"store-1", order_id:"order-1", status:"completed",
        subtotal:1000, completed_at:"2026-07-28T00:00:00.000Z",
      }],
      afterSaleRequests:[{ id:"after-sale-1", store_id:"store-1", fulfillment_id:"fulfillment-1" }],
      paymentRefunds:[{
        id:"refund-1", after_sale_id:"after-sale-1", order_id:"order-1", status:"succeeded",
        amount:250, currency:"CNY", provider:"manual", provider_refund_id:"RF-001",
        completed_at:"2026-07-29T00:00:00.000Z",
      }],
    };

    const entries = materializeLocalSettlementEntries(db, "store-1");
    expect(entries.map(item => [item.entry_type, item.amount])).toEqual([
      ["sale", 1000],
      ["commission", -80],
      ["refund", -250],
      ["commission_refund", 20],
    ]);
    const report = buildSettlementReport(entries, { now:"2026-07-30T00:00:00.000Z" });
    expect(report.summary).toMatchObject({
      gross_sales:1000,
      commission_fees:80,
      refunds:250,
      commission_refunds:20,
      net_total:690,
      available_balance:-230,
      pending_balance:920,
      entry_count:4,
    });
  });

  it("does not create settlement entries for another store or an unconfirmed refund", () => {
    const entries = materializeLocalSettlementEntries({
      stores:[{ id:"store-1", commission_rate:0.1 }],
      orders:[],
      orderFulfillments:[{ id:"foreign", store_id:"store-2", status:"completed", subtotal:100, completed_at:"2026-07-28T00:00:00.000Z" }],
      afterSaleRequests:[{ id:"after-sale-1", store_id:"store-1", fulfillment_id:"missing" }],
      paymentRefunds:[{ id:"refund-1", after_sale_id:"after-sale-1", status:"processing", amount:100 }],
    }, "store-1");
    expect(entries).toEqual([]);
  });

  it("removes frozen entries from available balance and reports payout batches separately", () => {
    const entries = [{
      id:"entry-1", store_id:"store-1", order_id:"order-1", fulfillment_id:"fulfillment-1",
      entry_type:"sale", amount:100, currency:"CNY", available_at:"2026-07-28T00:00:00.000Z",
      source_event_key:"sale-1", description:"销售收入", metadata:{}, created_at:"2026-07-28T00:00:00.000Z",
    }];
    const report = buildSettlementReport(entries, {
      now:"2026-07-30T00:00:00.000Z",
      assignedEntryIds:["entry-1"],
      batches:[{
        id:"batch-1", store_id:"store-1", batch_no:"ST001", status:"processing",
        entry_count:1, payable_amount:100, created_at:"2026-07-29T00:00:00.000Z",
      }],
    });
    expect(report.summary).toMatchObject({ available_balance:0, in_batch_balance:100, paid_total:0, batch_count:1 });
    expect(report.batches[0]).toMatchObject({ batch_no:"ST001", payable_amount:100 });
  });

  it("keeps live refund providers disabled until every required secret exists", () => {
    expect(resolveRefundProviderState({})).toMatchObject({ provider:"manual", configured:false, mode:"manual" });
    expect(resolveRefundProviderState({ PAYMENT_REFUND_PROVIDER:"wechat_pay", WECHAT_PAY_MERCHANT_ID:"merchant" }))
      .toMatchObject({ provider:"wechat_pay", configured:false, mode:"adapter_pending", adapter_available:false });
    expect(resolveRefundProviderState({
      PAYMENT_REFUND_PROVIDER:"stripe",
      STRIPE_SECRET_KEY:"secret",
      STRIPE_WEBHOOK_SECRET:"webhook",
    })).toMatchObject({ provider:"stripe", configured:true, mode:"live" });
    let failure;
    try {
      assertRefundProviderConfigured({ PAYMENT_REFUND_PROVIDER:"alipay" });
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ code:"REFUND_PROVIDER_NOT_CONFIGURED", statusCode:503 });
  });

  it("defines an immutable, service-only database ledger with automatic event bridges", () => {
    const migration = readFileSync(path.resolve(process.cwd(), "supabase/migrations/20260729013000_add_store_settlement_ledger.sql"), "utf8");
    expect(migration).toContain("create table if not exists public.store_settlement_entries");
    expect(migration).toContain("store_settlement_entries_immutable_trigger");
    expect(migration).toContain("order_fulfillment_settlement_trigger");
    expect(migration).toContain("payment_refund_settlement_trigger");
    expect(migration).toContain("commission_refund");
    expect(migration).toContain("source_event_key text not null unique");
    expect(migration).toContain("revoke all on public.store_settlement_entries from public, anon, authenticated");
    expect(migration).not.toMatch(/grant\s+(?:select|insert|update|delete)[\s\S]+to\s+(?:anon|authenticated)/i);
  });
});
