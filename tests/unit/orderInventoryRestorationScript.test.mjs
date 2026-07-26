import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const script = readFileSync(
  resolve(process.cwd(), "scripts/verify-order-inventory-restoration.mjs"),
  "utf8",
);

describe("remote order inventory restoration audit script", () => {
  it("requires explicit opt-in, exact project targeting and guarded recovery", () => {
    expect(script).toContain('process.env.ALLOW_REMOTE_INVENTORY_TEST === "true"');
    expect(script).toContain("process.env.INVENTORY_TEST_PROJECT_REF");
    expect(script).toContain("expectedProjectRef !== actualProjectRef");
    expect(script).toContain("process.env.INVENTORY_TEST_CLEANUP_RUN_ID");
    expect(script).toContain("matches.length === 1");
  });

  it("covers concurrent cancel, concurrent refund and illegal ordering", () => {
    expect(script).toContain("assertConcurrentSingleSuccess");
    expect(script).toContain("concurrent_cancel_restores_inventory_once");
    expect(script).toContain("concurrent_refund_restores_inventory_once");
    expect(script).toContain("cancel_then_refund_is_rejected_without_stock_change");
    expect(script).toContain("refund_then_cancel_is_rejected_without_stock_change");
    expect(script).toContain("invalid_pending_refund_does_not_restore_inventory");
    expect(script).toContain("transition_order_with_notification");
    expect(script).toContain("transition_store_fulfillment_with_notification");
    expect(script).toContain("platform_and_store_notifications_are_atomic_and_unique");
  });

  it("injects a post-restoration foreign-key failure and checks rollback", () => {
    const injectedActor = script.indexOf('crypto.randomUUID(),\n    "回补后外键失败注入"');
    const foreignKeyAssertion = script.indexOf('injectedError.code === "23503"');
    const rollbackCheck = script.indexOf("post_restore_failure_rolls_back_order_item_and_stock");
    expect(injectedActor).toBeGreaterThan(-1);
    expect(foreignKeyAssertion).toBeGreaterThan(injectedActor);
    expect(rollbackCheck).toBeGreaterThan(foreignKeyAssertion);
  });

  it("repeats direct restoration and deletes marked data before the Auth user", () => {
    expect(script).toContain('Number(first) === 0 && Number(second) === 0');
    expect(script).toContain('String(item.note || "").startsWith(marker)');
    const removeOrders = script.indexOf('.from("orders")\n      .delete()');
    const removeUser = script.indexOf("serviceClient.auth.admin.deleteUser");
    expect(removeOrders).toBeGreaterThan(-1);
    expect(removeUser).toBeGreaterThan(removeOrders);
    expect(script).toContain('cleanup: "confirmed"');
  });
});
