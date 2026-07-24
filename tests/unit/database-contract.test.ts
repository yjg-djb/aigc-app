import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import type { Database, Tables } from "../../src/app/types/database";

const fulfillmentFields = [
  "id",
  "order_id",
  "store_id",
  "status",
  "subtotal",
  "tracking_carrier",
  "tracking_no",
] as const satisfies ReadonlyArray<keyof Tables<"order_fulfillments">>;

const orderItemFulfillmentFields = [
  "store_id",
  "fulfillment_id",
  "inventory_restored_at",
  "inventory_restore_reason",
] as const satisfies ReadonlyArray<keyof Tables<"order_items">>;

const fulfillmentFunctions = [
  "restore_order_inventory",
  "transition_order",
  "transition_store_fulfillment",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

describe("database contract", () => {
  it("tracks the multistore fulfillment migration in generated client types", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260722140820_multistore_fulfillment_inventory_restore.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create table if not exists public.order_fulfillments");
    expect(fulfillmentFields).toContain("store_id");
    expect(orderItemFulfillmentFields).toContain("fulfillment_id");
    expect(fulfillmentFunctions).toContain("transition_store_fulfillment");
  });
});
