import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  runStagingVerification,
  stagingConfiguration,
  StagingVerificationError,
} from "../../scripts/verify-staging.mjs";

function verificationEnv(overrides = {}) {
  return {
    APP_RUNTIME_MODE:"staging",
    STAGING_API_BASE_URL:"http://api.test",
    STAGING_OIDC_ISSUER_URL:"https://identity.example.test/realms/ido",
    STAGING_OIDC_VERIFIER_CLIENT_ID:"ido-staging-verifier",
    STAGING_BUYER_A_EMAIL:"buyer-a@example.test",
    STAGING_BUYER_A_PASSWORD:"buyer-a-secret",
    STAGING_BUYER_B_EMAIL:"buyer-b@example.test",
    STAGING_BUYER_B_PASSWORD:"buyer-b-secret",
    STAGING_MERCHANT_EMAIL:"merchant@example.test",
    STAGING_MERCHANT_PASSWORD:"merchant-secret",
    STAGING_ADMIN_EMAIL:"admin@example.test",
    STAGING_ADMIN_PASSWORD:"admin-secret",
    STAGING_SECRET_ROTATED_AT:new Date().toISOString(),
    ...overrides,
  };
}

function json(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers:{ "Content-Type":"application/json",...headers },
  });
}

function accessToken(role){
  const claims={sub:`user-${role}`,account_id:`user-${role}`,realm_access:{roles:role==="admin"?["admin"]:role==="merchant"?["merchant"]:["consumer"]}};
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
}

