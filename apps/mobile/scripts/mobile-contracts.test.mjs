import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import "./ai-task-controller.test.mjs";
import "./profile-presentation.test.mjs";
import "./payment-contracts.test.mjs";
import "./wechatpay-action.test.mjs";
import "./alipay-action.test.mjs";
import "./alipay-handoff.test.mjs";
import "./alipay-runtime.test.mjs";
import "./wechatpay-handoff.test.mjs";
import "./payment-confirmation.test.mjs";
import "./ai-task-presentation.test.mjs";
import "./ai-design-draft.test.mjs";
import "./payment-presentation.test.mjs";
import "./commerce-read-session.test.mjs";
import "./commerce-mutation-session.test.mjs";
import "./checkout-session.test.mjs";
import "./checkout-order-authority.test.mjs";
import "./checkout-snapshot.test.mjs";
import "./ai-design-draft-presentation.test.mjs";
import "./ai-design-create-recovery.test.mjs";
import "./ai-design-list.test.mjs";
import "./account-write-scope.test.mjs";
import "./account-edit-session.test.mjs";
import "./mobile-session-lifecycle.test.mjs";
import "./credential-session-store.test.mjs";
import "./credential-operation-coordinator.test.mjs";
import "./oidc-adapter-candidate-entry.test.mjs";
import "./request-lifetime.test.mjs";
import "./access-session-recovery.test.mjs";
import "./account-rights.test.mjs";
import "./account-editing-policy.test.mjs";

import { PRODUCT_ENTRIES } from "../src/platform/navigation/contract.ts";
import { ConsumerLinkReplayGuard, evaluateConsumerDeepLink } from "../src/platform/navigation/deepLinkPolicy.ts";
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
import { popConsumerRoute, pushConsumerRoute, replaceConsumerRouteStack, resolveConsumerSystemBack } from "../src/platform/navigation/consumerNavigationStack.ts";
import { classifyMobileAccountReadFailure } from "../src/platform/auth/accountReadState.ts";
import { classifyMobileAccountMutationFailure } from "../src/platform/auth/accountMutationState.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { MobileApiError, isMobileApiError } from "../src/platform/network/apiError.ts";
import { createSessionBoundFingerprintIdempotencyKey, createSessionBoundIdempotencyKey } from "../src/platform/network/idempotencyKey.ts";
import { unavailableCapability } from "../src/platform/runtime/capabilityResult.ts";
import { MOBILE_LAYOUT_ACCEPTANCE_SCENARIOS, resolveMobileLayoutPolicy } from "../src/shared/layout/mobileLayoutPolicy.ts";
import {
  MOBILE_OIDC_API_AUDIENCE,
  MOBILE_OIDC_CLIENT_ID,
  MOBILE_OIDC_REDIRECT_URI,
  resolveMobileOidcConfiguration,
} from "../src/platform/auth/oidcContract.ts";
import {
  canClaimMobileAgentProductionReady,
  decodeMobileAgentIntegrationManifest,
  decodeMobileAgentSchemaBundle,
  resolveMobileAgentCategoryRelease,
} from "../src/shared/ai/agentContractDecoder.ts";
import { assessMobileAgentTaskGate } from "../src/shared/ai/agentContractGate.ts";
import { decodeAiDesignSession, decodeAiDisplaySession, decodeAiGenerationBudget, decodeAiGenerationJob } from "../src/shared/ai/aiDecoder.ts";
import { assertAiPollProgress, pollAiGeneration } from "../src/shared/ai/aiPolling.ts";
import { createAiRepository } from "../src/shared/ai/aiRepository.ts";
import { settlePublicRead } from "../src/shared/api/publicReadState.ts";
import {
  assessRuntimeReadiness,
  createRuntimeReadinessRepository,
  decodeRuntimeDependency,
  decodeRuntimeHealth,
} from "../src/shared/api/runtimeReadinessRepository.ts";
import { createPublicCatalogRepository } from "../src/shared/catalog/publicCatalogRepository.ts";
import { mergeMarketExperiencePages } from "../src/features/market/marketExperiencePagination.ts";
import { mergeMarketProductPage } from "../src/features/market/marketProductPagination.ts";
import { createCommerceRepository } from "../src/shared/commerce/commerceRepository.ts";
import { decodeCommerceAddress, decodeCommerceCartItem, decodeCommerceOrder, decodeCommerceOrderPage, decodeCommercePreflight } from "../src/shared/commerce/commerceDecoder.ts";
import { assertAddressMutationAuthority, assertCartMutationAuthority } from "../src/shared/commerce/commerceMutationAuthority.ts";
import { classifyCommerceMutationFailure } from "../src/shared/commerce/commerceMutationState.ts";
import { classifyCommerceReadFailure } from "../src/shared/commerce/commerceReadState.ts";
import {
  assertAuthoritativeOrder,
  assertCheckoutAuthority,
  assertCheckoutPreflight,
  createCheckoutSnapshot,
} from "../src/features/commerce/checkoutModel.ts";
import { createAccountSessionRepository } from "../src/shared/account/accountSessionRepository.ts";
import { resolveMobileApiConfiguration } from "../src/shared/config/mobileRuntime.ts";
import { createPublicContentRepository } from "../src/shared/content/publicContentRepository.ts";
import { createOwnedContentRepository } from "../src/shared/content/ownedContentRepository.ts";
import { createMobileNotificationRepository } from "../src/shared/notifications/notificationRepository.ts";

