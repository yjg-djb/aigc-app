import crypto from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { postgresSchemaMigrations } from "../server/storage/postgres/schema-migrations.ts";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SAFE_LOCAL_KEYS = new Set([
  "APP_RUNTIME_MODE",
  "STAGING_SECRET_ROTATED_AT",
  "STAGING_VERIFY_SCOPE",
  "OIDC_ISSUER_URL",
  "OIDC_VERIFIER_CLIENT_ID",
  "VITE_API_BASE_URL",
]);
const ACCOUNT_ENV = {
  buyerA:["STAGING_BUYER_A_EMAIL", "STAGING_BUYER_A_PASSWORD"],
  buyerB:["STAGING_BUYER_B_EMAIL", "STAGING_BUYER_B_PASSWORD"],
  merchant:["STAGING_MERCHANT_EMAIL", "STAGING_MERCHANT_PASSWORD"],
  admin:["STAGING_ADMIN_EMAIL", "STAGING_ADMIN_PASSWORD"],
};
const CONSUMER_MOBILE_ACCOUNTS = ["buyerA", "buyerB"];
const VERIFICATION_SCOPES = new Set(["full", "consumer-mobile"]);
const RESERVED_CONSUMER_EMAILS = {
  buyerA:"ido-verify-buyer-a@staging.invalid",
  buyerB:"ido-verify-buyer-b@staging.invalid",
};

export class StagingVerificationError extends Error {}

function assert(condition, message) {
  if (!condition) throw new StagingVerificationError(message);
}

function loadSafeLocalConfiguration(env) {
  const envPath = path.join(rootDir, ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!match || !SAFE_LOCAL_KEYS.has(match[1]) || match[1] in env) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    env[match[1]] = value;
  }
}

function baseUrl(value) {
  return String(value || "").trim().replace(/\/$/, "");
}

function requireRecentTimestamp(value, label, now = Date.now()) {
  const timestamp = Date.parse(String(value || ""));
  const age = now - timestamp;
  if (!Number.isFinite(timestamp) || age < -5 * 60 * 1000 || age > 30 * 24 * 60 * 60 * 1000) {
    throw new StagingVerificationError(`${label} must be a valid timestamp from the last 30 days`);
  }
  return new Date(timestamp).toISOString();
}

function latestLocalMigration() {
  return postgresSchemaMigrations.at(-1)?.id || "";
}

function writeEvidence(env, now) {
  const backupPath = path.resolve(String(env.STAGING_BACKUP_PATH || ""));
  const migrationAuditPath = path.resolve(String(env.STAGING_MIGRATION_AUDIT_PATH || ""));
  if (!env.STAGING_BACKUP_PATH) throw new StagingVerificationError("STAGING_BACKUP_PATH is required for write verification");
  if (!env.STAGING_MIGRATION_AUDIT_PATH) throw new StagingVerificationError("STAGING_MIGRATION_AUDIT_PATH is required for write verification");
  for (const [label, file] of [["backup", backupPath], ["migration audit", migrationAuditPath]]) {
    assert(!file.toLowerCase().startsWith(`${rootDir}${path.sep}`.toLowerCase()), `Staging ${label} evidence must be stored outside the repository`);
    assert(existsSync(file) && statSync(file).isFile() && statSync(file).size > 0, `Staging ${label} evidence is missing or empty`);
  }
  const backupAge = now - statSync(backupPath).mtimeMs;
  assert(backupAge >= 0 && backupAge <= 24 * 60 * 60 * 1000, "Staging backup must be less than 24 hours old");
  let audit;
  try { audit = JSON.parse(readFileSync(migrationAuditPath, "utf8")); }
  catch { throw new StagingVerificationError("Staging migration audit is not valid JSON"); }
  requireRecentTimestamp(audit?.checkedAt, "Migration audit checkedAt", now);
  assert(Array.isArray(audit?.drift) && audit.drift.length === 0, "Staging migration audit reports drift");
  assert(audit?.schemaDrift === false, "Staging schema diff reports drift");
  const localHead = latestLocalMigration();
  assert(audit?.localHead === localHead, `Migration audit localHead must equal ${localHead}`);
  assert(Array.isArray(audit?.remoteApplied) && audit.remoteApplied.includes(localHead), "Staging has not applied the latest local migration");
  return { backupPath, migrationAuditPath };
}

