import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { evaluateConsumerDeepLink } from "../src/platform/navigation/deepLinkPolicy.ts";
import {
  createPendingConsumerProtectedLink,
  resolveConsumerProtectedLinkContinuation,
} from "../src/platform/navigation/protectedLinkRecovery.ts";

const scenarios = [
  { rawUrl: "fcztcx:///orders", target: { kind: "orders" } },
  { rawUrl: "fcztcx:///order/order_2026-0342", target: { kind: "order", id: "order_2026-0342" } },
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
}

assert.equal(evaluateConsumerDeepLink("fcztcx:///order/unsafe%2Fid").allowed, false);
assert.equal(evaluateConsumerDeepLink("fcztcx:///orders?paid=true").allowed, false);

const [appSource, accountSource, recoverySource] = await Promise.all([
  readFile(new URL("../App.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/features/account/AccountCenterScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/features/navigation/ProtectedLinkRecoveryScreen.tsx", import.meta.url), "utf8"),
]);

assert.match(appSource, /resolveConsumerProtectedLinkContinuation\(pendingProtectedLink, session\.status\)/);
assert.match(appSource, /replaceConsumerRouteStack\("account-center"\)/);
assert.match(appSource, /replaceConsumerRouteStack\("protected-link-recovery"\)/);
assert.match(accountSource, /pendingDestination/);
assert.match(recoverySource, /必须按标识从服务端重新读取权威状态/);
assert.match(recoverySource, /已停止展示本地演示订单/);
assert.doesNotMatch(recoverySource, /demoOrders|本地演示订单[^；]*展示/);

process.stdout.write(`Protected Deep Link acceptance passed: ${scenarios.length} targets, authentication continuation, authoritative-read boundary.\n`);