// Check bindings on the actual JSX target without depending on attribute order.
function assertJsxBindings(source, component, expected) {
  const parsed = ts.createSourceFile("App.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(parsed.parseDiagnostics.length, 0, "App.tsx must parse before checking bindings");
  const targets = [];
  function visit(node) {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      node.tagName.getText(parsed) === component) targets.push(node);
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  assert.equal(targets.length, 1, "expected one " + component + " target");
  const attributes = new Map();
  for (const attribute of targets[0].attributes.properties) {
    assert.ok(ts.isJsxAttribute(attribute), component + ": spread props could override bindings");
    const name = attribute.name.getText(parsed);
    assert.equal(attributes.has(name), false, component + ": duplicate " + name);
    attributes.set(name, attribute.initializer);
  }
  for (const [name, expression] of Object.entries(expected)) {
    const initializer = attributes.get(name);
    assert.ok(initializer && ts.isJsxExpression(initializer) && initializer.expression,
      component + "." + name + " must have an expression binding");
    assert.equal(initializer.expression.getText(parsed), expression, component + "." + name);
  }
}

// Scope structural contracts to the component that owns the behavior. A loading shell
// or a nested provider must not be mistaken for the loaded list/account boundary.
function sourceFunction(source, name) {
  const parsed = ts.createSourceFile("component.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(parsed.parseDiagnostics.length, 0);
  const targets = parsed.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.equal(targets.length, 1, "expected one function " + name);
  return targets[0].getText(parsed);
}
function jsxSubtree(source, component) {
  const parsed = ts.createSourceFile("component.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(parsed.parseDiagnostics.length, 0);
  const targets = [];
  function visit(node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === component) targets.push(node);
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  assert.equal(targets.length, 1, "expected one subtree " + component);
  return targets[0].getText(parsed);
}

// Verify the account boundary itself, independently of consumer-facing wording.
async function assertRealAccountBoundary() {
  const provider = await readFile(new URL("../src/platform/auth/MobileSessionProvider.tsx", import.meta.url), "utf8");
  assert.match(provider, /const initialState: MobileSessionState = \{[^}]*account: null/s);
  assert.match(provider, /const verified = await scope\.repository\.verify\(\);\s*return \{\s*status: "authenticated",[\s\S]*?account: verified\.account/);
  assert.match(provider, /setState\(\{\s*\.\.\.initialState,\s*status: retained\.present \? "unverified" : "signed-out"/);
  assert.doesNotMatch(provider, /demoCatalog|demoAccount|演示用户/);
  for (const [kind, code, expected] of [
    ["authentication", "UNAUTHORIZED", "authentication-required"],
    ["network", "NETWORK_UNAVAILABLE", "offline"],
    ["timeout", "REQUEST_TIMEOUT", "offline"],
    ["protocol", "ACCOUNT_RESPONSE_INVALID", "error"],
  ]) {
    assert.equal(classifyMobileAccountReadFailure(new MobileApiError({ kind, code, message: code })).status, expected);
  }
}

const publicProductFixture = {
  id: "10000000-0000-4000-8000-000000000001",
  store_id: null,
  name: "熔岩雪脊滑雪服",
  category: "滑雪服",
  resource_type: "product",
  description: "三层防水机能套装",
  cover_url: null,
  gallery: [],
  base_price: 1280,
  currency: "CNY",
  delivery_min_days: 7,
  delivery_max_days: 14,
  after_sales_summary: "支持质量问题售后",
  shipping_method: "快递",
  shipping_fee: 0,
  price_version: "20000000-0000-4000-8000-000000000001",
  price_updated_at: "2026-08-23T00:00:00.000Z",
  customizable: true,
  metadata: { material: "三层防水" },
  product_variants: [],
  stores: null,
};
const publicProductListFixture = (() => {
  const fixture = { ...publicProductFixture,variant_count:0,has_variants:false };
  delete fixture.product_variants;
  return fixture;
})();

function catalogClient(read) {
  let sequence = 0;
  return {
    async request() { throw new Error("public catalog reads must retain metadata"); },
    async requestWithMetadata(path, options) {
      sequence += 1;
      return {
        data: await read(path, options),
        status: 200,
        clientRequestId: `client-catalog-${sequence}`,
        requestId: `server-catalog-${sequence}`,
        traceId: `trace-catalog-${sequence}`,
        idempotencyKey: null,
        idempotencyReplayed: null,
      };
    },
  };
}

const publicContentFixture = {
  id: "50000000-0000-4000-8000-000000000001",
  kind: "video",
  title: "雪线跃迁：极昼×熔岩",
  body: "记录雪服在运动中的比例和层次。",
  cover_url: "/content-assets/snowline.webp",
  video_url: "https://cdn.example.com/content/snowline.mp4",
  author: {
    id: "50000000-0000-4000-8000-000000000002",
    name: "Z.D.Y LAB",
    avatar_url: "/avatars/zdy.webp",
  },
  related_product_ids: [publicProductFixture.id],
  publication_version: 1,
  published_at: "2026-08-24T00:00:00.000Z",
  like_count: 1600,
  comment_count: 168,
  share_count: 32,
  viewer_liked: false,
  viewer_saved: false,
  viewer_following: false,
};

const ownedContentFixture = {
  id: "51000000-0000-4000-8000-000000000001",
  user_id: "51000000-0000-4000-8000-000000000002",
  title: "真实个人作品",
  body: "服务端保存的作品说明",
  kind: "product",
  creation_status: "draft",
  publication_status: "draft",
  moderation_status: "active",
  visibility: "private",
  publication_version: 0,
  policy_decision: "allow",
  review_note: null,
  cover_asset_ref: null,
  video_asset_ref: null,
  related_product_ids: [],
  published_at: null,
  created_at: "2026-08-28T01:00:00.000Z",
  updated_at: "2026-08-28T01:00:00.000Z",
};

const accountCenterFixture = {
  profile: {
    display_name: "测试用户",
    bio: "移动端真实资料",
    avatar_url: "https://assets.example.com/avatar.png",
    version: 2,
    account_status: "active",
    updated_at: "2026-08-26T02:00:00.000Z",
  },
  preferences: {
    auto_save_creations: true,
    publish_public_by_default: false,
    personalized_recommendations: true,
    analytics_consent: false,
    discoverable_profile: true,
    version: 3,
    updated_at: "2026-08-26T02:00:00.000Z",
  },
  exports: [],
  deletion: null,
};

const checkoutFixture = {
  items: [{
    productId: "10000000-0000-4000-8000-000000000001",
    variantId: "10000000-0000-4000-8000-000000000002",
    quantity: 1,
    expectedPriceVersion: "20000000-0000-4000-8000-000000000001",
    customization: { engraving: "IDO" },
  }],
  addressId: "40000000-0000-4000-8000-000000000001",
  expectedCartVersion: "30000000-0000-4000-8000-000000000001",
  note: "工作日送达",
};

const orderApiFixture = {
  id: "50000000-0000-4000-8000-000000000001",
  order_no: "OD202608230000000001",
  status: "pending_payment",
  payment_status: "unpaid",
  subtotal: 1280,
  shipping_fee: 0,
  discount: 0,
  total: 1280,
  currency: "CNY",
  note: "工作日送达",
  addresses: {
    recipient: "张三",
    phone: "13800000000",
    province: "上海市",
    city: "上海市",
    district: "徐汇区",
    detail: "漕溪北路 1 号",
  },
  order_items: [{
    id: "50000000-0000-4000-8000-000000000002",
    product_id: checkoutFixture.items[0].productId,
    variant_id: checkoutFixture.items[0].variantId,
    store_id: "50000000-0000-4000-8000-000000000003",
    fulfillment_id: "50000000-0000-4000-8000-000000000004",
    product_name: "熔岩雪脊滑雪服",
    product_image: null,
    sku: "LAVA-M",
    unit_price: 1280,
    quantity: 1,
    customization: { engraving: "IDO" },
    line_total: 1280,
    price_version: checkoutFixture.items[0].expectedPriceVersion,
  }],
  order_fulfillments: [],
  tracking_carrier: null,
  tracking_no: null,
  created_at: "2026-08-23T01:00:00.000Z",
  updated_at: "2026-08-23T01:00:00.000Z",
  paid_at: null,
  processing_at: null,
  shipped_at: null,
  completed_at: null,
  cancelled_at: null,
  refunded_at: null,
};

const orderSummaryApiFixture = {
  id: orderApiFixture.id,
  order_no: orderApiFixture.order_no,
  status: orderApiFixture.status,
  payment_status: orderApiFixture.payment_status,
  total: orderApiFixture.total,
  currency: orderApiFixture.currency,
  item_count: 1,
  first_item: {
    product_name: orderApiFixture.order_items[0].product_name,
    product_image: "/assets/order-cover.png",
  },
  created_at: orderApiFixture.created_at,
  updated_at: orderApiFixture.updated_at,
};

const aiJobApiFixture = {
  generationId: "80000000-0000-4000-8000-000000000001",
  status: "queued",
  mode: "live",
  model: "ido-product-v1",
  imageUrl: null,
  errorMessage: null,
  retryable: true,
  createdAt: "2026-08-23T02:00:00.000Z",
  updatedAt: "2026-08-23T02:00:00.000Z",
  startedAt: null,
  cancelRequestedAt: null,
  attemptCount: 0,
  completedAt: null,
  billing: {
    estimatedCredits: 4,
    priceVersion: "ai-product-2026-08-v1",
    failurePolicy: "provider_invoked",
  },
};

const aiGenerationInput = {
  title: "熔岩雪脊滑雪服",
  productType: "滑雪服",
  prompt: "生成正面商品设计图",
  billingPriceVersion: "ai-product-2026-08-v1",
  sourceImageUrl: "https://assets.example.com/source.png",
};

const aiDisplayApiFixture = {
  sessionId: "80000000-0000-4000-8000-000000000002",
  workKey: "lava-ski-suit",
  title: "熔岩雪脊滑雪服",
  productType: "滑雪服",
  subjectKind: "person",
  scenePreset: "snowfield",
  status: "active",
  generationIds: { front: aiJobApiFixture.generationId },
  angles: { front: aiJobApiFixture },
  generationInput: aiGenerationInput,
  version: 1,
  createdAt: "2026-08-23T02:00:00.000Z",
  updatedAt: "2026-08-23T02:00:00.000Z",
  completedAt: null,
  expiresAt: "2026-08-24T02:00:00.000Z",
};

const aiDesignApiFixture = {
  sessionId: "82000000-0000-4000-8000-000000000001",
  currentStage: "visual_generation",
  status: "active",
  template: { title: "熔岩雪脊滑雪服", productType: "滑雪服" },
  manufacturingProfile: {},
  intent: { audience: "滑雪爱好者" },
  strategies: [{ id: "direction-1", title: "熔岩雪脊" }],
  finalDesign: {
    status: "generating",
    activeGenerationId: "82000000-0000-4000-8000-000000000002",
    pendingStrategyId: "direction-1",
  },
  version: 4,
  generationJob: {
    ...aiJobApiFixture,
    generationId: "82000000-0000-4000-8000-000000000002",
  },
  createdAt: "2026-08-23T02:00:00.000Z",
  updatedAt: "2026-08-23T02:01:00.000Z",
};

const runtimeHealthFixture = {
  ok: true,
  runtimeMode: "staging",
  configured: { postgres: true, identity: true, image: true },
  apiContractVersion: "2026-09-05-b80",
  releaseSha: "a".repeat(40),
  expectedSchemaVersion: "0093_ai_generation_job_state_authority",
};

const runtimeReadinessFixture = {
  ok: true,
  status: "ready",
  inFlightRequests: 0,
  releaseSha: "a".repeat(40),
  expectedSchemaVersion: "0093_ai_generation_job_state_authority",
  databaseSchemaVersion: "0093_ai_generation_job_state_authority",
  schemaCompatible: true,
  workerReleaseCompatible: true,
};

const mobileAgentManifestFixture = {
  contract_version: "1.0.0",
  release_scope: "pre_integration_only",
  real_user_traffic_allowed: false,
  task_statuses: ["queued", "running", "succeeded", "failed", "cancelling", "cancelled"],
  internal_status_mapping: {
    queued: "queued",
    running: "running",
    completed: "succeeded",
    failed: "failed",
    cancel_requested: "cancelling",
    cancelled: "cancelled",
  },
  task_controls: {
    cancel: { availability: "contract_only", semantics: "cooperative_checkpoint" },
    resume: {
      availability: "contract_only",
      semantics: "create_new_task_from_last_safe_checkpoint",
      source_task_is_immutable: true,
      new_task_id_required: true,
    },
  },
  idempotency: {
    required: true,
    scope: "authenticated_user+operation+idempotency_key",
    same_key_same_body: "return_original_task",
    same_key_different_body: "IDEMPOTENCY_CONFLICT",
    minimum_retention_hours: 24,
    must_not_double_charge: true,
  },
  billing: {
    availability: "contract_only",
    authoritative_owner: "app_account_service",
    currency: "IDO_CREDIT",
    engine_must_not_self_charge: true,
  },
  asset_policy: {
    result_reference_scheme: "https_only",
    inline_data_allowed: false,
    client_must_refresh_expired_reference: true,
  },
  error_codes: ["CAPABILITY_NOT_AVAILABLE", "IDEMPOTENCY_CONFLICT", "PRESENTATION_FIDELITY_FAILED"],
  orchestration: {
    creative_to_display: [
      "creative_task",
      "visual_review_gate",
      "design_confirmation_record",
      "display_task",
      "presentation_fidelity_gate",
    ],
    display_requires_confirmed_design: true,
    display_requires_identity_fingerprint: true,
    prompt_only_display_forbidden: true,
  },
  capabilities: {
    manifest_version: "1.0.0",
    contract_version: "1.0.0",
    public_claim_threshold: "app_ready",
    production_available: false,
    closed_beta: [
      "apparel.ski_apparel",
      "bag.commute_bag",
      "device_accessory.phone_case",
      "jewelry.ring",
      "vehicle_wrap.body_wrap",
      "wearable_accessory.watch",
    ].map((category_id) => ({
      category_id,
      level: "closed_beta",
      trial_scope: "visual_concept_only",
      exact_fit_or_engineering_claims: false,
      supplier_sample_required: true,
      required_gates: ["hard_constraints", "visual_review", "presentation_fidelity"],
    })),
    concept_test_category_ids: ["device_accessory.earbud_case", "lighting.desk_lamp"],
    app_ready_category_ids: [],
    reference_understanding: {
      creative_agent_mode: "presence_signal_only",
      image_agent_mode: "provider_render_passthrough",
      verified_semantic_vision_available: false,
      manual_semantic_injection_is_automatic: false,
      limitations: ["Reference pixels are not independently interpreted by CreativeAgent."],
    },
  },
};

const mobileAgentSchemaFixture = {
  contract_version: "1.0.0",
  create_task_request: { title: "MobileCreateTaskRequest", type: "object" },
  confirm_design_request: { title: "MobileConfirmDesignRequest", type: "object" },
  cancel_task_request: { title: "MobileCancelTaskRequest", type: "object" },
  resume_task_request: { title: "MobileResumeTaskRequest", type: "object" },
  task_snapshot: { title: "MobileTaskSnapshot", type: "object" },
  confirmed_design_record_internal: { title: "ConfirmedDesignRecord", type: "object" },
};

test("preserves the approved five-entry product contract", () => {
  assert.deepEqual(PRODUCT_ENTRIES.map(({ label }) => label), ["首页", "创作", "展示", "市场", "我的"]);
  assert.deepEqual(PRODUCT_ENTRIES.map(({ key }) => key), ["discover", "create", "studio", "market", "profile"]);
});

test("allows only whitelisted consumer deep links and marks public resources for refetch", () => {
  assert.deepEqual(evaluateConsumerDeepLink("fcztcx:///market"), {
    allowed: true,
    target: { kind: "entry", entry: "market" },
    requiresAuthoritativeRefresh: false,
  });
  assert.deepEqual(evaluateConsumerDeepLink("fcztcx://app/product/10000000-0000-4000-8000-000000000001"), {
    allowed: true,
    target: { kind: "public-product", id: "10000000-0000-4000-8000-000000000001" },
    requiresAuthoritativeRefresh: true,
  });
  assert.equal(evaluateConsumerDeepLink("fcztcx://app/content/demo-001").allowed, true);
  assert.deepEqual(evaluateConsumerDeepLink("fcztcx:///orders"), {
    allowed: false,
    reason: "authentication-required",
    target: { kind: "orders" },
    requiresAuthoritativeRefresh: true,
  });
  assert.deepEqual(evaluateConsumerDeepLink("fcztcx:///order/50000000-0000-4000-8000-000000000001"), {
    allowed: false,
    reason: "authentication-required",
    target: { kind: "order", id: "50000000-0000-4000-8000-000000000001" },
    requiresAuthoritativeRefresh: true,
  });
  assert.deepEqual(evaluateConsumerDeepLink("fcztcx://oauth/callback"), { allowed: false, reason: "reserved-auth-callback" });
  assert.deepEqual(evaluateConsumerDeepLink("fcztcx://oauth/callback?code=secret&state=opaque"), { allowed: false, reason: "reserved-auth-callback" });
  assert.deepEqual(evaluateConsumerDeepLink("https://staging.fcztcx.com/product/demo-001"), { allowed: false, reason: "scheme" });
  assert.deepEqual(evaluateConsumerDeepLink("fcztcx:///product/demo-001?paid=true"), { allowed: false, reason: "invalid-url" });
  assert.deepEqual(evaluateConsumerDeepLink("fcztcx:///admin"), { allowed: false, reason: "path" });
});

test("retains protected deep-link targets until authentication and requires an authoritative read", () => {
  const rawUrl = "fcztcx:///order/50000000-0000-4000-8000-000000000001";
  const pending = createPendingConsumerProtectedLink(rawUrl, evaluateConsumerDeepLink(rawUrl));
  assert.deepEqual(pending, {
    rawUrl,
    target: { kind: "order", id: "50000000-0000-4000-8000-000000000001" },
    requiresAuthoritativeRefresh: true,
  });
  for (const status of ["booting", "signed-out", "unverified", "error"]) {
    assert.equal(resolveConsumerProtectedLinkContinuation(pending, status).status, "waiting-for-authentication");
  }
  assert.deepEqual(resolveConsumerProtectedLinkContinuation(pending, "authenticated"), {
    status: "ready",
    pending,
  });
  assert.deepEqual(resolveConsumerProtectedLinkContinuation(null, "authenticated"), { status: "idle" });
});

test("expires persisted protected links and binds existing sessions before continuation", () => {
  const rawUrl = "fcztcx:///order/50000000-0000-4000-8000-000000000001";
  const pending = createPendingConsumerProtectedLink(rawUrl, evaluateConsumerDeepLink(rawUrl));
  assert.ok(pending);
  const createdAt = 1_800_000_000_000;
  const binding = "session-binding-1234567890";
  const serialized = encodeProtectedLinkContinuation(pending, binding, createdAt);

  assert.deepEqual(decodeProtectedLinkContinuation(serialized, createdAt + 1_000), {
    status: "ready",
    pending,
    expectedSessionBinding: binding,
  });
  assert.deepEqual(
    decodeProtectedLinkContinuation(serialized, createdAt + protectedLinkContinuationTtlMs),
    { status: "expired" },
  );
  assert.equal(protectedLinkMatchesSession(binding, binding), true);
  assert.equal(protectedLinkMatchesSession(binding, "session-binding-other-123"), false);
  assert.equal(protectedLinkMatchesSession(null, binding), true);
  assert.equal(protectedLinkMatchesSession(null, null), false);
  assert.deepEqual(decodeProtectedLinkContinuation("{broken", createdAt), { status: "invalid" });
});

test("classifies account 401, offline, and protocol failures without demo fallback", () => {
  assert.deepEqual(classifyMobileAccountReadFailure(new MobileApiError({
    kind: "authentication",
    code: "UNAUTHORIZED",
    message: "登录已失效。",
    status: 401,
    traceId: "trace-auth",
  })), {
    status: "authentication-required",
    code: "UNAUTHORIZED",
    message: "登录已失效。",
    retryable: false,
    traceId: "trace-auth",
  });
  assert.equal(classifyMobileAccountReadFailure(new MobileApiError({
    kind: "network",
    code: "NETWORK_UNAVAILABLE",
    message: "网络不可用。",
    retryable: true,
  })).status, "offline");
  assert.equal(classifyMobileAccountReadFailure(new MobileApiError({
    kind: "protocol",
    code: "ACCOUNT_RESPONSE_INVALID",
    message: "账号响应无效。",
  })).status, "error");
  const retainedRefreshFailure = Object.assign(new Error("会话刷新暂时失败，本机凭据仍保留。"), {
    code: "REFRESH_FAILED",
    kind: "network",
    retryable: true,
    sessionInvalidated: false,
  });
  assert.equal(classifyMobileAccountReadFailure(retainedRefreshFailure).status, "offline");
  const rejectedRefresh = Object.assign(new Error("登录会话已失效。"), {
    code: "REFRESH_REJECTED",
    kind: "authentication",
    retryable: false,
    sessionInvalidated: true,
  });
  assert.equal(classifyMobileAccountReadFailure(rejectedRefresh).status, "authentication-required");
});

test("reads the authoritative account ID, tolerates older deployments and rejects invalid IDs", async () => {
  const accountId = "11111111-1111-4111-8111-111111111111";
  const repositoryFor = data => createAccountSessionRepository({
    request() { throw new Error("Account identity requires response metadata"); },
    async requestWithMetadata(path, options) {
      assert.equal(path, "/api/account");
      assert.equal(options.auth, "required");
      return { data, status: 200, clientRequestId: "identity-client", requestId: "identity-server", traceId: null };
    },
  });
  assert.equal((await repositoryFor({ ...accountCenterFixture, account_id: accountId }).verify()).account.accountId, accountId);
  assert.equal((await repositoryFor(accountCenterFixture).verify()).account.accountId, null);
  for (const invalidId of ["", "session-binding-a", 123, null]) {
    await assert.rejects(repositoryFor({ ...accountCenterFixture, account_id: invalidId }).verify(), { code: "ACCOUNT_RESPONSE_INVALID" });
  }
});

test("writes account profile with version and idempotency before an authoritative re-read", async () => {
  const calls = [];
  const idempotencyKey = "10000000-0000-4000-8000-000000000010";
  const client = {
    request() { throw new Error("request() must not bypass response metadata"); },
    async requestWithMetadata(path, options) {
      calls.push({ path, options });
      if (path === "/api/account/profile") {
        return {
          data: accountCenterFixture.profile,
          status: 200,
          clientRequestId: "client-write",
          requestId: "server-write",
          traceId: "trace-write",
          idempotencyKey,
          idempotencyReplayed: false,
        };
      }
      return {
        data: accountCenterFixture,
        status: 200,
        clientRequestId: "client-read",
        requestId: "server-read",
        traceId: "trace-read",
      };
    },
  };
  const lifetime = new AbortController();
  const repository = createAccountSessionRepository(client, { signal: lifetime.signal });
  const result = await repository.updateProfile({
    displayName: "  测试用户  ",
    bio: " 移动端真实资料 ",
    avatarUrl: "https://assets.example.com/avatar.png",
    expectedVersion: 1,
    idempotencyKey,
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    path: "/api/account/profile",
    options: {
      method: "PATCH",
      auth: "required",
      signal: lifetime.signal,
      idempotencyKey,
      body: {
        expected_version: 1,
        display_name: "测试用户",
        bio: "移动端真实资料",
        avatar_url: "https://assets.example.com/avatar.png",
        idempotency_key: idempotencyKey,
      },
    },
  });
  assert.equal(calls[1].path, "/api/account");
  assert.equal(calls[1].options.auth, "required");
  assert.equal(calls[1].options.signal, lifetime.signal);
  assert.equal(result.mutationRequestId, "server-write");
  assert.equal(result.idempotencyKey, idempotencyKey);
  assert.equal(result.replayed, false);
  assert.equal(result.requestId, "server-read");
  assert.equal(result.account.profile.version, 2);
});

test("writes account preferences only after the server version advances and re-reads", async () => {
  const calls = [];
  const idempotencyKey = "10000000-0000-4000-8000-000000000011";
  const client = {
    request() { throw new Error("request() must not bypass response metadata"); },
    async requestWithMetadata(path, options) {
      calls.push({ path, options });
      if (path === "/api/account/preferences") {
        return {
          data: accountCenterFixture.preferences,
          status: 200,
          clientRequestId: "client-write",
          requestId: "server-write-preferences",
          traceId: null,
          idempotencyKey,
          idempotencyReplayed: false,
        };
      }
      return {
        data: accountCenterFixture,
        status: 200,
        clientRequestId: "client-read",
        requestId: "server-read-preferences",
        traceId: null,
      };
    },
  };
  const repository = createAccountSessionRepository(client);
  const result = await repository.updatePreferences({
    autoSaveCreations: true,
    publishPublicByDefault: false,
    personalizedRecommendations: true,
    analyticsConsent: false,
    discoverableProfile: true,
    expectedVersion: 2,
    idempotencyKey,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.idempotencyKey, idempotencyKey);
  assert.equal(calls[0].options.body.expected_version, 2);
  assert.equal(calls[0].options.body.idempotency_key, idempotencyKey);
  assert.equal(result.account.preferences.version, 3);
  assert.equal(result.requestId, "server-read-preferences");
});

test("does not claim account-write success without auditable metadata or a valid version", async () => {
  const missingRequestId = createAccountSessionRepository({
    request() { throw new Error("not used"); },
    async requestWithMetadata() {
      return {
        data: accountCenterFixture.profile,
        status: 200,
        clientRequestId: "client-write",
        requestId: null,
        traceId: "trace-missing",
        idempotencyKey: "10000000-0000-4000-8000-000000000012",
        idempotencyReplayed: false,
      };
    },
  });
  await assert.rejects(missingRequestId.updateProfile({
    displayName: "测试用户",
    bio: "移动端真实资料",
    avatarUrl: "https://assets.example.com/avatar.png",
    expectedVersion: 1,
    idempotencyKey: "10000000-0000-4000-8000-000000000012",
  }), (error) => isMobileApiError(error) && error.code === "ACCOUNT_MUTATION_REQUEST_ID_MISSING");

  const staleVersion = createAccountSessionRepository({
    request() { throw new Error("not used"); },
    async requestWithMetadata() {
      return {
        data: { ...accountCenterFixture.profile, version: 4 },
        status: 200,
        clientRequestId: "client-write",
        requestId: "server-write",
        traceId: null,
        idempotencyKey: "10000000-0000-4000-8000-000000000013",
        idempotencyReplayed: false,
      };
    },
  });
  await assert.rejects(staleVersion.updateProfile({
    displayName: "测试用户",
    bio: "移动端真实资料",
    avatarUrl: "https://assets.example.com/avatar.png",
    expectedVersion: 1,
    idempotencyKey: "10000000-0000-4000-8000-000000000013",
  }), (error) => isMobileApiError(error) && error.code === "ACCOUNT_RESPONSE_INVALID");

  for (const malformed of [
    { status: 200, idempotencyKey: null, idempotencyReplayed: null, traceId: "trace-account-receipt" },
    { status: 201, idempotencyKey: "10000000-0000-4000-8000-000000000014", idempotencyReplayed: false, traceId: "trace-account-status" },
  ]) {
    let authorityReads = 0;
    const repository = createAccountSessionRepository({
      request() { throw new Error("not used"); },
      async requestWithMetadata(path) {
        if (path === "/api/account") authorityReads += 1;
        return {
          data: accountCenterFixture.profile,
          status: malformed.status,
          clientRequestId: "client-write",
          requestId: "server-write",
          traceId: malformed.traceId,
          idempotencyKey: malformed.idempotencyKey,
          idempotencyReplayed: malformed.idempotencyReplayed,
        };
      },
    });
    await assert.rejects(repository.updateProfile({
      displayName: "测试用户",
      bio: "移动端真实资料",
      avatarUrl: "https://assets.example.com/avatar.png",
      expectedVersion: 1,
      idempotencyKey: "10000000-0000-4000-8000-000000000014",
    }), (error) => (
      isMobileApiError(error)
      && error.code === "ACCOUNT_MUTATION_IDEMPOTENCY_RECEIPT_INVALID"
      && error.traceId === malformed.traceId
    ));
    assert.equal(authorityReads, 0);
  }
});

test("keeps account mutation retry policy explicit and session-bound keys unique", () => {
  const first = createSessionBoundIdempotencyKey("session-binding-for-contract-tests", "account-profile", 1_777_000_000_000);
  const second = createSessionBoundIdempotencyKey("session-binding-for-contract-tests", "account-profile", 1_777_000_000_000);
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/u);
  assert.notEqual(first, second);
  const firstOrderIntent = createSessionBoundIdempotencyKey("session-binding-for-contract-tests", "commerce-order-create", 1_777_000_000_000);
  const secondOrderIntent = createSessionBoundIdempotencyKey("session-binding-for-contract-tests", "commerce-order-create", 1_777_000_000_000);
  assert.notEqual(firstOrderIntent, secondOrderIntent, "separate identical checkout intents must not permanently replay one order");
  const stable = createSessionBoundFingerprintIdempotencyKey("session-binding-for-contract-tests", "account-profile", '{"expectedVersion":1}');
  assert.equal(stable, createSessionBoundFingerprintIdempotencyKey("session-binding-for-contract-tests", "account-profile", '{"expectedVersion":1}'));
  assert.notEqual(stable, createSessionBoundFingerprintIdempotencyKey("session-binding-for-contract-tests", "account-profile", '{"expectedVersion":2}'));
  assert.equal(classifyMobileAccountMutationFailure(new MobileApiError({
    kind: "network",
    code: "NETWORK_UNAVAILABLE",
    message: "网络不可用。",
    retryable: true,
  })).retryPolicy, "same-key");
  assert.equal(classifyMobileAccountMutationFailure(new MobileApiError({
    kind: "server",
    code: "ACCOUNT_PROFILE_VERSION_CONFLICT",
    message: "资料已更新。",
    status: 409,
  })).retryPolicy, "new-key");
  assert.equal(classifyMobileAccountMutationFailure(new MobileApiError({
    kind: "authentication",
    code: "UNAUTHORIZED",
    message: "请重新登录。",
    status: 401,
  })).retryPolicy, "sign-in");
});

test("deduplicates immediate consumer deep-link replays without changing business state", () => {
  const guard = new ConsumerLinkReplayGuard(1500);
  const url = "fcztcx:///product/demo-001";
  assert.equal(guard.accept(url, 1000), true);
  assert.equal(guard.accept(url, 1200), false);
  assert.equal(guard.accept(url, 2600), true);
});

test("preserves parent detail history when nested routes close and delegates root back to the system", () => {
  const creatorStack = pushConsumerRoute(replaceConsumerRouteStack(), "creator-detail");
  const nestedStack = pushConsumerRoute(creatorStack, "content-detail");
  const nestedBack = resolveConsumerSystemBack(nestedStack);

  assert.deepEqual(creatorStack, ["creator-detail"]);
  assert.deepEqual(nestedStack, ["creator-detail", "content-detail"]);
  assert.deepEqual(nestedBack, { handled: true, stack: ["creator-detail"] });
  assert.deepEqual(popConsumerRoute(nestedBack.stack), []);
  assert.deepEqual(resolveConsumerSystemBack([]), { handled: false, stack: [] });
  assert.deepEqual(replaceConsumerRouteStack("public-product-detail"), ["public-product-detail"]);
});

test("wires Android system back and incoming links into the main navigation shell", async () => {
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");

  assert.match(app, /Linking\.getInitialURL\(\)/);
  assert.match(app, /Linking\.addEventListener\("url"/);
  assert.match(app, /BackHandler\.addEventListener\("hardwareBackPress"/);
  assert.match(app, /resolveConsumerSystemBack\(routeStack\)/);
  assert.match(app, /if \(!decision\.handled\) return false/);
  assert.match(app, /replaceConsumerRouteStack\(\{ route: "public-product-detail", publicProductId: decision\.target\.id \}\)/);
  assert.match(app, /replaceConsumerRouteStack\(\{ route: "public-content-detail", publicContentId: decision\.target\.id \}\)/);
});

test("recovers protected links and surfaces invalid links without consuming reserved OIDC callbacks", async () => {
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");
  const notice = await readFile(new URL("../src/shared/ui/NavigationStatusNotice.tsx", import.meta.url), "utf8");
  const messages = await readFile(new URL("../src/shared/messages/zh-CN.ts", import.meta.url), "utf8");

  assert.match(app, /decision\.reason === "reserved-auth-callback"/);
  assert.match(app, /decision\.reason === "authentication-required"/);
  assert.match(app, /createPendingConsumerProtectedLink\(rawUrl, decision\)/);
  assert.match(app, /linkStorage\.store\(pending, sessionRef\.current\.sessionBinding\)/);
  assert.match(app, /linkStorage\.consume\(\(\) => active && mounted\.current, continuation\.pending\.rawUrl, session\.sessionBinding\)/);
  assert.match(app, /linkStorage\.read\(\)/);
  assert.match(app, /replaceConsumerRouteStack\(\{ route: "account-center" \}\)/);
  assert.match(app, /pendingDestination=\{pendingProtectedLink/);
  assert.match(app, /setNavigationNotice\(\{ title: zhCN\.navigation\.invalidLinkTitle/);
  assert.match(app, /initialLinkErrorTitle/);
  assert.doesNotMatch(app, /console\.warn\("无法读取启动 Deep Link/);
  assert.match(notice, /accessibilityLiveRegion="assertive"/);
  assert.match(notice, /accessibilityRole="alert"/);
  assert.match(notice, /accessibilityLabel=\{zhCN\.navigation\.dismissNotice\}/);
  const protectedUrl = "fcztcx:///order/50000000-0000-4000-8000-000000000001";
  const pending = createPendingConsumerProtectedLink(protectedUrl, evaluateConsumerDeepLink(protectedUrl));
  assert.ok(pending);
  assert.equal(pending.requiresAuthoritativeRefresh, true);
  for (const status of ["booting", "signed-out", "unverified", "error"]) {
    assert.equal(resolveConsumerProtectedLinkContinuation(pending, status).status, "waiting-for-authentication");
  }
  assert.equal(resolveConsumerProtectedLinkContinuation(pending, "authenticated").status, "ready");
  assert.match(messages, /pendingDestination: "登录后继续："/);
  await assertRealAccountBoundary();
  assert.match(messages, /登录信息已保留，请联网后重试/);
  assert.match(messages, /链接无效或暂不支持，请从应用内打开/);
  assert.match(messages, /暂时无法继续打开/);
});

test("unapproved native capabilities fail visibly instead of returning mock success", () => {
  assert.deepEqual(unavailableCapability("auth", "registry-not-approved"), {
    status: "unavailable",
    capability: "auth",
    reason: "registry-not-approved",
  });
});

test("requires an explicit safe public API configuration", () => {
  assert.deepEqual(resolveMobileApiConfiguration({}), {
    status: "unavailable",
    reason: "configuration-missing",
    message: "移动端 API 地址尚未配置。",
  });
  assert.equal(resolveMobileApiConfiguration({ apiBaseUrl: "http://api.example.com" }).status, "unavailable");
  assert.equal(resolveMobileApiConfiguration({ apiBaseUrl: "https://user:password@api.example.com" }).status, "unavailable");
  assert.deepEqual(resolveMobileApiConfiguration({
    apiBaseUrl: "https://api.example.com/v1/",
    apiTimeoutMs: "9000",
  }), {
    status: "configured",
    baseUrl: "https://api.example.com/v1",
    timeoutMs: 9000,
  });
  assert.equal(resolveMobileApiConfiguration({ apiBaseUrl: "http://127.0.0.1:8787" }).status, "configured");
});

test("freezes the mobile public OIDC and PKCE contract without shipping credentials", () => {
  assert.equal(MOBILE_OIDC_CLIENT_ID, "ido-mobile");
  assert.equal(MOBILE_OIDC_REDIRECT_URI, "fcztcx://oauth/callback");
  assert.equal(MOBILE_OIDC_API_AUDIENCE, "ido-app-api");
  assert.deepEqual(resolveMobileOidcConfiguration({}), {
    status: "unavailable",
    reason: "configuration-missing",
    message: "移动端 OIDC Issuer 尚未由身份服务确认。",
  });
  assert.equal(resolveMobileOidcConfiguration({ issuer: "http://identity.example.com/realms/ido" }).status, "unavailable");
  assert.equal(resolveMobileOidcConfiguration({ issuer: "https://user:password@identity.example.com/realms/ido" }).status, "unavailable");
  assert.deepEqual(resolveMobileOidcConfiguration({ issuer: "https://identity.example.com/realms/ido/" }), {
    status: "configured",
    issuer: "https://identity.example.com/realms/ido",
    discoveryUrl: "https://identity.example.com/realms/ido/.well-known/openid-configuration",
    clientId: "ido-mobile",
    redirectUri: "fcztcx://oauth/callback",
    audience: "ido-app-api",
    responseType: "code",
    pkceMethod: "S256",
    publicClient: true,
  });
});

test("decodes deployable runtime probes and approves each readiness scope", () => {
  const snapshots = {
    health: decodeRuntimeHealth(runtimeHealthFixture),
    readiness: decodeRuntimeDependency(runtimeReadinessFixture),
  };
  assert.deepEqual(assessRuntimeReadiness(snapshots, "public-read"), {
    status: "ready",
    scope: "public-read",
  });
  assert.deepEqual(assessRuntimeReadiness(snapshots, "protected-core"), {
    status: "ready",
    scope: "protected-core",
  });
  assert.deepEqual(assessRuntimeReadiness(snapshots, "ai"), {
    status: "ready",
    scope: "ai",
  });
});

test("reports exact runtime blockers instead of treating a health response as production-ready", () => {
  const assessment = assessRuntimeReadiness({
    health: decodeRuntimeHealth({
      ...runtimeHealthFixture,
      runtimeMode: "demo",
      configured: { postgres: true, identity: false, image: false },
      apiContractVersion: "outdated-contract",
      releaseSha: null,
    }),
    readiness: decodeRuntimeDependency({
      ...runtimeReadinessFixture,
      ok: false,
      status: "worker_release_mismatch",
      releaseSha: null,
      schemaCompatible: null,
      workerReleaseCompatible: false,
    }),
  }, "ai");
  assert.equal(assessment.status, "blocked");
  assert.deepEqual(assessment.blockers.map(({ code }) => code), [
    "RUNTIME_MODE_NOT_DEPLOYABLE",
    "API_CONTRACT_MISMATCH",
    "RUNTIME_NOT_READY",
    "RELEASE_SHA_MISSING",
    "SCHEMA_NOT_VERIFIED",
    "IDENTITY_NOT_CONFIGURED",
    "IMAGE_PROVIDER_NOT_CONFIGURED",
    "AI_WORKER_NOT_VERIFIED",
  ]);
});

test("loads both runtime probes anonymously through the single API client", async () => {
  const requests = [];
  const repository = createRuntimeReadinessRepository({
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return { data: path.endsWith("/ready") ? runtimeReadinessFixture : runtimeHealthFixture,
        status: 200, requestId: path.endsWith("/ready") ? "ready-request-001" : "health-request-001", traceId: "probe-trace-001" };
    },
  });
  const snapshots = await repository.getSnapshots();
  assert.equal(snapshots.health.runtimeMode, "staging");
  assert.equal(snapshots.readiness.status, "ready");
  assert.deepEqual(snapshots.evidence, {
    health: { requestId: "health-request-001", traceId: "probe-trace-001" },
    readiness: { requestId: "ready-request-001", traceId: "probe-trace-001" },
  });
  assert.deepEqual(requests, [
    { path: "/api/health", options: { auth: "none" } },
    { path: "/api/health/ready", options: { auth: "none" } },
  ]);
});

test("runtime compatibility requires the independently pinned API, all exact schema claims and matching full releases", () => {
  const current = { health: decodeRuntimeHealth(runtimeHealthFixture), readiness: decodeRuntimeDependency(runtimeReadinessFixture) };
  const cases = [
    { ...current, health: { ...current.health, apiContractVersion: "2026-08-13-b13" } },
    { ...current, health: { ...current.health, expectedSchemaVersion: null } },
    { ...current, readiness: { ...current.readiness, expectedSchemaVersion: "0011_legacy_data_continuity" } },
    { ...current, readiness: { ...current.readiness, databaseSchemaVersion: null } },
    { ...current, readiness: { ...current.readiness, schemaCompatible: null } },
    { ...current, health: { ...current.health, releaseSha: "not-a-release" }, readiness: { ...current.readiness, releaseSha: "not-a-release" } },
    { ...current, readiness: { ...current.readiness, releaseSha: "b".repeat(40) } },
  ];
  for (const snapshots of cases) {
    for (const scope of ["public-read", "protected-core", "ai"]) assert.equal(assessRuntimeReadiness(snapshots, scope).status, "blocked");
  }
  assert.throws(() => decodeRuntimeHealth({ ...runtimeHealthFixture, apiContractVersion: ` ${runtimeHealthFixture.apiContractVersion}` }), MobileApiError);
  assert.throws(() => decodeRuntimeDependency({ ...runtimeReadinessFixture, inFlightRequests: Number.MAX_SAFE_INTEGER + 1 }), MobileApiError);
});

test("runtime probe transport and decode failures retain safe source evidence without accepting partial readiness", async () => {
  for (const overrides of [{ status: 201 }, { requestId: null }, { requestId: "invalid id" }, { data: { ok: "true" } }]) {
    const repository = createRuntimeReadinessRepository({
      async requestWithMetadata(path) {
        return { status: 200, requestId: "runtime-probe-001", traceId: "runtime-trace-001",
          data: path.endsWith("/ready") ? runtimeReadinessFixture : runtimeHealthFixture, ...overrides };
      },
    });
    await assert.rejects(repository.getSnapshots(), (error) => {
      assert.ok(error instanceof MobileApiError);
      assert.equal(error.code, "INVALID_RUNTIME_READINESS_RESPONSE");
      assert.equal(error.traceId, "runtime-trace-001");
      assert.ok(["health", "readiness"].includes(error.details.probe));
      assert.equal(error.details.requestId, "requestId" in overrides ? null : "runtime-probe-001");
      return true;
    });
  }
});

test("fails before transport when the production API or secure session is unavailable", async () => {
  let transportCalls = 0;
  const fetchImplementation = async () => {
    transportCalls += 1;
    return new Response("{}");
  };
  const missingApiClient = createMobileApiClient({
    configuration: resolveMobileApiConfiguration({}),
    metadata: { platform: "ios", version: "0.1.0" },
    fetchImplementation,
  });
  await assert.rejects(missingApiClient.request("/api/account"), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "API_CONFIGURATION_MISSING");
    return true;
  });

  const configuredClient = createMobileApiClient({
    configuration: resolveMobileApiConfiguration({ apiBaseUrl: "https://api.example.com" }),
    metadata: { platform: "android", version: "0.1.0" },
    fetchImplementation,
  });
  await assert.rejects(configuredClient.request("/api/account"), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "AUTHENTICATION_UNAVAILABLE");
    return true;
  });
  assert.equal(transportCalls, 0);
});

test("injects auth centrally and keeps 401 recovery single-flight for replay-safe reads", async () => {
  let recoverCalls = 0;
  const observedHeaders = [];
  const sessionProvider = syntheticSessionProvider({
    async readAccessToken() {
      return "expired-access-token";
    },
    async recoverAccessToken() {
      recoverCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "fresh-access-token";
    },
  });
  const client = createMobileApiClient({
    configuration: resolveMobileApiConfiguration({ apiBaseUrl: "https://api.example.com" }),
    metadata: { platform: "ios", version: "0.1.0" },
    sessionProvider,
    createRequestId: () => "mobile-contract-request",
    fetchImplementation: async (_url, init) => {
      const headers = new Headers(init?.headers);
      observedHeaders.push(headers);
      if (headers.get("Authorization") === "Bearer expired-access-token") {
        return new Response(JSON.stringify({ code: "UNAUTHORIZED", message: "会话已过期", retryable: false }), {
          status: 401,
          headers: { "Content-Type": "application/json", "X-Trace-Id": "trace-expired" },
        });
      }
      return new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  const results = await Promise.all([
    client.request("/api/account"),
    client.request("/api/orders"),
  ]);
  assert.deepEqual(results, [{ status: "ok" }, { status: "ok" }]);
  assert.equal(recoverCalls, 1);
  assert.equal(observedHeaders.length, 4);
  for (const headers of observedHeaders) {
    assert.equal(headers.get("X-Client-Platform"), "ios");
    assert.equal(headers.get("X-Client-Version"), "0.1.0");
    assert.equal(headers.get("X-Request-Id"), "mobile-contract-request");
  }
});

test("preserves transient refresh failures while mapping definitive rejection to reauthentication", async () => {
  const createClient = (recoveryError) => createMobileApiClient({
    configuration: resolveMobileApiConfiguration({ apiBaseUrl: "https://api.example.com" }),
    metadata: { platform: "android", version: "0.1.0" },
    sessionProvider: syntheticSessionProvider({
      async readAccessToken() {
        return "expired-access-token";
      },
      async recoverAccessToken() {
        throw recoveryError;
      },
    }),
    fetchImplementation: async () => new Response(JSON.stringify({ code: "UNAUTHORIZED" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    }),
  });

  const transient = Object.assign(new Error("会话刷新暂时失败，本机凭据仍保留。"), {
    code: "REFRESH_FAILED",
    kind: "network",
    retryable: true,
    sessionInvalidated: false,
  });
  await assert.rejects(createClient(transient).request("/api/account"), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.kind, "network");
    assert.equal(error.code, "REFRESH_FAILED");
    assert.equal(error.retryable, true);
    return true;
  });

  const rejected = Object.assign(new Error("登录会话已失效。"), {
    code: "REFRESH_REJECTED",
    kind: "authentication",
    retryable: false,
    sessionInvalidated: true,
  });
  await assert.rejects(createClient(rejected).request("/api/account"), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.kind, "authentication");
    assert.equal(error.code, "REFRESH_REJECTED");
    assert.equal(error.retryable, false);
    return true;
  });
});

test("never replays an unsafe write without an idempotency key", async () => {
  let transportCalls = 0;
  let recoverCalls = 0;
  const client = createMobileApiClient({
    configuration: resolveMobileApiConfiguration({ apiBaseUrl: "https://api.example.com" }),
    metadata: { platform: "android", version: "0.1.0" },
    sessionProvider: syntheticSessionProvider({
      async readAccessToken() {
        return "expired-access-token";
      },
      async recoverAccessToken() {
        recoverCalls += 1;
        return "fresh-access-token";
      },
    }),
    fetchImplementation: async () => {
      transportCalls += 1;
      return new Response(JSON.stringify({
        code: "UNAUTHORIZED",
        message: "会话已过期",
        traceId: "trace-write-401",
        retryable: false,
      }), { status: 401, headers: { "Content-Type": "application/json" } });
    },
  });

  await assert.rejects(client.request("/api/orders", {
    method: "POST",
    body: { skuId: "sku-1" },
  }), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "UNAUTHORIZED");
    assert.equal(error.traceId, "trace-write-401");
    return true;
  });
  assert.equal(transportCalls, 1);
  assert.equal(recoverCalls, 0);
});

test("owns idempotency and protected headers inside the network client", async () => {
  let observedHeaders = new Headers();
  const client = createMobileApiClient({
    configuration: resolveMobileApiConfiguration({ apiBaseUrl: "https://api.example.com" }),
    metadata: { platform: "ios", version: "0.1.0" },
    fetchImplementation: async (_url, init) => {
      observedHeaders = new Headers(init?.headers);
      return new Response(JSON.stringify({ id: "order-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  await client.request("/api/orders", {
    method: "POST",
    auth: "none",
    body: { skuId: "sku-1" },
    idempotencyKey: "10000000-0000-4000-8000-000000000001",
  });
  assert.equal(observedHeaders.get("Idempotency-Key"), "10000000-0000-4000-8000-000000000001");
  assert.equal(observedHeaders.get("Content-Type"), "application/json");

  await assert.rejects(client.request("/api/orders", {
    auth: "none",
    headers: { Authorization: "Bearer bypass" },
  }), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "PROTECTED_HEADER_OVERRIDE");
    return true;
  });
});

test("decodes bounded public product pages through one anonymous repository", async () => {
  const requests = [];
  const repository = createPublicCatalogRepository(catalogClient(async (path, options) => {
      requests.push({ path, options });
      return { items: [publicProductListFixture], next_cursor:"opaque-product-cursor" };
  }));

  const read = await repository.listProductPage({ cursor:"opaque+/cursor=",limit:20 });
  const page=read.value;
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].name, "熔岩雪脊滑雪服");
  assert.deepEqual(page.items[0].deliveryDays, { minimum: 7, maximum: 14 });
  assert.equal(page.items[0].basePrice, 1280);
  assert.equal(page.nextCursor, "opaque-product-cursor");
  assert.equal(read.auth,"none");assert.equal(read.scope,"public-product-page");assert.equal(read.requestId,"server-catalog-1");
  assert.deepEqual(requests, [{ path: "/api/products?limit=20&cursor=opaque%2B%2Fcursor%3D", options: { auth: "none" } }]);
  for (const invalidItem of [
    { ...publicProductListFixture,product_variants:[] },
    { ...publicProductListFixture,variant_count:1,has_variants:false },
    { ...publicProductListFixture,variant_count:501,has_variants:true },
  ]) {
    const invalidRepository=createPublicCatalogRepository(catalogClient(async()=>({items:[invalidItem],next_cursor:null})));
    await assert.rejects(invalidRepository.listProductPage(),error=>isMobileApiError(error)&&error.code==="INVALID_PUBLIC_API_RESPONSE");
  }
});

test("resolves public asset paths against the configured public origin and rejects unsafe schemes", async () => {
  const repository = createPublicCatalogRepository(catalogClient(async () => ({
        items: [{
          ...publicProductListFixture,
          cover_url: "/product-assets/fashion-collection/ski-lava-ridge.webp",
          gallery: ["https://cdn.example.com/gallery/lava.webp"],
          variant_count: 1,
          has_variants: true,
        }],
  })), { publicAssetOrigin: "https://staging.fcztcx.com" });

  const { items:[product] } = (await repository.listProductPage()).value;
  assert.equal(product.coverUrl, "https://staging.fcztcx.com/product-assets/fashion-collection/ski-lava-ridge.webp");
  assert.equal(product.gallery[0], "https://cdn.example.com/gallery/lava.webp");
  assert.equal(product.variantCount, 1);
  assert.equal(product.hasVariants, true);
  assert.equal("variants" in product, false);

  const unsafeRepository = createPublicCatalogRepository(catalogClient(async () => (
    { items: [{ ...publicProductListFixture, cover_url: "data:image/png;base64,unsafe" }] }
  )), { publicAssetOrigin: "https://staging.fcztcx.com" });
  await assert.rejects(unsafeRepository.listProductPage(), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "INVALID_PUBLIC_ASSET_URL");
    return true;
  });
});

test("normalizes public search and keeps optional identity explicit", async () => {
  const requests = [];
  const repository = createPublicCatalogRepository(catalogClient(async (path, options) => {
      requests.push({ path, options });
      return {
        items: [{
          type: "product",
          id: publicProductFixture.id,
          title: publicProductFixture.name,
          subtitle: publicProductFixture.description,
          image_url: null,
          badge: "可定制",
          score: 8.5,
          target: { type: "product", resource_id: publicProductFixture.id },
          product: { category: "滑雪服", base_price: 1280, currency: "CNY", customizable: true },
        }],
        next_cursor: "next-search-cursor",
        suggestions: [publicProductFixture.name],
        meta: { query: "熔岩 雪服", type: "product", result_count: 1, latency_bucket: "lt_100ms", authenticated: false },
      };
  }));

  const read = await repository.search({ query: "  熔岩   雪服  ", type: "product", cursor:"opaque+/cursor=",limit: 12 });
  const page = read.value;
  assert.equal(page.items[0].product.basePrice, 1280);
  assert.equal(page.nextCursor, "next-search-cursor");
  assert.equal(read.auth, "optional");
  assert.equal(read.scope, "public-search");
  assert.equal(read.requestId, "server-catalog-1");
  assert.equal(requests[0].options.auth, "optional");
  assert.match(requests[0].path, /^\/api\/search\?/u);
  const searchParameters = new URL(`https://mobile.invalid${requests[0].path}`).searchParams;
  assert.equal(searchParameters.get("q"), "熔岩 雪服");
  assert.equal(searchParameters.get("cursor"), "opaque+/cursor=");

  const invalidPage = (overrides = {}) => ({
    items:[],next_cursor:null,suggestions:[],
    meta:{ query:"熔岩 雪服",type:"product",result_count:0,latency_bucket:"lt_100ms",authenticated:false },
    ...overrides,
  });
  const mismatched = createPublicCatalogRepository(catalogClient(async () => invalidPage({ meta:{ query:"其他",type:"product",result_count:0,latency_bucket:"lt_100ms",authenticated:false } })));
  await assert.rejects(mismatched.search({ query:"熔岩 雪服",type:"product" }), (error) => {
    assert.equal(error.code,"DISCOVERY_SEARCH_SCOPE_MISMATCH");
    return true;
  });
  const stalled = createPublicCatalogRepository(catalogClient(async () => invalidPage({ next_cursor:"same-cursor" })));
  await assert.rejects(stalled.search({ query:"熔岩 雪服",type:"product",cursor:"same-cursor" }), (error) => {
    assert.equal(error.code,"DISCOVERY_SEARCH_CURSOR_STALLED");
    return true;
  });
  const malformedCursor = createPublicCatalogRepository(catalogClient(async () => invalidPage({ next_cursor:"bad/cursor" })));
  await assert.rejects(malformedCursor.search({ query:"熔岩 雪服",type:"product" }), (error) => {
    assert.equal(error.code,"INVALID_PUBLIC_API_RESPONSE");
    assert.deepEqual(error.details,{ path:"search.next_cursor" });
    return true;
  });
});

test("binds public-search continuation to session metadata and bounded strict pages", async () => {
  const result = {
    type: "product",
    id: publicProductFixture.id,
    title: publicProductFixture.name,
    subtitle: publicProductFixture.description,
    image_url: null,
    badge: "可定制",
    score: 8.5,
    target: { type: "product", resource_id: publicProductFixture.id },
    product: { category: "滑雪服", base_price: 1280, currency: "CNY", customizable: true },
  };
  const repository = createPublicCatalogRepository(catalogClient(async () => {
      return {
        items: [result, result],
        next_cursor: null,
        suggestions: ["熔岩雪服"],
        meta: { query: "熔岩", type: "product", result_count: 2, latency_bucket: "lt_100ms", authenticated: false },
      };
  }));
  await assert.rejects(repository.search({ query: "熔岩", type: "product", limit: 2 }), (error) => (
    isMobileApiError(error)
    && error.code === "DISCOVERY_SEARCH_PAGE_INVALID"
    && error.details.duplicateKeys[0] === `product:${publicProductFixture.id}`
  ));

  const hook = await readFile(new URL("../src/features/content/usePublicSearch.ts", import.meta.url), "utf8");
  const pagination = await readFile(new URL("../src/features/content/publicSearchPagination.ts", import.meta.url), "utf8");
  const screen = await readFile(new URL("../src/features/content/PublicSearchScreen.tsx", import.meta.url), "utf8");
  assert.match(hook, /useMobileSession\(\)/);
  assert.match(hook, /session\.status,session\.sessionBinding/);
  assert.match(hook, /const MAX_LOADED = 100/);
  assert.match(hook, /const merged = mergePublicSearchPages\(state\.data,cursor,read\.value,presentationEvidence\(read\),MAX_LOADED\)/);
  assert.match(hook, /current\.state\.data\.nextCursor !== cursor/);
  assert.match(hook, /data:merged/);
  assert.match(pagination, /DISCOVERY_SEARCH_CONTINUATION_SCOPE_MISMATCH/);
  assert.match(pagination, /DISCOVERY_SEARCH_CONTINUATION_INVALID/);
  assert.doesNotMatch(pagination, /new Map/);
  assert.match(screen, /已显示 \$\{maxLoaded\} 条，重新搜索可查看最新结果/);
  assert.doesNotMatch(screen, /可选身份搜索 GET Request ID/);
});

test("decodes the public market experience without attaching identity", async () => {
  const requests = [];
  const version = {
    id: "30000000-0000-4000-8000-000000000001",
    version_no: 2,
    label: "IDO 市场",
    cache_version: "30000000-0000-4000-8000-000000000002",
    source: "database",
  };
  const item = {
    id: "30000000-0000-4000-8000-000000000003",
    item_key: "zdy-lab",
    item_type: "store",
    sort_order: 1,
    store_id: "30000000-0000-4000-8000-000000000004",
    title: "Z.D.Y LAB",
    subtitle: "机能服装 / 雪山叙事",
    asset_url: null,
    payload: { type: "品牌", qualification_current: true },
  };
  const repository = createPublicCatalogRepository(catalogClient(async (path, options) => {
      requests.push({ path, options });
      return {
        version,
        items: [item],
        next_cursor: path.includes("cursor=") ? null : "market-cursor-1",
        fallback: false,
      };
  }));

  const experienceRead = await repository.getMarketExperience({ limit: 20 });
  const experience = experienceRead.value;
  const continuationRead = await repository.getMarketExperience({
    cursor:experience.nextCursor,
    limit:20,
    expectedVersion:{ id:experience.version.id,cacheVersion:experience.version.cacheVersion },
  });
  const continuation = continuationRead.value;
  assert.equal(experience.version.source, "database");
  assert.equal(experience.items[0].title, "Z.D.Y LAB");
  assert.equal(continuation.nextCursor, null);
  assert.equal(experienceRead.auth, "none");
  assert.equal(experienceRead.scope, "public-market-experience");
  assert.equal(continuationRead.requestId, "server-catalog-2");
  assert.equal(requests[0].options.auth, "none");
  assert.equal(requests[1].options.auth, "none");
  assert.equal(new URL(`https://mobile.invalid${requests[0].path}`).searchParams.get("limit"), "20");
  assert.equal(new URL(`https://mobile.invalid${requests[1].path}`).searchParams.get("cursor"), "market-cursor-1");

  await assert.rejects(repository.getMarketExperience({ cursor:"market-cursor-1" }), (error) => {
    assert.equal(error.code,"MARKET_EXPERIENCE_VERSION_REQUIRED");
    return true;
  });
  const mismatched = createPublicCatalogRepository(catalogClient(async () => (
    { version:{ ...version,cache_version:"30000000-0000-4000-8000-000000000005" },items:[item],next_cursor:null,fallback:false }
  )));
  await assert.rejects(mismatched.getMarketExperience({
    cursor:"market-cursor-1",expectedVersion:{ id:version.id,cacheVersion:version.cache_version },
  }), (error) => {
    assert.equal(error.code,"MARKET_EXPERIENCE_VERSION_MISMATCH");
    return true;
  });
  const stalled = createPublicCatalogRepository(catalogClient(async () => (
    { version,items:[item],next_cursor:"market-cursor-1",fallback:false }
  )));
  await assert.rejects(stalled.getMarketExperience({
    cursor:"market-cursor-1",expectedVersion:{ id:version.id,cacheVersion:version.cache_version },
  }), (error) => {
    assert.equal(error.code,"MARKET_EXPERIENCE_CURSOR_STALLED");
    return true;
  });
  const malformed = createPublicCatalogRepository(catalogClient(async () => (
    { version,items:[item],next_cursor:"bad/cursor",fallback:false }
  )));
  await assert.rejects(malformed.getMarketExperience(), (error) => {
    assert.equal(error.code,"INVALID_PUBLIC_API_RESPONSE");
    assert.deepEqual(error.details,{ path:"market.next_cursor" });
    return true;
  });
});

test("bounds market product and experience continuation without silent overlap", async () => {
  const productRepository = createPublicCatalogRepository(catalogClient(async () => {
      return { items:[publicProductListFixture,publicProductListFixture],next_cursor:null };
  }));
  await assert.rejects(productRepository.listProductPage({ limit:2 }), (error) => (
    isMobileApiError(error)
    && error.code === "PUBLIC_PRODUCT_PAGE_INVALID"
    && error.details.duplicateIds[0] === publicProductFixture.id
  ));

  const version = {
    id:"30000000-0000-4000-8000-000000000011",
    version_no:1,
    label:"九月市场",
    cache_version:"30000000-0000-4000-8000-000000000012",
    source:"database",
  };
  const item = {
    id:"30000000-0000-4000-8000-000000000013",
    item_key:"featured-store",
    item_type:"store",
    sort_order:1,
    store_id:null,
    title:"精选店铺",
    subtitle:"真实市场栏目",
    asset_url:null,
    payload:{},
  };
  const experienceRepository = createPublicCatalogRepository(catalogClient(async () => {
      return { version,items:[item,item],next_cursor:null,fallback:false };
  }));
  await assert.rejects(experienceRepository.getMarketExperience({ limit:2 }), (error) => (
    isMobileApiError(error)
    && error.code === "MARKET_EXPERIENCE_PAGE_INVALID"
    && error.details.duplicateKeys[0] === item.item_key
  ));

  const hook = await readFile(new URL("../src/features/market/useMarketCatalog.ts", import.meta.url), "utf8");
  const experiencePagination = await readFile(new URL("../src/features/market/marketExperiencePagination.ts", import.meta.url), "utf8");
  const productPagination = await readFile(new URL("../src/features/market/marketProductPagination.ts", import.meta.url), "utf8");
  const screen = await readFile(new URL("../src/features/market/ConnectedMarketScreen.tsx", import.meta.url), "utf8");
  assert.match(hook, /const MAX_LOADED = 100/);
  assert.match(sourceFunction(hook, "loadMoreMarketCatalogue"), /mergeMarketProductPage\(current\.products, cursor, page\.value, MAX_LOADED\)/);
  // The recommendation cache no longer waits on unused editorial data. Both
  // continuation contracts still reject overlap/version drift rather than dedupe.
  const current = [{ id: "product-1" }];
  assert.throws(() => mergeMarketProductPage(current, "next", { items: current, nextCursor: null }, 2), { code: "MARKET_PRODUCT_CONTINUATION_INVALID" });
  assert.throws(() => mergeMarketProductPage(current, "next", { items: [{ id: "product-2" }], nextCursor: "next" }, 2), { code: "MARKET_PRODUCT_CONTINUATION_INVALID" });
  assert.deepEqual(mergeMarketProductPage(current, "next", { items: [{ id: "product-2" }], nextCursor: "more" }, 2), {
    products: [{ id: "product-1" }, { id: "product-2" }], nextCursor: null, capped: true,
  });
  const currentExperience = { version: { id: version.id, cacheVersion: version.cache_version }, items: [{ id: item.id, key: item.item_key }], nextCursor: "next", capped: false };
  const nextExperience = { ...currentExperience, items: [{ id: "another-item", key: "another-key" }], nextCursor: "more" };
  assert.throws(() => mergeMarketExperiencePages(currentExperience, "next", { ...nextExperience, items: currentExperience.items }, 2), { code: "MARKET_EXPERIENCE_CONTINUATION_INVALID" });
  assert.throws(() => mergeMarketExperiencePages(currentExperience, "next", { ...nextExperience, nextCursor: "next" }, 2), { code: "MARKET_EXPERIENCE_CONTINUATION_INVALID" });
  assert.throws(() => mergeMarketExperiencePages(currentExperience, "next", { ...nextExperience, version: { ...nextExperience.version, cacheVersion: "changed" } }, 2), { code: "MARKET_EXPERIENCE_VERSION_MISMATCH" });
  const cappedExperience = mergeMarketExperiencePages(currentExperience, "next", nextExperience, 2);
  assert.equal(cappedExperience.items.length, 2); assert.equal(cappedExperience.capped, true); assert.equal(cappedExperience.nextCursor, null);
  assert.match(experiencePagination, /MARKET_EXPERIENCE_CONTINUATION_INVALID/);
  assert.match(productPagination, /MARKET_PRODUCT_CONTINUATION_INVALID/);
  assert.doesNotMatch(`${hook}\n${experiencePagination}`, /page\.items\.filter\(|new Map/);
  assert.doesNotMatch(hook, /getMarketExperience|mergeMarketExperiencePages/);
  assert.match(screen, /当前最多保留前 \$\{maxLoaded\} 件商品/);
  assert.doesNotMatch(screen, /匿名商品目录 GET Request ID/);
  assert.doesNotMatch(screen, /匿名市场栏目 GET Request ID/);
});

test("decodes the public recommended feed through the typed optional-auth repository", async () => {
  const requests = [];
  const repository = createPublicContentRepository({
    async request() { throw new Error("public content presentation reads must retain metadata"); },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return { data:{ items: [publicContentFixture], next_cursor: "next-page" },status:200,clientRequestId:"client-feed",requestId:"server-feed",traceId:"trace-feed",idempotencyKey:null,idempotencyReplayed:null };
    },
  }, { publicAssetOrigin: "https://staging.fcztcx.com" });

  const read = await repository.listRecommended({ limit: 12 });
  const page = read.value;
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].kind, "video");
  assert.equal(page.items[0].coverUrl, "https://staging.fcztcx.com/content-assets/snowline.webp");
  assert.equal(page.items[0].author.avatarUrl, "https://staging.fcztcx.com/avatars/zdy.webp");
  assert.deepEqual(page.items[0].metrics, { likes: 1600, saves: null, comments: 168, shares: 32 });
  assert.equal(page.nextCursor, "next-page");
  assert.equal(read.scope,"public-content-feed-recommend");
  assert.equal(read.auth,"optional");
  assert.equal(read.requestId,"server-feed");
  assert.equal(requests[0].options.auth, "optional");
  const requestUrl = new URL(`https://mobile.invalid${requests[0].path}`);
  assert.equal(requestUrl.pathname, "/api/content/feed");
  assert.equal(requestUrl.searchParams.get("feed"), "recommend");
  assert.equal(requestUrl.searchParams.get("limit"), "12");
});

test("reads and writes owned publications through verified idempotent contracts", async () => {
  const requests = [];
  const key = "51000000-0000-4000-8000-000000000003";
  const repository = createOwnedContentRepository({
    async request() { throw new Error("owned-content reads must retain metadata"); },
    async requestWithMetadata(path, options) {
      requests.push({ transport: "metadata", path, options });
      const publication = path.startsWith("/api/content/publications/mine?")
        ? {items:[ownedContentFixture],next_cursor:"next-page"}
        : options.method === "PATCH"
        ? { ...ownedContentFixture, creation_status: "published", publication_status: "published", visibility: "public", publication_version: 1, published_at: "2026-08-28T01:02:00.000Z", updated_at: "2026-08-28T01:02:00.000Z" }
        : options.method === "DELETE"
          ? { ...ownedContentFixture, publication_status: "deleted", publication_version: 2, updated_at: "2026-08-28T01:03:00.000Z" }
          : ownedContentFixture;
      const mutation=Boolean(options.method);
      return { data: publication, status: options.method === "POST" ? 201 : 200, clientRequestId: "mobile-owned", requestId: "request-owned", traceId: "trace-owned", idempotencyKey: mutation?options.idempotencyKey:null, idempotencyReplayed: mutation?false:null };
    },
  });

  const page = await repository.listPublicationPage({ cursor: "current-page", limit: 12 });
  const authority = await repository.getPublication(ownedContentFixture.id);
  const draft = await repository.createDraft({ title: "真实个人作品", body: "服务端保存的作品说明" }, key);
  const published = await repository.publish({ creationId: ownedContentFixture.id, expectedVersion: 0, kind: "product", title: "真实个人作品", body: "服务端保存的作品说明" }, key);
  const withdrawn = await repository.withdraw({ creationId: ownedContentFixture.id, expectedVersion: 1, reason: "用户主动撤回" }, key);

  assert.equal(page.value.items[0].publicationStatus, "draft");
  assert.equal(page.value.nextCursor, "next-page");
  assert.equal(page.requestId,"request-owned");
  assert.equal(authority.value.id, ownedContentFixture.id);
  assert.equal(draft.requestId, "request-owned");
  assert.equal(published.publication.publicationStatus, "published");
  assert.equal(withdrawn.publication.publicationStatus, "deleted");
  for (const request of requests.filter((item) => item.transport === "metadata"&&item.options.method)) {
    assert.equal(request.options.auth, "required");
    assert.equal(request.options.idempotencyKey, key);
    assert.equal(request.options.body.idempotency_key, key);
  }
  assert.equal(requests.find((item) => item.path === "/api/creations" && item.transport === "metadata").options.method, "POST");
  assert.equal(requests.find((item) => item.options?.method === "PATCH").options.body.expected_version, 0);
  assert.equal(requests.find((item) => item.options?.method === "DELETE").options.body.expected_version, 1);
  const pageRequest = new URL(`https://mobile.invalid${requests.find((item) => item.path.startsWith("/api/content/publications/mine?")).path}`);
  assert.equal(pageRequest.searchParams.get("cursor"), "current-page");
  assert.equal(pageRequest.searchParams.get("limit"), "12");
});

test("rejects invalid owned publication page boundaries before transport", async () => {
  let calls = 0;
  const repository = createOwnedContentRepository({ async request() { calls += 1; return { items: [], next_cursor: null }; } });
  await assert.rejects(repository.listPublicationPage({ limit: 0 }), (error) => isMobileApiError(error) && error.code === "OWNED_CONTENT_PAGE_LIMIT_INVALID");
  await assert.rejects(repository.listPublicationPage({ cursor: "not a cursor!" }), (error) => isMobileApiError(error) && error.code === "OWNED_CONTENT_CURSOR_INVALID");
  assert.equal(calls, 0);
});

test("rejects owned publication success without a verifiable idempotency receipt", async () => {
  const repository = createOwnedContentRepository({
    async request() { return { items: [] }; },
    async requestWithMetadata() { return { data: ownedContentFixture, status: 201, clientRequestId: "mobile-owned", requestId: null, traceId: null, idempotencyKey: null, idempotencyReplayed: null }; },
  });
  await assert.rejects(repository.createDraft({ title: "真实个人作品", body: "服务端保存的作品说明" }, "51000000-0000-4000-8000-000000000004"), (error) => isMobileApiError(error) && error.code === "OWNED_CONTENT_IDEMPOTENCY_RECEIPT_INVALID");
});

test("requires server metadata and exact targets for owned publication authority reads",async()=>{
  const response=(data,status=200,requestId="server-owned-read")=>({data,status,clientRequestId:"client-owned-read",requestId,traceId:"trace-owned-read",idempotencyKey:null,idempotencyReplayed:null});
  const repository=(result)=>createOwnedContentRepository({async request(){throw new Error("metadata-free reads are forbidden");},async requestWithMetadata(){return result;}});
  await assert.rejects(repository(response({items:[],next_cursor:null},200,null)).listPublicationPage(),error=>error.code==="OWNED_CONTENT_AUTHORITY_METADATA_INVALID"&&error.traceId==="trace-owned-read");
  await assert.rejects(repository(response({...ownedContentFixture,id:"51000000-0000-4000-8000-000000000099"})).getPublication(ownedContentFixture.id),error=>error.code==="OWNED_CONTENT_AUTHORITY_TARGET_MISMATCH"&&error.details.expectedId===ownedContentFixture.id);
  await assert.rejects(repository(response({items:[ownedContentFixture,{...ownedContentFixture,id:"51000000-0000-4000-8000-000000000098"}],next_cursor:null})).listPublicationPage({limit:1}),error=>error.code==="OWNED_CONTENT_PAGE_LIMIT_EXCEEDED");
});

test("requires a server Request ID for owned-content and notification mutation receipts", async () => {
  const key = "51000000-0000-4000-8000-000000000005";
  const notificationId = "52000000-0000-4000-8000-000000000002";
  const traceId = "trace-missing-server-request-id";
  const client = {
    async request() { throw new Error("not used"); },
    async requestWithMetadata(path, options) {
      return {
        data: path === "/api/creations" ? ownedContentFixture : { ok: true, updated_count: 1, notification_ids: [notificationId] },
        status: path === "/api/creations" ? 201 : 200,
        clientRequestId: "client-only-request-id",
        requestId: null,
        traceId,
        idempotencyKey: options.idempotencyKey,
        idempotencyReplayed: false,
      };
    },
  };
  await assert.rejects(
    createOwnedContentRepository(client).createDraft({ title: "真实个人作品", body: "服务端保存的作品说明" }, key),
    (error) => isMobileApiError(error)
      && error.code === "OWNED_CONTENT_IDEMPOTENCY_RECEIPT_INVALID"
      && error.traceId === traceId
      && error.details.requestId === null,
  );
  await assert.rejects(
    createMobileNotificationRepository(client).markRead([notificationId], key),
    (error) => isMobileApiError(error)
      && error.code === "NOTIFICATION_IDEMPOTENCY_RECEIPT_INVALID"
      && error.traceId === traceId
      && error.details.requestId === null,
  );
});

test("binds owned, community, and notification mutation receipts to route statuses", async () => {
  const key = "52000000-0000-5000-8000-000000000001";
  const notificationId = "52000000-0000-4000-8000-000000000002";
  const scenarios = [
    {
      label: "draft create",
      expectedCode: "OWNED_CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 200,
      create: (client) => createOwnedContentRepository(client),
      invoke: (repository) => repository.createDraft({ title: "真实个人作品", body: "服务端保存的作品说明" }, key),
    },
    {
      label: "publication publish",
      expectedCode: "OWNED_CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 201,
      create: (client) => createOwnedContentRepository(client),
      invoke: (repository) => repository.publish({ creationId: ownedContentFixture.id, expectedVersion: 0, kind: "product", title: "真实个人作品", body: "服务端保存的作品说明" }, key),
    },
    {
      label: "publication withdraw",
      expectedCode: "OWNED_CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 201,
      create: (client) => createOwnedContentRepository(client),
      invoke: (repository) => repository.withdraw({ creationId: ownedContentFixture.id, expectedVersion: 1, reason: "用户主动撤回" }, key),
    },
    {
      label: "creator follow",
      expectedCode: "CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 201,
      create: (client) => createPublicContentRepository(client),
      invoke: (repository) => repository.setFollow(publicContentFixture.author.id, true, key),
    },
    {
      label: "content reaction",
      expectedCode: "CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 201,
      create: (client) => createPublicContentRepository(client),
      invoke: (repository) => repository.setReaction(publicContentFixture.id, "like", true, key),
    },
    {
      label: "comment create",
      expectedCode: "CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 200,
      create: (client) => createPublicContentRepository(client),
      invoke: (repository) => repository.createComment(publicContentFixture.id, "真实评论", null, key),
    },
    {
      label: "comment delete",
      expectedCode: "CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 201,
      create: (client) => createPublicContentRepository(client),
      invoke: (repository) => repository.deleteComment(notificationId, key),
    },
    {
      label: "notification read",
      expectedCode: "NOTIFICATION_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 201,
      create: (client) => createMobileNotificationRepository(client),
      invoke: (repository) => repository.markRead([notificationId], key),
    },
    {
      label: "notification preferences",
      expectedCode: "NOTIFICATION_IDEMPOTENCY_RECEIPT_INVALID",
      invalidStatus: 201,
      create: (client) => createMobileNotificationRepository(client),
      invoke: (repository) => repository.updatePreferences({ followEnabled: true, interactionEnabled: true, includeMessagePreview: false }, 1, key),
    },
  ];

  for (const scenario of scenarios) {
    let writes = 0;
    const repository = scenario.create({
      async request() { throw new Error("status-invalid mutation must not perform an authority read"); },
      async requestWithMetadata() {
        writes += 1;
        return {
          data: {},
          status: scenario.invalidStatus,
          clientRequestId: "client-content-status",
          requestId: "server-content-status",
          traceId: `trace-${scenario.label}`,
          idempotencyKey: key,
          idempotencyReplayed: false,
        };
      },
    });
    await assert.rejects(scenario.invoke(repository), (error) => (
      isMobileApiError(error)
      && error.code === scenario.expectedCode
      && error.status === scenario.invalidStatus
      && error.traceId === `trace-${scenario.label}`
    ));
    assert.equal(writes, 1, scenario.label);
  }

  const draftReplay = createOwnedContentRepository({
    async request() { throw new Error("not used"); },
    async requestWithMetadata() {
      return { data: ownedContentFixture, status: 201, clientRequestId: "client-draft-replay", requestId: "server-draft-replay", traceId: null, idempotencyKey: key, idempotencyReplayed: true };
    },
  });
  assert.equal((await draftReplay.createDraft({ title: "真实个人作品", body: "服务端保存的作品说明" }, key)).replayed, true);

  const commentReplay = createPublicContentRepository({
    async request() { throw new Error("not used"); },
    async requestWithMetadata() {
      return {
        data: { id: notificationId, creation_id: publicContentFixture.id, parent_id: null, author: { id: publicContentFixture.author.id, name: "IDO 用户", avatar_url: null }, body: "真实评论", moderation_status: "active", presentation_state: "active", viewer_can_delete: true, created_at: "2026-08-27T00:00:00.000Z" },
        status: 201,
        clientRequestId: "client-comment-replay",
        requestId: "server-comment-replay",
        traceId: null,
        idempotencyKey: key,
        idempotencyReplayed: true,
      };
    },
  });
  const replayedComment=await commentReplay.createComment(publicContentFixture.id, "真实评论", null, key);
  assert.equal(replayedComment.value.id, notificationId);
  assert.equal(replayedComment.replayed,true);
  assert.equal(replayedComment.requestId,"server-comment-replay");
});

test("requires a server Request ID for every public-content mutation receipt",async()=>{
  const key="52000000-0000-5000-8000-000000000099",traceId="trace-public-content-no-request-id";
  const repository=createPublicContentRepository({async request(){throw new Error("not used");},async requestWithMetadata(){return{data:{kind:"like",active:true},status:200,clientRequestId:"client-only",requestId:null,traceId,idempotencyKey:key,idempotencyReplayed:false};}});
  await assert.rejects(repository.setReaction(publicContentFixture.id,"like",true,key),error=>isMobileApiError(error)&&error.code==="CONTENT_IDEMPOTENCY_RECEIPT_INVALID"&&error.traceId===traceId&&error.details.requestId===null);
});

test("separates anonymous public-content presentation from authenticated authority reads", async () => {
  const requests = [];
  const comment = {
    id: "52000000-0000-4000-8000-000000000100",
    creation_id: publicContentFixture.id,
    parent_id: null,
    author: { id: publicContentFixture.author.id, name: "IDO 用户", avatar_url: null },
    body: "权威评论",
    moderation_status: "active",
    presentation_state: "active",
    viewer_can_delete: true,
    created_at: "2026-09-04T02:00:00.000Z",
  };
  const repository = createPublicContentRepository({
    async request() { throw new Error("public content reads must retain metadata"); },
    async requestWithMetadata(path, options) {
      const transport=options.auth === "required" ? "authority" : "presentation";
      requests.push({ transport, path, options });
      return {
        data: path.includes("/comments") ? { items: [comment], next_cursor: null } : publicContentFixture,
        status: 200,
        clientRequestId: "client-authority",
        requestId: transport === "presentation" ? "server-presentation" : path.includes("/comments") ? "server-comments" : "server-detail",
        traceId: "trace-authority",
        idempotencyKey: null,
        idempotencyReplayed: null,
      };
    },
  }, { publicAssetOrigin: "https://staging.fcztcx.com" });

  const presentation=await repository.getContent(publicContentFixture.id);
  const detail = await repository.getContentAuthority(publicContentFixture.id);
  const comments = await repository.listCommentsAuthority(publicContentFixture.id, { limit: 30 });

  assert.equal(requests[0].transport, "presentation");
  assert.equal(requests[0].options.auth, "optional");
  assert.equal(presentation.scope,"public-content-detail");
  assert.equal(presentation.requestId,"server-presentation");
  for (const request of requests.slice(1)) {
    assert.equal(request.transport, "authority");
    assert.equal(request.options.auth, "required");
    assert.equal(request.options.idempotencyKey, undefined);
  }
  assert.equal(detail.scope, "content-detail");
  assert.equal(detail.requestId, "server-detail");
  assert.equal(comments.scope, "content-comments");
  assert.equal(comments.requestId, "server-comments");

  const actions = await readFile(new URL("../src/features/content/usePublicContentActions.ts", import.meta.url), "utf8");
  const commentController = await readFile(new URL("../src/features/content/usePublicContentComments.ts", import.meta.url), "utf8");
  const mutationController = await readFile(new URL("../src/features/content/useContentMutationController.ts", import.meta.url), "utf8");
  const feedback = await readFile(new URL("../src/features/content/ContentMutationFeedbackView.tsx", import.meta.url), "utf8");
  assert.match(actions, /const contentId = content\.id, authorId = content\.author\.id;/);
  assert.match(actions, /readAuthority: \(repository\) => repository\.getContentAuthority\(contentId\)/);
  assert.match(commentController, /readAuthority = useCallback\(async \(repository: PublicContentRepository\)/);
  assert.match(commentController, /repository\.listCommentsAuthority\(contentId, \{ cursor, limit: PAGE_SIZE \}\)/);
  assert.match(commentController, /repository\.getContentAuthority\(contentId\)/);
  assert.match(commentController, /authorityEvidence/);
  assert.match(mutationController, /expectedSessionBinding: binding \?\? "", assertSessionBinding: \(\) => \{/);
  assert.match(mutationController, /lease\.gate\.client\.requestWithMetadata\(path, optionsFor\(options\)\)/);
  assert.match(mutationController, /const value = await readAuthority\(repository\);\s*return \{ evidence: authorityEvidence\(value\), verify: \(\) => verifyAuthority\(value\), accept: \(\) => acceptAuthority\(value\) \};/);
  assert.match(mutationController, /const authority = await command\.readAuthority\(repository\);\s*if \(!currentFlight\(\)\) return "failure";\s*authorityReads = authority\.evidence;/);
  assert.match(feedback, /feedback\.authorityRefreshFailure/);
  assert.match(feedback, /onPress=\{onRetry\}/);
  assert.match(feedback, /onPress=\{onAuthenticate\}/);
});

test("bounds public-content feed continuation and fences stale pages after authority changes", async () => {
  const repository = createPublicContentRepository({
    async requestWithMetadata() {
      return {data:{ items: [publicContentFixture, publicContentFixture], next_cursor: null },status:200,clientRequestId:"client-feed",requestId:"server-feed",traceId:null,idempotencyKey:null,idempotencyReplayed:null};
    },
    async request(){throw new Error("metadata-free reads are forbidden");},
  });
  await assert.rejects(repository.listRecommended({ limit: 2 }), (error) => (
    isMobileApiError(error)
    && error.code === "PUBLIC_CONTENT_FEED_PAGE_INVALID"
    && error.details.duplicateIds[0] === publicContentFixture.id
  ));

  const hook = await readFile(new URL("../src/features/content/usePublicContentFeed.ts", import.meta.url), "utf8");
  const continuity = await readFile(new URL("../src/shared/content/publicContentFeedContinuity.ts", import.meta.url), "utf8");
  const screen = await readFile(new URL("../src/features/discover/PublicDiscoverScreen.tsx", import.meta.url), "utf8");
  assert.match(hook, /const MAX_LOADED = 100/);
  assert.match(hook, /assertPublicContentFeedRevision\(requestedAuthorityRevision, lifetime\.getAuthorityRevision\(\)\)/);
  assert.match(hook, /mergePublicContentFeedPage\(state\.data\.items, cursor, read\.value, MAX_LOADED\)/);
  assert.match(hook, /const nextAuthorityRevision = lifetime\.advanceAuthorityRevision\(\)/);
  assert.match(hook, /advanceAuthorityRevision: \(\) => \+\+authorityRevision/);
  assert.match(continuity, /PUBLIC_CONTENT_FEED_CONTINUITY_INVALID/);
  assert.match(continuity, /PUBLIC_CONTENT_FEED_PAGE_SUPERSEDED/);
  assert.doesNotMatch(hook, /page\.items\.filter\(\(item\) => !known\.has\(item\.id\)\)/);
  assert.match(screen, /当前最多保留前 \$\{feed\.maxLoaded\} 条真实作品/);
  assert.match(screen, /errorMeta\(feed\.loadMoreError\)/);
});

test("routes following, reactions, and comments through typed authenticated idempotent content operations", async () => {
  const requests = [];
  const commentFixture = {
    id: "50000000-0000-4000-8000-000000000003",
    creation_id: publicContentFixture.id,
    parent_id: null,
    author: { id: "50000000-0000-4000-8000-000000000004", name: "IDO 用户", avatar_url: "/avatars/commenter.webp" },
    body: "真实评论",
    moderation_status: "active",
    presentation_state: "active",
    viewer_can_delete: true,
    created_at: "2026-08-27T00:00:00.000Z",
  };
  const idempotencyKey = "50000000-0000-5000-8000-000000000005";
  const repository = createPublicContentRepository({
    async request() { throw new Error("public content reads must retain metadata"); },
    async requestWithMetadata(path, options) {
      const mutation=options.method !== undefined;
      requests.push({ transport: mutation ? "mutation" : "presentation", path, options });
      const data = !mutation && path.startsWith("/api/content/feed")
        ? { items: [publicContentFixture], next_cursor: null }
        : !mutation && path.includes("/comments")
          ? { items: [commentFixture], next_cursor: null }
          : path.endsWith("/follow")
        ? { active: true }
        : path.endsWith("/reactions/like")
          ? { kind: "like", active: true }
          : options.method === "POST"
            ? commentFixture
            : { id: commentFixture.id, creation_id: publicContentFixture.id, status: "deleted" };
      return { data, status: options.method === "POST" ? 201 : 200, clientRequestId: "mobile-test", requestId: "request-test", traceId: null, idempotencyKey: mutation ? options.idempotencyKey : null, idempotencyReplayed: mutation ? false : null };
    },
  }, { publicAssetOrigin: "https://staging.fcztcx.com" });

  const following = await repository.listFollowing({ limit: 8 });
  const comments = await repository.listComments(publicContentFixture.id, { limit: 10 });
  assert.equal(following.value.items.length, 1);
  assert.equal(comments.value.items[0].viewerCanDelete, true);
  assert.equal(comments.value.items[0].author.avatarUrl, "https://staging.fcztcx.com/avatars/commenter.webp");
  assert.equal((await repository.setFollow(publicContentFixture.author.id, true, idempotencyKey)).value, true);
  assert.equal((await repository.setReaction(publicContentFixture.id, "like", true, idempotencyKey)).value, true);
  const createdComment = await repository.createComment(publicContentFixture.id, "  真实   评论  ", null, idempotencyKey);
  assert.equal(createdComment.value.body, "真实评论");
  assert.equal(createdComment.value.author.avatarUrl, "https://staging.fcztcx.com/avatars/commenter.webp");
  assert.equal((await repository.deleteComment(commentFixture.id, idempotencyKey)).requestId,"request-test");

  const followingUrl = new URL(`https://mobile.invalid${requests[0].path}`);
  assert.equal(followingUrl.searchParams.get("feed"), "following");
  assert.equal(requests[1].options.auth, "optional");
  for (const request of requests.filter((item) => item.transport === "mutation")) {
    assert.equal(request.options.auth, "required");
    assert.equal(request.options.idempotencyKey, idempotencyKey);
    assert.equal(request.options.body.idempotency_key, idempotencyKey);
  }
  assert.equal(requests.find((item) => item.path.endsWith("/follow")).options.method, "PUT");
  assert.equal(requests.find((item) => item.path.endsWith("/reactions/like")).options.method, "PUT");
  assert.equal(requests.find((item) => item.path.includes("/comments") && item.transport === "mutation" && item.options.method === "POST").options.body.body, "真实 评论");
});

test("loads one public content detail and rejects unsafe media URLs", async () => {
  const requests = [];
  const repository = createPublicContentRepository({
    async request() { throw new Error("public content reads must retain metadata"); },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return {data:publicContentFixture,status:200,clientRequestId:"client-detail",requestId:"server-detail",traceId:"trace-detail",idempotencyKey:null,idempotencyReplayed:null};
    },
  }, { publicAssetOrigin: "https://staging.fcztcx.com" });

  const read = await repository.getContent(publicContentFixture.id.toUpperCase());
  const content=read.value;
  assert.equal(content.id, publicContentFixture.id);
  assert.equal(content.videoUrl, "https://cdn.example.com/content/snowline.mp4");
  assert.deepEqual(requests, [{
    path: `/api/content/creations/${publicContentFixture.id}`,
    options: { auth: "optional" },
  }]);
  assert.equal(read.requestId,"server-detail");

  const unsafeRepository = createPublicContentRepository({
    async request(){throw new Error("metadata-free reads are forbidden");},
    async requestWithMetadata() {
      return {data:{ ...publicContentFixture, cover_url: "data:image/png;base64,unsafe" },status:200,clientRequestId:"client-unsafe",requestId:"server-unsafe",traceId:null,idempotencyKey:null,idempotencyReplayed:null};
    },
  });
  await assert.rejects(unsafeRepository.getContent(publicContentFixture.id), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "INVALID_PUBLIC_ASSET_URL");
    return true;
  });
});

test("connects the staging market only after the public-read gate and never treats errors as demo success", async () => {
  const hook = await readFile(new URL("../src/features/market/useMarketCatalog.ts", import.meta.url), "utf8");
  const market = await readFile(new URL("../src/features/market/MarketScreen.tsx", import.meta.url), "utf8");
  const connected = await readFile(new URL("../src/features/market/ConnectedMarketScreen.tsx", import.meta.url), "utf8");
  const eas = JSON.parse(await readFile(new URL("../eas.json", import.meta.url), "utf8"));

  const cache = await readFile(new URL("../src/shared/catalog/MarketBrowseCacheProvider.tsx", import.meta.url), "utf8");
  const marketList = await readFile(new URL("../src/features/market/MarketList.tsx", import.meta.url), "utf8");
  const reader = sourceFunction(hook, "readMarketCatalogue");
  assert.match(reader, /assessRuntimeReadiness\(await createRuntimeReadinessRepository\(client\)\.getSnapshots\(\), "public-read"\)/);
  assert.ok(reader.indexOf('assessment.status === "blocked"') < reader.indexOf("repository.listProductPage"));
  assert.match(reader, /throw new MobileApiError\(\{ kind: "configuration", code: "PUBLIC_READ_NOT_READY"/);
  assert.match(reader, /repository\.listProductPage\(\{ limit: PAGE_SIZE \}\)/);
  const consumer = sourceFunction(hook, "useMarketCatalog");
  assert.match(consumer, /const configured = mobileApiConfiguration\.status === "configured"/);
  assert.match(consumer, /useMarketBrowseRead<ConnectedMarketData>\(\{ cacheKey: "recommended", visible: configured && visible,\s*ttlMs: 60_000, load: readMarketCatalogue \}\)/);
  assert.match(consumer, /!configured \? \{ status: "preview" \} : query\.read\.status === "ready"/);
  assert.match(cache, /snapshot\.error \? \{ status: "error" as const, error: snapshot\.error \}/);
  assert.match(cache, /refreshError: snapshot\.refreshError/);
  assert.match(consumer, /refreshError: query\.refreshError/);
  assert.match(hook, /nextProductCursor/); assert.match(hook, /mergeMarketProductPage/);
  assert.doesNotMatch(hook, /getMarketExperience|filter\(\(product\) => !known\.has\(product\.id\)\)/);
  assert.doesNotMatch(hook, /catch[\s\S]*status: "preview"/);
  assert.match(market, /connectedMarket\.state\.status !== "preview"/);
  assert.match(market, /<ConnectedMarketScreen/);
  assert.match(connected, /class MarketFeatureBoundary extends Component/);
  assert.match(connected, /<ActivityIndicator color=\{colors\.inverse\}/);
  assert.match(connected, /accessibilityState=\{\{ busy:loading \|\| refreshing,disabled:loading \|\| refreshing \}\}/);
  assert.match(connected, /<MarketList<ConnectedMarketRow>/);
  assert.match(marketList, /<FlatList<Item>/);
  assert.doesNotMatch(connected, /experienceItems\.map/);
  assert.match(connected, /<MarketRefreshNotice visible=\{Boolean\(refreshError && data\)\} busy=\{refreshing\} onRetry=\{onRetry\}/);
  assert.match(connected, /更多商品读取失败/);
  assert.match(connected, /accessibilityLiveRegion="assertive" accessibilityRole="alert"/);
  assert.match(connected, /selectMarketPresentation\(data, query, category, filter\)/);
  assert.doesNotMatch(connected, /setStoresVisible|accessibilityLabel=\{messages.stores\}/);
  assert.match(connected, /onOpenCart/);
  assert.doesNotMatch(connected, /真实数据 · 只读|查看真实详情 · 购买待账号接入/);
  assert.equal(eas.build["internal-release"].env.EXPO_PUBLIC_API_BASE_URL, "https://staging.fcztcx.com/mobile-candidate/app-api");
});

test("opens real public products with explicit authoritative cart-add boundaries", async () => {
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");
  const routes = await readFile(new URL("../src/shared/navigation/routes.ts", import.meta.url), "utf8");
  const market = await readFile(new URL("../src/features/market/MarketScreen.tsx", import.meta.url), "utf8");
  const connected = await readFile(new URL("../src/features/market/ConnectedMarketScreen.tsx", import.meta.url), "utf8");
  const hook = await readFile(new URL("../src/features/market/usePublicProductDetail.ts", import.meta.url), "utf8");
  const screen = await readFile(new URL("../src/features/market/PublicProductDetailScreen.tsx", import.meta.url), "utf8");
  const cartHook = await readFile(new URL("../src/features/market/usePublicProductCart.ts", import.meta.url), "utf8");
  const cartPanel = await readFile(new URL("../src/features/market/PublicProductCartPanel.tsx", import.meta.url), "utf8");

  assert.match(routes, /"public-product-detail"/);
  assert.match(app, /pushRouteEntry\(\{ route: "public-product-detail", publicProductId: id \}\)/);
  assert.match(app, /const selectedPublicProductId = activeRouteEntry\?\.route === "public-product-detail" \? activeRouteEntry\.publicProductId : null/);
  assert.doesNotMatch(app, /setSelectedPublicProductId/);
  assertJsxBindings(app, "PublicProductDetailScreen", {
    productId: "selectedPublicProductId",
    onOpenProduct: "openProduct",
    onBack: "popRoute",
    onOpenAccount: "openAccount",
    onBuyNow: 'purchase => pushRouteEntry({ route: "checkout", purchase })',
  });
  assert.match(market, /onOpenProduct=\{onOpenProduct\}/);
  assert.match(connected, /row\.products\.map\(product => <MarketProductCard key=\{product\.id\}/);
  assert.match(connected, /onOpen=\{\(\) => onOpenProduct\(product\.id\)\}/);
  assert.match(hook, /assessRuntimeReadiness\(snapshots, "public-read"\)/);
  assert.match(hook, /publicCatalog\.getProductDetail\(productId,\{ variantLimit:PAGE_SIZE,reviewLimit:PAGE_SIZE \}\)/);
  assert.match(screen, /<PublicProductCartPanel/);
  assert.match(cartPanel, /disabled=\{action\.disabled\}/);
  assert.match(cartPanel, /onPress=\{action\.purchase \? purchase : action\.onPress\}/);
  assert.match(cartPanel, /if \(purchaseMode\)/);
  assert.match(cartPanel, /onBuyNow\(\)/);
  assert.doesNotMatch(cartPanel, /onOpenCart/);
  assert.match(cartHook, /useCommerceCart\(\)/);
  assert.match(cartHook, /operation: "commerce-cart-add"/);
  assert.match(cartHook, /commerceRepository\.addCartItem\(input, key\)/);
  assert.match(cartHook, /readAuthority: \(commerceRepository\) => commerceRepository\.listCartSnapshot\(\)/);
  assert.match(cartHook, /assertCartMutationAuthority/);
  assert.match(cartHook, /variantId: targetVariantId/);
  assert.match(cartHook, /customization: \{\}/);
  assert.match(cartPanel, /accessibilityRole="radio"/);
  assert.match(cartPanel, /已选择 · /);
  assert.match(cartPanel, /minHeight: touchTargets\.minimum/);
  assert.match(cartPanel, /mutation\.canRetrySameKey/);
  assert.match(cartPanel, /controller\.existingItem\) return \{ label: copy\.added/);
  assert.match(cartPanel, /重新读取商品详情/);
  assert.doesNotMatch(`${screen}\n${cartHook}\n${cartPanel}`, /\bfetch\s*\(|onCheckout|mock success/iu);
});

test("uses the real public search endpoint with explicit loading, empty, error, retry, and read-only routing", async () => {
  const flow = await readFile(new URL("../src/features/content/ContentFlowScreen.tsx", import.meta.url), "utf8");
  const hook = await readFile(new URL("../src/features/content/usePublicSearch.ts", import.meta.url), "utf8");
  const screen = await readFile(new URL("../src/features/content/PublicSearchScreen.tsx", import.meta.url), "utf8");

  assert.match(flow, /mobileApiConfiguration\.status === "configured"/);
  assert.match(flow, /<PublicSearchScreen/);
  assert.match(flow, /<PreviewSearchScreen/);
  assert.match(hook, /assessRuntimeReadiness\(snapshots, "public-read"\)/);
  assert.match(hook, /publicCatalog\.search\(\{ query, type, limit: 20 \}\)/);
  assert.match(hook, /publicCatalog\.search\(\{ query,type,cursor,limit:20 \}\)/);
  assert.match(hook, /page\.items\.length === 0/);
  assert.match(hook, /mergePublicSearchPages/);
  assert.match(screen, /onSubmitEditing=\{\(\) => onSubmit\(\)\}/);
  assert.match(screen, /<FlatList<PublicSearchResult>/);
  assert.match(screen, /search\.state\.status === "loading"/);
  assert.match(screen, /search\.state\.status === "error"/);
  assert.match(screen, /search\.state\.status === "empty"/);
  assert.match(screen, /onAction=\{search\.retry\}/);
  assert.match(screen, /search\.loadMore/);
  assert.match(screen, /更多搜索结果读取失败/);
  assert.match(screen, /accessibilityLiveRegion="assertive" accessibilityRole="alert"/);
  assert.match(screen, /meta=\{errorMeta\(search\.state\.error\)\}/);
  assert.match(screen, /maxLoaded=\{search\.maxLoaded\}/);
  assert.doesNotMatch(screen, /page\.items\.map/);
  assert.match(screen, /item\.type === "product"/);
  assert.match(screen, /<PublicEntityDetailScreen/);
  assert.match(screen, /onOpenEntity=\{setEntity\}/);
  assert.doesNotMatch(screen, /fetch\(|onCheckout|mock success/iu);
});

test("opens real public content from search with authenticated authoritative interactions", async () => {
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");
  const routes = await readFile(new URL("../src/shared/navigation/routes.ts", import.meta.url), "utf8");
  const search = await readFile(new URL("../src/features/content/PublicSearchScreen.tsx", import.meta.url), "utf8");
  const hook = await readFile(new URL("../src/features/content/usePublicContentDetail.ts", import.meta.url), "utf8");
  const screen = await readFile(new URL("../src/features/content/PublicContentDetailScreen.tsx", import.meta.url), "utf8");

  assert.match(routes, /"public-content-detail"/);
  assert.match(app, /pushRouteEntry\(\{ route: "public-content-detail", publicContentId: id \}\)/);
  assert.match(app, /const selectedPublicContentId = activeRouteEntry\?\.route === "public-content-detail" \? activeRouteEntry\.publicContentId : null/);
  assert.doesNotMatch(app, /setSelectedPublicContentId/);
  assertJsxBindings(app, "PublicContentDetailScreen", {
    contentId: "selectedPublicContentId",
    onOpenContent: "openContent",
    onBack: "popRoute",
    onContentChange: "() => setContentFeedRevision((current) => current + 1)",
    onOpenProduct: "openProduct",
  });
  assert.match(search, /item\.contentId \?\? item\.target\.resourceId/);
  assert.match(search, /accessibilityLabel=\{`查看作品\$\{item\.title\}`\}/);
  assert.match(hook, /assessRuntimeReadiness\(snapshots, "public-read"\)/);
  assert.match(hook, /publicContent\.getContent\(contentId\)/);
  assert.match(screen, /usePublicContentActions\(/);
  assert.match(screen, /<PublicContentCommentsSheet/);
  assert.match(screen, /<ContentRelatedProducts/);
  assert.doesNotMatch(screen, /真实互动边界|写入后会重读权威状态/);
  assert.match(screen, /minHeight: touchTargets\.minimum/);
  assert.doesNotMatch(`${hook}\n${screen}`, /\bfetch\s*\(|mock success/iu);
});

test("switches configured Discover to the real feed without silently falling back to preview writes", async () => {
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");
  const discover = await readFile(new URL("../src/features/discover/DiscoverScreen.tsx", import.meta.url), "utf8");
  const connected = await readFile(new URL("../src/features/discover/PublicDiscoverScreen.tsx", import.meta.url), "utf8");
  const story = await readFile(new URL("../src/features/discover/PublicStoryPage.tsx", import.meta.url), "utf8");
  const feed = await readFile(new URL("../src/features/content/usePublicContentFeed.ts", import.meta.url), "utf8");
  const actions = await readFile(new URL("../src/features/content/usePublicContentActions.ts", import.meta.url), "utf8");
  const comments = await readFile(new URL("../src/features/content/usePublicContentComments.ts", import.meta.url), "utf8");
  const repository = await readFile(new URL("../src/shared/content/publicContentRepository.ts", import.meta.url), "utf8");
  const apiClient = await readFile(new URL("../src/platform/network/apiClient.ts", import.meta.url), "utf8");

  assert.match(app, /onOpenContent=\{openContent\}/);
  assert.match(app, /contentFeedRevision=\{contentFeedRevision\}/);
  assert.match(app, /onContentChange=\{\(\) => setContentFeedRevision/);
  assert.match(discover, /mobileApiConfiguration\.status === "configured"/);
  assert.match(discover, /<PublicDiscoverScreen/);
  assert.match(connected, /<PublicStoryPage/);
  assert.match(story, /usePublicContentActions\(content, onContentChange\)/);
  assert.match(story, /<PublicContentCommentsSheet/);
  assert.match(connected, /if\(!feed\.loadMoreError&&!feed\.loadingMore\)feed\.loadMore\(\)/);
  assert.match(connected, /usePublicContentFeed\(mode, contentFeedRevision,\s*resumeContentId\)/);
  assert.match(feed, /publicContent\.listRecommended/);
  assert.match(feed, /publicContent\.listFollowing/);
  assert.match(actions, /readAuthority: \(repository\) => repository\.getContentAuthority\(contentId\)/);
  assert.match(comments, /Promise\.all/);
  assert.match(comments, /publicContent\.listComments/);
  assert.match(repository, /requestWithMetadata/);
  assert.match(repository, /CONTENT_IDEMPOTENCY_RECEIPT_INVALID/);
  assert.match(repository, /normalizeCommentAssets/);
  assert.match(apiClient, /"PUT"/);
  assert.doesNotMatch(`${connected}\n${story}\n${feed}\n${actions}\n${comments}`, /\bfetch\s*\(|mock success|LocalPreviewNotice/iu);
});

test("refreshes overtaken content interactions and surfaces authority reread failures", async () => {
  const [controller, feedback, recovery, mutationState] = await Promise.all([
    readFile(new URL("../src/features/content/useContentMutationController.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/features/content/ContentMutationFeedbackView.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/content/contentMutationRecovery.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/content/contentMutationState.ts", import.meta.url), "utf8"),
  ]);
  assert.match(mutationState, /\["CONTENT_AUTHORITY_MISMATCH"/);
  assert.match(controller, /if \(!pending\.receipt\) \{\s*const receipt = await command\.mutate\(pending\.idempotencyKey, repository\);/);
  assert.match(controller, /refreshContentMutationAuthority\(\(\) => command\.readAuthority\(repository\)\)/);
  assert.match(controller, /if \(!pending\.uncertain\) \{ currentOwner\.pending = null; invalidateOnFinish = false; \}/);
  // A definite refusal settles feedback before its optional reread; an uncertain
  // receipt retains its original key for recovery, including after losing focus.
  assert.match(controller, /pending\.uncertain = pending\.uncertain \|\| pending\.receipt !== null \|\| classified\.retryPolicy === "same-key"/);
  assert.match(controller, /currentOwner\.feedback = failureFeedback\(command, failure, authorityReads\); publish\(currentOwner\);[\s\S]*if \(failure\.retryPolicy === "refresh"\)/);
  assert.match(controller, /authorityRefreshFailure/);
  assert.match(recovery, /classifyContentAuthorityRefreshFailure\(error\)/);
  assert.doesNotMatch(`${controller}\n${recovery}`, /catch \{\s*authorityRefreshed = false;/);
  // The reread failure stays visible; its code and trace ID sit behind 查看详情 (approved G8).
  assert.match(feedback, /刷新失败：/); assert.match(feedback, /ProblemReference code=\{refreshFailure\.code\} traceId=\{refreshFailure\.traceId\}/);
  assert.match(feedback, /refreshFailure\.traceId/);
  assert.match(feedback, /refreshFailure\?\.status === "authentication-required"/);
});

test("verifies complete staging public data, details, search, and image responses without writes", async () => {
  const verifier = await readFile(new URL("./verify-app-staging.mjs", import.meta.url), "utf8");

  assert.match(verifier, /createRuntimeReadinessRepository\(createMobileApiClient\(/);
  assert.match(verifier, /runtimeRepository\.getSnapshots\(\)/);
  assert.match(verifier, /runtimeProbeEvidence: evidence/);
  assert.match(verifier, /formatStagingVerificationError\(error\)/);
  assert.match(verifier, /new MobileApiError\(\{ kind: "protocol", code: first\.code/);
  assert.doesNotMatch(verifier, /request\("\/api\/health(?:\/ready)?"\)/);
  assert.match(verifier, /\/api\/market\/experience\?limit=40/);
  assert.match(verifier, /request\("\/api\/products\?limit=20"\)/);
  assert.match(verifier, /\/api\/search\?q=/);
  assert.match(verifier, /\/api\/content\/feed\?feed=recommend&limit=10/);
  assert.match(verifier, /decodePublicContentFeed/);
  assert.match(verifier, /publicContentStatus/);
  assert.match(verifier, /\/detail\?reviewLimit=6/);
  assert.match(verifier, /verifyPublicAsset/);
  assert.match(verifier, /Public asset is not an image/);
  assert.match(verifier, /protectedResponse\.status, 401/);
  assert.doesNotMatch(verifier, /method:\s*["'](?:POST|PATCH|PUT|DELETE)["']/u);
});

test("rejects malformed public payloads and invalid product identifiers", async () => {
  let transportCalls = 0;
  const repository = createPublicCatalogRepository(catalogClient(async () => {
      transportCalls += 1;
      return { items: [{ ...publicProductListFixture, base_price: "1280" }] };
  }));

  await assert.rejects(repository.listProductPage(), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "INVALID_PUBLIC_API_RESPONSE");
    assert.deepEqual(error.details, { path: "products.items[0].base_price" });
    return true;
  });
  await assert.rejects(repository.getProductDetail("not-a-product-id"), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "INVALID_RESOURCE_ID");
    return true;
  });
  await assert.rejects(repository.listProductPage({ limit:51 }), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "PUBLIC_PRODUCT_PAGE_LIMIT_INVALID");
    return true;
  });
  const stalledRepository = createPublicCatalogRepository(catalogClient(async () => (
    { items:[],next_cursor:"stalled-cursor" }
  )));
  await assert.rejects(stalledRepository.listProductPage({ cursor:"stalled-cursor" }), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "PUBLIC_PRODUCT_PAGE_CURSOR_STALLED");
    return true;
  });
  assert.equal(transportCalls, 1);
});

test("exposes loading outcomes without falling back from errors to demo content", async () => {
  const empty = await settlePublicRead(async () => [], (items) => items.length === 0);
  assert.deepEqual(empty, { status: "empty", data: [] });

  const networkError = new MobileApiError({
    kind: "network",
    code: "NETWORK_UNAVAILABLE",
    message: "网络连接不可用",
    retryable: true,
  });
  const failed = await settlePublicRead(async () => {
    throw networkError;
  }, () => false);
  assert.equal(failed.status, "error");
  assert.equal(failed.error, networkError);
  assert.equal(failed.error.retryable, true);
});

test("allows an explicitly read-only POST to recover authentication once", async () => {
  let transportCalls = 0;
  let recoverCalls = 0;
  const client = createMobileApiClient({
    configuration: resolveMobileApiConfiguration({ apiBaseUrl: "https://api.example.com" }),
    metadata: { platform: "ios", version: "0.1.0" },
    sessionProvider: syntheticSessionProvider({
      async readAccessToken() {
        return "expired-access-token";
      },
      async recoverAccessToken() {
        recoverCalls += 1;
        return "fresh-access-token";
      },
    }),
    fetchImplementation: async (_url, init) => {
      transportCalls += 1;
      const token = new Headers(init?.headers).get("Authorization");
      return token === "Bearer fresh-access-token"
        ? new Response(JSON.stringify({ ready: true }), { status: 200 })
        : new Response(JSON.stringify({ code: "UNAUTHORIZED" }), { status: 401 });
    },
  });

  assert.deepEqual(await client.request("/api/orders/preflight", {
    method: "POST",
    body: { items: [] },
    replayPolicy: "safe-read",
  }), { ready: true });
  assert.equal(transportCalls, 2);
  assert.equal(recoverCalls, 1);
});

test("sends checkout preflight with required identity and price versions", async () => {
  const requests = [];
  const preflightPayload = {
    ready: true,
    checked_at: "2026-08-23T00:30:00.000Z",
    cart_version: checkoutFixture.expectedCartVersion,
    currency: "CNY",
    subtotal: 1280,
    shipping_fee: 0,
    total: 1280,
    lines: [{
      line_key: `${checkoutFixture.items[0].productId}:${checkoutFixture.items[0].variantId}`,
      product_id: checkoutFixture.items[0].productId,
      variant_id: checkoutFixture.items[0].variantId,
      status: "ready",
      code: null,
      message: null,
      quantity: 1,
      unit_price: 1280,
      line_total: 1280,
      price_version: checkoutFixture.items[0].expectedPriceVersion,
      shipping_fee: 0,
    }],
  };
  const repository = createCommerceRepository({
    async request(path, options) {
      requests.push({ path, options });
      return preflightPayload;
    },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return {
        data: preflightPayload,
        status: 200,
        clientRequestId: "client-preflight",
        requestId: "server-preflight",
        traceId: "trace-preflight",
        idempotencyKey: null,
        idempotencyReplayed: null,
      };
    },
  });

  const preflight = await repository.preflight(checkoutFixture);
  assert.equal(preflight.ready, true);
  assert.equal(preflight.lines[0].priceVersion, checkoutFixture.items[0].expectedPriceVersion);
  assert.equal(requests[0].path, "/api/orders/preflight");
  assert.equal(requests[0].options.auth, "required");
  assert.equal(requests[0].options.replayPolicy, "safe-read");
  assert.equal(requests[0].options.body.items[0].expected_price_version, checkoutFixture.items[0].expectedPriceVersion);
  assert.equal(requests[0].options.body.expected_cart_version, checkoutFixture.expectedCartVersion);
  const receipt = await repository.preflightWithMetadata(checkoutFixture);
  assert.equal(receipt.requestId, "server-preflight");
  assert.equal(receipt.traceId, "trace-preflight");
  assert.equal(receipt.preflight.lines[0].priceVersion, checkoutFixture.items[0].expectedPriceVersion);
  assert.equal(requests[1].options.replayPolicy, "safe-read");
});

test("creates only pending unpaid orders with an explicit idempotency key", async () => {
  const requests = [];
  const repository = createCommerceRepository({
    async request() { throw new Error("order creation must use requestWithMetadata()"); },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return {
        data: orderApiFixture,
        status: path.includes("/by-idempotency/") ? 200 : 201,
        clientRequestId: "client-order-create",
        requestId: "server-order-create",
        traceId: "trace-order-create",
        idempotencyKey: options.idempotencyKey,
        idempotencyReplayed: false,
      };
    },
  });
  const idempotencyKey = "60000000-0000-4000-8000-000000000001";
  const order = await repository.createOrder(checkoutFixture, idempotencyKey);
  assert.equal(order.status, "pending_payment");
  assert.equal(order.paymentStatus, "unpaid");
  assert.equal(requests[0].path, "/api/orders");
  assert.equal(requests[0].options.auth, "required");
  assert.equal(requests[0].options.idempotencyKey, idempotencyKey);
  assert.equal(requests[0].options.body.items[0].expected_price_version, checkoutFixture.items[0].expectedPriceVersion);
  assert.equal(requests[0].options.body.expected_cart_version, checkoutFixture.expectedCartVersion);
  const receipt = await repository.createOrderWithReceipt(checkoutFixture, "60000000-0000-4000-8000-000000000009");
  assert.equal(receipt.requestId, "server-order-create");
  assert.equal(receipt.replayed, false);
  const recovery = await repository.getOrderByIdempotencyKeyWithMetadata(idempotencyKey);
  assert.equal(recovery.order.id, order.id);
  assert.equal(recovery.requestId, "server-order-create");
  assert.equal("replayed" in recovery, false);
  assert.equal(requests[2].path, `/api/orders/by-idempotency/${idempotencyKey}`);
});

test("keeps order idempotency recovery as an authority read instead of a synthetic replay receipt", async () => {
  const idempotencyKey = "60000000-0000-4000-8000-000000000018";
  for (const response of [
    { status: 201, requestId: "server-order-recovery", traceId: "trace-order-recovery-status" },
    { status: 200, requestId: null, traceId: "trace-order-recovery-request" },
  ]) {
    const repository = createCommerceRepository({
      async request() { throw new Error("not used"); },
      async requestWithMetadata() {
        return {
          data: {},
          status: response.status,
          clientRequestId: "client-order-recovery",
          requestId: response.requestId,
          traceId: response.traceId,
          idempotencyKey: null,
          idempotencyReplayed: null,
        };
      },
    });
    await assert.rejects(repository.getOrderByIdempotencyKeyWithMetadata(idempotencyKey), (error) => (
      isMobileApiError(error)
      && error.code === "COMMERCE_ORDER_AUTHORITY_METADATA_INVALID"
      && error.traceId === response.traceId
    ));
  }
});

test("recovers checkout submission from an account-session server journal", async () => {
  const requests = [];
  const idempotencyKey = "60000000-0000-4000-8000-000000000015";
  const sessionBindingId = "60000000-0000-4000-8000-000000000016";
  const intent = {
    idempotency_key: idempotencyKey,
    session_binding_id: sessionBindingId,
    status: "prepared",
    order_id: null,
    failure_code: null,
    expires_at: "2026-08-23T01:30:00.000Z",
    created_at: "2026-08-23T01:00:00.000Z",
    updated_at: "2026-08-23T01:00:00.000Z",
  };
  const repository = createCommerceRepository({
    async request(path, options) {
      requests.push({ path, options });
      return { intent };
    },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return {
        data: path.endsWith("/commit") ? orderApiFixture : path.endsWith("/consume") ? { ok: true } : intent,
        status: path.endsWith("/consume") ? 200 : 201,
        clientRequestId: "client-checkout-recovery",
        requestId: "server-checkout-recovery",
        traceId: "trace-checkout-recovery",
        idempotencyKey: options.idempotencyKey,
        idempotencyReplayed: false,
      };
    },
  });

  const prepared = await repository.prepareOrderSubmissionIntent(checkoutFixture, sessionBindingId, idempotencyKey);
  assert.equal(prepared.intent.status, "prepared");
  assert.equal(prepared.idempotencyKey, idempotencyKey);
  assert.equal(requests[0].path, "/api/orders/submission-intents");
  assert.equal(requests[0].options.body.idempotency_key, idempotencyKey);
  assert.equal(requests[0].options.body.session_binding_id, sessionBindingId);
  assert.equal(requests[0].options.body.checkout.expected_cart_version, checkoutFixture.expectedCartVersion);
  assert.equal((await repository.getCurrentOrderSubmissionIntent(sessionBindingId)).idempotencyKey, idempotencyKey);
  assert.equal(requests[1].path, `/api/orders/submission-intents/current?session_binding_id=${sessionBindingId}`);
  const committed = await repository.commitOrderSubmissionIntent(idempotencyKey, sessionBindingId);
  assert.equal(committed.order.status, "pending_payment");
  assert.equal(requests[2].path, `/api/orders/submission-intents/${idempotencyKey}/commit`);
  assert.equal(requests[2].options.idempotencyKey, idempotencyKey);
  await repository.consumeOrderSubmissionIntent(idempotencyKey, sessionBindingId);
  assert.equal(requests[3].path, `/api/orders/submission-intents/${idempotencyKey}/consume`);
  assert.equal(requests[3].options.idempotencyKey, idempotencyKey);
});

test("rejects stale checkout inputs before transport and unexpected paid creation responses", async () => {
  let transportCalls = 0;
  const repository = createCommerceRepository({
    async request() {
      transportCalls += 1;
      return { ...orderApiFixture, status: "paid", payment_status: "paid", paid_at: "2026-08-23T01:01:00.000Z" };
    },
    async requestWithMetadata(_path, options) {
      transportCalls += 1;
      return {
        data: { ...orderApiFixture, status: "paid", payment_status: "paid", paid_at: "2026-08-23T01:01:00.000Z" },
        status: 201,
        clientRequestId: "client-paid",
        requestId: "server-paid",
        traceId: "trace-paid",
        idempotencyKey: options.idempotencyKey,
        idempotencyReplayed: false,
      };
    },
  });

  await assert.rejects(repository.preflight({
    ...checkoutFixture,
    items: [{ ...checkoutFixture.items[0], expectedPriceVersion: "" }],
  }), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "INVALID_RESOURCE_ID");
    return true;
  });
  assert.equal(transportCalls, 0);

  await assert.rejects(repository.createOrder(
    checkoutFixture,
    "60000000-0000-4000-8000-000000000002",
  ), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "UNEXPECTED_NEW_ORDER_STATE");
    return true;
  });
  assert.equal(transportCalls, 1);
});

test("requires a verified idempotency receipt for order creation", async () => {
  const repository = createCommerceRepository({
    async request() { throw new Error("not used"); },
    async requestWithMetadata() {
      return {
        data: orderApiFixture,
        status: 201,
        clientRequestId: "client-order-missing-receipt",
        requestId: "server-order-missing-receipt",
        traceId: "trace-order-missing-receipt",
        idempotencyKey: null,
        idempotencyReplayed: null,
      };
    },
  });
  await assert.rejects(
    repository.createOrder(checkoutFixture, "60000000-0000-4000-8000-000000000014"),
    (error) => isMobileApiError(error) && error.code === "COMMERCE_IDEMPOTENCY_RECEIPT_INVALID",
  );
});

test("locks authoritative cart and price versions before accepting a pending unpaid order", () => {
  const address = decodeCommerceAddress({
    id: checkoutFixture.addressId,
    recipient: "张三",
    phone: "13800000000",
    province: "上海市",
    city: "上海市",
    district: "徐汇区",
    detail: "漕溪北路 1 号",
    is_default: true,
    created_at: "2026-08-23T00:00:00.000Z",
    updated_at: "2026-08-23T00:00:00.000Z",
  });
  const cartItem = decodeCommerceCartItem({
    id: "70000000-0000-4000-8000-000000000001",
    product_id: checkoutFixture.items[0].productId,
    variant_id: checkoutFixture.items[0].variantId,
    quantity: 1,
    customization: checkoutFixture.items[0].customization,
    products: {
      id: checkoutFixture.items[0].productId,
      name: "熔岩雪脊滑雪服",
      cover_url: null,
      base_price: 1280,
      currency: "CNY",
      price_version: checkoutFixture.items[0].expectedPriceVersion,
    },
    created_at: "2026-08-23T00:00:00.000Z",
    updated_at: "2026-08-23T00:00:00.000Z",
  });
  assert.throws(
    () => createCheckoutSnapshot({ items: [cartItem], version: checkoutFixture.expectedCartVersion }, address, new Set()),
    (error) => isMobileApiError(error) && error.code === "CHECKOUT_PRICE_VERSION_SELECTION_REQUIRED",
  );
  const cartSnapshot = { items: [cartItem], version: checkoutFixture.expectedCartVersion };
  const snapshot = createCheckoutSnapshot(cartSnapshot, address, new Set([cartItem.id]));
  const preflight = decodeCommercePreflight({
    ready: true,
    checked_at: "2026-08-23T00:30:00.000Z",
    cart_version: checkoutFixture.expectedCartVersion,
    currency: "CNY",
    subtotal: 1280,
    shipping_fee: 0,
    total: 1280,
    lines: [{
      line_key: `${cartItem.productId}:${cartItem.variantId}`,
      product_id: cartItem.productId,
      variant_id: cartItem.variantId,
      status: "ready",
      code: null,
      message: null,
      quantity: 1,
      unit_price: 1280,
      line_total: 1280,
      price_version: cartItem.product.priceVersion,
      shipping_fee: 0,
    }],
  });
  assert.doesNotThrow(() => assertCheckoutAuthority(snapshot, cartSnapshot, [address]));
  assert.doesNotThrow(() => assertCheckoutPreflight(snapshot, preflight));
  assert.throws(
    () => assertCheckoutAuthority(snapshot, { items: [cartItem], version: "30000000-0000-4000-8000-000000000002" }, [address]),
    (error) => isMobileApiError(error) && error.code === "CHECKOUT_CART_VERSION_CONFLICT",
  );
  const order = decodeCommerceOrder({ ...orderApiFixture, note: "" });
  assert.doesNotThrow(() => assertAuthoritativeOrder(snapshot, preflight, order, order));
  assert.throws(
    () => assertAuthoritativeOrder(snapshot, preflight, order, { ...order, paymentStatus: "paid" }),
    (error) => isMobileApiError(error) && error.code === "CHECKOUT_ORDER_AUTHORITY_MISMATCH",
  );
  assert.deepEqual(decodeCommerceOrderPage({ items: [orderSummaryApiFixture], next_cursor: null, has_more: false }).items[0], {
    id: orderApiFixture.id,
    number: orderApiFixture.order_no,
    status: "pending_payment",
    paymentStatus: "unpaid",
    total: 1280,
    currency: "CNY",
    itemCount: 1,
    firstItem: { productName: "熔岩雪脊滑雪服", productImage: "/assets/order-cover.png" },
    createdAt: orderApiFixture.created_at,
    updatedAt: orderApiFixture.updated_at,
  });
  assert.throws(
    () => decodeCommerceOrderPage({ items: [orderApiFixture], next_cursor: null, has_more: false }),
    (error) => isMobileApiError(error) && error.code === "INVALID_COMMERCE_API_RESPONSE",
  );
});

test("binds every commerce mutation replay flag to its authoritative HTTP status", async () => {
  const resourceId = "70000000-0000-4000-8000-000000000001";
  const sessionBindingId = "70000000-0000-4000-8000-000000000002";
  const version = "2026-08-23T00:00:00.000Z";
  const addressInput = {
    recipient: "张三",
    phone: "13800000000",
    province: "上海市",
    city: "上海市",
    district: "徐汇区",
    detail: "漕溪北路 1 号",
    isDefault: true,
  };
  const cartInput = {
    productId: checkoutFixture.items[0].productId,
    variantId: checkoutFixture.items[0].variantId,
    quantity: 1,
  };
  const scenarios = [
    { label: "address create", status: 202, replayed: false, invoke: (repository, key) => repository.createAddress(addressInput, key) },
    { label: "address update", status: 201, replayed: false, invoke: (repository, key) => repository.updateAddress(resourceId, addressInput, version, key) },
    { label: "address delete", status: 201, replayed: false, invoke: (repository, key) => repository.deleteAddress(resourceId, version, key) },
    { label: "cart add", status: 202, replayed: false, invoke: (repository, key) => repository.addCartItem(cartInput, key) },
    { label: "cart update", status: 201, replayed: false, invoke: (repository, key) => repository.updateCartItem(resourceId, { quantity: 1 }, version, key) },
    { label: "cart remove", status: 201, replayed: false, invoke: (repository, key) => repository.removeCartItem(resourceId, version, key) },
    { label: "submission prepare", status: 200, replayed: false, invoke: (repository, key) => repository.prepareOrderSubmissionIntent(checkoutFixture, sessionBindingId, key) },
    { label: "submission commit", status: 200, replayed: false, invoke: (repository, key) => repository.commitOrderSubmissionIntent(key, sessionBindingId) },
    { label: "submission consume", status: 201, replayed: false, invoke: (repository, key) => repository.consumeOrderSubmissionIntent(key, sessionBindingId) },
    { label: "order create", status: 200, replayed: false, invoke: (repository, key) => repository.createOrder(checkoutFixture, key) },
    { label: "order replay", status: 201, replayed: true, invoke: (repository, key) => repository.createOrder(checkoutFixture, key) },
  ];

  for (const [index, scenario] of scenarios.entries()) {
    const key = `70000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`;
    let writes = 0;
    const repository = createCommerceRepository({
      async request() { throw new Error("status-invalid mutation must not perform an authority read"); },
      async requestWithMetadata() {
        writes += 1;
        return {
          data: {},
          status: scenario.status,
          clientRequestId: "client-commerce-status",
          requestId: "server-commerce-status",
          traceId: `trace-${scenario.label}`,
          idempotencyKey: key,
          idempotencyReplayed: scenario.replayed,
        };
      },
    });
    await assert.rejects(scenario.invoke(repository, key), (error) => (
      isMobileApiError(error)
      && error.code === "COMMERCE_IDEMPOTENCY_RECEIPT_INVALID"
      && error.status === scenario.status
      && error.traceId === `trace-${scenario.label}`
    ));
    assert.equal(writes, 1, scenario.label);
  }

  const replayKey = "70000000-0000-4000-8000-000000000099";
  const replayRepository = createCommerceRepository({
    async request() { throw new Error("not used"); },
    async requestWithMetadata() {
      return {
        data: orderApiFixture,
        status: 200,
        clientRequestId: "client-order-replay",
        requestId: "server-order-replay",
        traceId: "trace-order-replay",
        idempotencyKey: replayKey,
        idempotencyReplayed: true,
      };
    },
  });
  assert.equal((await replayRepository.createOrder(checkoutFixture, replayKey)).id, orderApiFixture.id);
});

test("requires verified idempotency receipts for address and cart mutations", async () => {
  const requests = [];
  const addressKey = "60000000-0000-4000-8000-000000000010";
  const cartKey = "60000000-0000-4000-8000-000000000011";
  const repository = createCommerceRepository({
    async request() { throw new Error("request() must not bypass mutation metadata"); },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      const data = path === "/api/addresses" ? {
        id: checkoutFixture.addressId,
        recipient: "张三",
        phone: "13800000000",
        province: "上海市",
        city: "上海市",
        district: "徐汇区",
        detail: "漕溪北路 1 号",
        is_default: true,
        created_at: "2026-08-23T00:00:00.000Z",
        updated_at: "2026-08-23T00:00:00.000Z",
      } : {
        id: "70000000-0000-4000-8000-000000000001",
        product_id: checkoutFixture.items[0].productId,
        variant_id: checkoutFixture.items[0].variantId,
        quantity: 1,
        customization: {},
        created_at: "2026-08-23T00:00:00.000Z",
        updated_at: "2026-08-23T00:00:00.000Z",
      };
      return {
        data,
        status: path === "/api/addresses" ? 201 : 200,
        clientRequestId: "client-commerce-write",
        requestId: "server-commerce-write",
        traceId: "trace-commerce-write",
        idempotencyKey: options.idempotencyKey,
        idempotencyReplayed: false,
      };
    },
  });

  await repository.createAddress({
    recipient: "张三",
    phone: "13800000000",
    province: "上海市",
    city: "上海市",
    district: "徐汇区",
    detail: "漕溪北路 1 号",
    isDefault: true,
  }, addressKey);
  await repository.addCartItem({
    productId: checkoutFixture.items[0].productId,
    variantId: checkoutFixture.items[0].variantId,
    quantity: 1,
  }, cartKey);
  assert.ok(requests.every(({ options }) => options.auth === "required"));
  assert.deepEqual(requests.map(({ options }) => options.idempotencyKey), [addressKey, cartKey]);
  assert.ok(requests.every(({ options }) => options.replayPolicy !== "never"));
  assert.equal(requests[1].options.body.expectedUpdatedAt, null);
});

test("rejects missing commerce receipts and classifies safe retry boundaries", async () => {
  const repository = createCommerceRepository({
    async request() { throw new Error("not used"); },
    async requestWithMetadata() {
      return {
        data: {
          id: checkoutFixture.addressId,
          recipient: "张三",
          phone: "13800000000",
          province: "上海市",
          city: "上海市",
          district: "徐汇区",
          detail: "漕溪北路 1 号",
          is_default: true,
          created_at: "2026-08-23T00:00:00.000Z",
          updated_at: "2026-08-23T00:00:00.000Z",
        },
        status: 201,
        clientRequestId: "client-commerce-write",
        requestId: "server-commerce-write",
        traceId: "trace-commerce-write",
        idempotencyKey: null,
        idempotencyReplayed: null,
      };
    },
  });
  await assert.rejects(repository.createAddress({
    recipient: "张三",
    phone: "13800000000",
    province: "上海市",
    city: "上海市",
    district: "徐汇区",
    detail: "漕溪北路 1 号",
    isDefault: true,
  }, "60000000-0000-4000-8000-000000000012"), (error) => isMobileApiError(error) && error.code === "COMMERCE_IDEMPOTENCY_RECEIPT_INVALID");

  const offlineFailure = classifyCommerceMutationFailure(new MobileApiError({ kind: "network", code: "NETWORK_UNAVAILABLE", message: "offline", traceId: "trace-checkout-offline" }));
  assert.equal(offlineFailure.retryPolicy, "same-key");
  assert.equal(offlineFailure.traceId, "trace-checkout-offline");
  assert.equal(classifyCommerceMutationFailure(new MobileApiError({ kind: "server", status: 409, code: "CART_VERSION_CONFLICT", message: "conflict" })).retryPolicy, "refresh");
  assert.equal(classifyCommerceMutationFailure(new MobileApiError({ kind: "protocol", code: "COMMERCE_AUTHORITY_MISMATCH", message: "changed" })).retryPolicy, "refresh");
  assert.equal(classifyCommerceMutationFailure(new MobileApiError({ kind: "authentication", status: 401, code: "UNAUTHORIZED", message: "auth" })).retryPolicy, "sign-in");
});

test("binds commerce mutation receipts to submitted fields and authoritative snapshots", () => {
  const input = {
    recipient: "张三",
    phone: "13800000000",
    province: "上海市",
    city: "上海市",
    district: "徐汇区",
    detail: "漕溪北路 1 号",
    isDefault: true,
  };
  const address = decodeCommerceAddress({
    id: checkoutFixture.addressId,
    recipient: input.recipient,
    phone: input.phone,
    province: input.province,
    city: input.city,
    district: input.district,
    detail: input.detail,
    is_default: input.isDefault,
    created_at: "2026-08-23T00:00:00.000Z",
    updated_at: "2026-08-23T00:00:00.000Z",
  });
  assert.doesNotThrow(() => assertAddressMutationAuthority(input, address, [address], "update"));
  assert.throws(
    () => assertAddressMutationAuthority(input, { ...address, phone: "13900000000" }, [address], "update"),
    (error) => isMobileApiError(error) && error.code === "COMMERCE_AUTHORITY_MISMATCH",
  );

  const cartItem = decodeCommerceCartItem({
    id: "70000000-0000-4000-8000-000000000001",
    product_id: checkoutFixture.items[0].productId,
    variant_id: checkoutFixture.items[0].variantId,
    quantity: 1,
    customization: { engraving: { font: "serif", text: "IDO" } },
    created_at: "2026-08-23T00:00:00.000Z",
    updated_at: "2026-08-23T00:00:00.000Z",
  });
  assert.doesNotThrow(() => assertCartMutationAuthority({
    productId: cartItem.productId,
    variantId: cartItem.variantId,
    quantity: 1,
    customization: { engraving: { text: "IDO", font: "serif" } },
  }, cartItem, { items: [cartItem], version: checkoutFixture.expectedCartVersion }));
});

test("creates protected AI generations with explicit billing and idempotency contracts", async () => {
  const requests = [];
  const idempotencyKey = "80000000-0000-4000-8000-000000000003";
  const authority = { ...aiJobApiFixture, generationId: idempotencyKey };
  const repository = createAiRepository({
    async request(path, options) {
      requests.push({ path, options });
      return authority;
    },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return { data: authority, status: 202, clientRequestId: "client-ai", requestId: "server-ai", traceId: "trace-ai", idempotencyKey, idempotencyReplayed: false };
    },
  });

  const job = await repository.createGeneration("product", aiGenerationInput, idempotencyKey);
  assert.equal(job.status, "queued");
  assert.equal(job.mode, "live");
  assert.equal(requests[0].path, "/api/ai/generations");
  assert.equal(requests[0].options.auth, "required");
  assert.equal(requests[0].options.idempotencyKey, idempotencyKey);
  assert.equal(requests[0].options.body.idempotency_key, idempotencyKey);
  assert.equal(requests[0].options.body.billingPriceVersion, aiGenerationInput.billingPriceVersion);
  assert.equal(requests[0].options.body.sourceImageUrl, "https://assets.example.com/source.png");
  assert.deepEqual(requests[1], { path: `/api/ai/generations/${idempotencyKey}`, options: { auth: "required" } });
});

test("accepts only an internally coherent AI budget for the requested generation kind",async()=>{
  const budget={availableCredits:100,reservedCredits:0,lifetimeChargedCredits:0,planKey:"starter",cycleEndsAt:"2026-10-01T00:00:00.000Z",dailyUsed:0,dailyLimit:20,activeCount:0,activeLimit:3,queueDepth:0,generationKind:"product",estimatedCredits:4,priceVersion:"ai-product-2026-08-v1",failurePolicy:"provider_invoked",provider:"doubao",model:"seedream-v4",canGenerate:true,blockedReason:null,refreshedAt:"2026-09-04T00:00:00.000Z"};
  const repository=createAiRepository({async request(){return budget;}});await assert.doesNotReject(()=>repository.getBudget("product"));
  await assert.rejects(createAiRepository({async request(){return{...budget,generationKind:"scene"};}}).getBudget("product"),(error)=>isMobileApiError(error)&&error.code==="AI_BUDGET_SCOPE_MISMATCH");
  for(const invalidBudget of [{...budget,canGenerate:false},{...budget,availableCredits:3},{...budget,dailyUsed:20},{...budget,activeCount:3},{...budget,cycleEndsAt:budget.refreshedAt}])assert.throws(()=>decodeAiGenerationBudget(invalidBudget),(error)=>isMobileApiError(error)&&error.code==="INVALID_AI_API_RESPONSE"&&error.details.path==="budget.authority");
  assert.deepEqual(decodeAiGenerationBudget({...budget,availableCredits:3,canGenerate:false,blockedReason:"AI_CREDITS_INSUFFICIENT"}),{...budget,availableCredits:3,canGenerate:false,blockedReason:"AI_CREDITS_INSUFFICIENT"});
});

test("rejects embedded media before transport and rejects demo jobs in production", async () => {
  let transportCalls = 0;
  const productionRepository = createAiRepository({
    async requestWithMetadata(_path, options) {
      transportCalls += 1;
      return { data: { ...aiJobApiFixture, generationId: options.idempotencyKey, mode: "demo" }, status: 202, clientRequestId: "client-ai", requestId: "server-ai", traceId: "trace-ai", idempotencyKey: options.idempotencyKey, idempotencyReplayed: false };
    },
  });

  await assert.rejects(productionRepository.createGeneration("product", {
    ...aiGenerationInput,
    extra: { preview: "data:image/png;base64,AAAA" },
  }, "80000000-0000-4000-8000-000000000004"), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "AI_EMBEDDED_MEDIA_FORBIDDEN");
    return true;
  });
  assert.equal(transportCalls, 0);

  await assert.rejects(productionRepository.createGeneration(
    "product",
    aiGenerationInput,
    "80000000-0000-4000-8000-000000000005",
  ), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "AI_PROVIDER_DEMO_MODE_FORBIDDEN");
    return true;
  });
  assert.equal(transportCalls, 1);

  const controlledDemoRepository = createAiRepository({
    async request() {
      return { ...aiJobApiFixture, generationId: "80000000-0000-4000-8000-000000000006", mode: "demo" };
    },
    async requestWithMetadata(_path, options) {
      return { data: { ...aiJobApiFixture, generationId: options.idempotencyKey, mode: "demo" }, status: 202, clientRequestId: "client-ai", requestId: "server-ai", traceId: "trace-ai", idempotencyKey: options.idempotencyKey, idempotencyReplayed: false };
    },
  }, { allowDemoMode: true });
  assert.equal((await controlledDemoRepository.createGeneration(
    "product",
    aiGenerationInput,
    "80000000-0000-4000-8000-000000000006",
  )).mode, "demo");
});