export function stagingConfiguration(env = process.env, now = Date.now()) {
  loadSafeLocalConfiguration(env);
  const missing = [];
  const runtimeMode = String(env.APP_RUNTIME_MODE || "").trim().toLowerCase();
  const apiBaseUrl = baseUrl(env.STAGING_API_BASE_URL || env.VITE_API_BASE_URL || "http://127.0.0.1:8787");
  const issuerUrl = baseUrl(env.STAGING_OIDC_ISSUER_URL || env.OIDC_ISSUER_URL);
  const verifierClientId = String(env.STAGING_OIDC_VERIFIER_CLIENT_ID || env.OIDC_VERIFIER_CLIENT_ID || "ido-staging-verifier").trim();
  const verificationScope = String(env.STAGING_VERIFY_SCOPE || "full").trim().toLowerCase();
  const rotatedAt = requireRecentTimestamp(env.STAGING_SECRET_ROTATED_AT, "STAGING_SECRET_ROTATED_AT", now);
  if (runtimeMode !== "staging") missing.push("APP_RUNTIME_MODE=staging");
  if (!issuerUrl) missing.push("STAGING_OIDC_ISSUER_URL or OIDC_ISSUER_URL");
  if (!verifierClientId) missing.push("STAGING_OIDC_VERIFIER_CLIENT_ID or OIDC_VERIFIER_CLIENT_ID");
  if (!VERIFICATION_SCOPES.has(verificationScope)) missing.push("STAGING_VERIFY_SCOPE=full or consumer-mobile");
  const requiredAccountNames = verificationScope === "consumer-mobile" ? CONSUMER_MOBILE_ACCOUNTS : Object.keys(ACCOUNT_ENV);
  for (const name of requiredAccountNames) {
    const keys = ACCOUNT_ENV[name];
    for (const key of keys) if (!String(env[key] || "").trim()) missing.push(key);
  }
  if (missing.length) throw new StagingVerificationError(`Missing staging configuration: ${missing.join(", ")}`);
  const verifyWrites = String(env.STAGING_VERIFY_WRITES || "").toLowerCase() === "true";
  const verifyAccountWrites = String(env.STAGING_VERIFY_ACCOUNT_WRITES || "").toLowerCase() === "true";
  if (verificationScope === "consumer-mobile" && verifyWrites) {
    throw new StagingVerificationError("STAGING_VERIFY_WRITES must remain false for consumer-mobile verification");
  }
  if (verifyAccountWrites && verificationScope !== "consumer-mobile") {
    throw new StagingVerificationError("STAGING_VERIFY_ACCOUNT_WRITES requires STAGING_VERIFY_SCOPE=consumer-mobile");
  }
  if (verifyAccountWrites) {
    for (const [name, email] of Object.entries(RESERVED_CONSUMER_EMAILS)) {
      const [emailKey] = ACCOUNT_ENV[name];
      if (String(env[emailKey] || "").trim() !== email) {
        throw new StagingVerificationError(`STAGING_VERIFY_ACCOUNT_WRITES requires the reserved ${name} account`);
      }
    }
  }
  return {
    apiBaseUrl,
    issuerUrl,
    verifierClientId,
    verificationScope,
    rotatedAt,
    verifyAccountWrites,
    verifyWrites,
    writeEvidence:verifyWrites ? writeEvidence(env, now) : null,
    accounts:Object.fromEntries(requiredAccountNames.map(name => {
      const [emailKey, passwordKey] = ACCOUNT_ENV[name];
      return [name, {
        email:String(env[emailKey]).trim(),
        password:String(env[passwordKey]),
      }];
    })),
  };
}

