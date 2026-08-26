import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { evaluateConsumerDeepLink } from "../src/platform/navigation/deepLinkPolicy.ts";
import {
  createPendingConsumerProtectedLink,
  resolveConsumerProtectedLinkContinuation,
} from "../src/platform/navigation/protectedLinkRecovery.ts";
import {
  decodeProtectedLinkContinuation,
  encodeProtectedLinkContinuation,
  protectedLinkContinuationTtlMs,
  protectedLinkMatchesSession,
} from "../src/platform/navigation/protectedLinkContinuationCodec.ts";

const scenarios = [
  { rawUrl: "fcztcx:///orders", target: { kind: "orders" } },
  { rawUrl: "fcztcx:///order/50000000-0000-4000-8000-000000000001", target: { kind: "order", id: "50000000-0000-4000-8000-000000000001" } },
];

for (const scenario of scenarios) {
  const decision = evaluateConsumerDeepLink(scenario.rawUrl);
  const pending = createPendingConsumerProtectedLink(scenario.rawUrl, decision);
  assert.ok(pending, `${scenario.rawUrl} must produce a pending protected target`);
  assert.deepEqual(pending.target, scenario.target);
  assert.equal(pending.requiresAuthoritativeRefresh, true);
  assert.equal(resolveConsumerProtectedLinkContinuation(pending, "signed-out").status, "waiting-for-authentication");
  assert.equal(resolveConsumerProtectedLinkContinuation(pending, "unverified").status, "waiting-for-authentication");
  assert.equal(resolveConsumerProtectedLinkContinuation(pending, "authenticated").status, "ready");
  const createdAt = 1_800_000_000_000;
  const binding = "session-binding-1234567890";
  const stored = encodeProtectedLinkContinuation(pending, binding, createdAt);
  assert.equal(decodeProtectedLinkContinuation(stored, createdAt + 1_000).status, "ready");
  assert.equal(decodeProtectedLinkContinuation(stored, createdAt + protectedLinkContinuationTtlMs).status, "expired");
  assert.equal(protectedLinkMatchesSession(binding, binding), true);
  assert.equal(protectedLinkMatchesSession(binding, "session-binding-other-123"), false);
}

assert.equal(evaluateConsumerDeepLink("fcztcx:///order/unsafe%2Fid").allowed, false);
assert.equal(evaluateConsumerDeepLink("fcztcx:///orders?paid=true").allowed, false);

const [appSource, accountSource, orderDetailSource, orderCenterSource, storeSource] = await Promise.all([
  readFile(new URL("../App.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/features/account/AccountCenterScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/features/commerce/OrderDetailScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/features/orders/OrderCenterScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/platform/auth/protectedLinkContinuationStore.ts", import.meta.url), "utf8"),
]);

assert.match(appSource, /resolveConsumerProtectedLinkContinuation\(pendingProtectedLink, session\.status\)/);
assert.match(appSource, /storeProtectedLinkContinuation\(pending, sessionRef\.current\.sessionBinding\)/);
assert.match(appSource, /consumeProtectedLinkContinuation\(continuation\.pending\.rawUrl, session\.sessionBinding\)/);
assert.match(appSource, /readProtectedLinkContinuation\(\)/);
assert.match(appSource, /replaceConsumerRouteStack\("account-center"\)/);
assert.match(appSource, /replaceConsumerRouteStack\("order-center", "order-detail"\)/);
assert.match(appSource, /setSelectedOrderId\(pending\.target\.id\)/);
assert.match(accountSource, /pendingDestination/);
assert.match(orderDetailSource, /useCommerceOrder\(orderId\)/);
assert.match(orderDetailSource, /链接与本地路由不裁决订单状态/);
assert.match(orderCenterSource, /useCommerceOrders\(\)/);
assert.doesNotMatch(`${orderDetailSource}\n${orderCenterSource}`, /demoOrders|DemoOrder/);
assert.match(storeSource, /expo-secure-store/);
assert.match(storeSource, /WHEN_UNLOCKED_THIS_DEVICE_ONLY/);
assert.match(storeSource, /removeStoredContinuation\(\)/);

process.stdout.write(`Protected Deep Link acceptance passed: ${scenarios.length} targets, TTL/session-bound persistence, authentication continuation, direct authoritative order reads.\n`);