test("rejects AI generation success without a verifiable receipt or exact authority", async () => {
  const key = "80000000-0000-4000-8000-000000000007";
  let authorityReads = 0;
  const missingReceiptRepository = createAiRepository({
    async request() { authorityReads += 1; return { ...aiJobApiFixture, generationId: key }; },
    async requestWithMetadata() {
      return { data: { ...aiJobApiFixture, generationId: key }, status: 202, clientRequestId: "client-ai", requestId: "server-ai", traceId: "trace-ai", idempotencyKey: null, idempotencyReplayed: null };
    },
  });
  await assert.rejects(
    missingReceiptRepository.createGeneration("product", aiGenerationInput, key),
    (error) => isMobileApiError(error) && error.code === "AI_GENERATION_IDEMPOTENCY_RECEIPT_INVALID",
  );
  assert.equal(authorityReads, 0);

  const supersededReceiptRepository = createAiRepository({
    async request() { authorityReads += 1; return { ...aiJobApiFixture, generationId: key }; },
    async requestWithMetadata() {
      return { data: { ...aiJobApiFixture, generationId: key, updatedAt: "2026-08-23T02:00:01.000Z" }, status: 200, clientRequestId: "client-ai", requestId: "server-ai", traceId: "trace-ai", idempotencyKey: key, idempotencyReplayed: true };
    },
  });
  await assert.rejects(
    supersededReceiptRepository.createGeneration("product", aiGenerationInput, key),
    (error) => isMobileApiError(error) && error.code === "AI_GENERATION_RECEIPT_SUPERSEDED",
  );
  assert.equal(authorityReads, 0);

  const mismatchedStatusRepository = createAiRepository({
    async request() { authorityReads += 1; return { ...aiJobApiFixture, generationId: key }; },
    async requestWithMetadata() {
      return { data: { ...aiJobApiFixture, generationId: key }, status: 202, clientRequestId: "client-ai", requestId: "server-ai", traceId: "trace-status", idempotencyKey: key, idempotencyReplayed: true };
    },
  });
  await assert.rejects(
    mismatchedStatusRepository.createGeneration("product", aiGenerationInput, key),
    (error) => isMobileApiError(error) && error.code === "AI_GENERATION_IDEMPOTENCY_RECEIPT_INVALID" && error.traceId === "trace-status",
  );
  assert.equal(authorityReads, 0);

  const driftedAuthorityRepository = createAiRepository({
    async request() { return { ...aiJobApiFixture, generationId: key, model: "different-model" }; },
    async requestWithMetadata() {
      return { data: { ...aiJobApiFixture, generationId: key }, status: 202, clientRequestId: "client-ai", requestId: "server-ai", traceId: "trace-ai", idempotencyKey: key, idempotencyReplayed: false };
    },
  });
  await assert.rejects(
    driftedAuthorityRepository.createGeneration("product", aiGenerationInput, key),
    (error) => isMobileApiError(error) && error.code === "AI_GENERATION_AUTHORITY_MISMATCH",
  );
});