async function responsePayload(response) {
  const text = await response.text();
  if (!text.trim()) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function requestJson(fetchImpl, url, {
  body,
  expected = [200],
  headers = {},
  label,
  method = "GET",
  token,
} = {}) {
  const response = await fetchImpl(url, {
    method,
    headers:{
      ...(body === undefined ? {} : { "Content-Type":"application/json" }),
      ...(token ? { Authorization:`Bearer ${token}` } : {}),
      ...headers,
    },
    body:body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await responsePayload(response);
  if (!expected.includes(response.status)) {
    const code = payload?.code ? ` ${payload.code}` : "";
    throw new StagingVerificationError(`${label || "request"} returned HTTP ${response.status}${code}`);
  }
  return { headers:response.headers, payload, status:response.status };
}

async function signIn(fetchImpl, config, role) {
  const account = config.accounts[role];
  const response=await fetchImpl(`${config.issuerUrl}/protocol/openid-connect/token`,{
    method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({grant_type:"password",client_id:config.verifierClientId,username:account.email,password:account.password}),
  });
  const payload=await responsePayload(response);
  if(response.status!==200)throw new StagingVerificationError(`${role} authentication returned HTTP ${response.status}`);
  const token=String(payload?.access_token||""),encodedClaims=token.split(".")[1];
  assert(token&&encodedClaims,`${role} authentication returned an incomplete session`);
  let claims;
  try{claims=JSON.parse(Buffer.from(encodedClaims,"base64url").toString("utf8"));}
  catch{throw new StagingVerificationError(`${role} authentication returned an invalid access token`);}
  const roles=Array.isArray(claims?.realm_access?.roles)?claims.realm_access.roles:[];
  const resolvedRole=roles.includes("admin")?"admin":roles.includes("merchant")?"merchant":"consumer";
  assert(claims?.sub,`${role} authentication token is missing sub`);
  return{id:String(claims.account_id||claims.sub),role:resolvedRole,token};
}

async function api(fetchImpl, config, pathname, options = {}) {
  return requestJson(fetchImpl, `${config.apiBaseUrl}${pathname}`, options);
}

function items(payload) {
  return Array.isArray(payload?.items) ? payload.items : [];
}

function assertOwned(rows, userId, label) {
  for (const row of rows) {
    if (row?.user_id !== undefined) assert(String(row.user_id) === userId, `${label} returned a record owned by another account`);
  }
}

function ids(rows) {
  return new Set(rows.map(row => row?.id).filter(Boolean).map(String));
}

function assertDisjoint(left, right, label) {
  for (const id of left) assert(!right.has(id), `${label} leaked record ${id} across accounts`);
}

async function readAccountAssets(fetchImpl, config, session) {
  const endpoints = {
    addresses:"/api/addresses",
    cart:"/api/cart",
    creations:"/api/creations",
    favorites:"/api/favorites",
    orders:"/api/orders",
  };
  const result = {};
  for (const [label, pathname] of Object.entries(endpoints)) {
    const { payload } = await api(fetchImpl, config, pathname, { token:session.token, label:`${label} list` });
    result[label] = items(payload);
    assertOwned(result[label], session.id, label);
  }
  return result;
}

async function readAccountCenter(fetchImpl, config, session, label) {
  const { payload } = await api(fetchImpl, config, "/api/account", { token:session.token, label });
  assert(payload?.profile && payload?.preferences, `${label} returned an incomplete account center`);
  assert(Number.isInteger(payload.profile.version) && payload.profile.version >= 1, `${label} returned an invalid profile version`);
  assert(payload.profile.account_status === "active", `${label} account is not active`);
  assert(Number.isInteger(payload.preferences.version) && payload.preferences.version >= 1, `${label} returned an invalid preferences version`);
  assert(Array.isArray(payload.exports), `${label} returned an invalid export list`);
  return payload;
}

function profileRecordValues(profile) {
  return {
    display_name:profile.display_name,
    bio:profile.bio,
    avatar_url:profile.avatar_url,
    account_status:profile.account_status,
  };
}

function profileValues(center) {
  return profileRecordValues(center.profile);
}

function preferenceRecordValues(preferences) {
  return {
    auto_save_creations:preferences.auto_save_creations,
    publish_public_by_default:preferences.publish_public_by_default,
    personalized_recommendations:preferences.personalized_recommendations,
    analytics_consent:preferences.analytics_consent,
    discoverable_profile:preferences.discoverable_profile,
  };
}

function preferenceValues(center) {
  return preferenceRecordValues(center.preferences);
}

function sameValues(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function assertRequestId(result, label) {
  assert(String(result.headers?.get("x-request-id") || "").trim(), `${label} response is missing X-Request-Id`);
}

async function restoreAccountCenter(fetchImpl, config, session, original) {
  let current = await readAccountCenter(fetchImpl, config, session, "account restore read");
  if (!sameValues(profileValues(current), profileValues(original))) {
    const restored = await api(fetchImpl, config, "/api/account/profile", {
      body:{
        expected_version:current.profile.version,
        display_name:original.profile.display_name,
        bio:original.profile.bio,
        avatar_url:original.profile.avatar_url,
        idempotency_key:crypto.randomUUID(),
      },
      label:"account profile restore", method:"PATCH", token:session.token,
    });
    assertRequestId(restored, "account profile restore");
    current = await readAccountCenter(fetchImpl, config, session, "account profile restore verification");
  }
  if (!sameValues(preferenceValues(current), preferenceValues(original))) {
    const restored = await api(fetchImpl, config, "/api/account/preferences", {
      body:{
        expected_version:current.preferences.version,
        ...preferenceValues(original),
        idempotency_key:crypto.randomUUID(),
      },
      label:"account preferences restore", method:"PATCH", token:session.token,
    });
    assertRequestId(restored, "account preferences restore");
    current = await readAccountCenter(fetchImpl, config, session, "account preferences restore verification");
  }
  assert(sameValues(profileValues(current), profileValues(original)), "Account profile restore did not recover the original values");
  assert(sameValues(preferenceValues(current), preferenceValues(original)), "Account preferences restore did not recover the original values");
  assert(sameValues(current.exports, original.exports), "Account verification changed export history");
  assert(sameValues(current.deletion, original.deletion), "Account verification changed deletion state");
}

async function verifyAccountWrites(fetchImpl, config, sessions) {
  const session = sessions.buyerA;
  const original = await readAccountCenter(fetchImpl, config, session, "buyer A account write baseline");
  const buyerBBefore = await readAccountCenter(fetchImpl, config, sessions.buyerB, "buyer B account write baseline");
  const runId = crypto.randomUUID();
  let verificationFailure = null;
  try {
    const profileKey = crypto.randomUUID();
    const profileBody = {
      expected_version:original.profile.version,
      display_name:`Staging Consumer ${runId.slice(0, 8)}`,
      bio:`Controlled account verification ${runId}`,
      avatar_url:null,
      idempotency_key:profileKey,
    };
    const profileWrite = await api(fetchImpl, config, "/api/account/profile", {
      body:profileBody,label:"account profile write",method:"PATCH",token:session.token,
    });
    assertRequestId(profileWrite, "account profile write");
    assert(profileWrite.payload?.version === original.profile.version + 1, "Account profile version did not advance exactly once");
    const expectedProfile = {
      display_name:profileBody.display_name,
      bio:profileBody.bio,
      avatar_url:profileBody.avatar_url,
      account_status:original.profile.account_status,
    };
    assert(sameValues(profileRecordValues(profileWrite.payload || {}), expectedProfile), "Account profile write returned different values");

    const profileReplay = await api(fetchImpl, config, "/api/account/profile", {
      body:profileBody,label:"account profile idempotent replay",method:"PATCH",token:session.token,
    });
    assertRequestId(profileReplay, "account profile idempotent replay");
    assert(profileReplay.payload?.version === profileWrite.payload.version, "Account profile replay advanced the version twice");
    assert(sameValues(profileRecordValues(profileReplay.payload || {}), expectedProfile), "Account profile replay returned different values");
    const profileConflict = await api(fetchImpl, config, "/api/account/profile", {
      body:{ ...profileBody,bio:`conflicting ${runId}` },expected:[409],label:"account profile idempotency conflict",method:"PATCH",token:session.token,
    });
    assert(profileConflict.payload?.code === "ACCOUNT_IDEMPOTENCY_CONFLICT", "Account profile changed-payload replay did not return the expected conflict");
    const profileStale = await api(fetchImpl, config, "/api/account/profile", {
      body:{ ...profileBody,idempotency_key:crypto.randomUUID() },expected:[409],label:"account profile stale version",method:"PATCH",token:session.token,
    });
    assert(profileStale.payload?.code === "ACCOUNT_PROFILE_VERSION_CONFLICT", "Account profile stale version did not return the expected conflict");
    const profileAuthoritative = await readAccountCenter(fetchImpl, config, session, "account profile authoritative read");
    assert(profileAuthoritative.profile.version === profileWrite.payload.version, "Account profile authoritative version disagrees with the write");
    assert(sameValues(profileValues(profileAuthoritative), expectedProfile), "Account profile authoritative read lost the write");

    const preferencesKey = crypto.randomUUID();
    const preferencesBody = {
      expected_version:profileAuthoritative.preferences.version,
      ...preferenceValues(profileAuthoritative),
      discoverable_profile:!profileAuthoritative.preferences.discoverable_profile,
      idempotency_key:preferencesKey,
    };
    const preferencesWrite = await api(fetchImpl, config, "/api/account/preferences", {
      body:preferencesBody,label:"account preferences write",method:"PATCH",token:session.token,
    });
    assertRequestId(preferencesWrite, "account preferences write");
    assert(preferencesWrite.payload?.version === original.preferences.version + 1, "Account preferences version did not advance exactly once");
    const expectedPreferences = preferenceRecordValues(preferencesBody);
    assert(sameValues(preferenceRecordValues(preferencesWrite.payload || {}), expectedPreferences), "Account preferences write returned different values");

    const preferencesReplay = await api(fetchImpl, config, "/api/account/preferences", {
      body:preferencesBody,label:"account preferences idempotent replay",method:"PATCH",token:session.token,
    });
    assertRequestId(preferencesReplay, "account preferences idempotent replay");
    assert(preferencesReplay.payload?.version === preferencesWrite.payload.version, "Account preferences replay advanced the version twice");
    assert(sameValues(preferenceRecordValues(preferencesReplay.payload || {}), expectedPreferences), "Account preferences replay returned different values");
    const preferencesConflict = await api(fetchImpl, config, "/api/account/preferences", {
      body:{ ...preferencesBody,analytics_consent:!preferencesBody.analytics_consent },expected:[409],label:"account preferences idempotency conflict",method:"PATCH",token:session.token,
    });
    assert(preferencesConflict.payload?.code === "ACCOUNT_IDEMPOTENCY_CONFLICT", "Account preferences changed-payload replay did not return the expected conflict");
    const preferencesStale = await api(fetchImpl, config, "/api/account/preferences", {
      body:{ ...preferencesBody,idempotency_key:crypto.randomUUID() },expected:[409],label:"account preferences stale version",method:"PATCH",token:session.token,
    });
    assert(preferencesStale.payload?.code === "ACCOUNT_PREFERENCES_VERSION_CONFLICT", "Account preferences stale version did not return the expected conflict");
    const authoritative = await readAccountCenter(fetchImpl, config, session, "account preferences authoritative read");
    assert(authoritative.preferences.version === preferencesWrite.payload.version, "Account preferences authoritative version disagrees with the write");
    assert(sameValues(preferenceValues(authoritative), expectedPreferences), "Account preferences authoritative read lost the write");

    const buyerBAfter = await readAccountCenter(fetchImpl, config, sessions.buyerB, "buyer B account write isolation");
    assert(sameValues(profileValues(buyerBAfter), profileValues(buyerBBefore)), "Buyer A profile write changed Buyer B profile");
    assert(sameValues(preferenceValues(buyerBAfter), preferenceValues(buyerBBefore)), "Buyer A preferences write changed Buyer B preferences");
    assert(buyerBAfter.profile.version === buyerBBefore.profile.version, "Buyer A profile write advanced Buyer B profile version");
    assert(buyerBAfter.preferences.version === buyerBBefore.preferences.version, "Buyer A preferences write advanced Buyer B preferences version");
  } catch (error) {
    verificationFailure = error;
  }

  try {
    await restoreAccountCenter(fetchImpl, config, session, original);
  } catch (error) {
    throw new StagingVerificationError(`Account verification restore failed: ${error instanceof Error ? error.message : "unknown error"}`);
  }
  if (verificationFailure) throw verificationFailure;
}

async function provisionMerchantCatalog(fetchImpl, config, sessions, runId) {
  const merchantToken = sessions.merchant.token;
  const adminToken = sessions.admin.token;
  const { payload:managedStore } = await api(fetchImpl, config, "/api/merchant/store", { label:"merchant store precondition", token:merchantToken });
  assert(!managedStore?.store, "Write verification requires a fresh merchant account without an active store");
  const { payload:existingApplication } = await api(fetchImpl, config, "/api/store-application", {
    label:"store application precondition", token:merchantToken,
  });
  assert(!existingApplication?.store, "Write verification requires a merchant account without an existing store application");

  const { payload:application } = await api(fetchImpl, config, "/api/store-application", {
    body:{
      name:`Staging Verify ${runId.slice(0, 8)}`,
      store_type:"merchant",
      description:`Automated staging store used only to verify account ownership and review boundaries for run ${runId}.`,
      entity_type:"company",
      entity_name:`Staging Verify Entity ${runId.slice(0, 8)}`,
      contact_name:"Staging Tester",
      contact_phone:"18800000000",
      product_categories:["Staging Verification"],
      accept_agreement:true,
    },
    expected:[200, 201], label:"store application create", method:"POST", token:merchantToken,
  });
  assert(application?.id && application.status === "pending", "Store application did not enter pending review");
  const { payload:approvedStore } = await api(fetchImpl, config, `/api/admin/store-applications/${encodeURIComponent(application.id)}`, {
    body:{ decision:"approve", reason:`staging verification ${runId}` },
    label:"store application approval", method:"PATCH", token:adminToken,
  });
  assert(approvedStore?.status === "active" && String(approvedStore.owner_id) === sessions.merchant.id, "Approved store is not active or belongs to another account");

  const productName = `Staging Verify Product ${runId.slice(0, 8)}`;
  const { payload:pendingProduct } = await api(fetchImpl, config, "/api/products", {
    body:{
      name:productName,
      sku:`STG-${runId.slice(0, 8).toUpperCase()}`,
      category:"Staging Verification",
      resource_type:"product",
      description:`Automated staging product for ${runId}`,
      cover_url:"/product-assets/staging-verification.png",
      base_price:123.45,
      currency:"CNY",
      customizable:false,
      status:"pending_review",
      metadata:{ stagingVerification:runId },
    },
    expected:[201], label:"merchant product create", method:"POST", token:merchantToken,
  });
  assert(pendingProduct?.id && pendingProduct.status === "pending_review", "Product did not enter pending review");
  const { payload:variant } = await api(fetchImpl, config, `/api/merchant/products/${encodeURIComponent(pendingProduct.id)}/variants`, {
    body:{
      name:"Staging Variant",
      sku:`STG-V-${runId.slice(0, 8).toUpperCase()}`,
      attributes:{ verification:"true" },
      price:123.45,
      stock:5,
    },
    expected:[201], label:"merchant variant create", method:"POST", token:merchantToken,
  });
  const { payload:activeProduct } = await api(fetchImpl, config, `/api/admin/product-reviews/${encodeURIComponent(pendingProduct.id)}`, {
    body:{ decision:"approve", reason:`staging verification ${runId}` },
    label:"product approval", method:"PATCH", token:adminToken,
  });
  assert(activeProduct?.status === "active", "Approved product is not active");
  return { product:{ ...activeProduct, product_variants:[variant] }, variant };
}

async function verifyWrites(fetchImpl, config, sessions, before, selection, runId) {
  const { product, variant } = selection;
  assert(!before.buyerB.favorites.some(item => String(item.product_id) === String(product.id)), "Buyer B already owns the verification favorite");
  assert(!before.buyerB.cart.some(item => String(item.product_id) === String(product.id)), "Buyer B already owns the verification cart product");

  await api(fetchImpl, config, "/api/favorites", {
    body:{ productId:product.id }, expected:[201], label:"favorite create", method:"POST", token:sessions.buyerA.token,
  });
  const { payload:cartItem } = await api(fetchImpl, config, "/api/cart", {
    body:{ productId:product.id, variantId:variant.id, quantity:1, customization:{ stagingVerification:runId } },
    expected:[200, 201], headers:{ "Idempotency-Key":crypto.randomUUID() }, label:"cart create", method:"POST", token:sessions.buyerA.token,
  });
  const { payload:address } = await api(fetchImpl, config, "/api/addresses", {
    body:{
      recipient:`Staging Verify ${runId.slice(0, 8)}`,
      phone:"18800000000",
      province:"Test",
      city:"Test",
      district:"Test",
      detail:`Automated staging verification ${runId}`,
      isDefault:false,
    },
    expected:[201], headers:{ "Idempotency-Key":crypto.randomUUID() }, label:"address create", method:"POST", token:sessions.buyerA.token,
  });
  const { payload:creation } = await api(fetchImpl, config, "/api/creations", {
    body:{ payload:{ title:`Staging Verify ${runId}`, productId:product.id, stagingVerification:runId } },
    expected:[201], label:"creation create", method:"POST", token:sessions.buyerA.token,
  });

  const idempotencyKey = crypto.randomUUID();
  const orderBody = {
    addressId:address.id,
    items:[{ product_id:product.id, variant_id:variant.id, quantity:1, customization:{ stagingVerification:runId } }],
    note:`staging-verification:${runId}`,
  };
  const first = await api(fetchImpl, config, "/api/orders", {
    body:orderBody,
    expected:[200, 201],
    headers:{ "Idempotency-Key":idempotencyKey },
    label:"order create",
    method:"POST",
    token:sessions.buyerA.token,
  });
  const retry = await api(fetchImpl, config, "/api/orders", {
    body:orderBody,
    expected:[200, 201],
    headers:{ "Idempotency-Key":idempotencyKey },
    label:"order idempotent retry",
    method:"POST",
    token:sessions.buyerA.token,
  });
  assert(first.payload?.id && retry.payload?.id === first.payload.id, "Idempotent retry returned a different order");
  assert(first.payload.status === "pending_payment" && first.payload.payment_status === "unpaid", "Created order is not pending_payment/unpaid");
  assert(Number(first.payload.total) === Number(variant.price), "Order total does not match the selected server-side variant price");

  await api(fetchImpl, config, "/api/orders", {
    body:{ ...orderBody, items:[{ ...orderBody.items[0], quantity:2 }] },
    expected:[409],
    headers:{ "Idempotency-Key":idempotencyKey },
    label:"conflicting idempotency reuse",
    method:"POST",
    token:sessions.buyerA.token,
  });

  const after = {
    buyerA:await readAccountAssets(fetchImpl, config, sessions.buyerA),
    buyerB:await readAccountAssets(fetchImpl, config, sessions.buyerB),
  };
  assert(after.buyerA.addresses.some(item => item.id === address.id), "Buyer A cannot read the created address");
  assert(!after.buyerB.addresses.some(item => item.id === address.id), "Buyer B can read Buyer A's address");
  assert(after.buyerA.cart.every(item => item.id !== cartItem.id) || after.buyerA.orders.some(item => item.id === first.payload.id), "Checkout did not consume or preserve the verified cart line");
  assert(!after.buyerB.cart.some(item => item.id === cartItem.id), "Buyer B can read Buyer A's cart line");
  assert(after.buyerA.creations.some(item => item.id === creation.id), "Buyer A cannot read the created work");
  assert(!after.buyerB.creations.some(item => item.id === creation.id), "Buyer B can read Buyer A's work");
  assert(after.buyerA.orders.filter(item => item.id === first.payload.id).length === 1, "Buyer A order list does not contain exactly one verified order");
  assert(!after.buyerB.orders.some(item => item.id === first.payload.id), "Buyer B can read Buyer A's order");
  assert(after.buyerA.favorites.some(item => String(item.product_id) === String(product.id)), "Buyer A cannot read the created favorite");
  assert(!after.buyerB.favorites.some(item => String(item.product_id) === String(product.id)), "Buyer B can read Buyer A's favorite");

  const { payload:catalogAfter } = await api(fetchImpl, config, "/api/products", { label:"catalog inventory check" });
  const updatedProduct = items(catalogAfter).find(item => String(item.id) === String(product.id));
  const updatedVariant = updatedProduct?.product_variants?.find(item => String(item.id) === String(variant.id));
  assert(Number(updatedVariant?.stock) === Number(variant.stock) - 1, "Variant stock did not decrease exactly once");

  const { payload:adminOrders } = await api(fetchImpl, config, "/api/admin/orders?status=all", {
    label:"admin order visibility", token:sessions.admin.token,
  });
  assert(items(adminOrders).some(item => item.id === first.payload.id), "Administrator cannot read the verified pending order");
  const { payload:merchantOrders } = await api(fetchImpl, config, "/api/merchant/orders?status=all", {
    label:"merchant pending-order boundary", token:sessions.merchant.token,
  });
  assert(!items(merchantOrders).some(item => item.order_id === first.payload.id), "Merchant received an unpaid pending order");
  return { orderId:first.payload.id, productId:product.id, runId };
}

export async function runStagingVerification({ env = process.env, fetchImpl = fetch, logger = console, now = Date.now() } = {}) {
  const config = stagingConfiguration(env, now);
  const { payload:health } = await api(fetchImpl, config, "/api/health", { label:"health check" });
  assert(health?.ok === true, "Health check is not OK");
  assert(health.runtimeMode === "staging", "API is not running in staging mode");
  assert(health.configured?.postgres === true && health.postgres?.reachable === true, "API does not report a reachable PostgreSQL business database");
  assert(health.configured?.identity === true, "API does not report a configured OIDC identity provider");
  assert(
    health.objectStorage?.configured === false && health.objectStorage?.provider === "unconfigured"
      || health.objectStorage?.configured === true && health.objectStorage?.provider === "s3",
    "API reports an inconsistent object-storage boundary",
  );
  assert(health.configured?.image === false && health.configured?.doubao === false && health.configured?.openai === false, "App Gateway AI providers must remain unconfigured during commerce closure");
  assert(health.paymentConfigured === false, "Payment must remain explicitly unconfigured during staging closure");
  assert(health.aiRealUserTrafficAllowed === false, "Real-user AI traffic must remain explicitly disabled during staging closure");
  const { payload:aiGate } = await api(fetchImpl, config, "/api/ai/budget", { expected:[503],label:"real-user AI traffic gate" });
  assert(aiGate?.code === "AI_REAL_USER_TRAFFIC_DISABLED", "AI endpoint did not fail with the explicit staging traffic gate");
  logger.log("PASS health and fail-closed runtime policy");

  await api(fetchImpl, config, "/api/orders", { expected:[401], label:"unauthenticated orders" });
  await api(fetchImpl, config, "/api/account", { expected:[401], label:"unauthenticated account" });
  logger.log("PASS unauthenticated API boundary");

  const sessions = {};
  for (const role of Object.keys(config.accounts)) sessions[role] = await signIn(fetchImpl, config, role);
  assert(
    new Set(Object.values(sessions).map(session => session.id)).size === Object.keys(sessions).length,
    "Staging verification accounts must be distinct users",
  );
  assert(sessions.buyerA.role !== "admin" && sessions.buyerB.role !== "admin", "Buyer account has administrator privileges");

  await api(fetchImpl, config, "/api/admin/orders?status=all", { expected:[403], label:"buyer admin boundary", token:sessions.buyerA.token });
  await api(fetchImpl, config, "/api/merchant/orders?status=all", { expected:[403], label:"buyer merchant boundary", token:sessions.buyerA.token });

  if (config.verificationScope === "consumer-mobile") {
    assert(sessions.buyerA.role === "consumer" && sessions.buyerB.role === "consumer", "Buyer account is missing the consumer role boundary");
    await Promise.all([
      readAccountCenter(fetchImpl, config, sessions.buyerA, "buyer A account"),
      readAccountCenter(fetchImpl, config, sessions.buyerB, "buyer B account"),
    ]);
    logger.log("PASS consumer account centers");
    const before = {
      buyerA:await readAccountAssets(fetchImpl, config, sessions.buyerA),
      buyerB:await readAccountAssets(fetchImpl, config, sessions.buyerB),
    };
    for (const label of ["addresses", "cart", "creations", "orders"]) {
      assertDisjoint(ids(before.buyerA[label]), ids(before.buyerB[label]), label);
    }
    logger.log("PASS consumer account-owned asset isolation");
    if (config.verifyAccountWrites) {
      await verifyAccountWrites(fetchImpl, config, sessions);
      logger.log("PASS account profile/preferences writes, idempotency, conflicts, authoritative reads, isolation, and restore");
    } else {
      logger.log("SKIP account profile/preferences writes; set STAGING_VERIFY_ACCOUNT_WRITES=true only for reserved consumers");
    }
    logger.log("SKIP other user business writes, merchant, administrator, payment, push, and real-user AI by consumer-mobile scope");
    return {
      accounts:2,
      accountWriteVerification:config.verifyAccountWrites,
      verificationScope:config.verificationScope,
      writeVerification:false,
    };
  }

  assert(sessions.admin.role === "admin", "Administrator account is missing app_metadata.role=admin");
  await api(fetchImpl, config, "/api/admin/orders?status=all", { label:"admin orders", token:sessions.admin.token });
  await api(fetchImpl, config, "/api/admin/store-applications?status=active", { label:"admin stores", token:sessions.admin.token });
  await api(fetchImpl, config, "/api/admin/product-reviews?status=active", { label:"admin products", token:sessions.admin.token });
  const runId = crypto.randomUUID();
  let selection = null;
  const { payload:merchantStore } = await api(fetchImpl, config, "/api/merchant/store", { label:"merchant store", token:sessions.merchant.token });
  if (config.verifyWrites) selection = await provisionMerchantCatalog(fetchImpl, config, sessions, runId);
  else assert(merchantStore?.store?.id, "Merchant account does not own an active store");
  await api(fetchImpl, config, "/api/merchant/products", { label:"merchant products", token:sessions.merchant.token });
  await api(fetchImpl, config, "/api/merchant/orders?status=all", { label:"merchant orders", token:sessions.merchant.token });
  logger.log("PASS buyer, merchant, and administrator role boundaries");

  const before = {
    buyerA:await readAccountAssets(fetchImpl, config, sessions.buyerA),
    buyerB:await readAccountAssets(fetchImpl, config, sessions.buyerB),
  };
  for (const label of ["addresses", "cart", "creations", "orders"]) {
    assertDisjoint(ids(before.buyerA[label]), ids(before.buyerB[label]), label);
  }
  logger.log("PASS account-owned asset isolation");

  if (config.verifyWrites) {
    await verifyWrites(fetchImpl, config, sessions, before, selection, runId);
    logger.log("PASS write, idempotency, price, inventory, and pending-payment verification");
  } else {
    logger.log("SKIP write verification; set STAGING_VERIFY_WRITES=true after backup approval");
  }
  return { accounts:4, accountWriteVerification:false, verificationScope:config.verificationScope, writeVerification:config.verifyWrites };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  runStagingVerification().catch(error => {
    console.error(`FAIL ${error instanceof StagingVerificationError ? error.message : "unexpected staging verification error"}`);
    process.exitCode = 1;
  });
}
