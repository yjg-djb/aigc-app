import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  normalizeGenerationBillingError,
  normalizeTemplateUsage,
  reserveLocalGenerationCredits,
} from "../../server/services/generation-billing.mjs";

describe("AI generation billing", () => {
  it("reserves the server-owned price and records an immutable ledger event", () => {
    const db = {
      aiCreditAccounts: [],
      aiCreditLedger: [],
      aiGenerationCreditReservations: [],
    };
    const record = {
      id: "a9890676-d92f-45e8-a013-a7f41aa1bf73",
      user_id: "7db90a23-6f47-467e-90e1-d30cae290022",
      input: { generationKind: "product" },
    };

    const reservation = reserveLocalGenerationCredits(
      db,
      record,
      "credits-v1-product",
      1,
    );

    expect(reservation).toMatchObject({
      generation_id: record.id,
      reserved_credits: 8,
      status: "reserved",
      failure_policy: "provider_invoked",
    });
    expect(db.aiCreditAccounts[0]).toMatchObject({
      available_credits: 112,
      reserved_credits: 8,
    });
    expect(db.aiCreditLedger).toEqual([
      expect.objectContaining({
        event_kind: "reserve",
        available_delta: -8,
        reserved_delta: 8,
        reason_code: "GENERATION_RESERVED",
      }),
      expect.objectContaining({
        event_kind: "grant",
        available_delta: 120,
        reason_code: "STARTER_CREDIT",
      }),
    ]);
    expect(record.input).toMatchObject({
      billingPriceVersion: "credits-v1-product",
      billingCredits: 8,
    });
  });

  it("rejects a stale or missing quote instead of trusting a client price", () => {
    const db = {
      aiCreditAccounts: [],
      aiCreditLedger: [],
      aiGenerationCreditReservations: [],
    };
    const record = {
      id: "c57989b5-f6dc-4733-8306-565e3e24a320",
      user_id: "e287bd36-e35f-4805-9ca0-3dddc095fb2a",
      input: { generationKind: "product" },
    };

    expect(() => reserveLocalGenerationCredits(db, record, "client-price", 1))
      .toThrow("额度价格已更新");
    expect(db.aiCreditAccounts).toHaveLength(0);
    expect(db.aiCreditLedger).toHaveLength(0);
  });

  it("normalizes recent template evidence and drops unsafe preview schemes", () => {
    expect(normalizeTemplateUsage({
      templateKey: "tee-arc",
      templateTitle: "弧光短袖",
      productType: "T恤",
      sourceType: "品牌模板",
      previewUrl: "javascript:alert(1)",
    })).toEqual({
      templateKey: "tee-arc",
      templateTitle: "弧光短袖",
      productType: "T恤",
      sourceType: "品牌模板",
      previewUrl: null,
    });
  });

  it("maps a pre-migration RPC miss to a recoverable service error", () => {
    const error = normalizeGenerationBillingError({
      statusCode: 404,
      code: "PGRST202",
    });
    expect(error).toMatchObject({
      statusCode: 503,
      code: "AI_BILLING_SCHEMA_UNAVAILABLE",
    });
  });
});

describe("AI generation billing migration", () => {
  const migration = readFileSync(
    path.resolve(
      process.cwd(),
      "supabase/migrations/20260731020924_add_template_usage_and_ai_credit_billing.sql",
    ),
    "utf8",
  );

  it("keeps reservations, settlement, and price checks in one database transaction", () => {
    expect(migration).toContain("create table if not exists public.ai_credit_ledger");
    expect(migration).toContain("create table if not exists public.ai_generation_credit_reservations");
    expect(migration).toContain("public.admit_new_ai_generation_job_v2");
    expect(migration).toContain("public.settle_ai_generation_credits");
    expect(migration).toContain("p_expected_price_version <> v_price.version_key");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(migration).toContain("on conflict (idempotency_key) do nothing");
  });

  it("keeps browser roles away from balances and disables unbilled legacy admission", () => {
    expect(migration).toContain(
      "alter table public.ai_credit_accounts enable row level security",
    );
    expect(migration).toContain(
      "revoke all on public.ai_credit_ledger from public, anon, authenticated",
    );
    expect(migration).toContain(
      "revoke execute on function public.admit_new_ai_generation_job",
    );
    expect(migration).not.toMatch(
      /grant\s+(select|insert|update|delete)[\s\S]{0,120}\s+to\s+(anon|authenticated)/iu,
    );
  });
});
