import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const script = readFileSync(
  resolve(process.cwd(), "scripts/verify-role-isolation.mjs"),
  "utf8",
);

describe("remote role-isolation audit script", () => {
  it("requires an explicit remote-test opt-in and matching project reference", () => {
    expect(script).toContain('process.env.ALLOW_REMOTE_ROLE_TEST === "true"');
    expect(script).toContain("if (!remoteTestAllowed)");
    expect(script).toContain("process.env.ROLE_TEST_PROJECT_REF");
    expect(script).toContain("expectedProjectRef !== actualProjectRef");
  });

  it("validates ownership markers and removes orders before users", () => {
    expect(script).toContain('.like("note", `${marker}%`)');
    expect(script).toContain("createdUserIds.has(item.user_id)");
    expect(script).toContain('String(item.note || "").startsWith(marker)');

    const removeOrders = script.indexOf('.from("orders")\n      .delete()');
    const removeUsers = script.indexOf("serviceClient.auth.admin.deleteUser");
    expect(removeOrders).toBeGreaterThan(-1);
    expect(removeUsers).toBeGreaterThan(removeOrders);
  });

  it("covers server-side pricing, RLS and cross-store fulfillment isolation", () => {
    for (const check of [
      "admin_aal2_required",
      "four_real_auth_sessions",
      "server_pricing_and_multistore_order_creation",
      "buyer_and_store_order_rls_isolated",
      "merchant_cross_store_fulfillment_denied",
      "platform_action_response_loss_replays_after_api_restart",
      "store_action_response_loss_replays_after_api_restart",
      "order_action_notifications_remain_unique_after_replay",
      "platform_payment_and_multistore_fulfillment_rollup",
    ]) {
      expect(script).toContain(check);
    }

    expect(script).toContain("unit_price: 0.01");
    expect(script).toContain("Number(order.total) === 697");
    expect(script).toContain('"/api/admin/orders"');
    expect(script).toContain("/api/merchant/orders/");
    expect(script).toContain("auth.mfa.challengeAndVerify");
    expect(script).toContain("discardJsonResponse");
    expect(script).toContain("idempotencyKey");
  });

  it("uses four temporary actors and reports every temporary resource type", () => {
    expect(script).toContain('createActor("normal")');
    expect(script).toContain('createActor("merchant")');
    expect(script).toContain('createActor("merchant-secondary")');
    expect(script).toContain('createActor("admin", { role: "admin" })');
    expect(script).toContain("orders: createdOrderIds.length");
  });
});