function readonlyFetch() {
  const roleByEmail = {
    "buyer-a@example.test":"buyerA",
    "buyer-b@example.test":"buyerB",
    "ido-verify-buyer-a@staging.invalid":"buyerA",
    "ido-verify-buyer-b@staging.invalid":"buyerB",
    "merchant@example.test":"merchant",
    "admin@example.test":"admin",
  };
  const accountCenters = Object.fromEntries(["buyerA", "buyerB", "merchant", "admin"].map(role => [role, {
    profile:{ display_name:`Staging ${role}`,bio:null,avatar_url:null,version:1,account_status:"active",updated_at:new Date().toISOString() },
    preferences:{ auto_save_creations:true,publish_public_by_default:false,personalized_recommendations:false,analytics_consent:false,discoverable_profile:false,version:1,updated_at:new Date().toISOString() },
    exports:[],deletion:null,
  }]));
  const receipts = { profile:new Map(),preferences:new Map() };
  let requestSequence = 0;
  const withRequestId = (status, payload) => json(status, payload, { "X-Request-Id":`request-${++requestSequence}` });
  return vi.fn(async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "identity.example.test") {
      const email = new URLSearchParams(String(init.body)).get("username");
      const role = roleByEmail[email];
      return json(200,{access_token:accessToken(role)});
    }
    const authorization = new Headers(init.headers).get("Authorization");
    const role = authorization ? Object.keys(roleByEmail).map(email=>roleByEmail[email]).find(candidate=>authorization===`Bearer ${accessToken(candidate)}`)||"anonymous" : "anonymous";
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (url.pathname === "/api/health") return json(200, {
      ok:true,
      runtimeMode:"staging",
      configured:{ postgres:true, doubao:false, openai:false, image:false, identity:true },
      postgres:{ configured:true,reachable:true },
      objectStorage:{ configured:false,provider:"unconfigured" },
      imageProvider:"openai",
      paymentConfigured:false,
      aiRealUserTrafficAllowed:false,
    });
    if (url.pathname === "/api/ai/budget") return json(503, { code:"AI_REAL_USER_TRAFFIC_DISABLED" });
    if (url.pathname === "/api/orders" && role === "anonymous") return json(401, { code:"UNAUTHORIZED" });
    if (url.pathname === "/api/account" && role === "anonymous") return json(401, { code:"UNAUTHORIZED" });
    if (url.pathname === "/api/account" && method === "GET") return json(200, structuredClone(accountCenters[role]));
    if (url.pathname === "/api/account/profile" && method === "PATCH") {
      const center = accountCenters[role];
      const { idempotency_key:key,...fingerprintInput } = body;
      const fingerprint = JSON.stringify(fingerprintInput);
      const receipt = receipts.profile.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
      if (receipt) return withRequestId(200, structuredClone(receipt.payload));
      if (body.expected_version !== center.profile.version) return json(409, { code:"ACCOUNT_PROFILE_VERSION_CONFLICT" });
      center.profile = {
        ...center.profile,
        display_name:body.display_name,
        bio:body.bio,
        avatar_url:body.avatar_url,
        version:center.profile.version + 1,
        updated_at:new Date().toISOString(),
      };
      receipts.profile.set(key, { fingerprint,payload:structuredClone(center.profile) });
      return withRequestId(200, structuredClone(center.profile));
    }
    if (url.pathname === "/api/account/preferences" && method === "PATCH") {
      const center = accountCenters[role];
      const { idempotency_key:key,expected_version:expectedVersion,...values } = body;
      const fingerprint = JSON.stringify({ expected_version:expectedVersion,...values });
      const receipt = receipts.preferences.get(key);
      if (receipt && receipt.fingerprint !== fingerprint) return json(409, { code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
      if (receipt) return withRequestId(200, structuredClone(receipt.payload));
      if (expectedVersion !== center.preferences.version) return json(409, { code:"ACCOUNT_PREFERENCES_VERSION_CONFLICT" });
      center.preferences = {
        ...center.preferences,
        ...values,
        version:center.preferences.version + 1,
        updated_at:new Date().toISOString(),
      };
      receipts.preferences.set(key, { fingerprint,payload:structuredClone(center.preferences) });
      return withRequestId(200, structuredClone(center.preferences));
    }
    if (url.pathname.startsWith("/api/admin/") && role !== "admin") return json(403, { code:"FORBIDDEN" });
    if (url.pathname === "/api/merchant/orders" && role !== "merchant") return json(403, { code:"FORBIDDEN" });
    if (url.pathname === "/api/merchant/store") return json(200, { store:{ id:"store-merchant" } });
    if (url.pathname === "/api/merchant/products" || url.pathname === "/api/merchant/orders") return json(200, { items:[] });
    if (url.pathname.startsWith("/api/admin/")) return json(200, { items:[] });
    const ownedEndpoints = new Set(["/api/addresses", "/api/cart", "/api/creations", "/api/orders"]);
    if (ownedEndpoints.has(url.pathname)) return json(200, { items:[{ id:`${url.pathname}-${role}`, user_id:`user-${role}` }] });
    if (url.pathname === "/api/favorites") return json(200, { items:[] });
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
}

function writableFetch() {
  const roleByEmail = {
    "buyer-a@example.test":"buyerA",
    "buyer-b@example.test":"buyerB",
    "merchant@example.test":"merchant",
    "admin@example.test":"admin",
  };
  const state = { address:null, creation:null, order:null, favorite:false, stock:5 };
  return vi.fn(async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method || "GET";
    const body = init.body && url.hostname !== "identity.example.test" ? JSON.parse(String(init.body)) : null;
    if (url.hostname === "identity.example.test") {
      const role=roleByEmail[new URLSearchParams(String(init.body)).get("username")];
      return json(200,{access_token:accessToken(role)});
    }
    const authorization=new Headers(init.headers).get("Authorization");
    const role=authorization?Object.keys(roleByEmail).map(email=>roleByEmail[email]).find(candidate=>authorization===`Bearer ${accessToken(candidate)}`)||"anonymous":"anonymous";
    if (url.pathname === "/api/health") return json(200, { ok:true, runtimeMode:"staging", configured:{ postgres:true, doubao:false, openai:false, image:false, identity:true }, postgres:{ configured:true,reachable:true }, objectStorage:{ configured:false,provider:"unconfigured" }, imageProvider:"openai", paymentConfigured:false, aiRealUserTrafficAllowed:false });
    if (url.pathname === "/api/ai/budget") return json(503, { code:"AI_REAL_USER_TRAFFIC_DISABLED" });
    if (url.pathname === "/api/orders" && role === "anonymous") return json(401, { code:"UNAUTHORIZED" });
    if (url.pathname === "/api/account" && role === "anonymous") return json(401, { code:"UNAUTHORIZED" });
    if (url.pathname.startsWith("/api/admin/") && role !== "admin") return json(403, { code:"FORBIDDEN" });
    if (url.pathname === "/api/merchant/orders" && role !== "merchant") return json(403, { code:"FORBIDDEN" });
    if (url.pathname === "/api/merchant/store") return json(200, { store:state.store || null });
    if (url.pathname === "/api/store-application" && method === "GET") return json(200, { store:null });
    if (url.pathname === "/api/store-application" && method === "POST") return json(201, { id:"store-1", owner_id:"user-merchant", status:"pending" });
    if (url.pathname === "/api/admin/store-applications/store-1" && method === "PATCH") {
      state.store = { id:"store-1", owner_id:"user-merchant", status:"active" };
      return json(200, state.store);
    }
    if (url.pathname === "/api/products" && method === "POST") return json(201, { id:"product-1", store_id:"store-1", ...body });
    if (url.pathname === "/api/merchant/products/product-1/variants" && method === "POST") return json(201, { id:"variant-1", product_id:"product-1", ...body });
    if (url.pathname === "/api/admin/product-reviews/product-1" && method === "PATCH") return json(200, { id:"product-1", store_id:"store-1", name:"Verified", status:"active", base_price:123.45 });
    if (url.pathname === "/api/merchant/products") return json(200, { items:state.store ? [{ id:"product-1" }] : [] });
    if (url.pathname === "/api/merchant/orders") return json(200, { items:[] });
    if (url.pathname === "/api/admin/store-applications" || url.pathname === "/api/admin/product-reviews") return json(200, { items:[] });
    if (url.pathname === "/api/admin/orders") return json(200, { items:state.order ? [state.order] : [] });
    if (url.pathname === "/api/products" && method === "GET") return json(200, { items:[{
      id:"product-1", status:"active", product_variants:[{ id:"variant-1", product_id:"product-1", price:123.45, stock:state.stock }],
    }] });
    if (url.pathname === "/api/favorites" && method === "POST") { state.favorite = true; return json(201, { product_id:"product-1" }); }
    if (url.pathname === "/api/cart" && method === "POST") return json(201, { id:"cart-1", user_id:"user-buyerA", product_id:"product-1" });
    if (url.pathname === "/api/addresses" && method === "POST") { state.address = { id:"address-1", user_id:"user-buyerA", ...body }; return json(201, state.address); }
    if (url.pathname === "/api/creations" && method === "POST") { state.creation = { id:"creation-1", user_id:"user-buyerA", payload:body.payload }; return json(201, state.creation); }
    if (url.pathname === "/api/orders" && method === "POST") {
      const quantity = body.items[0].quantity;
      if (state.order && quantity !== 1) return json(409, { code:"IDEMPOTENCY_CONFLICT" });
      if (!state.order) {
        state.stock -= 1;
        state.order = { id:"order-1", user_id:"user-buyerA", status:"pending_payment", payment_status:"unpaid", total:123.45 };
      }
      return json(state.order.created ? 200 : 201, state.order);
    }
    const owned = role === "buyerA";
    if (url.pathname === "/api/addresses") return json(200, { items:owned && state.address ? [state.address] : [] });
    if (url.pathname === "/api/creations") return json(200, { items:owned && state.creation ? [state.creation] : [] });
    if (url.pathname === "/api/orders") return json(200, { items:owned && state.order ? [state.order] : [] });
    if (url.pathname === "/api/cart") return json(200, { items:[] });
    if (url.pathname === "/api/favorites") return json(200, { items:owned && state.favorite ? [{ product_id:"product-1" }] : [] });
    throw new Error(`Unexpected request: ${method} ${url.pathname}`);
  });
}

describe("staging verifier", () => {
  it("requires staging mode and four injected account credentials without requiring a service key", () => {
    const config = stagingConfiguration(verificationEnv());
    expect(config.verifyWrites).toBe(false);
    expect(config.accounts.admin.password).toBe("admin-secret");
    expect(() => stagingConfiguration(verificationEnv({ STAGING_ADMIN_PASSWORD:"" })))
      .toThrow(/STAGING_ADMIN_PASSWORD/);
  });

  it("blocks write verification until backup and migration evidence are provided", () => {
    expect(() => stagingConfiguration(verificationEnv({ STAGING_VERIFY_WRITES:"true" })))
      .toThrow(/STAGING_BACKUP_PATH/);
  });

  it("accepts fresh external backup evidence with an aligned migration audit", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "aigc-staging-evidence-"));
    try {
      const backupPath = path.join(directory, "backup.zip");
      const auditPath = path.join(directory, "migration-audit.json");
      writeFileSync(backupPath, "backup");
      const evidenceNow = statSync(backupPath).mtimeMs + 1000;
      writeFileSync(auditPath, JSON.stringify({
        checkedAt:new Date(evidenceNow).toISOString(),
        localHead:"0011_legacy_data_continuity",
        remoteApplied:["0011_legacy_data_continuity"],
        schemaDrift:false,
        drift:[],
      }));
      const config = stagingConfiguration(verificationEnv({
        STAGING_SECRET_ROTATED_AT:new Date(evidenceNow).toISOString(),
        STAGING_BACKUP_PATH:backupPath,
        STAGING_MIGRATION_AUDIT_PATH:auditPath,
        STAGING_VERIFY_WRITES:"true",
      }), evidenceNow);
      expect(config.verifyWrites).toBe(true);
      expect(config.writeEvidence).toEqual({ backupPath, migrationAuditPath:auditPath });
    } finally {
      rmSync(directory, { recursive:true, force:true });
    }
  });

  it("verifies health, authentication, ownership, and role boundaries without logging credentials", async () => {
    const fetchImpl = readonlyFetch();
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env:verificationEnv(), fetchImpl, logger }))
      .resolves.toEqual({ accounts:4, accountWriteVerification:false, verificationScope:"full", writeVerification:false });
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).not.toContain("buyer-a@example.test");
    expect(output).not.toContain("secret");
    expect(output).toContain("PASS account-owned asset isolation");
  });

  it("verifies only two isolated consumers in the mobile scope and forbids writes", async () => {
    const env = verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_MERCHANT_EMAIL:"",
      STAGING_MERCHANT_PASSWORD:"",
      STAGING_ADMIN_EMAIL:"",
      STAGING_ADMIN_PASSWORD:"",
    });
    const fetchImpl = readonlyFetch();
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env, fetchImpl, logger }))
      .resolves.toEqual({ accounts:2, accountWriteVerification:false, verificationScope:"consumer-mobile", writeVerification:false });
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).toContain("PASS consumer account centers");
    expect(output).toContain("PASS consumer account-owned asset isolation");
    expect(output).toContain("SKIP account profile/preferences writes");
    expect(output).toContain("SKIP other user business writes, merchant, administrator, payment, push, and real-user AI");
    expect(fetchImpl.mock.calls.some(([, init]) => String(init?.body || "").includes("merchant@example.test"))).toBe(false);
  });

  it("refuses write verification in the consumer mobile scope", () => {
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_WRITES:"true",
    }))).toThrow(/STAGING_VERIFY_WRITES must remain false/);
  });

  it("limits account write verification to the two reserved consumers", () => {
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_ACCOUNT_WRITES:"true",
    }))).toThrow(/reserved buyerA account/);
  });

  it("refuses the account-only write flag outside the consumer mobile scope", () => {
    expect(() => stagingConfiguration(verificationEnv({
      STAGING_VERIFY_ACCOUNT_WRITES:"true",
    }))).toThrow(/requires STAGING_VERIFY_SCOPE=consumer-mobile/);
  });

  it("verifies account writes, conflicts, isolation, authoritative reads, and restoration", async () => {
    const env = verificationEnv({
      STAGING_VERIFY_SCOPE:"consumer-mobile",
      STAGING_VERIFY_ACCOUNT_WRITES:"true",
      STAGING_BUYER_A_EMAIL:"ido-verify-buyer-a@staging.invalid",
      STAGING_BUYER_B_EMAIL:"ido-verify-buyer-b@staging.invalid",
      STAGING_MERCHANT_EMAIL:"",
      STAGING_MERCHANT_PASSWORD:"",
      STAGING_ADMIN_EMAIL:"",
      STAGING_ADMIN_PASSWORD:"",
    });
    const logger = { log:vi.fn() };
    await expect(runStagingVerification({ env, fetchImpl:readonlyFetch(), logger }))
      .resolves.toEqual({ accounts:2, accountWriteVerification:true, verificationScope:"consumer-mobile", writeVerification:false });
    const output = logger.log.mock.calls.flat().join("\n");
    expect(output).toContain("PASS account profile/preferences writes, idempotency, conflicts, authoritative reads, isolation, and restore");
    expect(output).not.toContain("staging.invalid");
    expect(output).not.toContain("secret");
  });

  it("rejects an old API process that does not report the payment boundary", async () => {
    const fetchImpl = vi.fn(async input => {
      const url = new URL(String(input));
      if (url.pathname === "/api/health") return json(200, {
        ok:true,
        runtimeMode:"staging",
        configured:{ postgres:true, doubao:false, openai:false, image:false, identity:true },
        postgres:{ configured:true,reachable:true },
        objectStorage:{ configured:false,provider:"unconfigured" },
        imageProvider:"openai",
        aiRealUserTrafficAllowed:false,
      });
      throw new Error("Authentication must not run after a failed health gate");
    });
    await expect(runStagingVerification({ env:verificationEnv(), fetchImpl, logger:{ log:vi.fn() } }))
      .rejects.toEqual(expect.any(StagingVerificationError));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("verifies the guarded store, product, account, and pending-order write journey", async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "aigc-staging-write-"));
    try {
      const backupPath = path.join(directory, "backup.zip");
      const auditPath = path.join(directory, "migration-audit.json");
      writeFileSync(backupPath, "backup");
      const evidenceNow = statSync(backupPath).mtimeMs + 1000;
      writeFileSync(auditPath, JSON.stringify({
        checkedAt:new Date(evidenceNow).toISOString(),
        localHead:"0011_legacy_data_continuity",
        remoteApplied:["0011_legacy_data_continuity"],
        schemaDrift:false,
        drift:[],
      }));
      const logger = { log:vi.fn() };
      await expect(runStagingVerification({
        env:verificationEnv({
          STAGING_SECRET_ROTATED_AT:new Date(evidenceNow).toISOString(),
          STAGING_BACKUP_PATH:backupPath,
          STAGING_MIGRATION_AUDIT_PATH:auditPath,
          STAGING_VERIFY_WRITES:"true",
        }),
        fetchImpl:writableFetch(),
        logger,
        now:evidenceNow,
      })).resolves.toEqual({ accounts:4, accountWriteVerification:false, verificationScope:"full", writeVerification:true });
      expect(logger.log.mock.calls.flat().join("\n")).toContain("PASS write, idempotency, price, inventory");
    } finally {
      rmSync(directory, { recursive:true, force:true });
    }
  });
});
