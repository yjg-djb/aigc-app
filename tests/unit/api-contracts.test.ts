import { describe, expect, it } from "vitest";

import {
  API_CONTRACT_VERSION,
  apiContracts,
  assertUniqueApiContracts,
} from "../../server/api/contracts.ts";

describe("API contract registry", () => {
  it("pins unique method and path pairs with explicit access and response shapes", () => {
    expect(() => assertUniqueApiContracts(apiContracts)).not.toThrow();
    expect(API_CONTRACT_VERSION).toBe("2026-09-05-b80");
    expect(apiContracts.length).toBeGreaterThanOrEqual(40);
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/health",
      access: "public",
      successStatus: 200,
      successShape: "HealthSnapshot",
    });
    expect(apiContracts).toContainEqual({
      method: "POST",
      path: "/api/ai/generations",
      access: "user",
      successStatus: 202,
      successShape: "GenerationJob (fresh 202/replay 200 status-header pairing, initial queued authority) + IdempotencyReceiptHeaders",
    });
    expect(apiContracts).toContainEqual({
      method: "POST",
      path: "/api/ai/design/sessions/:sessionId/generate",
      access: "user",
      successStatus: 202,
      successShape: "GenerationJob (matching header/body key, expected session version, atomic job/session admission, fresh 202/replay 200 status-header pairing, replay only while receipt-bound queued authority remains exact)",
    });
    expect(apiContracts).toContainEqual({
      method: "POST",
      path: "/api/ai/design/sessions/:sessionId/retry",
      access: "user",
      successStatus: 202,
      successShape: "GenerationJob (matching header/body key, exact bound failed job/session version, atomic retry reservation/session update, fresh 202/replay 200 status-header pairing, replay only while receipt-bound queued authority remains exact, independent failed-attempt operations task)",
    });
    expect(apiContracts).toContainEqual({
      method: "POST",
      path: "/api/ai/design/sessions/:sessionId/apply",
      access: "user",
      successStatus: 200,
      successShape: "DesignSession (matching header/body key, verified 200 status-header pairing, exact bound completed generation/session version, atomic apply, replay only while receipt-bound completed authority remains exact)",
    });
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/ai/design/sessions/:sessionId/cancel",access:"user",successStatus:200,successShape:"DesignSession (matching header/body key, verified 200 status-header pairing, exact active generation/session version, atomic cancellation, requested-to-cancelled worker convergence, replay only while receipt-bound session authority remains exact)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/ai/design/sessions/:sessionId/reset",access:"user",successStatus:200,successShape:"DesignSession (matching header/body key, verified 200 status-header pairing, exact session version and observed nullable terminal generation, atomic reset, replay only while receipt-bound empty strategy-stage authority remains exact)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/ai/display/sessions",access:"user",successStatus:202,successShape:"DisplayGenerationSession (canonical bounded input, header/body idempotency key, atomic front admission, fresh 202/replay 200 status-header pairing, replay only while receipt-bound initial session/job/reservation authority remains exact)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/ai/design/sessions/:sessionId/intent",access:"user",successStatus:200,successShape:"DesignSession (matching header/body key, verified 200 status-header pairing, exact session version, atomic intent receipt, cleared derived strategies, exact authority re-read)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/ai/design/sessions/:sessionId/strategies",access:"user",successStatus:200,successShape:"DesignSession (matching header/body key, verified 200 status-header pairing, exact session version, atomic strategies receipt, exact authority re-read)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/ai/display/sessions/:sessionId/cancel",access:"user",successStatus:200,successShape:"DisplayGenerationSession (matching header/body key, verified 200 status-header pairing, exact session version, atomic cancellation, requested-to-cancelled worker convergence, exact authority re-read)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/ai/generations/:generationId/cancel",access:"user",successStatus:200,successShape:"GenerationJob (matching header/body key, verified 200 status-header pairing, exact observed status and attempt, atomic reservation settlement, requested-to-cancelled worker convergence, exact authority re-read)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/ai/design/sessions",access:"user",successStatus:201,successShape:"DesignSession (matching header/body key, normalized bounded input, atomic account-scoped create receipt, fresh 201/replay 200 status-header pairing, exact authority re-read)"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/account/profile",access:"user",successStatus:200,successShape:"AccountProfile (matching header/body key, fresh/replay flag, verified 200 status, versioned input-bound receipt, exact account authority re-read)"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/account/preferences",access:"user",successStatus:200,successShape:"AccountPreferences (matching header/body key, fresh/replay flag, verified 200 status, versioned input-bound receipt, exact account authority re-read)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/cart",access:"user",successStatus:201,successShape:"CartItem + IdempotencyReceiptHeaders (fresh create 201, fresh semantic dedup 200, replay 200; flag-status verified)"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/cart/:itemId",access:"user",successStatus:200,successShape:"CartItem + IdempotencyReceiptHeaders (verified 200; requires expectedUpdatedAt)"});
    expect(apiContracts).toContainEqual({method:"DELETE",path:"/api/cart/:itemId",access:"user",successStatus:200,successShape:"MutationResult + IdempotencyReceiptHeaders (verified 200; requires expectedUpdatedAt)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/addresses",access:"user",successStatus:201,successShape:"Address + IdempotencyReceiptHeaders (fresh create 201, fresh semantic dedup 200, replay 200; flag-status verified)"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/addresses/:addressId",access:"user",successStatus:200,successShape:"Address + IdempotencyReceiptHeaders (verified 200; requires expectedUpdatedAt)"});
    expect(apiContracts).toContainEqual({method:"DELETE",path:"/api/addresses/:addressId",access:"user",successStatus:200,successShape:"MutationResult + IdempotencyReceiptHeaders (verified 200; requires expectedUpdatedAt)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/orders",access:"user",successStatus:201,successShape:"Order + IdempotencyReceiptHeaders (fresh 201/replay 200 flag-status pairing; cart requires expected_cart_version; source=direct requires null cart version and one non-customized line)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/orders/submission-intents",access:"user",successStatus:201,successShape:"OrderSubmissionIntent + IdempotencyReceiptHeaders (header/body key match; fresh 201/replay 200 flag-status pairing)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/orders/submission-intents/:idempotencyKey/commit",access:"user",successStatus:201,successShape:"Order + IdempotencyReceiptHeaders (path/header key match; fresh 201/replay 200 flag-status pairing)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/orders/submission-intents/:idempotencyKey/consume",access:"user",successStatus:200,successShape:"MutationResult + IdempotencyReceiptHeaders (path/header key match; verified 200)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/orders/by-idempotency/:idempotencyKey",access:"user",successStatus:200,successShape:"OwnedOrderDetail (account/key-scoped authority read with Request ID; not a mutation replay receipt)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/creations",access:"user",successStatus:201,successShape:"Creation + IdempotencyReceiptHeaders (verified 201 for fresh/replay)"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/content/publications/:creationId",access:"user",successStatus:200,successShape:"PrivateContentPublication + IdempotencyReceiptHeaders (verified 200)"});
    expect(apiContracts).toContainEqual({method:"DELETE",path:"/api/content/publications/:creationId",access:"user",successStatus:200,successShape:"PrivateContentPublication + IdempotencyReceiptHeaders (verified 200)"});
    expect(apiContracts).toContainEqual({method:"PUT",path:"/api/content/creators/:creatorId/follow",access:"user",successStatus:200,successShape:"ContentFollowState + IdempotencyReceiptHeaders (verified 200)"});
    expect(apiContracts).toContainEqual({method:"PUT",path:"/api/content/creations/:creationId/reactions/:kind",access:"user",successStatus:200,successShape:"ContentReactionState + IdempotencyReceiptHeaders (verified 200)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/content/creations/:creationId/comments",access:"user",successStatus:201,successShape:"ContentComment + IdempotencyReceiptHeaders (verified 201 for fresh/replay)"});
    expect(apiContracts).toContainEqual({method:"DELETE",path:"/api/content/comments/:commentId",access:"user",successStatus:200,successShape:"ContentCommentDeletion + IdempotencyReceiptHeaders (verified 200)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/ai/guides/:idempotencyKey",access:"user",successStatus:200,successShape:"DesignGuide (exact owner-scoped completed authority; processing/unknown/failed are explicit)"});
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/search",
      access: "public",
      successStatus: 200,
      successShape: "DiscoverySearchPage",
    });
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/merchant/catalog-tasks?cursor&limit",access:"merchant",successStatus:200,successShape:"{ items: CatalogTaskSummary[]; next_cursor: string|null; has_more: boolean }"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/merchant/catalog-tasks/:taskId/items?cursor&limit",access:"merchant",successStatus:200,successShape:"{ items: CatalogTaskItemSummary[]; next_cursor: string|null; has_more: boolean }"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/creations?cursor&limit",access:"user",successStatus:200,successShape:"{ items: OwnedCreationSummary[]; next_cursor: string|null; has_more: boolean }"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/favorites?cursor&limit",access:"user",successStatus:200,successShape:"{ items: FavoriteState[]; next_cursor: string|null; has_more: boolean }"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/favorites/:productId",access:"user",successStatus:200,successShape:"FavoriteState"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/addresses/:addressId",access:"user",successStatus:200,successShape:"Address (owned exact projection)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/cart/:itemId",access:"user",successStatus:200,successShape:"CartItem (owned exact minimal checkout projection)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/orders?cursor&limit",access:"user",successStatus:200,successShape:"{ items: OwnedOrderSummary[], next_cursor: string|null, has_more: boolean }"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/orders/:orderId",access:"user",successStatus:200,successShape:"OwnedOrderDetail (exact public projection)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/merchant/orders?status&cursor&limit",access:"merchant",successStatus:200,successShape:"{ items: MerchantFulfillmentQueueItem[]; next_cursor: string|null; has_more: boolean }"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/merchant/orders/:fulfillmentId",access:"merchant",successStatus:200,successShape:"Fulfillment"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/merchant/orders/:fulfillmentId",access:"merchant",successStatus:200,successShape:"Fulfillment + IdempotencyReceiptHeaders"});
    expect(apiContracts).not.toContainEqual(expect.objectContaining({method:"POST",path:"/api/merchant/orders/batch"}));
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/orders?status&cursor&limit",access:"admin",successStatus:200,successShape:"{ items: AdminOrderQueueItem[]; next_cursor: string|null; has_more: boolean }"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/orders/:orderId",access:"admin",successStatus:200,successShape:"Order"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/admin/orders/:orderId",access:"admin",successStatus:200,successShape:"Order + IdempotencyReceiptHeaders"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/notifications?cursor&limit",access:"user",successStatus:200,successShape:"{ items: NotificationQueueItem[]; next_cursor: string|null; has_more: boolean; unread_count: number }"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/notifications/read",access:"user",successStatus:200,successShape:"NotificationReadResult + IdempotencyReceiptHeaders (verified 200)"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/notifications/preferences",access:"user",successStatus:200,successShape:"VersionedNotificationPreferences + IdempotencyReceiptHeaders (verified 200)"});
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/account",
      access: "user",
      successStatus: 200,
      successShape: "AccountCenter",
    });
    expect(apiContracts).toContainEqual({
      method: "POST",
      path: "/api/orders/:orderId/payment-intents",
      access: "user",
      successStatus: 201,
      successShape: "PaymentAuthority + IdempotencyReceiptHeaders",
    });
    expect(apiContracts).toContainEqual({
      method: "POST",
      path: "/api/payments/provider-events/:provider",
      access: "public",
      successStatus: 200,
      successShape: "VerifiedPaymentEventReceipt",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/admin/payment-anomalies?outcome&cursor&limit",
      access: "admin",
      successStatus: 200,
      successShape: "{ items: PaymentAnomalyItem[]; next_cursor: string|null }",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/after-sales?status&orderId&cursor&limit",
      access: "user",
      successStatus: 200,
      successShape: "{ items: AfterSaleRequest[], next_cursor: string | null }",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/after-sales/:requestId/messages?cursor&limit",
      access: "user",
      successStatus: 200,
      successShape: "AfterSaleMessagePage",
    });
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/after-sales/:requestId",access:"user",successStatus:200,successShape:"AfterSaleRequest (owned exact projection)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/after-sales",access:"user",successStatus:201,successShape:"AfterSaleRequest + IdempotencyReceiptHeaders"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/operations/ai/tasks/:taskId/events?cursor&limit",access:"admin",successStatus:200,successShape:"{ items: AiManualTaskEvent[]; next_cursor: string|null; has_more: boolean } (admin AAL2, actor/task-bound newest-first keyset cursor; receipt version and bounded exact-result snapshot, request fingerprint redacted)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/operations/ai/tasks?status&task_type&cursor&limit",access:"admin",successStatus:200,successShape:"{ items: AiManualTaskSummary[]; next_cursor: string|null; has_more: boolean } (admin AAL2, actor/status/task-type-bound keyset cursor)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/operations/ai/workers?cursor&limit",access:"admin",successStatus:200,successShape:"{ items: AiWorker[]; next_cursor: string|null; has_more: boolean } (admin AAL2, actor-bound worker-id keyset cursor)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/operations/ai/workers/:workerId",access:"admin",successStatus:200,successShape:"AiWorker (exact current authority; admin AAL2)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/operations/ai/generations?status&cursor&limit",access:"admin",successStatus:200,successShape:"{ items: AiGenerationOperationsItem[]; next_cursor: string|null; has_more: boolean } (admin AAL2, actor/status-bound newest-first keyset cursor; content-redacted)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/operations/ai/generations/:generationId",access:"admin",successStatus:200,successShape:"AiGenerationOperationsItem (exact current operational authority; admin AAL2; content-redacted)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/admin/operations/ai/generations/:generationId/evidence?kind&cursor&limit",access:"admin",successStatus:200,successShape:"{ items: AiGenerationAttemptEvidence[]|AiGenerationSafetyEvidence[]; next_cursor: string|null; has_more: boolean } (admin AAL2, actor/generation/kind-bound newest-first keyset; provider-request/content-redacted)"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/after-sales/:requestId/messages/:messageId",access:"user",successStatus:200,successShape:"AfterSaleMessage (owned exact projection)"});
    expect(apiContracts).toContainEqual({method:"POST",path:"/api/after-sales/:requestId/messages",access:"user",successStatus:201,successShape:"AfterSaleMessage + IdempotencyReceiptHeaders"});
    expect(apiContracts).toContainEqual({method:"GET",path:"/api/after-sales/:requestId/messages/read",access:"user",successStatus:200,successShape:"AfterSaleMessageReadState (owned exact authority)"});
    expect(apiContracts).toContainEqual({method:"PATCH",path:"/api/after-sales/:requestId/messages/read",access:"user",successStatus:200,successShape:"AfterSaleMessageReadState + IdempotencyReceiptHeaders"});
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/merchant/settlements?currency&entryLimit&batchLimit",
      access: "merchant",
      successStatus: 200,
      successShape: "MerchantSettlementReport",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/merchant/settlement-entries?currency&cursor&limit",
      access: "merchant",
      successStatus: 200,
      successShape: "{ items: SettlementEntry[], next_cursor: string | null }",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/merchant/settlement-batches?currency&cursor&limit",
      access: "merchant",
      successStatus: 200,
      successShape: "{ items: SettlementBatch[], next_cursor: string | null }",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/admin/settlement-batches?status&cursor&limit",
      access: "admin",
      successStatus: 200,
      successShape: "{ items: SettlementBatch[], next_cursor: string | null }",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/admin/settlement-reconciliations?cursor&limit",
      access: "admin",
      successStatus: 200,
      successShape: "{ items: SettlementReconciliationImportSummary[], next_cursor: string | null }",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/admin/settlement-reconciliations/:importId/items?cursor&limit",
      access: "admin",
      successStatus: 200,
      successShape: "{ items: SettlementReconciliationItem[], next_cursor: string | null }",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/admin/settlement-reconciliations/export.csv?importId",
      access: "admin",
      successStatus: 200,
      successShape: "CSV + X-Reconciliation-Export-Id/Rows/Max-Rows",
    });
    expect(apiContracts).toContainEqual({
      method: "GET",
      path: "/api/admin/settlement-adjustments?status&cursor&limit",
      access: "admin",
      successStatus: 200,
      successShape: "{ items: SettlementAdjustment[], next_cursor: string | null }",
    });
    expect(apiContracts).toContainEqual({
      method: "PUT",
      path: "/api/content/creations/:creationId/reactions/:kind",
      access: "user",
      successStatus: 200,
      successShape: "ContentReactionState + IdempotencyReceiptHeaders (verified 200)",
    });
    for (const contract of apiContracts) {
      expect(contract.path.startsWith("/api/")).toBe(true);
      expect(contract.successShape.trim()).not.toBe("");
    }
  });

  it("rejects duplicate contracts", () => {
    expect(() => assertUniqueApiContracts([apiContracts[0]!, apiContracts[0]!]))
      .toThrow("Duplicate API contract");
  });
});
