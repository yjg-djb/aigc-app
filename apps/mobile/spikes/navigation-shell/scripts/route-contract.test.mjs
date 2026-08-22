import assert from "node:assert/strict";
import test from "node:test";

import { evaluateUrl, LinkReplayGuard, readRouteContract } from "./route-policy.mjs";

const contract = readRouteContract();

test("keeps the approved five-tab order", () => {
  assert.deepEqual(contract.tabs.map(({ label }) => label), ["首页", "创作", "展示", "市场", "我的"]);
});

test("allows declared public custom-scheme paths", () => {
  assert.deepEqual(evaluateUrl("ido-nav-spike:///product/demo-001", contract), {
    allowed: true,
    path: "/product/demo-001",
    requiresAuthentication: false,
    requiresAuthoritativeRefresh: false,
  });
});

test("marks order deep links for authentication re-check", () => {
  assert.deepEqual(evaluateUrl("ido-nav-spike:///orders", contract), {
    allowed: true,
    path: "/orders",
    requiresAuthentication: true,
    requiresAuthoritativeRefresh: true,
  });
});

test("requires authoritative refresh for state-bearing result links", () => {
  const decision = evaluateUrl("ido-nav-spike:///result/demo-001", contract);
  assert.equal(decision.allowed, true);
  assert.equal(decision.requiresAuthoritativeRefresh, true);
});

test("deduplicates an immediate replay without claiming business success", () => {
  const guard = new LinkReplayGuard(1500);
  const url = "ido-nav-spike:///orders";
  assert.equal(guard.accept(url, 1000), true);
  assert.equal(guard.accept(url, 1200), false);
  assert.equal(guard.accept(url, 2600), true);
});

test("rejects unknown schemes, hosts and paths", () => {
  assert.equal(evaluateUrl("https://evil.example/orders", contract).allowed, false);
  assert.equal(evaluateUrl("ido-nav-spike://evil.example/discover", contract).allowed, false);
  assert.equal(evaluateUrl("ido-nav-spike:///admin", contract).allowed, false);
});

test("rejects malformed input", () => {
  assert.deepEqual(evaluateUrl("not a url", contract), { allowed: false, reason: "invalid-url" });
});