test("creates a mobile design session only through a verified receipt and exact authority read",async()=>{
  const requests=[],idempotencyKey="81000000-0000-4000-8000-000000000004",input={template:{title:"  熔岩雪脊滑雪服  ",productType:" 滑雪服 ",prompt:" 黑白结构 "},manufacturingProfile:{material:"shell"}},normalized={template:{title:"熔岩雪脊滑雪服",productType:"滑雪服",prompt:"黑白结构"},manufacturingProfile:{material:"shell"}},session={sessionId:"81000000-0000-4000-8000-000000000005",currentStage:"intent",status:"active",...normalized,intent:{},strategies:[],finalDesign:{},version:1,generationJob:null,createdAt:"2026-09-03T02:00:00.000Z",updatedAt:"2026-09-03T02:00:00.000Z"},repository=createAiRepository({async request(path,options){requests.push({path,options});return session;},async requestWithMetadata(path,options){requests.push({path,options});return{data:session,status:201,clientRequestId:"client-design-create",requestId:"server-design-create",traceId:"trace-design-create",idempotencyKey,idempotencyReplayed:false};}});
  const authority=await repository.createDesignSession(input,idempotencyKey);assert.equal(authority.id,session.sessionId);assert.equal(authority.version,1);assert.deepEqual(requests[0],{path:"/api/ai/design/sessions",options:{method:"POST",auth:"required",idempotencyKey,body:{...normalized,idempotency_key:idempotencyKey}}});assert.deepEqual(requests[1],{path:`/api/ai/design/sessions/${session.sessionId}`,options:{auth:"required"}});
  let authorityReads=0;const missingReceipt=createAiRepository({async request(){authorityReads+=1;return session;},async requestWithMetadata(){return{data:session,status:201,clientRequestId:"client-design-create",requestId:"server-design-create",traceId:"trace-design-create",idempotencyKey:null,idempotencyReplayed:null};}});await assert.rejects(missingReceipt.createDesignSession(input,idempotencyKey),(error)=>isMobileApiError(error)&&error.code==="AI_DESIGN_SESSION_CREATE_IDEMPOTENCY_RECEIPT_INVALID");assert.equal(authorityReads,0);
  const mismatchedStatus=createAiRepository({async request(){authorityReads+=1;return session;},async requestWithMetadata(){return{data:session,status:201,clientRequestId:"client-design-create",requestId:"server-design-create",traceId:"trace-design-status",idempotencyKey,idempotencyReplayed:true};}});await assert.rejects(mismatchedStatus.createDesignSession(input,idempotencyKey),(error)=>isMobileApiError(error)&&error.code==="AI_DESIGN_SESSION_CREATE_IDEMPOTENCY_RECEIPT_INVALID"&&error.traceId==="trace-design-status");assert.equal(authorityReads,0);
});

