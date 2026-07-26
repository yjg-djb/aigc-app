import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const script = readFileSync(
  resolve(process.cwd(), "scripts/verify-order-http-recovery.mjs"),
  "utf8",
);

describe("remote order HTTP recovery audit script", () => {
  it("requires explicit remote opt-in and an exact project reference", () => {
    expect(script).toContain('process.env.ALLOW_REMOTE_ORDER_HTTP_TEST === "true"');
    expect(script).toContain("if (!remoteTestAllowed)");
    expect(script).toContain("process.env.ORDER_HTTP_TEST_PROJECT_REF");
    expect(script).toContain("expectedProjectRef !== actualProjectRef");
    expect(script).toContain("process.env.ORDER_HTTP_TEST_CLEANUP_RUN_ID");
    expect(script).toContain("matchingUsers.length === 1");
  });

  it("uses temporary Auth, a real refresh token and the application API client", () => {
    expect(script).toContain("serviceClient.auth.admin.createUser");
    expect(script).toContain("client.auth.signInWithPassword");
    expect(script).toContain("actor.client.auth.refreshSession");
    expect(script).toContain("setApiSessionRecoveryProvider");
    expect(script).toContain("appApi.commerce.createOrder");
    expect(script).toContain("corruptAccessToken(actor.token)");
    expect(script).toContain("refreshCalls === 1");
  });

  it("discards one response and restarts only the isolated API before replay", () => {
    const discard = script.indexOf("await discardOrderResponse");
    const stop = script.indexOf("await stopApi();", discard);
    const restart = script.indexOf("await startApi(apiPort);", stop);
    const replay = script.indexOf("createOrder(responseLossPayload)", restart);
    expect(discard).toBeGreaterThan(-1);
    expect(stop).toBeGreaterThan(discard);
    expect(restart).toBeGreaterThan(stop);
    expect(replay).toBeGreaterThan(restart);
    expect(script).toContain('processToStop.once("exit", resolve)');
    expect(script).toContain('assert(hasExited(), "隔离 API 无法停止")');
    expect(script).toContain("} catch (stopError) {");
    expect(script.lastIndexOf("await cleanupRemoteData();")).toBeGreaterThan(
      script.lastIndexOf("await stopApi();"),
    );
    expect(script).toContain("discarded_response_replays_after_api_restart");
  });

  it("validates markers, revokes the test session and deletes orders before users", () => {
    expect(script).toContain('.like("note", `${marker}%`)');
    expect(script).toContain('String(item.note || "").startsWith(marker)');
    expect(script).toContain('actor.client.auth.signOut({ scope: "global" })');

    const removeOrders = script.indexOf('.from("orders")\n      .delete()');
    const removeUser = script.indexOf("serviceClient.auth.admin.deleteUser");
    expect(removeOrders).toBeGreaterThan(-1);
    expect(removeUser).toBeGreaterThan(removeOrders);
    expect(script).toContain('cleanup: "confirmed"');
  });
});
