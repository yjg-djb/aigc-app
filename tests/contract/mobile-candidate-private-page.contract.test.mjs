import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPrivatePageFetch, verifyPrivateRecoveryPage } from "../../scripts/mobile-candidate-private-page.mjs";

const origin = "https://127.0.0.1:56435", accessToken = "synthetic-memory-only";
test("exact owned prefix, bearer and redirect boundary", async () => {
  let calls = 0;
  const request = createPrivatePageFetch({ origin, accessToken, fetch: async (url, init) => {
    calls++; assert.equal(url, `${origin}/mobile-candidate/app-api/api/admin/ai-private-recovery?limit=20`);
    assert.equal(init.redirect, "error"); assert.equal(init.credentials, "omit"); return new Response("{}");
  } });
  const init = { headers: { Authorization: `Bearer ${accessToken}` } };
  await request("/api/admin/ai-private-recovery?limit=20", init);
  for (const path of ["https://outside.invalid/api/admin/ai-private-recovery", "//outside.invalid", "/api/account", "/api/admin/ai-private-recovery/../account", "/api/admin/ai-private-recovery#secret"])
    await assert.rejects(request(path, init), /PRIVATE_PAGE_NETWORK_BOUNDARY/u);
  await assert.rejects(request("/api/admin/ai-private-recovery", {}), /PRIVATE_PAGE_AUTH_BOUNDARY/u);
  assert.equal(calls, 1);
  const redirect = createPrivatePageFetch({ origin, accessToken, fetch: async () => new Response(null, { status: 302, headers: { Location: "https://outside.invalid" } }) });
  await assert.rejects(redirect("/api/admin/ai-private-recovery", init), /PRIVATE_PAGE_TRANSPORT_FAILED/u);
});

test("real ReactDOM and typed client interact over a clearly synthetic network, then clear revoked data", async () => {
  const before = new Map(["window", "document", "navigator", "fetch"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const generationId = randomUUID(), adminId = randomUUID(), legacyIds = Array.from({ length: 26 }, () => randomUUID()).sort();
  let revoked = false, posts = 0; const reviews = [];
  const operation = () => ({ revision: "a".repeat(64), snapshot: { generationId, userId: adminId, generationStatus: "processing", generationAttempt: 1,
    generationUpdatedAt: new Date().toISOString(), submissionState: "bound", observationStatus: null, observationVersion: null,
    recoveryAttempt: null, recoveryState: null, reason: "lease_active", hasTask: true, hasPublication: false, hasReviewReceipt: false,
    nextAttemptAt: null, leaseUntil: null, expiresAt: null, cleanupState: null, absenceObservedAt: null, reviewCount: reviews.length, objectPresence: "not_checked" } });
  const run = async (failAccount = false) => verifyPrivateRecoveryPage({ origin, accessToken, adminId, generationId, legacyIds,
    fetch: async (url, init) => {
      assert.ok(url.startsWith(`${origin}/mobile-candidate/app-api/api/admin/ai-private-recovery`));
      assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${accessToken}`);
      if (revoked) return Response.json({ code: "AI_PRIVATE_OPERATIONS_ADMIN_REQUIRED" }, { status: 403 });
      const path = new URL(url);
      if (path.pathname.endsWith("ownership-blocks")) {
        const second = path.searchParams.has("after");
        return Response.json({ items: legacyIds.slice(second ? 20 : 0, second ? 26 : 20).map(generationId => ({ generationId, state: "needs_review", reason: "original_identity_missing", agentScope: "missing" })), nextCursor: second ? null : legacyIds[19] });
      }
      if (init.method === "POST") {
        posts++; const body = JSON.parse(init.body);
        reviews.push({ reviewId: randomUUID(), generationId, actorId: adminId, note: body.note, revision: body.revision, createdAt: new Date().toISOString() });
        return Response.json({ review: reviews[0], replayed: false });
      }
      return Response.json(path.pathname.endsWith(generationId) ? { ...operation(), reviews } : { items: [operation()], nextCursor: null });
    },
    revokeAndReadAccount: async ({ generationId: id, note }) => {
      assert.equal(id, generationId); assert.equal(reviews[0].note, note); revoked = true;
      if (failAccount) throw Error("synthetic secret must never escape");
      // Synthetic callback contract only; this test does not claim PG or real account acceptance.
      return { reviewPersisted: true, adminRevoked: true, accountSynchronized: true };
    },
  });
  const result = await run();
  assert.equal(posts, 1); assert.equal(result.ownershipTotal, 26); assert.equal(result.sensitiveContentCleared, true);
  assert.ok(Object.values(result).every(value => typeof value === "boolean" || typeof value === "number"));
  for (const [key, descriptor] of before) assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, key), descriptor);
  revoked = false; reviews.length = 0;
  await assert.rejects(run(true), { message: "PRIVATE_PAGE_ACCOUNT_SYNC_FAILED" });
  for (const [key, descriptor] of before) assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, key), descriptor);
});