test("binds mobile design generation to the caller intent and exact session authority", async () => {
  const requests = [];
  const idempotencyKey = aiDesignApiFixture.generationJob.generationId;
  const repository = createAiRepository({
    async request(path, options) {
      requests.push({ path, options });
      return aiDesignApiFixture;
    },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return {
        data: {
          ...aiDesignApiFixture.generationJob,
          sessionId: aiDesignApiFixture.sessionId,
          sessionVersion: aiDesignApiFixture.version,
          strategy: aiDesignApiFixture.strategies[0],
        },
        status: 202,
        clientRequestId: "client-ai-design",
        requestId: "server-ai-design",
        traceId: "trace-ai-design",
        idempotencyKey,
        idempotencyReplayed: false,
      };
    },
  });

  const authority = await repository.generateDesignCandidate(aiDesignApiFixture.sessionId, {
    strategyId: "direction-1",
    expectedVersion: 3,
    extra: { productType: "滑雪服" },
  }, idempotencyKey);

  assert.equal(authority.id, aiDesignApiFixture.sessionId);
  assert.equal(authority.version, 4);
  assert.equal(authority.generationJob?.id, idempotencyKey);
  assert.equal(requests[0].path, `/api/ai/design/sessions/${aiDesignApiFixture.sessionId}/generate`);
  assert.equal(requests[0].options.auth, "required");
  assert.equal(requests[0].options.idempotencyKey, idempotencyKey);
  assert.equal(requests[0].options.body.idempotency_key, idempotencyKey);
  assert.equal(requests[0].options.body.expected_version, 3);
  assert.equal(requests[0].options.body.strategyId, "direction-1");
  assert.notEqual(requests[0].options.replayPolicy, "never");
  assert.deepEqual(requests[1], {
    path: `/api/ai/design/sessions/${aiDesignApiFixture.sessionId}`,
    options: { auth: "required" },
  });
});

test("rejects unverified mobile design generation success before accepting authority", async () => {
  const idempotencyKey = aiDesignApiFixture.generationJob.generationId;
  let authorityReads = 0;
  const missingReceiptRepository = createAiRepository({
    async request() {
      authorityReads += 1;
      return aiDesignApiFixture;
    },
    async requestWithMetadata() {
      return {
        data: {
          ...aiDesignApiFixture.generationJob,
          sessionId: aiDesignApiFixture.sessionId,
          sessionVersion: 4,
          strategy: aiDesignApiFixture.strategies[0],
        },
        status: 202,
        clientRequestId: "client-ai-design",
        requestId: "server-ai-design",
        traceId: "trace-ai-design",
        idempotencyKey: null,
        idempotencyReplayed: null,
      };
    },
  });
  await assert.rejects(
    missingReceiptRepository.generateDesignCandidate(
      aiDesignApiFixture.sessionId,
      { strategyId: "direction-1", expectedVersion: 3 },
      idempotencyKey,
    ),
    (error) => isMobileApiError(error) && error.code === "AI_DESIGN_GENERATION_IDEMPOTENCY_RECEIPT_INVALID",
  );
  assert.equal(authorityReads, 0);

  const supersededReceiptRepository = createAiRepository({
    async request() { authorityReads += 1; return aiDesignApiFixture; },
    async requestWithMetadata() {
      return {
        data: { ...aiDesignApiFixture.generationJob, status: "processing", attemptCount: 1, startedAt: "2026-08-23T02:00:01.000Z", updatedAt: "2026-08-23T02:00:01.000Z", sessionId: aiDesignApiFixture.sessionId, sessionVersion: 4, strategy: aiDesignApiFixture.strategies[0] },
        status: 200,
        clientRequestId: "client-ai-design",
        requestId: "server-ai-design",
        traceId: "trace-ai-design",
        idempotencyKey,
        idempotencyReplayed: true,
      };
    },
  });
  await assert.rejects(
    supersededReceiptRepository.generateDesignCandidate(
      aiDesignApiFixture.sessionId,
      { strategyId: "direction-1", expectedVersion: 3 },
      idempotencyKey,
    ),
    (error) => isMobileApiError(error) && error.code === "AI_DESIGN_GENERATION_RECEIPT_SUPERSEDED",
  );
  assert.equal(authorityReads, 0);

  const driftedAuthorityRepository = createAiRepository({
    async request() {
      return {
        ...aiDesignApiFixture,
        finalDesign: { ...aiDesignApiFixture.finalDesign, pendingStrategyId: "direction-2" },
      };
    },
    async requestWithMetadata() {
      return {
        data: {
          ...aiDesignApiFixture.generationJob,
          sessionId: aiDesignApiFixture.sessionId,
          sessionVersion: 4,
          strategy: aiDesignApiFixture.strategies[0],
        },
        status: 200,
        clientRequestId: "client-ai-design",
        requestId: "server-ai-design",
        traceId: "trace-ai-design",
        idempotencyKey,
        idempotencyReplayed: true,
      };
    },
  });
  await assert.rejects(
    driftedAuthorityRepository.generateDesignCandidate(
      aiDesignApiFixture.sessionId,
      { strategyId: "direction-1", expectedVersion: 3 },
      idempotencyKey,
    ),
    (error) => isMobileApiError(error) && error.code === "AI_DESIGN_GENERATION_AUTHORITY_MISMATCH",
  );
});

test("retries a mobile design only through a verified receipt and exact session authority", async () => {
  const requests = [];
  const retryKey = "83000000-0000-4000-8000-000000000003";
  const retriedJob = { ...aiDesignApiFixture.generationJob, status: "queued", imageUrl: null };
  const authorityFixture = {
    ...aiDesignApiFixture,
    version: 5,
    generationJob: retriedJob,
    finalDesign: { ...aiDesignApiFixture.finalDesign, status: "generating" },
  };
  const repository = createAiRepository({
    async request(path, options) {
      requests.push({ path, options });
      return authorityFixture;
    },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return {
        data: { ...retriedJob, sessionId: aiDesignApiFixture.sessionId, sessionVersion: 5 },
        status: 202,
        clientRequestId: "client-ai-design-retry",
        requestId: "server-ai-design-retry",
        traceId: "trace-ai-design-retry",
        idempotencyKey: retryKey,
        idempotencyReplayed: false,
      };
    },
  });

  const authority = await repository.retryDesignCandidate(aiDesignApiFixture.sessionId, {
    generationId: aiDesignApiFixture.generationJob.generationId,
    expectedVersion: 4,
    billingPriceVersion: aiDesignApiFixture.generationJob.billing.priceVersion,
  }, retryKey);

  assert.equal(authority.version, 5);
  assert.equal(authority.generationJob?.id, aiDesignApiFixture.generationJob.generationId);
  assert.equal(requests[0].path, `/api/ai/design/sessions/${aiDesignApiFixture.sessionId}/retry`);
  assert.equal(requests[0].options.auth, "required");
  assert.equal(requests[0].options.idempotencyKey, retryKey);
  assert.equal(requests[0].options.body.idempotency_key, retryKey);
  assert.equal(requests[0].options.body.expected_version, 4);
  assert.equal(requests[0].options.body.generationId, aiDesignApiFixture.generationJob.generationId);
  assert.notEqual(requests[0].options.replayPolicy, "never");
  assert.deepEqual(requests[1], {
    path: `/api/ai/design/sessions/${aiDesignApiFixture.sessionId}`,
    options: { auth: "required" },
  });

  let authorityReads = 0;
  const missingReceiptRepository = createAiRepository({
    async request() {
      authorityReads += 1;
      return authorityFixture;
    },
    async requestWithMetadata() {
      return {
        data: { ...retriedJob, sessionId: aiDesignApiFixture.sessionId, sessionVersion: 5 },
        status: 202,
        clientRequestId: "client-ai-design-retry",
        requestId: "server-ai-design-retry",
        traceId: "trace-ai-design-retry",
        idempotencyKey: null,
        idempotencyReplayed: null,
      };
    },
  });
  await assert.rejects(
    missingReceiptRepository.retryDesignCandidate(aiDesignApiFixture.sessionId, {
      generationId: aiDesignApiFixture.generationJob.generationId,
      expectedVersion: 4,
      billingPriceVersion: aiDesignApiFixture.generationJob.billing.priceVersion,
    }, retryKey),
    (error) => isMobileApiError(error) && error.code === "AI_DESIGN_RETRY_IDEMPOTENCY_RECEIPT_INVALID",
  );
  assert.equal(authorityReads, 0);
});

test("applies a mobile design only through a verified receipt and exact completed-session authority", async () => {
  const requests = [];
  const applyKey = "84000000-0000-4000-8000-000000000004";
  const generationId = aiDesignApiFixture.generationJob.generationId;
  const appliedJob = {
    ...aiDesignApiFixture.generationJob,
    status: "completed",
    imageUrl: "https://assets.example.com/applied-design.webp",
    retryable: false,
    completedAt: "2026-08-23T02:03:00.000Z",
  };
  const appliedSession = {
    ...aiDesignApiFixture,
    currentStage: "completed",
    status: "completed",
    version: 5,
    generationJob: appliedJob,
    finalDesign: {
      ...aiDesignApiFixture.finalDesign,
      status: "completed",
      generationId,
      appliedGenerationId: generationId,
      activeGenerationId: null,
      imageUrl: appliedJob.imageUrl,
    },
  };
  const repository = createAiRepository({
    async request(path, options) {
      requests.push({ path, options });
      return appliedSession;
    },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return {
        data: appliedSession,
        status: 200,
        clientRequestId: "client-ai-design-apply",
        requestId: "server-ai-design-apply",
        traceId: "trace-ai-design-apply",
        idempotencyKey: applyKey,
        idempotencyReplayed: false,
      };
    },
  });

  const authority = await repository.applyDesignCandidate(aiDesignApiFixture.sessionId, {
    generationId,
    expectedVersion: 4,
  }, applyKey);
  assert.equal(authority.status, "completed");
  assert.equal(authority.generationJob?.status, "succeeded");
  assert.equal(requests[0].path, `/api/ai/design/sessions/${aiDesignApiFixture.sessionId}/apply`);
  assert.equal(requests[0].options.idempotencyKey, applyKey);
  assert.equal(requests[0].options.body.idempotency_key, applyKey);
  assert.equal(requests[0].options.body.expected_version, 4);
  assert.deepEqual(requests[1], {
    path: `/api/ai/design/sessions/${aiDesignApiFixture.sessionId}`,
    options: { auth: "required" },
  });

  let authorityReads = 0;
  const missingReceiptRepository = createAiRepository({
    async request() {
      authorityReads += 1;
      return appliedSession;
    },
    async requestWithMetadata() {
      return { data: appliedSession, status: 200, clientRequestId: "client-ai-design-apply", requestId: "server-ai-design-apply", traceId: "trace-ai-design-apply", idempotencyKey: null, idempotencyReplayed: null };
    },
  });
  await assert.rejects(
    missingReceiptRepository.applyDesignCandidate(aiDesignApiFixture.sessionId, { generationId, expectedVersion: 4 }, applyKey),
    (error) => isMobileApiError(error) && error.code === "AI_DESIGN_APPLY_IDEMPOTENCY_RECEIPT_INVALID",
  );
  assert.equal(authorityReads, 0);
});

test("cancels a mobile design only through a verified receipt and exact session authority", async () => {
  const requests = [];
  const cancelKey = "85000000-0000-4000-8000-000000000005";
  const generationId = aiDesignApiFixture.generationJob.generationId;
  const cancelledSession = {
    ...aiDesignApiFixture,
    version: 5,
    generationJob: { ...aiDesignApiFixture.generationJob, status: "cancelled", retryable: false, cancelRequestedAt: "2026-08-23T02:03:00.000Z", completedAt: "2026-08-23T02:03:00.000Z" },
    finalDesign: { ...aiDesignApiFixture.finalDesign, status: "cancelled", cancelledGenerationId: generationId, activeGenerationId: null },
  };
  const repository = createAiRepository({
    async request(path, options) { requests.push({ path, options });return cancelledSession; },
    async requestWithMetadata(path, options) { requests.push({ path, options });return { data: cancelledSession, status: 200, clientRequestId: "client-ai-design-cancel", requestId: "server-ai-design-cancel", traceId: "trace-ai-design-cancel", idempotencyKey: cancelKey, idempotencyReplayed: false }; },
  });
  const authority = await repository.cancelDesignCandidate(aiDesignApiFixture.sessionId, { generationId, expectedVersion: 4 }, cancelKey);
  assert.equal(authority.generationJob?.status, "cancelled");
  assert.equal(requests[0].path, `/api/ai/design/sessions/${aiDesignApiFixture.sessionId}/cancel`);
  assert.equal(requests[0].options.idempotencyKey, cancelKey);
  assert.equal(requests[0].options.body.idempotency_key, cancelKey);
  assert.equal(requests[0].options.body.generationId, generationId);
  assert.deepEqual(requests[1], { path: `/api/ai/design/sessions/${aiDesignApiFixture.sessionId}`, options: { auth: "required" } });

  let authorityReads = 0;
  const missingReceiptRepository = createAiRepository({
    async request() { authorityReads += 1;return cancelledSession; },
    async requestWithMetadata() { return { data: cancelledSession, status: 200, clientRequestId: "client-ai-design-cancel", requestId: "server-ai-design-cancel", traceId: "trace-ai-design-cancel", idempotencyKey: null, idempotencyReplayed: null }; },
  });
  await assert.rejects(missingReceiptRepository.cancelDesignCandidate(aiDesignApiFixture.sessionId, { generationId, expectedVersion: 4 }, cancelKey), (error) => isMobileApiError(error) && error.code === "AI_DESIGN_CANCEL_IDEMPOTENCY_RECEIPT_INVALID");
  assert.equal(authorityReads, 0);
});

test("resets a mobile design only through a terminal-target receipt and exact session authority", async () => {
  const requests=[],resetKey="86000000-0000-4000-8000-000000000006",generationId=aiDesignApiFixture.generationJob.generationId,resetSession={...aiDesignApiFixture,version:6,status:"active",currentStage:"strategy_generation",finalDesign:{},generationJob:null},receipt={...resetSession,resetFromGenerationId:generationId,resetFromGenerationStatus:"cancelled"};
  const repository=createAiRepository({
    async request(path,options){requests.push({path,options});return resetSession;},
    async requestWithMetadata(path,options){requests.push({path,options});return{data:receipt,status:200,clientRequestId:"client-ai-design-reset",requestId:"server-ai-design-reset",traceId:"trace-ai-design-reset",idempotencyKey:resetKey,idempotencyReplayed:false};},
  });
  const authority=await repository.resetDesignCandidate(aiDesignApiFixture.sessionId,{generationId,expectedVersion:5},resetKey);assert.equal(authority.stage,"strategy_generation");assert.equal(authority.generationJob,null);assert.equal(requests[0].path,`/api/ai/design/sessions/${aiDesignApiFixture.sessionId}/reset`);assert.equal(requests[0].options.idempotencyKey,resetKey);assert.equal(requests[0].options.body.generationId,generationId);assert.deepEqual(requests[1],{path:`/api/ai/design/sessions/${aiDesignApiFixture.sessionId}`,options:{auth:"required"}});
  let authorityReads=0;const missingReceiptRepository=createAiRepository({async request(){authorityReads+=1;return resetSession;},async requestWithMetadata(){return{data:receipt,status:200,clientRequestId:"client-ai-design-reset",requestId:"server-ai-design-reset",traceId:"trace-ai-design-reset",idempotencyKey:null,idempotencyReplayed:null};}});await assert.rejects(missingReceiptRepository.resetDesignCandidate(aiDesignApiFixture.sessionId,{generationId,expectedVersion:5},resetKey),(error)=>isMobileApiError(error)&&error.code==="AI_DESIGN_RESET_IDEMPOTENCY_RECEIPT_INVALID");assert.equal(authorityReads,0);
});

test("updates mobile design intent only through an exact-version receipt and authority read",async()=>{
  const requests=[],intentKey="87000000-0000-4000-8000-000000000007",intent={prompt:"纪念一次远行",history:[{role:"user",content:"银蓝材质"}],updatedAt:"2026-09-03T01:00:00.000Z"},intentSession={...aiDesignApiFixture,version:2,status:"active",currentStage:"strategy_generation",intent,strategies:[],finalDesign:{},generationJob:null},repository=createAiRepository({async request(path,options){requests.push({path,options});return intentSession;},async requestWithMetadata(path,options){requests.push({path,options});return{data:intentSession,status:200,clientRequestId:"client-ai-design-intent",requestId:"server-ai-design-intent",traceId:"trace-ai-design-intent",idempotencyKey:intentKey,idempotencyReplayed:false};}});
  const authority=await repository.analyzeDesignIntent(aiDesignApiFixture.sessionId,{prompt:"纪念一次远行",history:[{role:"user",content:"银蓝材质"}],expectedVersion:1},intentKey);assert.equal(authority.version,2);assert.equal(authority.strategies.length,0);assert.equal(requests[0].path,`/api/ai/design/sessions/${aiDesignApiFixture.sessionId}/intent`);assert.equal(requests[0].options.idempotencyKey,intentKey);assert.equal(requests[0].options.body.idempotency_key,intentKey);assert.deepEqual(requests[1],{path:`/api/ai/design/sessions/${aiDesignApiFixture.sessionId}`,options:{auth:"required"}});
  let authorityReads=0;const missingReceiptRepository=createAiRepository({async request(){authorityReads+=1;return intentSession;},async requestWithMetadata(){return{data:intentSession,status:200,clientRequestId:"client-ai-design-intent",requestId:"server-ai-design-intent",traceId:"trace-ai-design-intent",idempotencyKey:null,idempotencyReplayed:null};}});await assert.rejects(missingReceiptRepository.analyzeDesignIntent(aiDesignApiFixture.sessionId,{prompt:"纪念一次远行",history:[{role:"user",content:"银蓝材质"}],expectedVersion:1},intentKey),(error)=>isMobileApiError(error)&&error.code==="AI_DESIGN_INTENT_IDEMPOTENCY_RECEIPT_INVALID");assert.equal(authorityReads,0);
});

test("updates mobile design strategies only through an exact-version receipt and authority read",async()=>{
  const requests=[],strategyKey="88000000-0000-4000-8000-000000000008",strategies=[{id:"direction-1",title:"结构表达"},{id:"direction-2",title:"材质叙事"},{id:"direction-3",title:"专属符号"}],strategySession={...aiDesignApiFixture,version:3,status:"active",currentStage:"strategy_generation",intent:{prompt:"纪念一次远行",history:[],updatedAt:"2026-09-03T01:00:00.000Z"},strategies,finalDesign:{},generationJob:null},repository=createAiRepository({async request(path,options){requests.push({path,options});return strategySession;},async requestWithMetadata(path,options){requests.push({path,options});return{data:strategySession,status:200,clientRequestId:"client-ai-design-strategies",requestId:"server-ai-design-strategies",traceId:"trace-ai-design-strategies",idempotencyKey:strategyKey,idempotencyReplayed:false};}});
  const authority=await repository.generateDesignStrategies(aiDesignApiFixture.sessionId,{expectedVersion:2},strategyKey);assert.equal(authority.version,3);assert.equal(authority.strategies.length,3);assert.equal(requests[0].path,`/api/ai/design/sessions/${aiDesignApiFixture.sessionId}/strategies`);assert.equal(requests[0].options.idempotencyKey,strategyKey);assert.equal(requests[0].options.body.idempotency_key,strategyKey);assert.deepEqual(requests[1],{path:`/api/ai/design/sessions/${aiDesignApiFixture.sessionId}`,options:{auth:"required"}});
  let authorityReads=0;const missingReceiptRepository=createAiRepository({async request(){authorityReads+=1;return strategySession;},async requestWithMetadata(){return{data:strategySession,status:200,clientRequestId:"client-ai-design-strategies",requestId:"server-ai-design-strategies",traceId:"trace-ai-design-strategies",idempotencyKey:null,idempotencyReplayed:null};}});await assert.rejects(missingReceiptRepository.generateDesignStrategies(aiDesignApiFixture.sessionId,{expectedVersion:2},strategyKey),(error)=>isMobileApiError(error)&&error.code==="AI_DESIGN_STRATEGIES_IDEMPOTENCY_RECEIPT_INVALID");assert.equal(authorityReads,0);
});

test("rejects non-200 receipts for every AI state mutation before authority reads", async () => {
  const sessionId = aiDesignApiFixture.sessionId;
  const generationId = aiDesignApiFixture.generationJob.generationId;
  const cases = [
    { key: "91000000-0000-4000-8000-000000000001", code: "AI_DESIGN_INTENT_IDEMPOTENCY_RECEIPT_INVALID", run: repository => repository.analyzeDesignIntent(sessionId, { prompt: "远行", history: [], expectedVersion: 1 }, "91000000-0000-4000-8000-000000000001") },
    { key: "91000000-0000-4000-8000-000000000002", code: "AI_DESIGN_STRATEGIES_IDEMPOTENCY_RECEIPT_INVALID", run: repository => repository.generateDesignStrategies(sessionId, { expectedVersion: 2 }, "91000000-0000-4000-8000-000000000002") },
    { key: "91000000-0000-4000-8000-000000000003", code: "AI_DESIGN_APPLY_IDEMPOTENCY_RECEIPT_INVALID", run: repository => repository.applyDesignCandidate(sessionId, { generationId, expectedVersion: 4 }, "91000000-0000-4000-8000-000000000003") },
    { key: "91000000-0000-4000-8000-000000000004", code: "AI_DESIGN_CANCEL_IDEMPOTENCY_RECEIPT_INVALID", run: repository => repository.cancelDesignCandidate(sessionId, { generationId, expectedVersion: 4 }, "91000000-0000-4000-8000-000000000004") },
    { key: "91000000-0000-4000-8000-000000000005", code: "AI_DESIGN_RESET_IDEMPOTENCY_RECEIPT_INVALID", run: repository => repository.resetDesignCandidate(sessionId, { generationId, expectedVersion: 5 }, "91000000-0000-4000-8000-000000000005") },
    { key: "91000000-0000-4000-8000-000000000006", code: "AI_DISPLAY_CANCEL_IDEMPOTENCY_RECEIPT_INVALID", run: repository => repository.cancelDisplaySession(aiDisplayApiFixture.sessionId, 1, "91000000-0000-4000-8000-000000000006") },
    { key: "91000000-0000-4000-8000-000000000007", code: "AI_GENERATION_CANCEL_IDEMPOTENCY_RECEIPT_INVALID", run: repository => repository.requestGenerationCancellation(generationId, "queued", 0, "91000000-0000-4000-8000-000000000007") },
  ];

  for (const item of cases) {
    let authorityReads = 0;
    const traceId = `trace-${item.code.toLowerCase()}`;
    const repository = createAiRepository({
      async request() {
        authorityReads += 1;
        return {};
      },
      async requestWithMetadata() {
        return { data: {}, status: 202, clientRequestId: "client-ai-state", requestId: "server-ai-state", traceId, idempotencyKey: item.key, idempotencyReplayed: false };
      },
    });
    await assert.rejects(item.run(repository), error => (
      isMobileApiError(error)
      && error.code === item.code
      && error.traceId === traceId
    ));
    assert.equal(authorityReads, 0);
  }
});

test("applies the live-provider requirement to jobs nested in display sessions", async () => {
  const repository = createAiRepository({
    async request() {
      return {
        ...aiDisplayApiFixture,
        angles: { front: { ...aiJobApiFixture, mode: "demo" } },
      };
    },
  });

  await assert.rejects(
    repository.getDisplaySession(aiDisplayApiFixture.sessionId),
    (error) => {
      assert.equal(isMobileApiError(error), true);
      assert.equal(error.code, "AI_PROVIDER_DEMO_MODE_FORBIDDEN");
      return true;
    },
  );
});

test("binds protected AI reads and nested jobs to their exact request scope", async () => {
  const other="89000000-0000-4000-8000-000000000009";
  const cases=[
    {code:"AI_GENERATION_READ_TARGET_MISMATCH",run:()=>createAiRepository({async request(){return{...aiJobApiFixture,generationId:other};}}).getGeneration(aiJobApiFixture.generationId)},
    {code:"AI_DESIGN_SESSION_READ_TARGET_MISMATCH",run:()=>createAiRepository({async request(){return{...aiDesignApiFixture,sessionId:other};}}).getDesignSession(aiDesignApiFixture.sessionId)},
    {code:"AI_DISPLAY_SESSION_READ_TARGET_MISMATCH",run:()=>createAiRepository({async request(){return{...aiDisplayApiFixture,sessionId:other};}}).getDisplaySession(aiDisplayApiFixture.sessionId)},
    {code:"AI_DISPLAY_LATEST_SCOPE_MISMATCH",run:()=>createAiRepository({async request(){return{...aiDisplayApiFixture,workKey:"other-work"};}}).getLatestDisplaySession(aiDisplayApiFixture.workKey)},
  ];
  for(const item of cases)await assert.rejects(item.run,(error)=>isMobileApiError(error)&&error.code===item.code&&error.retryable===false);
  assert.throws(()=>decodeAiDesignSession({...aiDesignApiFixture,finalDesign:{...aiDesignApiFixture.finalDesign,activeGenerationId:other}}),(error)=>isMobileApiError(error)&&error.code==="INVALID_AI_API_RESPONSE"&&error.details.path==="designSession.authority");
  assert.throws(()=>decodeAiDisplaySession({...aiDisplayApiFixture,generationIds:{front:other}}),(error)=>isMobileApiError(error)&&error.code==="INVALID_AI_API_RESPONSE"&&error.details.path==="displaySession.authority");
  assert.throws(()=>decodeAiDisplaySession({...aiDisplayApiFixture,generationIds:{...aiDisplayApiFixture.generationIds,diagonal:other}}),(error)=>isMobileApiError(error)&&error.code==="INVALID_AI_API_RESPONSE"&&error.details.path==="displaySession.generationIds");
});

test("binds AI display admission intents in both header and body for safe replay", async () => {
  const requests = [];
  let authority = aiDisplayApiFixture;
  const repository = createAiRepository({
    async request(path, options) {
      requests.push({ path, options });
      return authority;
    },
    async requestWithMetadata(path, options) {
      requests.push({ path, options });
      const angle = path.includes("/angles/side") ? "side" : "front";
      authority = { ...authority,generationIds:{ ...authority.generationIds,[angle]:options.idempotencyKey },angles:{...authority.angles,[angle]:{...aiJobApiFixture,generationId:options.idempotencyKey}} };
      return { data:authority,status:202,clientRequestId:"client-ai-display",requestId:"server-ai-display",traceId:"trace-ai-display",idempotencyKey:options.idempotencyKey,idempotencyReplayed:false };
    },
  });
  const createKey = "81000000-0000-4000-8000-000000000001";
  const angleKey = "81000000-0000-4000-8000-000000000002";
  await repository.createDisplaySession({
    workKey: aiDisplayApiFixture.workKey,
    title: aiDisplayApiFixture.title,
    productType: aiDisplayApiFixture.productType,
    subjectKind: aiDisplayApiFixture.subjectKind,
    scenePreset: aiDisplayApiFixture.scenePreset,
    generationInput: aiGenerationInput,
  }, createKey);
  await repository.queueDisplayAngle(aiDisplayApiFixture.sessionId, "side", angleKey);
  assert.equal(requests[0].options.idempotencyKey, createKey);
  assert.equal(requests[0].options.body.idempotency_key, createKey);
  assert.notEqual(requests[0].options.replayPolicy, "never");
  assert.deepEqual(requests[1], { path:`/api/ai/display/sessions/${aiDisplayApiFixture.sessionId}`,options:{ auth:"required" } });
  assert.equal(requests[2].options.idempotencyKey, angleKey);
  assert.equal(requests[2].options.body.idempotency_key, angleKey);
  assert.notEqual(requests[2].options.replayPolicy, "never");
  assert.deepEqual(requests[3], { path:`/api/ai/display/sessions/${aiDisplayApiFixture.sessionId}`,options:{ auth:"required" } });
});

test("rejects AI display success without a verifiable idempotency receipt", async () => {
  let authorityReads = 0;
  const repository = createAiRepository({
    async request() {
      authorityReads += 1;
      return aiDisplayApiFixture;
    },
    async requestWithMetadata() {
      return {
        data: aiDisplayApiFixture,
        status: 202,
        clientRequestId: "client-ai-display",
        requestId: "server-ai-display",
        traceId: "trace-ai-display",
        idempotencyKey: null,
        idempotencyReplayed: null,
      };
    },
  });

  await assert.rejects(repository.createDisplaySession({
    workKey: aiDisplayApiFixture.workKey,
    title: aiDisplayApiFixture.title,
    productType: aiDisplayApiFixture.productType,
    subjectKind: aiDisplayApiFixture.subjectKind,
    scenePreset: aiDisplayApiFixture.scenePreset,
    generationInput: aiGenerationInput,
  }, "81000000-0000-4000-8000-000000000003"), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "AI_DISPLAY_IDEMPOTENCY_RECEIPT_INVALID");
    return true;
  });
  assert.equal(authorityReads, 0);

  const mismatchedStatus = createAiRepository({
    async request() {
      authorityReads += 1;
      return aiDisplayApiFixture;
    },
    async requestWithMetadata(_path, options) {
      return {
        data: aiDisplayApiFixture,
        status: 202,
        clientRequestId: "client-ai-display",
        requestId: "server-ai-display",
        traceId: "trace-ai-display-status",
        idempotencyKey: options.idempotencyKey,
        idempotencyReplayed: true,
      };
    },
  });
  await assert.rejects(mismatchedStatus.createDisplaySession({
    workKey: aiDisplayApiFixture.workKey,
    title: aiDisplayApiFixture.title,
    productType: aiDisplayApiFixture.productType,
    subjectKind: aiDisplayApiFixture.subjectKind,
    scenePreset: aiDisplayApiFixture.scenePreset,
    generationInput: aiGenerationInput,
  }, "81000000-0000-4000-8000-000000000004"), (error) => (
    isMobileApiError(error)
    && error.code === "AI_DISPLAY_IDEMPOTENCY_RECEIPT_INVALID"
    && error.traceId === "trace-ai-display-status"
  ));
  assert.equal(authorityReads, 0);
});

test("cancels an AI display session through one caller-owned exact-version receipt and authority read",async()=>{
  const requests=[],cancelKey="81000000-0000-4000-8000-000000000005",receipt={...aiDisplayApiFixture,version:2,status:"cancelled",angles:{front:{...aiJobApiFixture,status:"cancel_requested",attemptCount:1,startedAt:"2026-09-03T03:59:00.000Z",cancelRequestedAt:"2026-09-03T04:00:00.000Z"}},completedAt:"2026-09-03T04:00:00.000Z"},authority={...receipt,angles:{front:{...aiJobApiFixture,status:"cancelled",attemptCount:1,cancelRequestedAt:"2026-09-03T04:00:00.000Z",completedAt:"2026-09-03T04:00:01.000Z",retryable:false}}},repository=createAiRepository({async request(path,options){requests.push({path,options});return authority;},async requestWithMetadata(path,options){requests.push({path,options});return{data:receipt,status:200,clientRequestId:"client-display-cancel",requestId:"server-display-cancel",traceId:"trace-display-cancel",idempotencyKey:cancelKey,idempotencyReplayed:false};}});
  await assert.doesNotReject(async()=>{const result=await repository.cancelDisplaySession(aiDisplayApiFixture.sessionId,1,cancelKey);assert.equal(result.version,2);assert.equal(result.status,"cancelled");assert.equal(result.angles.front.status,"cancelled");});assert.equal(requests[0].options.idempotencyKey,cancelKey);assert.deepEqual(requests[0].options.body,{expected_version:1,idempotency_key:cancelKey});assert.deepEqual(requests[1],{path:`/api/ai/display/sessions/${aiDisplayApiFixture.sessionId}`,options:{auth:"required"}});
  let authorityReads=0;const missingReceipt=createAiRepository({async request(){authorityReads+=1;return authority;},async requestWithMetadata(){return{data:receipt,status:200,clientRequestId:"client-display-cancel",requestId:"server-display-cancel",traceId:"trace-display-cancel",idempotencyKey:null,idempotencyReplayed:null};}});await assert.rejects(missingReceipt.cancelDisplaySession(aiDisplayApiFixture.sessionId,1,cancelKey),(error)=>isMobileApiError(error)&&error.code==="AI_DISPLAY_CANCEL_IDEMPOTENCY_RECEIPT_INVALID");assert.equal(authorityReads,0);
});

test("cancels one exact AI generation attempt through a caller-owned receipt and authority read", async () => {
  const requests = [], cancelKey = "82000000-0000-4000-8000-000000000006";
  const receipt = { ...aiJobApiFixture, status:"cancel_requested", attemptCount:1, startedAt:"2026-09-03T04:59:00.000Z", cancelRequestedAt:"2026-09-03T05:00:00.000Z" };
  const authority = { ...receipt, status:"cancelled", completedAt:"2026-09-03T05:00:01.000Z", retryable:false };
  const repository = createAiRepository({
    async request(path, options) { requests.push({ path, options });return authority; },
    async requestWithMetadata(path, options) { requests.push({ path, options });return{data:receipt,status:200,clientRequestId:"client-generation-cancel",requestId:"server-generation-cancel",traceId:"trace-generation-cancel",idempotencyKey:cancelKey,idempotencyReplayed:false}; },
  });
  const cancelled = await repository.requestGenerationCancellation(aiJobApiFixture.generationId,"running",1,cancelKey);
  assert.equal(cancelled.status,"cancelled");assert.equal(cancelled.attemptCount,1);assert.equal(requests[0].options.idempotencyKey,cancelKey);assert.deepEqual(requests[0].options.body,{expected_status:"processing",expected_attempt_count:1,idempotency_key:cancelKey});assert.notEqual(requests[0].options.replayPolicy,"never");assert.deepEqual(requests[1],{path:`/api/ai/generations/${aiJobApiFixture.generationId}`,options:{auth:"required"}});
  let authorityReads=0;const missingReceipt=createAiRepository({async request(){authorityReads+=1;return authority;},async requestWithMetadata(){return{data:receipt,status:200,clientRequestId:"client-generation-cancel",requestId:"server-generation-cancel",traceId:"trace-generation-cancel",idempotencyKey:null,idempotencyReplayed:null};}});await assert.rejects(missingReceipt.requestGenerationCancellation(aiJobApiFixture.generationId,"running",1,cancelKey),(error)=>isMobileApiError(error)&&error.code==="AI_GENERATION_CANCEL_IDEMPOTENCY_RECEIPT_INVALID");assert.equal(authorityReads,0);
});

