import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  createLocalProductMutationReceipt,
  findLocalProductMutationReplay,
  normalizeProductMutationError,
  productMutationRequestFingerprint,
  requireProductMutationIdempotencyKey,
} from "../../server/services/product-mutation-idempotency.mjs";

const key = "11111111-1111-4111-8111-111111111111";

describe("merchant product mutation idempotency", () => {
  it("requires a UUIDv4 operation key", () => {
    expect(requireProductMutationIdempotencyKey(key.toUpperCase())).toBe(key);
    expect(() => requireProductMutationIdempotencyKey("same-click"))
      .toThrow("商品操作标识无效");
  });

  it("binds the fingerprint to store, target and payload but not the key", () => {
    const base = productMutationRequestFingerprint({
      action:"update",
      storeId:"store-1",
      productId:"product-1",
      payload:{ status:"pending_review", idempotency_key:key },
    });
    expect(productMutationRequestFingerprint({
      action:"update",
      storeId:"store-1",
      productId:"product-1",
      payload:{ idempotency_key:crypto.randomUUID(), status:"pending_review" },
    })).toBe(base);
    expect(productMutationRequestFingerprint({
      action:"update",
      storeId:"store-2",
      productId:"product-1",
      payload:{ status:"pending_review" },
    })).not.toBe(base);
  });

  it("replays the original response and fails closed for a changed request", () => {
    const input = {
      actorId:"actor-1",
      storeId:"store-1",
      action:"create",
      idempotencyKey:key,
      fingerprint:"a".repeat(64),
      productId:"product-1",
      responsePayload:{ id:"product-1", status:"draft" },
    };
    const receipt = createLocalProductMutationReceipt(input);

    expect(findLocalProductMutationReplay([receipt], {
      actorId:input.actorId,
      storeId:input.storeId,
      action:input.action,
      idempotencyKey:key,
      fingerprint:input.fingerprint,
    })).toEqual(input.responsePayload);
    expect(() => findLocalProductMutationReplay([receipt], {
      actorId:input.actorId,
      storeId:"store-2",
      action:input.action,
      idempotencyKey:key,
      fingerprint:input.fingerprint,
    })).toThrow("该商品操作标识已用于其他内容");
  });

  it("maps database conflicts to safe public recovery errors", () => {
    expect(normalizeProductMutationError(new Error("PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT")))
      .toMatchObject({ statusCode:409, code:"PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT", expose:true });
    expect(normalizeProductMutationError(new Error("PRODUCT_MUTATION_STATE_CONFLICT")))
      .toMatchObject({ statusCode:409, code:"PRODUCT_MUTATION_STATE_CONFLICT", expose:true });
    expect(normalizeProductMutationError(new Error("POLICY_SNAPSHOT_CHANGED")))
      .toMatchObject({ statusCode:409, code:"POLICY_SNAPSHOT_CHANGED", expose:true });
    expect(normalizeProductMutationError(new Error("SENSITIVE_POLICY_BLOCKED")))
      .toMatchObject({ statusCode:422, code:"SENSITIVE_POLICY_BLOCKED", expose:true });
    expect(normalizeProductMutationError(new Error("IP_LICENSE_NOT_EFFECTIVE")))
      .toMatchObject({ statusCode:409, code:"IP_LICENSE_NOT_EFFECTIVE", expose:true });
    expect(normalizeProductMutationError(Object.assign(new Error("function missing from schema cache"),{ code:"PGRST202" })))
      .toMatchObject({ statusCode:503, code:"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE", expose:true });
  });

  it("keeps the product write and receipt in one locked database transaction", () => {
    const migration = readFileSync(
      resolve("supabase/migrations/20260731061500_add_product_mutation_idempotency.sql"),
      "utf8",
    );
    expect(migration).toContain("primary key (actor_id, action, idempotency_key)");
    expect(migration).toContain("pg_advisory_xact_lock");
    expect(migration).toContain("create_merchant_product_idempotent");
    expect(migration).toContain("update_merchant_product_idempotent");
    expect(migration).toContain("v_current.updated_at is distinct from p_expected_updated_at");
    expect(migration).toContain("revoke all on private.merchant_product_mutation_idempotency");
  });
});