test("polls AI jobs with bounded backoff without manufacturing a client-side failure", async () => {
  const initialJob = decodeAiGenerationJob(aiJobApiFixture);
  const runningJob = decodeAiGenerationJob({
    ...aiJobApiFixture,
    status: "processing",
    startedAt: "2026-08-23T02:01:00.000Z",
    attemptCount: 1,
  });
  const succeededJob = decodeAiGenerationJob({
    ...aiJobApiFixture,
    status: "completed",
    imageUrl: "https://assets.example.com/result.png",
    completedAt: "2026-08-23T02:02:00.000Z",
    retryable: false,
    attemptCount: 1,
  });
  const delays = [];
  const states = [runningJob, succeededJob];
  const activeController = new AbortController();
  const terminal = await pollAiGeneration({
    initialJob,
    load: async () => states.shift(),
    wait: async (delay) => { delays.push(delay); },
    signal: activeController.signal,
    maximumPolls: 4,
  });
  assert.equal(terminal.status, "terminal");
  assert.equal(terminal.job.status, "succeeded");
  assert.deepEqual(delays, [1_000, 1_600]);

  const paused = await pollAiGeneration({
    initialJob,
    load: async () => runningJob,
    wait: async () => {},
    signal: activeController.signal,
    maximumPolls: 2,
  });
  assert.deepEqual({ status: paused.status, reason: paused.reason, jobStatus: paused.job.status }, {
    status: "paused",
    reason: "attempt-limit",
    jobStatus: "running",
  });
});

test("decodes the frozen Agent manifest without promoting pre-integration capabilities", () => {
  const manifest = decodeMobileAgentIntegrationManifest(mobileAgentManifestFixture);

  assert.equal(manifest.contractVersion, "1.0.0");
  assert.equal(manifest.releaseScope, "pre_integration_only");
  assert.equal(manifest.realUserTrafficAllowed, false);
  assert.equal(manifest.taskControls.cancel.availability, "contract_only");
  assert.equal(manifest.taskControls.resume.newTaskIdRequired, true);
  assert.equal(manifest.billing.authoritativeOwner, "app_account_service");
  assert.equal(manifest.assetPolicy.inlineDataAllowed, false);
  assert.equal(manifest.orchestration.promptOnlyDisplayForbidden, true);
  assert.equal(manifest.capabilities.closedBeta.length, 6);
  assert.equal(manifest.capabilities.appReadyCategoryIds.length, 0);
  assert.equal(manifest.capabilities.referenceUnderstanding.creativeAgentMode, "presence_signal_only");

  assert.equal(resolveMobileAgentCategoryRelease(manifest, "apparel.ski_apparel").level, "closed_beta");
  assert.equal(resolveMobileAgentCategoryRelease(manifest, "device_accessory.earbud_case").level, "concept_test");
  assert.equal(resolveMobileAgentCategoryRelease(manifest, "unknown.category").level, "unregistered");
  assert.equal(canClaimMobileAgentProductionReady(manifest, "apparel.ski_apparel"), false);
});

test("fails visibly when Agent capability claims exceed the frozen contract", () => {
  const unsafeManifests = [
    {
      ...mobileAgentManifestFixture,
      real_user_traffic_allowed: true,
    },
    {
      ...mobileAgentManifestFixture,
      orchestration: {
        ...mobileAgentManifestFixture.orchestration,
        prompt_only_display_forbidden: false,
      },
    },
    {
      ...mobileAgentManifestFixture,
      capabilities: {
        ...mobileAgentManifestFixture.capabilities,
        reference_understanding: {
          ...mobileAgentManifestFixture.capabilities.reference_understanding,
          verified_semantic_vision_available: true,
        },
      },
    },
  ];

  for (const manifest of unsafeManifests) {
    assert.throws(() => decodeMobileAgentIntegrationManifest(manifest), (error) => {
      assert.equal(isMobileApiError(error), true);
      assert.equal(error.code, "INVALID_MOBILE_AGENT_CONTRACT_RESPONSE");
      return true;
    });
  }
});

test("accepts only the frozen Agent schema bundle and its required model names", () => {
  const schemas = decodeMobileAgentSchemaBundle(mobileAgentSchemaFixture);
  assert.equal(schemas.contractVersion, "1.0.0");
  assert.equal(schemas.createTaskRequest.title, "MobileCreateTaskRequest");
  assert.equal(schemas.taskSnapshot.title, "MobileTaskSnapshot");
  assert.equal(schemas.confirmedDesignRecordInternal.title, "ConfirmedDesignRecord");

  assert.throws(() => decodeMobileAgentSchemaBundle({
    ...mobileAgentSchemaFixture,
    task_snapshot: { title: "LegacyTask", type: "object" },
  }), (error) => {
    assert.equal(isMobileApiError(error), true);
    assert.equal(error.code, "INVALID_MOBILE_AGENT_CONTRACT_RESPONSE");
    return true;
  });
});

test("keeps consumer Agent copy within the verified reference and production capability", async () => {
  const createScreen = await readFile(new URL("../src/features/create/CreateScreen.tsx", import.meta.url), "utf8");
  const createConversation = await readFile(new URL("../src/features/create/CreateConversation.tsx", import.meta.url), "utf8");
  const createPanels = await readFile(new URL("../src/features/create/CreatePanels.tsx", import.meta.url), "utf8");
  const studio = await readFile(new URL("../src/features/studio/StudioScreen.tsx", import.meta.url), "utf8");
  // The demo AI-results / created-product / production-check flow was removed (E6, user-approved 2026-10-28).
  await assert.rejects(readFile(new URL("../src/features/creation/CreationFlowScreen.tsx", import.meta.url), "utf8"));
  const copy = `${createScreen}\n${createConversation}\n${createPanels}\n${studio}`;

  assert.match(createScreen, /三个设计方向，选一个开始生成。", concepts: createConcepts/);
  assert.match(createScreen, /designer\.chooseConcept\(live\.terms\?\.creative\.priceVersion, concept\.id\)/);
  assert.doesNotMatch(createScreen, /可生产的设计方向/);
  assert.match(createPanels, /参考图演示/);
  assert.match(createPanels, /请用文字补充想保留的颜色、材质或氛围/);
  assert.doesNotMatch(copy, /帮助 AI 理解颜色、材质与氛围|已自动识别|已自动理解/);
  const creditRead = await readFile(new URL("../src/features/create/useCreationCredits.ts", import.meta.url), "utf8");
  const creditCopy = await readFile(new URL("../src/shared/messages/creationDrafts.ts", import.meta.url), "utf8");
  const wallet = await readFile(new URL("../src/features/profile/ProfileDestinations.tsx", import.meta.url), "utf8");
  assert.match(wallet, /useCreationCredits\(client, Boolean\(binding\) && gate\.active/);
  assert.match(creditRead, /client\.credits\(\)/);
  assert.match(creditCopy, /remaining \?\? "—"/);
  assert.match(wallet, /credits === null \? copy\.quotaUnavailable : copy\.quota\.replace\("\{count\}", String\(credits\)\)/);
  assert.doesNotMatch(createConversation, /creationDraftCopy\.points\(|experience\.consumption\(/);
  assert.match(createPanels, /参考图演示/);
  assert.doesNotMatch(copy, /AI 额度已刷新，当前可用 12 次|当前可用 12 次/);
  const presentation = await readFile(new URL("../src/features/create/aiTaskPresentation.ts", import.meta.url), "utf8");
  assert.match(presentation, /return configuration\.status === "unavailable" && configuration\.reason === "configuration-missing";/);
  assert.match(createScreen, /localPreview=\{creationUsesLocalPreview\(mobileApiConfiguration\)\}/);
  assert.match(createScreen, /enabled: !localPreview && boundary\.status === "ready"/);
  assert.match(studio, /未生成真实试穿结果/);
  // The demo production check (fake scores) is gone with the demo flow; no consumer page claims a production check.
  assert.doesNotMatch(copy, /生产适配|生产检测|结构完整度/);
  assert.doesNotMatch(copy, /正面、侧面与背面视图已生成|当前材质与工艺可以进入生产|已自动保存到“我的创作”/);
});

test("blocks real Agent tasks until runtime, contract, billing, controls, and category are ready", () => {
  const manifest = decodeMobileAgentIntegrationManifest(mobileAgentManifestFixture);
  const assessment = assessMobileAgentTaskGate({
    manifest,
    runtimeReadiness: { status: "ready", scope: "ai" },
    categoryId: "apparel.ski_apparel",
  });

  assert.equal(assessment.status, "blocked");
  assert.equal(assessment.release.level, "closed_beta");
  assert.deepEqual(assessment.blockers, [
    "CONTRACT_PRE_INTEGRATION_ONLY",
    "REAL_USER_TRAFFIC_DISABLED",
    "PRODUCTION_UNAVAILABLE",
    "TASK_CONTROLS_CONTRACT_ONLY",
    "BILLING_CONTRACT_ONLY",
    "CATEGORY_CLOSED_BETA_ONLY",
  ]);

  const runtimeBlocked = assessMobileAgentTaskGate({
    manifest,
    runtimeReadiness: { status: "blocked", scope: "ai", blockers: [] },
    categoryId: "unknown.category",
  });
  assert.equal(runtimeBlocked.status, "blocked");
  assert.ok(runtimeBlocked.blockers.includes("AI_RUNTIME_NOT_READY"));
  assert.ok(runtimeBlocked.blockers.includes("CATEGORY_NOT_REGISTERED"));
});

test("keeps the modest typography refinement and shared touch-target contracts", async () => {
  const tokens = await readFile(new URL("../src/shared/theme/tokens.ts", import.meta.url), "utf8");
  const bottomEntryBar = await readFile(new URL("../src/shared/ui/BottomEntryBar.tsx", import.meta.url), "utf8");
  const primitives = await readFile(new URL("../src/shared/ui/Primitives.tsx", import.meta.url), "utf8");

  assert.match(tokens, /label:\s*\{[^}]*fontSize:\s*13[^}]*lineHeight:\s*20/s);
  assert.match(tokens, /minimum:\s*Platform\.OS === "android" \? 48 : 44/);
  assert.match(tokens, /standardNavigation:\s*250/);
  assert.match(tokens, /shareSheet:\s*280/);
  assert.doesNotMatch(bottomEntryBar, /label:\s*\{[^}]*fontSize:\s*10/s);
  assert.match(primitives, /hitSlop=\{touchTargets\.compactIconHitSlop\}/);
});

test("keeps auxiliary copy readable and structural icons platform-neutral", async () => {
  const tokens = await readFile(new URL("../src/shared/theme/tokens.ts", import.meta.url), "utf8");
  const profile = await readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  const notifications = await readFile(new URL("../src/features/profile/ProfileNotifications.tsx", import.meta.url), "utf8");
  const entries = await readdir(new URL("../src/", import.meta.url), { recursive: true });
  const sourceFiles = entries.filter((entry) => entry.endsWith(".ts") || entry.endsWith(".tsx"));
  const source = (await Promise.all(sourceFiles.map((entry) => readFile(new URL(`../src/${entry.replaceAll("\\", "/")}`, import.meta.url), "utf8")))).join("\n");

  assert.match(tokens, /muted: "#666666"/);
  assert.match(tokens, /utility:\s*\{[^}]*fontFamily: bodyFont[^}]*fontSize: 13[^}]*lineHeight: 20/s);
  assert.doesNotMatch(source, /\.\.\.typography\.utility, color: colors\.quiet/);
  assert.doesNotMatch(profile, /[\u{1F300}-\u{1FAFF}]/u);
  assert.match(profile, /accessibilityLabel="设置"[^\n]*<FigmaIcon name="settings"/);
  assert.match(notifications, /accessible=\{false\} style=\{\[styles\.icon/);
});

test("classifies protected commerce reads without cached or demo fallback", () => {
  assert.deepEqual(classifyCommerceReadFailure(new MobileApiError({
    kind: "authentication",
    code: "TOKEN_REJECTED",
    message: "登录已失效。",
    status: 401,
  })), {
    status: "authentication-required",
    code: "TOKEN_REJECTED",
    message: "登录已失效。",
    retryable: false,
    traceId: null,
  });
  assert.equal(classifyCommerceReadFailure(new MobileApiError({
    kind: "network",
    code: "NETWORK_UNAVAILABLE",
    message: "网络不可用。",
  })).status, "offline");
  assert.equal(classifyCommerceReadFailure(new MobileApiError({
    kind: "protocol",
    code: "INVALID_COMMERCE_API_RESPONSE",
    message: "协议错误。",
  })).status, "error");
});

test("reads protected cart and orders through one client and normalizes trusted asset URLs", async () => {
  const requests = [];
  const repository = createCommerceRepository({
    async request(path, options) {
      requests.push({ path, options });
      if (path === "/api/cart") {
        return {
          cart_version: checkoutFixture.expectedCartVersion,
          item_limit: 50,
          items: [{
            id: "70000000-0000-4000-8000-000000000001",
            product_id: checkoutFixture.items[0].productId,
            variant_id: checkoutFixture.items[0].variantId,
            quantity: 2,
            customization: {},
            products: {
              id: checkoutFixture.items[0].productId,
              name: "熔岩雪脊滑雪服",
              cover_url: "/assets/cart-cover.png",
              base_price: 1280,
              currency: "CNY",
              price_version: checkoutFixture.items[0].expectedPriceVersion,
            },
            created_at: "2026-08-23T00:00:00.000Z",
            updated_at: "2026-08-23T00:00:00.000Z",
          }],
        };
      }
      return { items: [orderSummaryApiFixture], next_cursor: "opaque+/next=", has_more: true };
    },
  }, { publicAssetOrigin: "https://api.example.com" });

  const [cart, page] = await Promise.all([repository.listCart(), repository.listOrderPage({ cursor: "opaque+/cursor=", limit: 5 })]);
  assert.equal(cart[0].product.coverUrl, "https://api.example.com/assets/cart-cover.png");
  assert.equal(page.items[0].firstItem.productImage, "https://api.example.com/assets/order-cover.png");
  assert.equal(page.nextCursor, "opaque+/next=");
  assert.deepEqual(requests.map(({ path, options }) => [path, options.auth]), [
    ["/api/cart", "required"],
    ["/api/orders?limit=5&cursor=opaque%2B%2Fcursor%3D", "required"],
  ]);
});

test("drops commerce read results when the protected session binding changes", async () => {
  const source = await readFile(new URL("../src/features/commerce/useCommerceReads.ts", import.meta.url), "utf8");
  assert.match(source, /createSessionBoundCommerceReadRepository/);
  assert.match(source, /resolveCommerceReadSession/);
  assert.match(source, /return \(\) => \{ active = false; \}/);
  assert.match(source, /isMobileApiError\(error\) && error\.status === 404/);
  assert.match(source, /type BoundRead/);
  assert.match(source, /bound\.key === key/);
  assert.match(source, /inFlight\.current !== ticket/);
  assert.match(source, /listOrderPage\(\{ cursor, limit: 20, status, query \}\)/);
  assert.match(source, /page\.items\.filter\(item => !known\.has\(item\.id\)\)/);
  assert.doesNotMatch(source, /demo|fallback|\bfetch\s*\(/i);
});

test("keeps P1 text and active controls above the minimum contrast boundary", async () => {
  const tokens = await readFile(new URL("../src/shared/theme/tokens.ts", import.meta.url), "utf8");
  const readColor = (name) => {
    const match = tokens.match(new RegExp(`${name}: "(#[0-9A-F]{6})"`));
    assert.ok(match, `missing ${name} color token`);
    return match[1];
  };
  const relativeLuminance = (hex) => {
    const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
    const [red, green, blue] = channels.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return red * 0.2126 + green * 0.7152 + blue * 0.0722;
  };
  const contrast = (foreground, background) => {
    const first = relativeLuminance(foreground);
    const second = relativeLuminance(background);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  };
  for (const foreground of [readColor("quiet"), readColor("teal")]) {
    for (const background of [readColor("surface"), readColor("softFill"), readColor("canvas")]) {
      assert.ok(contrast(foreground, background) >= 4.5, `${foreground} on ${background} falls below 4.5:1`);
    }
  }
});

test("uses owned scalable icons and visible pressed feedback on P1 account and core flows", async () => {
  const [icons, account, accountWrites, discover, market, commerce, profile] = await Promise.all([
    readFile(new URL("../src/shared/ui/AppIcon.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/account/AccountCenterScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/account/AccountWriteSections.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/discover/DiscoverScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/market/MarketScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/commerce/CommerceFlowScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(icons, /importantForAccessibility="no-hide-descendants"/);
  assert.match(accountWrites, /style=\{\(\{ pressed \}\) => \[styles\.toggleRow, disabled && styles\.controlDisabled, pressed && !disabled && styles\.controlPressed\]\}/);
  assert.match(account, /pressed && !disabled && styles\.sessionButtonPressed/);
  assert.match(accountWrites, /accessibilityRole="switch"/);
  for (const source of [discover, market, commerce, profile]) {
    assert.match(source, /<AppIcon/);
    assert.match(source, /pressed && styles\./);
  }
});

test("connects cart and orders to authoritative reads without local transaction success", async () => {
  const routes = await readFile(new URL("../src/shared/navigation/routes.ts", import.meta.url), "utf8");
  const orderCenter = await readFile(new URL("../src/features/orders/OrderCenterScreen.tsx", import.meta.url), "utf8");
  const commerce = await readFile(new URL("../src/features/commerce/CommerceFlowScreen.tsx", import.meta.url), "utf8");
  const connectedCart = await readFile(new URL("../src/features/commerce/ConnectedCartScreen.tsx", import.meta.url), "utf8");
  const checkout = await readFile(new URL("../src/features/commerce/ConnectedCheckoutScreen.tsx", import.meta.url), "utf8");
  const checkoutSections = await readFile(new URL("../src/features/commerce/CheckoutSections.tsx", import.meta.url), "utf8");
  const checkoutController = await readFile(new URL("../src/features/commerce/useCheckoutController.ts", import.meta.url), "utf8");
  const checkoutModel = await readFile(new URL("../src/features/commerce/checkoutModel.ts", import.meta.url), "utf8");
  const repository = await readFile(new URL("../src/shared/commerce/commerceRepository.ts", import.meta.url), "utf8");
  const orderDetail = await readFile(new URL("../src/features/commerce/OrderDetailScreen.tsx", import.meta.url), "utf8");
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");

  assert.match(routes, /\| "order-center"/);
  assert.match(orderCenter, /useCommerceOrders\(bucket, query\)/);
  assert.match(orderCenter, /CommerceOrderSummary/);
  assert.match(orderCenter, /order\.firstItem/);
  assert.doesNotMatch(orderCenter, /order\.items/);
  assert.match(orderCenter, /pending_payment/);
  assert.match(orderCenter, /pending_shipment/);
  assert.match(orderCenter, /pending_receipt/);
  assert.match(orderCenter, /pending_review/);
  assert.match(orderCenter, /<OrderReviewsSection/);
  assert.match(orderCenter, /TextInput/);
  assert.match(orderCenter, /orderFooter: \{ minHeight: touchTargets\.minimum/);
  assert.doesNotMatch(orderCenter, /orderDate: \{ position: "absolute"/);
  assert.doesNotMatch(orderCenter, /orderAction: \{ position: "absolute"/);
  assert.doesNotMatch(orderCenter, /\bfetch\s*\(/);
  assert.doesNotMatch(orderCenter, /demoOrders|DemoOrder/);
  assert.match(app, /replaceConsumerRouteStack<ConsumerRouteEntry>\(\{ route: "order-center" \}, \{ route: "order-detail", orderId: pending\.target\.id \}\)/);
  assert.match(app, /<OrderCenterScreen/);
  assert.match(app, /请从真实购物车发起结算/);
  assert.match(app, /当前购买入口属于本地设计预览/);
  assert.match(commerce, /去市场/);
  assert.match(app, /mobileApiConfiguration\.status === "configured" \? \[\] : \[\.\.\.initialCartProductIds\]/);
  assert.match(app, /badges=\{mobileApiConfiguration\.status === "configured" \? \{\} : \{ market: cartCount, profile: 3 \}\}/);
  assert.match(commerce, /<ConnectedCartScreen/);
  assert.match(commerce, /<ConnectedCheckoutScreen/);
  assert.doesNotMatch(commerce, /真实结算尚未开放|本地结算演示/);
  assert.doesNotMatch(commerce, /生成待支付演示单/);
  assert.match(connectedCart, /金额在结算时确认/);
  const cartProductRow = await readFile(new URL("../src/features/commerce/CartProductRow.tsx", import.meta.url), "utf8");
  assert.match(cartProductRow, /formatCommerceMoney\(product\.basePrice, product\.currency\)/);
  assert.match(cartProductRow, /<CartSwipeRow/);
  assert.doesNotMatch(connectedCart, /accessibilityRole="tab"/);
  assert.doesNotMatch(connectedCart, /reduce\([^\n]*basePrice/);
  assert.match(connectedCart, /onCheckout/);
  assert.match(checkout, /createCheckoutSnapshot/);
  assert.doesNotMatch(checkout, /cartVersionSelected|pendingPaymentAcknowledged|onToggleItem/);
  assert.match(checkout, /state.status === "idle" && snapshot/);
  assert.match(checkout, /checkout.createOrder/);
  assert.match(checkout, /retryPolicy === "none" \? backLabel/);
  assert.match(checkout, /checkout\.state\.status === "failure"/);
  assert.match(checkout, /if \(checkout\.state\.status === "success"\) \{\s*const createdOrder = checkout\.state\.order;\s*return <CheckoutCashier order=\{createdOrder\} onBack=\{\(\) => onOpenOrder\(createdOrder\.id\)\}/);
  assert.match(checkout, /const authorityVersion = JSON\.stringify/);
  assert.match(checkout, /key=\{`\$\{session\.sessionBinding \?\? "missing-session"\}:\$\{authorityVersion\}`\}/);
  assert.match(checkoutSections, /preflight\.lines\.filter/);
  assert.match(checkoutSections, /pending_payment/);
  assert.match(checkoutSections, /unpaid/);
  assert.match(checkoutSections, /accessibilityLiveRegion="assertive"/);
  assert.match(checkoutController, /createSessionBoundIdempotencyKey\(sessionBinding, "commerce-order-create"\)/);
  assert.match(checkoutController, /recoveryScope === "cart" \? "checkout-submission-recovery-v1"/);
  assert.match(checkoutController, /checkoutRecoverySessionId\(sessionBinding, recoveryScope\)/);
  assert.match(checkoutController, /pendingCreate\.current/);
  assert.match(checkoutController, /pendingCreate\.current \|\| pendingRecovery\.current \|\| state\.status !== "preflight-ready"/);
  assert.match(checkoutController, /preflightInFlight\.current/);
  assert.match(checkoutController, /const captured = captureCommerceSnapshot\(snapshot\);[\s\S]*lastPreflight\.current = captured/);
  assert.match(checkoutController, /if \(!isCurrent\(\)\) return/);
  assert.match(checkoutController, /createSessionBoundCommerceCheckoutRepository/);
  assert.match(checkoutController, /recoveryStarted\.current === scope/);
  assert.match(checkoutController, /const \[hasPendingCreate, setHasPendingCreate\] = useState\(Boolean\(sessionBinding\)\)/);
  assert.doesNotMatch(checkoutController, /binding\.current = sessionBinding/);
  assert.match(checkoutController, /pendingCreate\.current\?\.idempotencyKey !== pending\.idempotencyKey/);
  assert.match(checkoutController, /requestId: failure\.traceId/);
  assert.match(checkoutController, /authorityChecked: false/);
  assert.match(checkoutController, /if \(!activePending\.authorityChecked\)/);
  assert.match(checkoutController, /authorityChecked: true/);
  assert.match(checkoutController, /commerceRepository\.getOrder/);
  assert.match(checkoutController, /getCurrentOrderSubmissionIntent/);
  assert.match(checkoutController, /prepareOrderSubmissionIntent/);
  assert.match(checkoutController, /commitOrderSubmissionIntent/);
  assert.match(checkoutController, /consumeOrderSubmissionIntent/);
  assert.match(checkoutController, /status: "recovering"/);
  assert.match(checkoutController, /assertAuthoritativeOrder/);
  assert.match(checkoutController, /assertRecoveredAuthoritativeOrder/);
  assert.match(checkoutModel, /CHECKOUT_CART_VERSION_CONFLICT/);
  assert.match(checkoutModel, /preflight\.cartVersion !== snapshot\.cartVersion/);
  assert.match(checkoutModel, /CHECKOUT_ORDER_AUTHORITY_MISMATCH/);
  assert.match(repository, /createOrderWithReceipt/);
  assert.match(repository, /expected_cart_version/);
  assert.match(repository, /\/api\/orders\/by-idempotency\//);
  assert.match(repository, /const createOrderWithReceipt = async/);
  assert.doesNotMatch(repository, /this\.createOrderWithReceipt/);
  assert.match(repository, /COMMERCE_IDEMPOTENCY_RECEIPT_INVALID/);
  assert.match(repository, /\/api\/orders\/submission-intents/);
  assert.match(repository, /session_binding_id/);
  assert.doesNotMatch(`${checkoutController}\n${repository}`, /SecureStore|AsyncStorage/);
  assert.match(orderDetail, /useCommerceOrder\(orderId\)/);
  assert.match(orderDetail, /<OrderPaymentStatusCard\s+compact\s+order=\{order\}\s+onRefreshOrder=\{\(\) => \{\s*setPaySheetOpen\(false\);\s*onRefresh\(\);/);
  const paymentCard = await readFile(new URL("../src/features/commerce/OrderPaymentStatusCard.tsx", import.meta.url), "utf8");
  const paymentHook = await readFile(new URL("../src/features/commerce/useOrderPaymentStatus.ts", import.meta.url), "utf8");
  assert.match(paymentCard, /disabled=\{!wechat\.canBegin\}/);
  assert.match(paymentCard, /const alipayDisabled = !alipay\.canBegin \|\| Boolean\(consent\?\.enabled && !consent\.accepted\)/);
  assert.equal(paymentCard.match(/disabled=\{alipayDisabled\}/g)?.length, 2);
  assert.match(paymentHook, /createPaymentConfirmationController/);
  assert.doesNotMatch(`${paymentCard}\n${paymentHook}`, /\.checkProvider\(|\bfetch\s*\(/);
  assert.doesNotMatch(orderDetail, /demoOrders|DemoCatalogProduct|本地演示订单|预计到达/);
  assert.doesNotMatch(app, /#DEMO-PENDING|#2026-/);
  assert.doesNotMatch(`${commerce}\n${checkout}\n${checkoutSections}\n${checkoutController}\n${checkoutModel}\n${orderDetail}`, /\bfetch\s*\(|mock success/iu);
});

test("wires versioned address and cart writes through receipts and authoritative re-reads", async () => {
  const [addresses, cart, controller, repository, reads, routes, profile, app] = await Promise.all([
    readFile(new URL("../src/features/commerce/AddressCenterScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/commerce/ConnectedCartScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/commerce/useCommerceMutationController.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/commerce/commerceRepository.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/features/commerce/useCommerceReads.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/navigation/routes.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../App.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(routes, /\| "address-center"/);
  assert.match(profile, /onOpenAddresses/);
  assert.match(app, /<AddressCenterScreen/);
  assert.match(reads, /useCommerceAddresses/);
  assert.match(repository, /requestWithMetadata/);
  assert.match(repository, /COMMERCE_IDEMPOTENCY_RECEIPT_INVALID/);
  assert.match(repository, /expectedUpdatedAt/);
  assert.match(controller, /createSessionBoundFingerprintIdempotencyKey/);
  assert.match(controller, /previous\.command !== command/);
  assert.match(controller, /owner\.flight \|\| previous && \(!retrying/);
  assert.match(controller, /execute\(lease, pending\.command, true\)/);
  assert.match(controller, /if \(!pending\.acknowledged\) \{\s*await pending\.command\.mutate\(pending\.idempotencyKey, repository\);/);
  assert.match(controller, /const receiving = captureReceiver\(\);\s*const authoritative = await pending\.command\.readAuthority\(repository\);/);
  assert.match(controller, /receiver === captured && captured\.value\.resource === resource && captured\.value\.sessionBinding === binding/);
  assert.match(controller, /!receiverCurrent\(captured\) \|\| !captured\.value\.accept\(authority\)/);
  assert.match(controller, /sessionBinding !== null && receiver\.sessionBinding === sessionBinding && receiver\.scope !== null/);
  assert.match(controller, /store\.observe\(visible && authorized\)/);
  assert.match(addresses, /useCommerceMutationController\(session\.sessionBinding, addresses\.authorityReceiver\)/);
  assert.match(cart, /useCommerceMutationController\(session\.sessionBinding, cart\.authorityReceiver\)/);
  assert.match(controller, /createSessionBoundCommerceMutationRepository/);
  assert.doesNotMatch(`${addresses}\n${cart}`, /import \{ commerceRepository \}/);
  assert.match(controller, /failure\.retryPolicy === "refresh"/);
  assert.match(addresses, /assertAddressMutationAuthority/);
  assert.match(addresses, /assertAddressDeletionAuthority/);
  assert.match(addresses, /commerceRepository\.listAddresses\(\)/);
  assert.match(addresses, /base\.updatedAt/);
  assert.match(addresses, /确认删除/);
  assert.match(cart, /commerceRepository\.listCartSnapshot\(\)/);
  assert.match(cart, /assertCartMutationAuthority/);
  assert.match(cart, /assertCartDeletionAuthority/);
  assert.match(cart, /item\.updatedAt/);
  const cartSwipe = await readFile(new URL("../src/features/commerce/CartSwipeRow.tsx", import.meta.url), "utf8");
  assert.match(cartSwipe, /open \? <Pressable/);
  assert.match(cartSwipe, /onPress=\{onRemove\}/);
  assert.match(cartSwipe, /onPanResponderRelease/);
  assert.match(`${addresses}\n${cart}`, /accessibilityLiveRegion="assertive"/);
  assert.doesNotMatch(`${addresses}\n${cart}\n${controller}\n${repository}`, /\bfetch\s*\(|demoOrders|mock success/i);
});

test("surfaces failed commerce conflict rereads without losing the write error", async () => {
  const [addresses, cartFeedback, controller, recovery] = await Promise.all([
    readFile(new URL("../src/features/commerce/AddressCenterScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/commerce/CartMutationFeedback.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/commerce/useCommerceMutationController.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/commerce/commerceMutationRecovery.ts", import.meta.url), "utf8"),
  ]);
  assert.match(controller, /if \(failure\.retryPolicy === "refresh"\) \{\s*try \{\s*const receiving = captureReceiver\(\);\s*const authoritative = await pending\.command\.readAuthority\(repository\);/);
  assert.match(controller, /accept\(receiving, authoritative\); authorityRefreshed = true;/);
  assert.match(controller, /authorityRefreshFailure = classifyCommerceReadFailure\(refreshError\);/);
  assert.match(controller, /owner\.feedback = \{ status: "failure", operation: command\.operation, targetId, authorityRefreshed, authorityRefreshFailure, \.\.\.failure \};/);
  assert.match(controller, /authorityRefreshFailure/);
  assert.match(recovery, /classifyCommerceReadFailure\(error\)/);
  assert.doesNotMatch(`${controller}\n${recovery}`, /catch \{\s*authorityRefreshed = false;/);
  assert.match(addresses, /刷新失败：/); assert.match(addresses, /ProblemReference code=\{refreshFailure\.code\}/);
  assert.match(addresses, /refreshFailure\.traceId/);
  assert.match(cartFeedback, /刷新失败：/); assert.match(cartFeedback, /ProblemReference code={refreshFailure.code}/);
  assert.match(cartFeedback, /refreshFailure\.traceId/);
  assert.match(`${addresses}\n${cartFeedback}`, /refreshFailure\?\.status === "authentication-required"/);
});

test("keeps viewing history responsive, reversible before clear, and locally routed", async () => {
  const routes = await readFile(new URL("../src/shared/navigation/routes.ts", import.meta.url), "utf8");
  const history = await readFile(new URL("../src/features/history/ViewingHistoryScreen.tsx", import.meta.url), "utf8");
  const profile = await readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");
  const iconAssets = await Promise.all([
    readFile(new URL("../assets/history-back.png", import.meta.url)),
    readFile(new URL("../assets/history-search.png", import.meta.url)),
    readFile(new URL("../assets/history-clear.png", import.meta.url)),
  ]);

  assert.match(routes, /\| "viewing-history"/);
  assert.match(history, /const columnCount = width > height \? 4 : 3/);
  assert.match(history, /const cardWidth = \(width - horizontalPadding \* 2 - spacing\.xs \* \(columnCount - 1\)\) \/ columnCount/);
  const cardCopy = history.match(/cardCopy: \{([^}]+)\}/)?.[1];
  assert.ok(cardCopy, "history card copy style must exist");
  assert.ok(Number(cardCopy.match(/minHeight: (\d+)/)?.[1]) >= 44, "card copy retains a minimum readable/touch area");
  assert.doesNotMatch(cardCopy, /(?:^|,)\s*height:/, "history copy must grow with larger text");
  assert.match(history, /cardTitle: \{ \.\.\.typography\.label/);
  assert.match(history, /sectionTitle: \{ minHeight: 24/);
  assert.match(history, /TextInput/);
  assert.match(history, /clearVisible/);
  assert.match(history, /<Modal/);
  assert.match(history, /initialViewingHistoryState/);
  assert.doesNotMatch(history, /\bfetch\s*\(/);
  assert.match(profile, /onOpenHistory/);
  assert.match(app, /<ViewingHistoryScreen/);
  assert.ok(iconAssets.every((asset) => asset.length > 0));
});

test("keeps after-sales local while publishing uses authoritative typed services", async () => {
  const afterSales = await readFile(new URL("../src/features/afterSales/AfterSalesScreen.tsx", import.meta.url), "utf8");
  const publishing = await readFile(new URL("../src/features/publication/ContentPublishingScreen.tsx", import.meta.url), "utf8");
  const composer = await readFile(new URL("../src/features/publication/PublicationComposer.tsx", import.meta.url), "utf8");
  const list = await readFile(new URL("../src/features/publication/OwnedPublicationList.tsx", import.meta.url), "utf8");
  const profileWorks = await readFile(new URL("../src/features/profile/ProfileOwnedWorks.tsx", import.meta.url), "utf8");
  const repository = await readFile(new URL("../src/shared/content/ownedContentRepository.ts", import.meta.url), "utf8");
  const controller = await readFile(new URL("../src/features/publication/useOwnedContentMutationController.ts", import.meta.url), "utf8");

  const consumerPages = await readFile(new URL("../src/shared/messages/consumerPages.ts", import.meta.url), "utf8");
  assert.match(afterSales, /consumerPages\.afterSales/);
  assert.match(afterSales, /accessibilityState=\{\{ disabled:/);
  assert.match(afterSales, /disabled=\{busy \|\| evidenceBusy \|\| !controller/);
  // The reason is one of the listed options (approved G4); the description stays free text.
  assert.match(afterSales, /setReasonCode\(option\.value\)/); assert.match(afterSales, /onChangeText=\{setDescription\}/);
  assert.match(afterSales, /onChangeText=\{setDescription\}/);
  assert.match(consumerPages, /请先选择可申请售后的店铺订单/);
  assert.match(consumerPages, /提交售后申请/);
  assert.doesNotMatch(afterSales, /demoOrders|serviceRecords|SF1234567890|refundAmount/);
  assert.match(publishing, /<PublicationMutationFeedback/);
  assert.match(publishing, /payloadLocked=\{mutations\.payloadLocked\}/);
  assert.match(composer, /onPress=\{\(\)\s*=>\s*save\(false\)\}/);
  assert.match(composer, /onPress=\{\(\)\s*=>\s*save\(true\)\}/);
  assert.match(composer, /materialIds:\s*media\.items\.map\(item\s*=>\s*item\.id\)/);
  assert.match(composer, /media\.album\(false\)/);
  assert.match(list, /确认撤回当前版本/);
  assert.match(list, /reasonTouched/);
  assert.match(profileWorks, /filteredItems\.slice\(0, 6\)/);
  assert.match(profileWorks, /accessibilityHint=\{openShared \? confirmedProductCopy\.shared : copy\.openPublishing\}/);
  assert.match(profileWorks, /onOpenSharedWork && work\.publicationStatus === "published" && work\.visibility === "public" && work\.moderationStatus === "active" && work\.policyDecision === "allow"/);
  assert.match(repository, /requestWithMetadata/);
  assert.match(repository, /OWNED_CONTENT_IDEMPOTENCY_RECEIPT_INVALID/);
  assert.match(controller, /ownedContent\.getPublication/);
  assert.match(controller, /createSessionBoundIdempotencyKey/);
  assert.match(controller, /retry && previous/);
  assert.doesNotMatch(`${publishing}\n${composer}\n${list}\n${profileWorks}\n${repository}\n${controller}`, /\bfetch\s*\(|demoOrders|mock success/i);
});

test("keeps owned-publication conflict recovery exact, session-fenced, and observable", async () => {
  const [controller, feedback] = await Promise.all([
    readFile(new URL("../src/features/publication/useOwnedContentMutationController.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/features/publication/PublicationMutationFeedback.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(controller, /command\.operation === "content-draft-create"/);
  assert.match(controller, /account === lease\.account && lease\.account\.lease === lease/);
  assert.match(controller, /expectedSessionBinding: binding \?\? ""/);
  assert.match(controller, /if \(!currentFlight\(\)\) return;/);
  assert.match(controller, /owner\.flight === ticket/);
  assert.match(controller, /collectionRefreshRequested = true/);
  assert.match(controller, /refreshContentMutationAuthority\(\(\) => ownedContent\.getPublication\(command\.input\.creationId\)\)/);
  assert.match(controller, /authorityRefreshFailure = refresh\.failure/);
  assert.doesNotMatch(controller, /catch \{\s*authorityRefreshed = false;/);
  assert.doesNotMatch(controller, /}\s*input\.refreshAuthority\(\);\s*}/);
  assert.match(feedback, /collectionRefreshRequested/);
  assert.match(feedback, /自动重读失败/);
  assert.match(feedback, /refreshFailure\.message/);
  assert.match(feedback, /refreshFailure\?\.status === "authentication-required"/);
});

test("binds owned-publication receipts to intent before accepting exact authority", async () => {
  const [controller, authority, mutationState] = await Promise.all([
    readFile(new URL("../src/features/publication/useOwnedContentMutationController.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/content/ownedContentMutationAuthority.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/content/contentMutationState.ts", import.meta.url), "utf8"),
  ]);
  assert.match(controller, /assertOwnedContentMutationReceipt\(command, receipt\.publication\)/);
  assert.match(controller, /assertOwnedContentMutationAuthority\(receipt\.publication, authority\)/);
  assert.match(authority, /receipt\.publicationVersion > expectedVersion/);
  assert.match(authority, /receipt\.title === normalized\(command\.input\.title\)/);
  assert.match(authority, /contentMutationFingerprint\(authority\) === contentMutationFingerprint\(receipt\)/);
  assert.match(authority, /OWNED_CONTENT_RECEIPT_SUPERSEDED/);
  assert.match(authority, /OWNED_CONTENT_AUTHORITY_ADVANCED/);
  assert.match(authority, /OWNED_CONTENT_AUTHORITY_STALE/);
  assert.match(authority, /OWNED_CONTENT_AUTHORITY_INCONSISTENT/);
  assert.match(mutationState, /"OWNED_CONTENT_RECEIPT_SUPERSEDED", "OWNED_CONTENT_AUTHORITY_ADVANCED"/);
});

test("bounds owned-publication continuation and fences concurrent authority updates",async()=>{
  const [controller,decoder,continuity,screen,list]=await Promise.all([
    readFile(new URL("../src/features/publication/useOwnedContentPublications.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/shared/content/ownedContentDecoder.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/shared/content/ownedContentPageContinuity.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/publication/ContentPublishingScreen.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/features/publication/OwnedPublicationList.tsx",import.meta.url),"utf8"),
  ]);
  assert.match(controller,/MAX_LOADED=100/);
  assert.match(controller,/lifetime\.authorityRevision !== requestedRevision/);
  assert.match(controller,/!isCurrent\(lifetime\) \|\| lifetime\.pagination !== ticket/);
  assert.match(controller,/OWNED_CONTENT_PAGE_SUPERSEDED/);
  assert.match(controller,/mergeOwnedContentAuthorityPage/);
  assert.doesNotMatch(controller,/for \(const item of page\.items\) byId\.set/);
  assert.match(decoder,/个人作品分页不能包含重复项目/);
  assert.match(continuity,/OWNED_CONTENT_PAGE_CONTINUITY_INVALID/);
  assert.match(continuity,/page\.nextCursor===requestedCursor/);
  assert.match(screen,/mutations\.busy\|\|publications\.loadingMore/);
  assert.match(list,/已显示 \$\{maxLoaded\} 件，重新进入可查看最新作品/);
});

test("connects real profile and preference writes while keeping sensitive account actions bounded", async () => {
  const [account, writes, controller, repository, provider] = await Promise.all([
    readFile(new URL("../src/features/account/AccountCenterScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/account/AccountWriteSections.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/account/useAccountWriteController.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/account/accountSessionRepository.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/platform/auth/MobileSessionProvider.tsx", import.meta.url), "utf8"),
  ]);
  const profile = await readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  const apiClient = await readFile(new URL("../src/platform/network/apiClient.ts", import.meta.url), "utf8");
  const capability = await readFile(new URL("../src/platform/runtime/capabilityResult.ts", import.meta.url), "utf8");
  const settings = await readFile(new URL("../src/features/profile/ProfileSettingsSheet.tsx", import.meta.url), "utf8");
  const copy = `${account}\n${writes}\n${controller}\n${profile}\n${settings}`;

  assert.match(account, /connectionDetails \?/);
  assert.match(account, /view === "export" \? <AccountExportPanel \{\.\.\.rights\} \/> : <AccountDeletionPanel \{\.\.\.rights\} \/>/);
  assert.match(account, /<RefreshOnOpen/);
  assert.match(account, /onRefresh=\{\(\) => void session\.verify\(\)\}/);
  assert.doesNotMatch(account, /const \[\s*(?:exportState|deletePhrase)|function requestExport|演示状态|已接真实 Staging/);
  assert.match(account, /requestExport: session\.requestAccountExport, requestDeletion: session\.requestAccountDeletion/);
  assert.match(account, /cancelDeletion: session\.cancelAccountDeletion, previewExport: session\.previewAccountExport/);
  assert.match(account, /disabled: session\.busy \|\| session\.accountRead\.status !== "ready"/);
  // The approved settings refactor moved sign-out to this sheet; preserve confirmation and account fencing.
  assert.doesNotMatch(account, /confirmSignOut|session\.signOut\(/);
  assert.match(settings, /<SettingsSignOut onSignedOut=\{onClose\} \/>\s*<\/ScrollView>/);
  assert.match(settings, /onPress=\{confirm\}/);
  assert.match(settings, /Alert\.alert\(zhCN\.signIn\.signOutTitle, zhCN\.signIn\.signOutBody/);
  assert.match(settings, /text: zhCN\.signIn\.signOutCancel, style: "cancel"/);
  assert.match(settings, /text: zhCN\.signIn\.signOutConfirm, style: "destructive", onPress: \(\) =>/);
  assert.match(settings, /current\.current\.sessionBinding !== owner \|\| current\.current\.busy \|\| inFlight\.current/);
  assert.match(settings, /current\.current\.signOut\(\)/);
  assert.match(settings, /copy\.signingOut : zhCN\.signIn\.signOut/);
  assert.match(account, /Request ID/);
  assert.match(writes, /保存并更新账号资料/);
  assert.match(writes, /使用同一请求重试/);
  assert.match(writes, /载入最新内容/);
  assert.match(controller, /createAccountEditSession/);
  assert.match(controller, /session\.begin\("profile"/);
  assert.match(controller, /storedProfile\.sessionBinding !== input\.sessionBinding/);
  assert.match(controller, /!storedProfile\.dirty && storedProfile\.sourceVersion !== input\.account\.profile\.version/);
  assert.match(controller, /failure\.retryPolicy === "same-key"/);
  assert.match(repository, /expected_version/);
  assert.match(repository, /idempotency_key/);
  assert.match(repository, /client\.requestWithMetadata<unknown>\("\/api\/account\/profile"/);
  assert.match(repository, /client\.requestWithMetadata<unknown>\("\/api\/account\/preferences"/);
  assert.match(repository, /if \(!receipt\) \{[\s\S]*?await send\(\)[\s\S]*?requiredRequestId\(response, operation\)[\s\S]*?receipt = Object\.freeze/);
  assert.match(repository, /try \{ verified = await verify\(\); \}/);
  assert.match(repository, /selectVersion\(verified\.account\) < acknowledged\.value\.version/);
  assert.match(repository, /if \(receipt === acknowledged\) receipt = null/);
  assert.match(repository, /code: "ACCOUNT_MUTATION_AUTHORITY_UNCONFIRMED"/);
  assert.match(provider, /isAccountVersionConflict/);
  assert.match(provider, /检测到其他设备的更新，已重读服务端/);
  assert.match(provider, /currentSummary\.sessionBinding !== expectedSessionBinding/);
  assert.match(provider, /code: "ACCOUNT_SESSION_CHANGED"/);
  assert.match(profile, /preferences=\{identityReady \? <NotificationPreferencesSwitches controller=\{notificationCenter\} \/> : null\}/);
  assert.doesNotMatch(profile, /autoSaveEnabled|setPublicByDefault/);
  assert.match(profile, /<LocalPreviewNotice/);
  assert.doesNotMatch(copy, /登录成功|授权成功|绑定成功|注销成功|退出成功/);
  assert.doesNotMatch(copy, /\bfetch\s*\(/);
  assert.match(apiClient, /code: "AUTHENTICATION_UNAVAILABLE"/);
  assert.match(apiClient, /安全登录能力尚未接入当前构建/);
  assert.match(capability, /"auth" \| "linking" \| "media" \| "payment" \| "push" \| "sharing"/);
  assert.match(capability, /status: "unavailable"/);
  assert.doesNotMatch(capability, /status: "success"|status: "ready"/);
});

test("renders explicit account loading, 401, offline, error, retry, and accessibility states", async () => {
  const [account, provider, readState, messages] = await Promise.all([
    readFile(new URL("../src/features/account/AccountCenterScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/platform/auth/MobileSessionProvider.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/platform/auth/accountReadState.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/messages/zh-CN.ts", import.meta.url), "utf8"),
  ]);

  assert.match(provider, /accountRead: mobileAccountReadLoading/);
  assert.match(provider, /accountRead: mobileAccountReadReady/);
  assert.match(provider, /classifyMobileAccountReadFailure/);
  assert.match(provider, /const currentSummary = await mobileOidcAdapter\.readSummary\(\)/);
  assert.match(readState, /"authentication-required" \| "offline" \| "error"/);
  assert.match(readState, /error\.kind === "network" \|\| error\.kind === "timeout"/);
  assert.match(account, /<ActivityIndicator accessibilityLabel=\{zhCN\.accountSession\.loadingTitle\}/);
  assert.match(account, /accessibilityLiveRegion="assertive" accessibilityRole="alert"/);
  assert.match(account, /zhCN\.accountSession\.retryAction/);
  assert.match(account, /\{session\.account \? \(/);
  assert.doesNotMatch(account, /useState\("演示用户"\)/);
  assert.match(messages, /当前无法连接账号服务/);
  await assertRealAccountBoundary();
  assert.match(messages, /登录信息已保留，请联网后重试/);
});

test("routes approved OIDC and SecureStore only through the platform adapter and formal provider", async () => {
  const [adapter, store, storeCore, continuationStore, provider, repository, wiredRepository, account, app, apiClient, mobileApi, packageJson, appConfig, eas] = await Promise.all([
    readFile(new URL("../src/platform/auth/mobileOidcAdapter.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/platform/auth/credentialStore.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/platform/auth/credentialSessionStore.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/platform/auth/protectedLinkContinuationStore.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/platform/auth/MobileSessionProvider.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/account/accountSessionRepository.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/account/mobileAccountSessionRepository.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/features/account/AccountCenterScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../App.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/platform/network/apiClient.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/shared/api/mobileApi.ts", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../app.config.mjs", import.meta.url), "utf8"),
    readFile(new URL("../eas.json", import.meta.url), "utf8"),
  ]);
  const featureEntries = await readdir(new URL("../src/features/", import.meta.url), { recursive: true });
  const featureSources = await Promise.all(featureEntries
    .filter((entry) => entry.endsWith(".ts") || entry.endsWith(".tsx"))
    .map((entry) => readFile(new URL(`../src/features/${entry.replaceAll("\\", "/")}`, import.meta.url), "utf8")));

  assert.match(adapter, /AuthRequest/);
  assert.match(adapter, /usePKCE: true/);
  assert.match(adapter, /CodeChallengeMethod\.S256/);
  assert.match(adapter, /configuration\.redirectUri/);
  assert.match(adapter, /TokenTypeHint\.RefreshToken/);
  assert.match(adapter, /error instanceof TokenError && error\.code === "invalid_grant"/);
  assert.match(adapter, /会话刷新暂时失败，本机凭据仍保留/);
  assert.match(adapter, /this\.operations\.changeIdentity\(\(\) => this\.credentials\.clearStoredMobileSession\(\)\)/);
  assert.match(adapter, /mobileOidcAdapter = createMobileOidcAdapter\(mobileOidcConfiguration, \{/);
  assert.match(adapter, /this\.operations\.recover\(\(\) => this\.performRecovery\(\)\)/);
  assert.doesNotMatch(adapter, /clientSecret|console\.|\bfetch\s*\(/);
  assert.match(store, /expo-secure-store/);
  assert.match(store, /WHEN_UNLOCKED_THIS_DEVICE_ONLY/);
  assert.match(store, /const store = createCredentialSessionStore\(/);
  for (const operation of ["getItemAsync", "setItemAsync", "deleteItemAsync"]) {
    assert.match(store, new RegExp(`SecureStore\\.${operation}\\([^\\n]+secureOptions\\)`));
  }
  assert.match(storeCore, /ACCESS_TOKEN_KEY/);
  assert.match(storeCore, /REFRESH_TOKEN_KEY/);
  assert.match(storeCore, /if \(!serializedMetadata\) \{\s*await clearSessionKeys\(\)/);
  assert.doesNotMatch(store + storeCore, /AsyncStorage|console\.|JSON\.stringify\(session\)/);
  assert.match(adapter, /await this\.credentials\.writeStoredMobileSession\(session, previous\)/);
  assert.match(adapter, /await clearMatchingSession\(this\.credentials, previous\)/);
  assert.match(adapter, /await clearMatchingSession\(this\.credentials, session\)/);
  assert.match(continuationStore, /PENDING_PROTECTED_LINK_KEY/);
  assert.match(continuationStore, /consumeProtectedLinkContinuation/);
  assert.match(continuationStore, /removeStoredContinuation\(\)/);
  assert.match(continuationStore, /decoded\.pending\.rawUrl !== expectedRawUrl\) \{\s*await removeStoredContinuation\(\);\s*return \{ status: "stale" \}/s);
  assert.doesNotMatch(continuationStore, /AsyncStorage|console\./);
  assert.match(provider, /registerMobileApiSessionProvider\(mobileOidcAdapter\)/);
  assert.match(provider, /\? "unverified" :/);
  assert.match(provider, /scope\.repository\.verify\(\)/);
  assert.match(provider, /lifecycle\.own\(lease, cleanup\)/);
  assert.match(repository, /client\.requestWithMetadata<unknown>\("\/api\/account", \{ auth: "required", signal: options\.signal \}\)/);
  assert.match(wiredRepository, /createAccountWriteScope\(\{ client: mobileApi, sessionBinding, readSummary \}\)/);
  assert.match(repository, /ACCOUNT_REQUEST_ID_MISSING/);
  assert.match(repository, /decodeAccountCenter/);
  assert.match(account, /useMobileSession\(\)/);
  assert.doesNotMatch(account, /expo-auth-session|expo-secure-store|expo-web-browser/);
  assert.match(app, /<MobileSessionProvider><ConsumerSessionNavigation \/><\/MobileSessionProvider>/);
  assert.match(app, /const owner = session\.operation === "sign-out" \? "signing-out" : session\.sessionBinding/);
  const accountBoundary = jsxSubtree(sourceFunction(app, "ConsumerSessionNavigation"), "AlipayCandidateSessionProvider");
  assertJsxBindings(accountBoundary, "AlipayCandidateSessionProvider", { key: 'owner ?? "anonymous"', binding: "paymentRecoveryBinding(session)" });
  const marketBoundary = jsxSubtree(accountBoundary, "MarketBrowseCacheProvider");
  const messageBoundary = jsxSubtree(marketBoundary, "MessageCenterProvider");
  assertJsxBindings(messageBoundary, "ConsumerApp", { loginNavigation: "loginNavigation", linkReplayGuard: "replayGuard", linkStorage: "linkStorage" });
  assert.match(apiClient, /response\.headers\.get\("X-Request-Id"\)/);
  assert.match(apiClient, /response\.headers\.get\("X-Trace-Id"\)/);
  assert.match(mobileApi, /requestWithMetadata/);
  assert.match(packageJson, /"expo-secure-store": "57\.0\.1"/);
  assert.match(packageJson, /"expo-auth-session": "57\.0\.6"/);
  assert.doesNotMatch(packageJson, /"expo-crypto"/);
  assert.match(appConfig, /nativeCapabilitiesEnabled: \["secure-credential-storage", "short-video-feed-internal-candidate", "creation-materials-internal-candidate", "system-speech-input-internal-candidate"\]/);
  assert.match(appConfig, /configureAndroidBackup: true/);
  assert.match(eas, /"developmentClient": true/);
  assert.ok(featureSources.every((source) => !/from ["']expo-(?:auth-session|secure-store|web-browser)["']/.test(source)));
});

test("returns server request metadata separately from the decoded API payload", async () => {
  const client = createMobileApiClient({
    configuration: { status: "configured", baseUrl: "https://api.example.test", timeoutMs: 12_000 },
    metadata: { platform: "ios", version: "0.1.0" },
    createRequestId: () => "mobile-client-request",
    fetchImplementation: async () => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "X-Request-Id": "server-request-id",
        "X-Trace-Id": "server-trace-id",
      },
    }),
  });

  const response = await client.requestWithMetadata("/api/account", { auth: "none" });
  assert.deepEqual(response.data, { ok: true });
  assert.equal(response.status, 200);
  assert.equal(response.clientRequestId, "mobile-client-request");
  assert.equal(response.requestId, "server-request-id");
  assert.equal(response.traceId, "server-trace-id");
  assert.equal(response.idempotencyKey, null);
  assert.equal(response.idempotencyReplayed, null);
});

test("parses and validates server idempotency receipt headers", async () => {
  const idempotencyKey = "60000000-0000-4000-8000-000000000013";
  const client = createMobileApiClient({
    configuration: { status: "configured", baseUrl: "https://api.example.test", timeoutMs: 12_000 },
    metadata: { platform: "android", version: "0.1.0" },
    fetchImplementation: async () => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "X-Idempotency-Key": idempotencyKey,
        "X-Idempotency-Replayed": "false",
      },
    }),
  });
  const response = await client.requestWithMetadata("/api/cart/item", { method: "DELETE", auth: "none", idempotencyKey, body: { expectedUpdatedAt: "2026-08-23T00:00:00.000Z" } });
  assert.equal(response.idempotencyKey, idempotencyKey);
  assert.equal(response.idempotencyReplayed, false);

  const invalid = createMobileApiClient({
    configuration: { status: "configured", baseUrl: "https://api.example.test", timeoutMs: 12_000 },
    metadata: { platform: "ios", version: "0.1.0" },
    fetchImplementation: async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "X-Idempotency-Replayed": "maybe" } }),
  });
  await assert.rejects(invalid.requestWithMetadata("/api/cart/item", { method: "DELETE", auth: "none", idempotencyKey }), (error) => isMobileApiError(error) && error.code === "INVALID_IDEMPOTENCY_RECEIPT");
});

test("keeps creator and store details routed, stateful, and honest about share availability", async () => {
  const routes = await readFile(new URL("../src/shared/navigation/routes.ts", import.meta.url), "utf8");
  const creatorDetail = await readFile(new URL("../src/features/content/CreatorDetailScreen.tsx", import.meta.url), "utf8");
  const storeDetail = await readFile(new URL("../src/features/market/StoreDetailScreen.tsx", import.meta.url), "utf8");
  const market = await readFile(new URL("../src/features/market/MarketScreen.tsx", import.meta.url), "utf8");
  const shareSheet = await readFile(new URL("../src/shared/ui/ShareSheet.tsx", import.meta.url), "utf8");
  const messages = await readFile(new URL("../src/shared/messages/zh-CN.ts", import.meta.url), "utf8");
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");

  assert.match(routes, /\| "store-detail"/);
  assert.match(creatorDetail, /initialCreatorDetailState/);
  assert.match(messages, /value: "1\.8万", label: "粉丝"/);
  assert.match(messages, /value: "9", label: "商品"/);
  assert.match(storeDetail, /<ProductRow/);
  assert.match(creatorDetail, /<ProductRow/);
  assert.match(shareSheet, /animationType=\{reducedMotion \? "none" : "slide"\}/);
  assert.match(shareSheet, /onRequestClose=\{onClose\}/);
  assert.match(messages, /此分享方式暂未开放/);
  assert.doesNotMatch(shareSheet, /shadow|elevation|\bfetch\s*\(/);
  assert.doesNotMatch(market, /<Modal/);
  assert.match(app, /creatorDetailState/);
  assert.match(app, /<StoreDetailScreen/);
  assert.doesNotMatch(`${creatorDetail}\n${storeDetail}`, /\bfetch\s*\(/);
});

test("routes every consumer share entry through the shared sheet without fake success", async () => {
  const content = await readFile(new URL("../src/features/content/ContentFlowScreen.tsx", import.meta.url), "utf8");
  const creator = await readFile(new URL("../src/features/content/CreatorDetailScreen.tsx", import.meta.url), "utf8");
  const commerce = await readFile(new URL("../src/features/commerce/CommerceFlowScreen.tsx", import.meta.url), "utf8");
  const orderDetail = await readFile(new URL("../src/features/commerce/OrderDetailScreen.tsx", import.meta.url), "utf8");
  const discover = await readFile(new URL("../src/features/discover/DiscoverScreen.tsx", import.meta.url), "utf8");
  const studio = await readFile(new URL("../src/features/studio/StudioScreen.tsx", import.meta.url), "utf8");
  const store = await readFile(new URL("../src/features/market/StoreDetailScreen.tsx", import.meta.url), "utf8");
  const shareSheet = await readFile(new URL("../src/shared/ui/ShareSheet.tsx", import.meta.url), "utf8");
  const messages = await readFile(new URL("../src/shared/messages/zh-CN.ts", import.meta.url), "utf8");
  const shareConsumers = `${content}\n${creator}\n${commerce}\n${orderDetail}\n${discover}\n${studio}\n${store}`;

  for (const source of [content, creator, discover, store]) assert.match(source, /<ShareSheet/);
  // The user replaced the studio share entry with generation and private drafts.
  assert.doesNotMatch(studio, /<ShareSheet|分享当前预览/);
  assert.match(studio, /<StudioDraftSheet/);
  assert.match(studio, /<StudioGenerateButton/);
  assert.match(commerce, /<ShareSheet/);
  assert.match(commerce, /<OrderDetailScreen/);
  assert.doesNotMatch(orderDetail, /<ShareSheet/);
  assert.doesNotMatch(shareConsumers, /链接已复制|分享信息已准备|海报已生成|分享面板已打开|分享已准备/);
  assert.doesNotMatch(discover, /shareGrid|copySuccess|setPanel\("share"\)/);
  assert.match(shareSheet, /animationType=\{reducedMotion \? "none" : "slide"\}/);
  assert.match(shareSheet, /onRequestClose=\{onClose\}/);
  assert.match(shareSheet, /accessibilityViewIsModal/);
  assert.match(shareSheet, /accessibilityLabel=\{copy\.close\} accessibilityRole="button"/);
  assert.doesNotMatch(shareSheet, /shadow|elevation|\bfetch\s*\(/);
  assert.match(messages, /此分享方式暂未开放/);
});

test("keeps local home interactions visibly bounded and separates nested touch regions", async () => {
  const discover = await readFile(new URL("../src/features/discover/DiscoverScreen.tsx", import.meta.url), "utf8");
  const content = await readFile(new URL("../src/features/content/ContentFlowScreen.tsx", import.meta.url), "utf8");
  const notice = await readFile(new URL("../src/shared/ui/LocalPreviewNotice.tsx", import.meta.url), "utf8");
  const messages = await readFile(new URL("../src/shared/messages/zh-CN.ts", import.meta.url), "utf8");

  assert.match(messages, /本地设计预览/);
  assert.match(messages, /不会同步到账号或服务器/);
  assert.match(messages, /不会公开发布或同步到服务器/);
  assert.match(discover, /<LocalPreviewNotice message=\{zhCN\.boundaries\.localInteraction\}/);
  assert.match(discover, /accessibilityHint=\{zhCN\.boundaries\.localInteractionHint\}/);
  assert.match(discover, /accessibilityLabel="添加到本地评论预览"/);
  assert.match(discover, /进入结算预览/);
  assert.doesNotMatch(discover, />✓ 确认购买</);
  assert.match(discover, /<View style=\{styles\.productCard\}>/);
  assert.doesNotMatch(discover, /<Pressable[^>]*style=\{styles\.productCard\}/);
  assert.match(content, /<View style=\{styles\.creatorCard\}>/);
  assert.match(content, /style=\{\(\{ pressed \}\) => \[styles\.creatorIdentity/);
  assert.doesNotMatch(content, /stopPropagation/);
  assert.match(notice, /accessibilityRole="text"/);
});

test("keeps remaining local write states visibly bounded and clears preview timers", async () => {
  const market = await readFile(new URL("../src/features/market/MarketScreen.tsx", import.meta.url), "utf8");
  const studio = await readFile(new URL("../src/features/studio/StudioScreen.tsx", import.meta.url), "utf8");
  const studioPanels = await readFile(new URL("../src/features/studio/StudioPanels.tsx", import.meta.url), "utf8");
  const profile = await readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  const creator = await readFile(new URL("../src/features/content/CreatorDetailScreen.tsx", import.meta.url), "utf8");
  const messages = await readFile(new URL("../src/shared/messages/zh-CN.ts", import.meta.url), "utf8");

  assert.match(market, /<LocalPreviewNotice message=\{zhCN\.boundaries\.localMarket\}/);
  assert.match(market, /本地购物车预览/);
  assert.match(studio, /<LocalPreviewNotice message=\{zhCN\.boundaries\.localStudio\}/);
  assert.match(studio, /tabCounts = \[workCards\.length, favoriteCards\.length, cartIds\.length\]/);
  assert.doesNotMatch(studio, /tabCounts = \[35, 7/);
  assert.match(studio, /useManagedTimeouts\(\)/);
  assert.match(studio, /scheduleTimeout\("generation"/);
  assert.doesNotMatch(studio, /\bsetTimeout\(/);
  assert.match(studioPanels, /<LocalPreviewNotice message=\{zhCN\.boundaries\.localCommerce\}/);
  assert.match(studioPanels, /进入\$\{product\.title\}本地结算预览/);
  assert.match(profile, /<LocalPreviewNotice message=\{zhCN\.boundaries\.localProfile\}/);
  assert.match(profile, /从本地收藏预览移除/);
  assert.match(creator, /<LocalPreviewNotice message=\{zhCN\.boundaries\.localCreator\}/);
  assert.doesNotMatch(creator, /setTimeout\(/);
  assert.match(messages, /不会提交真实 AI 任务或订单/);
  assert.match(messages, /不会同步到账号或通知创作者/);
});

test("cancels keyed local preview timers on replacement, route change, dismiss, and unmount", async () => {
  const hook = await readFile(new URL("../src/shared/lifecycle/useManagedTimeouts.ts", import.meta.url), "utf8");
  const account = await readFile(new URL("../src/features/account/AccountCenterScreen.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(account, /useManagedTimeouts|setTimeout|scheduleTimeout/);
  const timedSources = await Promise.all([
    "../src/features/create/CreateScreen.tsx",
    "../src/features/studio/StudioScreen.tsx",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  const create = timedSources[0];

  assert.match(hook, /new Map<string, ManagedTimer>/);
  assert.match(hook, /if \(currentTimer !== undefined\) clearTimeout\(currentTimer\)/);
  assert.match(hook, /useEffect\(\(\) => cancelAllTimeouts, \[cancelAllTimeouts\]\)/);
  for (const source of timedSources) {
    assert.match(source, /useManagedTimeouts\(\)/);
    assert.doesNotMatch(source, /\bsetTimeout\(/);
  }
  assert.match(create, /cancelTimeout\("generation"\)/);
});

test("keeps main entries fluid at compact phone widths with tokenized touch targets", async () => {
  const discover = await readFile(new URL("../src/features/discover/DiscoverScreen.tsx", import.meta.url), "utf8");
  const create = await readFile(new URL("../src/features/create/CreateScreen.tsx", import.meta.url), "utf8");
  const studio = await readFile(new URL("../src/features/studio/StudioScreen.tsx", import.meta.url), "utf8");
  const market = await readFile(new URL("../src/features/market/MarketScreen.tsx", import.meta.url), "utf8");
  const profile = await readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  const bottomEntryBar = await readFile(new URL("../src/shared/ui/BottomEntryBar.tsx", import.meta.url), "utf8");

  for (const width of [375, 390, 430]) {
    const marketColumn = (width - 40) * 0.484;
    const studioColumn = (width - 16) * 0.488;
    assert.ok(marketColumn * 2 <= width - 40, `market grid must fit ${width}pt`);
    assert.ok(studioColumn * 2 + 8 <= width - 16, `studio grid must fit ${width}pt`);
  }

  assert.match(discover, /storyProgressTarget: \{ width: touchTargets\.minimum, minHeight: touchTargets\.minimum/);
  const createAngleRail = await readFile(new URL("../src/features/create/CreateAngleRail.tsx", import.meta.url), "utf8");
  assert.match(createAngleRail, /<CanvasActionButton/);
  const canvasAction = await readFile(new URL("../src/shared/ui/CanvasActionButton.tsx", import.meta.url), "utf8");
  assert.match(canvasAction, /target: \{ width: touchTargets\.minimum, height: touchTargets\.minimum/);
  assert.match(studio, /workCard: \{ width: "48\.8%"/);
  assert.match(studio, /angleTab: \{ minWidth: touchTargets\.minimum, minHeight: touchTargets\.minimum/);
  assert.match(market, /productCard: \{ width: "48\.4%"/);
  assert.match(market, /productActions: \{ minHeight: touchTargets\.minimum/);
  assert.match(profile, /useProductGrid/);
  assert.match(profile, /width: grid\.cardWidth/);
  assert.match(profile, /gap: productCards\.gap/);
  assert.match(profile, /messageFilter: \{ minHeight: touchTargets\.minimum/);
  assert.match(bottomEntryBar, /item: \{ flex: 1, minHeight: 52/);
  assert.doesNotMatch(`${discover}\n${create}\n${studio}\n${market}\n${profile}`, /width:\s*(375|390|430)\b/);
});

test("keeps modal escape paths, named inputs, and contextual badge counts", async () => {
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");
  const modalSources = await Promise.all([
    "../src/shared/ui/ShareSheet.tsx",
    "../src/features/create/CreateScreen.tsx",
    "../src/features/history/ViewingHistoryScreen.tsx",
    "../src/features/studio/StudioPanels.tsx",
    "../src/features/commerce/CommerceFlowScreen.tsx",
    "../src/features/discover/DiscoverScreen.tsx",
    "../src/features/profile/ProfileSettingsSheet.tsx",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  const [shareSheet, createScreen, history, studioPanels, commerce, discover, settings] = modalSources;
  const profile = await readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  const accountWrites = await readFile(new URL("../src/features/account/AccountWriteSections.tsx", import.meta.url), "utf8");
  const addressCenter = await readFile(new URL("../src/features/commerce/AddressCenterScreen.tsx", import.meta.url), "utf8");
  const content = await readFile(new URL("../src/features/content/ContentFlowScreen.tsx", import.meta.url), "utf8");
  const conversation = await readFile(new URL("../src/features/create/CreateConversation.tsx", import.meta.url), "utf8");
  const promptComposer = await readFile(new URL("../src/features/create/CreatePromptComposer.tsx", import.meta.url), "utf8");
  const createMessages = await readFile(new URL("../src/shared/messages/zh-CN.ts", import.meta.url), "utf8");
  const createPanels = await readFile(new URL("../src/features/create/CreatePanels.tsx", import.meta.url), "utf8");
  const market = await readFile(new URL("../src/features/market/MarketScreen.tsx", import.meta.url), "utf8");
  const bottomEntryBar = await readFile(new URL("../src/shared/ui/BottomEntryBar.tsx", import.meta.url), "utf8");

  for (const source of modalSources) {
    const modalTags = source.match(/<(?:App)?Modal\b[\s\S]*?>/g) ?? [];
    assert.ok(modalTags.length > 0);
    assert.ok(modalTags.every((tag) => /onRequestClose=/.test(tag)));
  }

  assert.match(shareSheet, /accessibilityViewIsModal/);
  assert.match(history, /accessibilityViewIsModal/);
  assert.match(commerce, /accessibilityViewIsModal/);
  assert.match(discover, /accessibilityViewIsModal/);
  assert.match(settings, /accessibilityViewIsModal/);
  assert.match(studioPanels, /accessibilityViewIsModal/);
  assert.doesNotMatch(studioPanels, /<Pressable onPress=\{\(\) => undefined\} style=\{styles\.(sheet|productSheet)\}>/);
  assert.match(createScreen, /accessibilityLabel="关闭创作面板" accessibilityRole="button"/);
  assert.match(createScreen, /<KeyboardAvoidingView accessibilityViewIsModal/);
  assert.match(createPanels, /<View accessibilityViewIsModal style=\{styles\.fullPanel\}>/);
  assert.match(app, /<View pointerEvents=\{activeRoute \? "none" : "auto"\} accessibilityElementsHidden=\{Boolean\(activeRoute\)\} importantForAccessibility=\{activeRoute \? "no-hide-descendants" : "auto"\} style=\{styles\.screen\}>/);
  assert.match(app, /detailScreen: \{ \.\.\.StyleSheet\.absoluteFill, zIndex: 10/);
  assert.match(accountWrites, /accessibilityLabel=\{props\.accessibilityLabel \?\? label\}/);
  assert.match(content, /accessibilityLabel="搜索作品、商品、店铺或创作者"/);
  assert.match(conversation, /<CreatePromptComposer/);
  assert.match(promptComposer, /const copy = zhCN\.createComposer/);
  assert.match(promptComposer, /<TextInput\b[^>]*\baccessibilityLabel=\{copy\.description\}/);
  assert.match(createMessages, /createComposer: \{\s*description: "创作描述"/);
  assert.doesNotMatch(createPanels, /accessibilityLabel="刻字内容"|图案位置/);
  assert.match(createPanels, /<CompactChip[^>]*label=\{option\}/);
  assert.match(createPanels, /accessibilityLabel=\{copy\.input\}/);
  assert.match(addressCenter, /label="收货人（必填）"/);
  assert.match(addressCenter, /keyboardType="phone-pad" label="联系电话（必填）"/);
  assert.match(addressCenter, /label="详细地址（必填）"/);
  assert.match(market, /cartCount > 99 \? "99\+"/);
  assert.match(profile, /unreadCount > 99 \? "99\+"/);
  assert.match(bottomEntryBar, /badgeCount \? `\$\{entry\.accessibilityLabel\}，\$\{badgeCount\} 项`/);
  for (const source of [conversation, promptComposer, createPanels, studioPanels]) {
    const pressables = source.match(/<Pressable\b[\s\S]*?>/g) ?? [];
    assert.ok(pressables.length > 0);
    assert.ok(pressables.every((tag) => /accessibilityRole=/.test(tag)));
  }
});

test("keeps page and bottom-sheet inputs visible when the software keyboard opens", async () => {
  const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");
  const create = await readFile(new URL("../src/features/create/CreateScreen.tsx", import.meta.url), "utf8");
  const addressCenter = await readFile(new URL("../src/features/commerce/AddressCenterScreen.tsx", import.meta.url), "utf8");
  const discover = await readFile(new URL("../src/features/discover/DiscoverScreen.tsx", import.meta.url), "utf8");

  for (const source of [app, create, discover]) {
    assert.match(source, /(?:KeyboardAvoidingView|SheetKeyboardSurface)/);
    assert.match(source, /behavior=\{Platform\.OS === "ios" \? "padding" : "height"\}/);
  }
  const modal = await readFile(new URL("../src/shared/ui/AppModal.tsx", import.meta.url), "utf8");
  assert.match(modal, /Animated\.createAnimatedComponent\(KeyboardAvoidingView\)/);
  assert.match(discover, /<SheetKeyboardSurface behavior=/);
  assert.match(discover, /accessibilityLabel="评论内容"/);
  assert.match(addressCenter, /contentContainerStyle=\{styles\.content\} keyboardShouldPersistTaps="handled"/);
  assert.match(addressCenter, /label="收货人（必填）"/);
  assert.match(addressCenter, /keyboardType="phone-pad" label="联系电话（必填）"/);
  assert.match(create, /accessibilityLabel="关闭创作面板" accessibilityRole="button"/);
});

test("respects reduced-motion settings and keeps long sheets scrollable on short screens", async () => {
  const reducedMotionHook = await readFile(new URL("../src/shared/accessibility/useReducedMotion.ts", import.meta.url), "utf8");
  const modalSources = await Promise.all([
    "../src/shared/ui/ShareSheet.tsx",
    "../src/features/create/CreateScreen.tsx",
    "../src/features/history/ViewingHistoryScreen.tsx",
    "../src/features/profile/ProfileSettingsSheet.tsx",
    "../src/features/studio/StudioPanels.tsx",
    "../src/features/discover/DiscoverScreen.tsx",
    "../src/features/commerce/CommerceFlowScreen.tsx",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  const [, , , profile, , discover, commerce] = modalSources;
  const modalTags = modalSources.join("\n").match(/<(?:App)?Modal\b[\s\S]*?>/g) ?? [];

  assert.match(reducedMotionHook, /AccessibilityInfo\.isReduceMotionEnabled\(\)/);
  assert.match(reducedMotionHook, /addEventListener\("reduceMotionChanged"/);
  assert.ok(modalTags.length >= 9);
  assert.ok(modalTags.every((tag) => /animationType=\{reducedMotion \? "none" : (?:"(?:slide|fade)"|panel === "designer" \? "fade" : "slide")\}/.test(tag)));
  assert.match(discover, /animated: !reducedMotion/);
  const profileScreen = await readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  assert.match(profileScreen, /<ProfileSettingsSheet[^>]*maxHeight=\{layoutPolicy\.sheetMaxHeight\}/);
  assert.match(profile, /<SheetSurface accessibilityViewIsModal style=\{\[styles\.sheet, \{ maxHeight \}\]\}/);
  assert.match(profile, /<ScrollView style=\{styles\.scroll\} contentContainerStyle=\{styles\.content\} keyboardShouldPersistTaps="handled"/);
  assert.match(discover, /maxHeight: layoutPolicy\.sheetMaxHeight/);
  assert.match(discover, /<ScrollView contentContainerStyle=\{styles\.commentList\} keyboardShouldPersistTaps="handled"/);
  assert.match(commerce, /maxHeight: layoutPolicy\.sheetMaxHeight/);
});

test("reserves useful reading space across compact, wide, short-screen, and 200% text scenarios", () => {
  for (const scenario of MOBILE_LAYOUT_ACCEPTANCE_SCENARIOS) {
    const policy = resolveMobileLayoutPolicy(scenario);
    const reservedNavigation = 88;
    const studioBoundary = 0; // Help now belongs to the list footer, not between the stage and list.
    const studioTabs = scenario.fontScale >= 2 ? 72 : 58;

    assert.ok(policy.createHeroHeight >= 232 && policy.createHeroHeight <= 460, `${scenario.id}: create hero stays bounded`);
    assert.ok(policy.studioHeroHeight >= 252 && policy.studioHeroHeight <= 460, `${scenario.id}: studio hero stays bounded`);
    if (!policy.isShortScreen && !policy.isLargeText) assert.equal(policy.createHeroHeight, policy.studioHeroHeight);
    assert.ok(scenario.height - reservedNavigation - policy.createHeroHeight >= 180, `${scenario.id}: create conversation keeps a useful viewport`);
    assert.ok(scenario.height - reservedNavigation - policy.studioHeroHeight - studioBoundary - studioTabs >= 120, `${scenario.id}: studio list keeps a useful viewport`);

    if (scenario.fontScale >= 2) {
      assert.equal(policy.isLargeText, true);
      assert.equal(policy.sheetMaxHeight, "94%");
      assert.equal(policy.compactSheetMaxHeight, "90%");
    }
  }
});

test("binds adaptive media and sheet limits to real screens without truncating essential notices", async () => {
  const layoutPolicy = await readFile(new URL("../src/shared/layout/mobileLayoutPolicy.ts", import.meta.url), "utf8");
  const create = await readFile(new URL("../src/features/create/CreateScreen.tsx", import.meta.url), "utf8");
  const createPanels = await readFile(new URL("../src/features/create/CreatePanels.tsx", import.meta.url), "utf8");
  const studio = await readFile(new URL("../src/features/studio/StudioScreen.tsx", import.meta.url), "utf8");
  const studioPanels = await readFile(new URL("../src/features/studio/StudioPanels.tsx", import.meta.url), "utf8");
  const discover = await readFile(new URL("../src/features/discover/DiscoverScreen.tsx", import.meta.url), "utf8");

  assert.match(layoutPolicy, /does not scale the entire UI from a design width/);
  assert.match(create, /layoutPolicy\.createHeroHeight/);
  assert.match(studio, /layoutPolicy\.studioHeroHeight/);
  assert.doesNotMatch(`${create}\n${studio}`, /Math\.round\(height \* 0\.(43|47)\)/);
  assert.match(createPanels, /maxHeight: layoutPolicy\.sheetMaxHeight/);
  assert.match(createPanels, /attributeScroll: \{ flexShrink: 1 \}/);
  assert.match(studioPanels, /maxHeight: layoutPolicy\.compactSheetMaxHeight/);
  assert.match(studioPanels, /productScroll: \{ flexShrink: 1 \}/);
  assert.match(discover, /quickBuyContent/);
  assert.match(discover, /layoutPolicy\.isLargeText \? 112 : 78/);
  assert.doesNotMatch(studio, /numberOfLines=.*真实试穿尚未接入/);
  assert.doesNotMatch(studioPanels, /numberOfLines=.*uploadError/);
  assert.doesNotMatch(discover, /numberOfLines=.*LocalPreviewNotice/);
});

test("gives every mobile press target an explicit accessibility role", async () => {
  const entries = await readdir(new URL("../src/", import.meta.url), { recursive: true });
  const tsxFiles = entries.filter((entry) => entry.endsWith(".tsx"));

  assert.ok(tsxFiles.length > 0);
  for (const entry of tsxFiles) {
    const source = await readFile(new URL(`../src/${entry.replaceAll("\\", "/")}`, import.meta.url), "utf8");
    const pressables = source.match(/<Pressable\b[\s\S]*?>/g) ?? [];
    assert.ok(pressables.every((tag) => /accessibilityRole=/.test(tag)), `${entry} contains a Pressable without an accessibility role`);
  }
});

test("rejects identity, attempt, time, and cancellation regressions during one AI poll", async () => {
  const running = decodeAiGenerationJob({...aiJobApiFixture,status:"processing",attemptCount:2,startedAt:"2026-08-23T02:01:00.000Z",updatedAt:"2026-08-23T02:02:00.000Z"});
  const cancelling = {...running,status:"cancelling",cancelRequestedAt:"2026-08-23T02:02:30.000Z",updatedAt:"2026-08-23T02:03:00.000Z"};
  const invalid = [
    {...running,id:"81000000-0000-4000-8000-000000000001"},
    {...running,attemptCount:1,updatedAt:"2026-08-23T02:03:00.000Z"},
    {...running,updatedAt:"2026-08-23T02:01:59.999Z"},
    {...cancelling,status:"running",cancelRequestedAt:null,updatedAt:"2026-08-23T02:04:00.000Z"},
  ];
  for(const next of invalid)assert.throws(()=>assertAiPollProgress(next===invalid[3]?cancelling:running,next),(error)=>isMobileApiError(error)&&error.code==="AI_GENERATION_POLL_AUTHORITY_INVALID");
  await assert.rejects(pollAiGeneration({initialJob:running,load:async()=>({...running,attemptCount:1,updatedAt:"2026-08-23T02:03:00.000Z"}),wait:async()=>{},signal:new AbortController().signal,maximumPolls:1}),(error)=>isMobileApiError(error)&&error.code==="AI_GENERATION_POLL_AUTHORITY_INVALID"&&error.retryable===false);
});

test("discards an AI authority read when its route or account lifecycle aborts in flight", async () => {
  const initial=decodeAiGenerationJob(aiJobApiFixture),controller=new AbortController();let loads=0;
  const outcome=await pollAiGeneration({initialJob:initial,wait:async()=>{},signal:controller.signal,maximumPolls:1,load:async()=>{loads+=1;controller.abort();return decodeAiGenerationJob({...aiJobApiFixture,status:"completed",attemptCount:1,imageUrl:"https://assets.example.com/stale-result.png",retryable:false,completedAt:"2026-08-23T02:02:00.000Z",updatedAt:"2026-08-23T02:02:00.000Z"});}});
  assert.deepEqual({status:outcome.status,reason:outcome.reason,jobStatus:outcome.job.status,loads},{status:"paused",reason:"client-stopped",jobStatus:"queued",loads:1});
  const preAborted=new AbortController();preAborted.abort();loads=0;
  const stopped=await pollAiGeneration({initialJob:initial,wait:async()=>{},signal:preAborted.signal,load:async()=>{loads+=1;return initial;}});
  assert.deepEqual({status:stopped.status,reason:stopped.reason,loads},{status:"paused",reason:"client-stopped",loads:0});
});

test("rejects contradictory AI job authority before polling or rendering success",()=>{
  const invalid=[
    {...aiJobApiFixture,status:"completed",retryable:false,completedAt:"2026-08-23T02:02:00.000Z"},
    {...aiJobApiFixture,status:"failed",imageUrl:"https://assets.example.com/stale.png",errorMessage:"生成暂时未完成，请重试",completedAt:"2026-08-23T02:02:00.000Z"},
    {...aiJobApiFixture,status:"cancelled",retryable:false,cancelRequestedAt:"2026-08-23T02:01:00.000Z",completedAt:"2026-08-23T02:02:00.000Z",errorMessage:"stale error"},
    {...aiJobApiFixture,status:"processing",attemptCount:4,startedAt:"2026-08-23T02:01:00.000Z"},
  ];
  for(const item of invalid)assert.throws(()=>decodeAiGenerationJob(item),(error)=>isMobileApiError(error)&&error.code==="INVALID_AI_API_RESPONSE"&&error.details.path==="generation.authority");
});

test("locks the mobile TypeScript 6 toolchain without hiding deprecated compiler options", async () => {
  const mobilePackage = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const mobileTsconfig = JSON.parse(await readFile(new URL("../tsconfig.json", import.meta.url), "utf8"));
  const mobileLock = await readFile(new URL("../pnpm-lock.yaml", import.meta.url), "utf8");

  assert.equal(mobilePackage.packageManager, "pnpm@11.9.0");
  assert.equal(mobilePackage.devDependencies.typescript, "6.0.3");
  assert.equal(mobileTsconfig.compilerOptions.baseUrl, undefined);
  assert.equal(mobileTsconfig.compilerOptions.paths, undefined);
  assert.equal(mobileTsconfig.compilerOptions.ignoreDeprecations, undefined);
  assert.match(mobileLock, /typescript:\r?\n\s+specifier: 6\.0\.3\r?\n\s+version: 6\.0\.3/u);
  assert.match(mobileLock, /typescript@6\.0\.3:/u);
  assert.doesNotMatch(mobileLock, /typescript@5\.9\.3/u);
});

test("keeps notifications bounded, account-protected, and receipt verified",async()=>{
  const notificationId="97000000-0000-4000-8000-000000000001",key="97000000-0000-4000-8000-000000000002",calls=[];
  const repository=createMobileNotificationRepository({
    async request(){throw new Error("notification reads must retain metadata");},
    async requestWithMetadata(path,options){calls.push({path,options});return{data:path.startsWith("/api/notifications?")?{items:[{id:notificationId,type:"order",title:"订单更新",body:"服务端权威通知",is_read:false,created_at:"2026-09-02T08:00:00.123456Z"}],next_cursor:null,has_more:false,unread_count:1}:{ok:true,updated_count:1,notification_ids:[notificationId]},status:200,clientRequestId:"client",requestId:"request",traceId:"trace",idempotencyKey:path.startsWith("/api/notifications?")?null:key,idempotencyReplayed:path.startsWith("/api/notifications?")?null:false};},
  });
  assert.deepEqual(await repository.listPage({limit:20}),{value:{items:[{id:notificationId,type:"order",title:"订单更新",body:"服务端权威通知",isRead:false,createdAt:"2026-09-02T08:00:00.123Z"}],nextCursor:null,hasMore:false,unreadCount:1},clientRequestId:"client",requestId:"request",traceId:"trace"});
  assert.deepEqual((await repository.markRead([notificationId],key)).value,{ok:true,updatedCount:1,notificationIds:[notificationId]});
  assert.equal(calls[0].options.auth,"required");assert.equal(calls[1].options.idempotencyKey,key);assert.deepEqual(calls[1].options.body,{ids:[notificationId],idempotency_key:key});
  await assert.rejects(()=>repository.listPage({limit:51}),error=>error.code==="INVALID_NOTIFICATION_PAGE_LIMIT");
});

test("requires HTTP 200 and a server Request ID for notification authority reads",async()=>{
  const payload={items:[],next_cursor:null,has_more:false,unread_count:0};
  const create=(data,status,requestId)=>createMobileNotificationRepository({
    async request(){throw new Error("metadata-free reads are forbidden");},
    async requestWithMetadata(){return{data,status,clientRequestId:"client-only",requestId,traceId:"trace-notification-read",idempotencyKey:null,idempotencyReplayed:null};},
  });
  await assert.rejects(create(payload,200,null).listPage(),error=>error.code==="NOTIFICATION_AUTHORITY_METADATA_INVALID"&&error.traceId==="trace-notification-read"&&error.details.requestId===null);
  await assert.rejects(create({follow_enabled:true,interaction_enabled:true,include_message_preview:true,version:1,updated_at:null},201,"server-request").getPreferences(),error=>error.code==="NOTIFICATION_AUTHORITY_METADATA_INVALID"&&error.status===201);
});

test("renders real notification pagination, session fencing, authority rereads, and accessible failures",async()=>{
  const [profile,controller,view,preferences,repository,destinations]=await Promise.all([
    readFile(new URL("../src/features/profile/ProfileScreen.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/features/profile/useNotificationCenter.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/profile/ProfileNotifications.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/features/profile/NotificationPreferencesSwitches.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/shared/notifications/notificationRepository.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/profile/ProfileDestinations.tsx",import.meta.url),"utf8"),
  ]);
  assert.match(profile,/onOpenDestination\("messages"\)/);assert.match(destinations,/<ProfileNotifications controller=\{notifications\}/);assert.match(profile,/<NotificationPreferencesSwitches controller=\{notificationCenter\}/);assert.doesNotMatch(profile,/猫爪银戒已进入制作阶段|SF1234567890/);
  assert.match(controller,/useMemo\(\(\) => createNotificationCenter\(session\.sessionBinding\), \[session\.sessionBinding\]\)/);
  assert.match(controller,/resolveProfileIdentity\(session\), authorized = identity\.status === "ready"/);
  assert.match(controller,/useLayoutEffect\(\(\) => store\.observe\(visible && authorized\)/);
  assert.match(controller,/!!owner\?\.active && owner === lease && owner\.gate\.isActive\(\) && AppState\.currentState === "active"/);
  assert.match(controller,/request: \(path, options\) => gate\.client\.request\(path, \{ \.\.\.options, expectedSessionBinding: binding \}\)/);
  assert.match(controller,/requestWithMetadata: \(path, options\) => gate\.client\.requestWithMetadata\(path, \{ \.\.\.options, expectedSessionBinding: binding \}\)/);
  assert.match(controller,/owner\.active = false; gate\.close\(\); if \(lease !== owner\) return/);
  assert.match(controller,/const owner = snapshot\.lease, allowed = visible && authorized/);
  assert.match(controller,/retryRead: \(\) => \{ if \(allowed\) store\.retryRead\(owner\)/);
  assert.match(controller,/MAX_LOADED\s*=\s*100/);assert.match(controller,/owner\.repository\.listPage/);assert.match(controller,/owner\.repository\.getPreferences/);assert.match(controller,/pendingRead/);assert.match(controller,/pendingPreferences/);
  assert.match(repository,/requestWithMetadata/);assert.match(repository,/NOTIFICATION_IDEMPOTENCY_RECEIPT_INVALID/);assert.match(repository,/auth:"required"/);
  assert.match(view,/accessibilityLiveRegion="assertive"/);assert.match(view,/ProblemReference code=\{state\.failure\.code\} traceId=\{state\.failure\.traceId\}/);assert.match(view,/onPress=\{controller\.retryRead\}/);assert.match(preferences,/accessibilityRole="switch"/);assert.match(preferences,/重试保存/);
});

test("binds notification mutation receipts to bounded authority and visible recovery evidence",async()=>{
  const [controller,authority,view,preferences]=await Promise.all([
    readFile(new URL("../src/features/profile/useNotificationCenter.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/shared/notifications/notificationMutationAuthority.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/profile/ProfileNotifications.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/features/profile/NotificationPreferencesSwitches.tsx",import.meta.url),"utf8"),
  ]);
  assert.match(controller,/if \(!command\.receipt\) \{\s*const receipt = await owner\.repository\.markRead\(command\.ids, command\.key\);\s*if \(!active\(\)\) return;\s*verifyNotificationReadReceipt\(command\.ids, receipt\); command\.receipt = receipt/);
  assert.match(controller,/readNotificationMutationAuthority\(async input => \{\s*requireCurrent\(owner\); const read = await owner\.repository\.listPage\(input\); requireCurrent\(owner\); return read;\s*\}, command\.ids, PAGE_SIZE, MAX_LOADED\)/);
  assert.match(controller,/if \(!active\(\) \|\| !acceptList\(owner, authority, authority\)\) return;\s*pendingRead = null/);
  assert.match(controller,/if \(!command\.receipt\) \{\s*const receipt = await owner\.repository\.updatePreferences\(command\.value, command\.expectedVersion, command\.key\);\s*if \(!active\(\)\) return;\s*verifyNotificationPreferenceReceipt\(command, receipt\); command\.receipt = receipt/);
  assert.match(controller,/compareNotificationPreferenceAuthority\(command\.receipt, authorityRead\.value\)/);
  assert.match(controller,/if \(!acceptPreferences\(owner, authorityRead\)\) return;\s*pendingPreferences = null/);
  assert.match(controller,/command\.uncertain \|\|= !!command\.receipt \|\| unknownResult\(error\)/);
  assert.match(controller,/error\.kind === "server" && error\.status === 409 && error\.code === "NOTIFICATION_PREFERENCES_VERSION_CONFLICT"/);
  assert.match(controller,/if \(conflict && !command\.uncertain\)/);
  assert.match(controller,/if \(command\.refusal\) \{ await recoverRefusal\(command\.refusal\); return; \}/);
  assert.match(controller,/authorityFailure: recoverable\(readError,/);
  assert.doesNotMatch(controller,/acknowledged\.has\(item\.id\)\?\{\.\.\.item,isRead:true\}/);
  assert.match(authority,/while \(items\.size < maxLoaded\)/);
  assert.match(authority,/NOTIFICATION_READ_AUTHORITY_INCOMPLETE/);
  assert.match(authority,/NOTIFICATION_PREFERENCES_AUTHORITY_STALE/);
  assert.match(view,/mutation\.authorityFailure/);
  assert.match(view,/onPress=\{controller\.retryRead\}/);
  assert.match(preferences,/状态更新失败/);
  assert.match(preferences,/重新登录/);
});

test("isolates notification list and preference reads while rejecting unstable continuation",async()=>{
  const [controller,preferences,repository,decoder,continuity]=await Promise.all([
    readFile(new URL("../src/features/profile/useNotificationCenter.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/profile/NotificationPreferencesSwitches.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/shared/notifications/notificationRepository.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/shared/notifications/notificationDecoder.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/shared/notifications/notificationPageContinuity.ts",import.meta.url),"utf8"),
  ]);
  assert.doesNotMatch(controller,/Promise\.all\(\[\s*(?:notifications|owner\.repository)\.listPage/);
  assert.match(controller,/const readList = \(owner: Lease \| null\) => \{\s*if \(!current\(owner\)\) return;\s*const ticket = \{\}; owner\.listTicket = ticket/);
  assert.match(controller,/const readPreferences = \(owner: Lease \| null\) => \{\s*if \(!current\(owner\)\) return;\s*const ticket = \{\}; owner\.preferenceTicket = ticket/);
  assert.match(controller,/if \(!current\(owner\) \|\| owner\.listTicket !== ticket\) return/);
  assert.match(controller,/if \(!current\(owner\) \|\| owner\.preferenceTicket !== ticket\) return/);
  assert.match(controller,/retry: readList, retryPreferenceRead: readPreferences/);
  assert.match(controller,/retryPreferenceRead/);
  assert.match(controller,/mergeNotificationAuthorityPage/);
  assert.match(controller,/owner\.pageTicket \|\| owner\.readFlight/);
  assert.match(controller,/if \(!current\(owner\) \|\| owner\.pageTicket !== ticket\) return/);
  assert.match(controller,/if \(current\(owner\) && owner\.pageTicket === ticket\) \{ owner\.pageTicket = null/);
  assert.match(controller,/owner\.listTicket = null; owner\.pageTicket = null/);
  assert.match(controller,/next\.version < previous\.version/);
  assert.match(controller,/next\.version === previous\.version && \(next\.updatedAt !== previous\.updatedAt/);
  assert.match(controller,/NOTIFICATION_PREFERENCES_AUTHORITY_STALE/);
  assert.match(controller,/NOTIFICATION_PREFERENCES_AUTHORITY_MISMATCH/);
  assert.match(preferences,/重新加载/);
  assert.match(preferences,/accessibilityRole="alert"/);
  assert.match(repository,/NOTIFICATION_PAGE_LIMIT_EXCEEDED/);
  assert.match(decoder,/通知分页不能包含重复项目/);
  assert.match(continuity,/NOTIFICATION_PAGE_CONTINUITY_INVALID/);
  assert.match(continuity,/page\.nextCursor === requestedCursor/);
});

test("keeps public comments paginated, bounded, session-fenced, and authority verified without N plus 1 reads",async()=>{
  const [controller,view,continuity,feedback]=await Promise.all([
    readFile(new URL("../src/features/content/usePublicContentComments.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/content/PublicContentCommentsSheet.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/shared/content/publicContentCommentContinuity.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/content/ContentMutationFeedbackView.tsx",import.meta.url),"utf8"),
  ]);
  assert.match(controller,/session\.sessionBinding/);assert.match(controller,/session\.status/);assert.match(controller,/MAX_LOADED = 100/);
  assert.match(controller,/readBoundedPublicContentCommentAuthority/);assert.match(controller,/listCommentsAuthority\(contentId, \{ cursor, limit: PAGE_SIZE \}\)/);
  assert.match(controller,/assertPublicContentCommentRevision/);assert.match(controller,/mergePublicContentCommentPage/);
  assert.doesNotMatch(controller,/items\.map\([^)]*listCommentsAuthority/s);
  assert.match(continuity,/const maxPages = Math\.ceil\(maxLoaded \/ pageSize\)/);assert.match(continuity,/PUBLIC_CONTENT_COMMENT_CONTINUITY_INVALID/);
  assert.match(view,/重试加载更多/);assert.match(view,/已显示 \{comments\.maxLoaded\} 条评论/);assert.match(view,/accessibilityLiveRegion="assertive"/);
  // Authority metadata remains verified above; recovery stays accessible without displaying receipts.
  assert.match(feedback,/onPress=\{onRetry\}/);assert.match(feedback,/onPress=\{onAuthenticate\}/);
});

test("requires auditable optional-auth metadata for every public-content presentation read",async()=>{
  const repository=createPublicContentRepository({
    async request(){throw new Error("metadata-free public-content reads are forbidden");},
    async requestWithMetadata(){return{data:{items:[],next_cursor:null},status:201,clientRequestId:"client-presentation",requestId:null,traceId:"trace-presentation",idempotencyKey:null,idempotencyReplayed:null};},
  });
  await assert.rejects(repository.listRecommended({limit:20}),error=>isMobileApiError(error)&&error.code==="PUBLIC_CONTENT_PRESENTATION_METADATA_INVALID"&&error.status===201&&error.traceId==="trace-presentation"&&error.details.requestId===null);
  const [repositorySource,feed,detail,comments,feedView,detailView,commentsView]=await Promise.all([
    readFile(new URL("../src/shared/content/publicContentRepository.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/content/usePublicContentFeed.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/content/usePublicContentDetail.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/content/usePublicContentComments.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/discover/PublicDiscoverScreen.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/features/content/PublicContentDetailScreen.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/features/content/PublicContentCommentsSheet.tsx",import.meta.url),"utf8"),
  ]);
  assert.match(repositorySource,/PUBLIC_CONTENT_PRESENTATION_METADATA_INVALID/);assert.match(repositorySource,/response\.status !== 200 \|\| response\.requestId === null/);
  assert.match(repositorySource,/PUBLIC_CONTENT_PRESENTATION_TARGET_MISMATCH/);
  assert.doesNotMatch(repositorySource,/client\.request<unknown>\(`\/api\/content/);
  for(const source of [feed,detail,comments])assert.match(source,/presentationEvidence/);
  assert.match(detail,/session\.sessionBinding/);assert.match(detail,/session\.status/);
  // Auditable transport evidence belongs to the repositories/controllers, not the consumer layout.
  assert.doesNotMatch(feedView,/最近公开列表 GET Request ID/);assert.doesNotMatch(detailView,/公开展示 GET Request ID/);assert.doesNotMatch(commentsView,/最近公开评论 GET Request ID/);
});

test("requires typed public-catalog presentation evidence and bounded product detail variants and reviews",async()=>{
  const review={id:"review-1",reviewer_name:"真实用户",rating:5,body:"尺码准确",published_at:"2026-09-04T01:00:00.000Z"};
  const variant={id:"30000000-0000-4000-8000-000000000001",product_id:publicProductFixture.id,name:"M 码",image_url:null,attributes:{size:"M"},price:1280,price_version:publicProductFixture.price_version,stock:8};
  const detail=(product=publicProductFixture,reviews={average:5,total:1,items:[review],next_cursor:null},variants={total:1,items:[variant],next_cursor:null})=>{
    const detailProduct={...product};delete detailProduct.product_variants;
    return {
    product:detailProduct,
    variants,
    commerce:{
      checked_at:"2026-09-04T01:01:00.000Z",
      delivery_min_days:7,
      delivery_max_days:14,
      after_sales_summary:"支持质量问题售后",
      shipping_method:"快递",
      shipping_fee:0,
      price_version:publicProductFixture.price_version,
      price_updated_at:publicProductFixture.price_updated_at,
    },
    reviews,
  };};
  const requests=[];
  const repository=createPublicCatalogRepository(catalogClient(async(path,options)=>{requests.push({path,options});return detail();}));
  const read=await repository.getProductDetail(publicProductFixture.id.toUpperCase(),{reviewLimit:6});
  assert.equal(read.value.product.id,publicProductFixture.id);assert.equal(read.auth,"none");assert.equal(read.scope,"public-product-detail");assert.equal(read.requestId,"server-catalog-1");
  assert.deepEqual(requests,[{path:`/api/products/${publicProductFixture.id}/detail?variantLimit=20&reviewLimit=6`,options:{auth:"none"}}]);

  const invalidMetadata=createPublicCatalogRepository({
    async request(){throw new Error("metadata-free public-catalog reads are forbidden");},
    async requestWithMetadata(){return{data:{items:[]},status:201,clientRequestId:"client-catalog",requestId:null,traceId:"trace-catalog-invalid",idempotencyKey:null,idempotencyReplayed:null};},
  });
  await assert.rejects(invalidMetadata.listProductPage(),error=>isMobileApiError(error)&&error.code==="PUBLIC_CATALOG_PRESENTATION_METADATA_INVALID"&&error.status===201&&error.traceId==="trace-catalog-invalid"&&error.details.requestId===null);

  const otherProduct={...publicProductFixture,id:"10000000-0000-4000-8000-000000000009"};
  await assert.rejects(createPublicCatalogRepository(catalogClient(async()=>detail(otherProduct))).getProductDetail(publicProductFixture.id),error=>isMobileApiError(error)&&error.code==="PUBLIC_PRODUCT_DETAIL_TARGET_MISMATCH"&&error.traceId==="trace-catalog-1");
  await assert.rejects(createPublicCatalogRepository(catalogClient(async()=>detail(publicProductFixture,{average:5,total:2,items:[review,review],next_cursor:null}))).getProductDetail(publicProductFixture.id,{reviewLimit:2}),error=>isMobileApiError(error)&&error.code==="PUBLIC_PRODUCT_REVIEW_PAGE_INVALID");
  await assert.rejects(createPublicCatalogRepository(catalogClient(async()=>detail(publicProductFixture,{average:5,total:1,items:[review],next_cursor:"same-review-cursor"}))).getProductDetail(publicProductFixture.id,{reviewCursor:"same-review-cursor"}),error=>isMobileApiError(error)&&error.code==="PUBLIC_PRODUCT_REVIEW_CURSOR_STALLED");
  await assert.rejects(createPublicCatalogRepository(catalogClient(async()=>detail(publicProductFixture,{average:5,total:1,items:[review],next_cursor:"bad/review/cursor"}))).getProductDetail(publicProductFixture.id),error=>isMobileApiError(error)&&error.code==="INVALID_PUBLIC_API_RESPONSE"&&error.details.path==="productDetail.reviews.next_cursor");
  await assert.rejects(createPublicCatalogRepository(catalogClient(async()=>detail(publicProductFixture,undefined,{total:1,items:[variant],next_cursor:"same-variant-cursor"}))).getProductDetail(publicProductFixture.id,{variantCursor:"same-variant-cursor"}),error=>isMobileApiError(error)&&error.code==="PUBLIC_PRODUCT_VARIANT_CURSOR_STALLED");

  const [repositorySource,market,detailView,search]=await Promise.all([
    readFile(new URL("../src/shared/catalog/publicCatalogRepository.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/market/ConnectedMarketScreen.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/features/market/PublicProductDetailScreen.tsx",import.meta.url),"utf8"),
    readFile(new URL("../src/features/content/PublicSearchScreen.tsx",import.meta.url),"utf8"),
  ]);
  assert.match(repositorySource,/PUBLIC_CATALOG_PRESENTATION_METADATA_INVALID/);assert.match(repositorySource,/response\.status !== 200 \|\| response\.requestId === null/);
  assert.match(repositorySource,/PUBLIC_PRODUCT_DETAIL_TARGET_MISMATCH/);assert.match(repositorySource,/PUBLIC_PRODUCT_VARIANT_PAGE_INVALID/);assert.match(repositorySource,/PUBLIC_PRODUCT_VARIANT_CURSOR_STALLED/);assert.match(repositorySource,/PUBLIC_PRODUCT_REVIEW_PAGE_INVALID/);assert.match(repositorySource,/PUBLIC_PRODUCT_REVIEW_CURSOR_STALLED/);
  assert.doesNotMatch(repositorySource,/client\.request<unknown>\(`\/api\/(?:products|search|market)/);
  assert.doesNotMatch(market,/匿名市场栏目 GET Request ID/);assert.doesNotMatch(market,/匿名商品目录 GET Request ID/);assert.doesNotMatch(detailView,/匿名商品\/评价 GET Request ID/);assert.doesNotMatch(search,/可选身份搜索 GET Request ID/);
});

test("keeps public product variant and review continuation strict, bounded, observable, and virtualized",async()=>{
  const [controller,continuity,view]=await Promise.all([
    readFile(new URL("../src/features/market/usePublicProductDetail.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/market/publicProductReviewPagination.ts",import.meta.url),"utf8"),
    readFile(new URL("../src/features/market/PublicProductDetailScreen.tsx",import.meta.url),"utf8"),
  ]);
  assert.match(controller,/const PAGE_SIZE = 20/);assert.match(controller,/const MAX_LOADED_REVIEWS = 100/);assert.match(controller,/const MAX_LOADED_VARIANTS = 500/);
  assert.match(controller,/variantCursor:cursor,variantLimit:PAGE_SIZE/);assert.match(controller,/reviewCursor:cursor,reviewLimit:PAGE_SIZE/);
  assert.match(controller,/paginationOwner\.current = null/);assert.match(controller,/current\.key !== requestKey/);
  assert.match(controller,/mergePublicProductReviewPage\(current\.state\.data\.detail,cursor,read\.value,read\.traceId,MAX_LOADED_REVIEWS\)/);assert.match(controller,/mergePublicProductVariantPage\(current\.state\.data\.detail,cursor,read\.value,read\.traceId,MAX_LOADED_VARIANTS\)/);assert.match(controller,/presentationEvidence:presentationEvidence\(read\)/);
  assert.match(continuity,/PUBLIC_PRODUCT_VARIANT_CONTINUATION_INVALID/);assert.match(continuity,/PUBLIC_PRODUCT_VARIANT_CONTINUATION_SCOPE_MISMATCH/);assert.match(continuity,/PUBLIC_PRODUCT_REVIEW_CONTINUATION_INVALID/);assert.match(continuity,/PUBLIC_PRODUCT_REVIEW_CONTINUATION_SCOPE_MISMATCH/);
  assert.match(continuity,/combined\.slice\(0,maxLoaded\)/);assert.match(continuity,/nextCursor:capped \? null/);
  const loaded = sourceFunction(view, "ProductDetailContent"), loading = sourceFunction(view, "ProductDetailLoading");
  assert.match(loaded, /<FlatList<PublicProductReview>/); assert.match(loaded, /<ProductVariantPicker/); assert.doesNotMatch(loaded, /<ScrollView/);
  assert.match(loading, /<ScrollView[^>]*scrollEnabled=\{false\}/);
  assert.match(loading, /<ProductDetailActions inactive cartDisabled customizeDisabled buyDisabled/);
  const picker = await readFile(new URL("../src/features/market/ProductVariantPicker.tsx",import.meta.url),"utf8");
  assert.match(picker, /<FlatList<Row>/);assert.match(picker, /ListFooterComponent=/);assert.doesNotMatch(picker, /<ScrollView/);
  assert.match(view, /footer=\{<VariantPagination/);
  assert.match(picker,/keyExtractor=\{row => row\.key\}/);assert.match(view,/重试当前规格页/);assert.match(view,/重试当前评价页/);
  assert.match(view,/accessibilityLiveRegion="assertive"/);assert.match(view,/accessibilityState=\{\{ busy:loading,disabled:loading \}\}/);
  assert.match(view,/已显示 \$\{maxLoaded\} 条评价/);assert.match(view,/ProblemReference code=\{failure\.code\} traceId=\{failure\.traceId\}/);
});
import "./ai-private-result.test.mjs";

test("direct checkout sends a separate source and decodes an explicit null cart version", async () => {
  const preflightPayload = {
    ready: true,
    checked_at: "2026-08-23T00:30:00.000Z",
    cart_version: checkoutFixture.expectedCartVersion,
    currency: "CNY",
    subtotal: 1280,
    shipping_fee: 0,
    total: 1280,
    lines: [{
      line_key: `${checkoutFixture.items[0].productId}:${checkoutFixture.items[0].variantId}`,
      product_id: checkoutFixture.items[0].productId,
      variant_id: checkoutFixture.items[0].variantId,
      status: "ready",
      code: null,
      message: null,
      quantity: 1,
      unit_price: 1280,
      line_total: 1280,
      price_version: checkoutFixture.items[0].expectedPriceVersion,
      shipping_fee: 0,
    }],
  };
  const calls = [], direct = { ...checkoutFixture, source: "direct", expectedCartVersion: null, items: checkoutFixture.items.map(item => ({ ...item, customization: {} })) };
  const repository = createCommerceRepository({ async request(path, options) { calls.push({ path, options }); return { ...preflightPayload, cart_version: null }; } });
  const receipt = await repository.preflight(direct);
  assert.equal(receipt.cartVersion, null);
  assert.equal(calls[0].path, "/api/orders/preflight");
  assert.equal(calls[0].options.body.source, "direct");
  assert.equal(calls[0].options.body.expected_cart_version, null);
  assert.equal(calls[0].options.body.items.length, 1);
  await assert.rejects(() => repository.preflight({ ...direct, expectedCartVersion: checkoutFixture.expectedCartVersion }));
  const missing = createCommerceRepository({ async request() { const result = { ...preflightPayload }; delete result.cart_version; return result; } });
  await assert.rejects(() => missing.preflight(direct));
});
