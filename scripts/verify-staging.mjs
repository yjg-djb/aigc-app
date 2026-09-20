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
const RESOURCE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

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
  const verifyCommerceWrites = String(env.STAGING_VERIFY_COMMERCE_WRITES || "").toLowerCase() === "true";
  const verifyContentWrites = String(env.STAGING_VERIFY_CONTENT_WRITES || "").toLowerCase() === "true";
  const provisionContentFixture = String(env.STAGING_PROVISION_CONTENT_FIXTURE || "").toLowerCase() === "true";
  if (verificationScope === "consumer-mobile" && verifyWrites) {
    throw new StagingVerificationError("STAGING_VERIFY_WRITES must remain false for consumer-mobile verification");
  }
  if (verifyAccountWrites && verificationScope !== "consumer-mobile") {
    throw new StagingVerificationError("STAGING_VERIFY_ACCOUNT_WRITES requires STAGING_VERIFY_SCOPE=consumer-mobile");
  }
  if (verifyCommerceWrites && verificationScope !== "consumer-mobile") {
    throw new StagingVerificationError("STAGING_VERIFY_COMMERCE_WRITES requires STAGING_VERIFY_SCOPE=consumer-mobile");
  }
  if (verifyContentWrites && verificationScope !== "consumer-mobile") {
    throw new StagingVerificationError("STAGING_VERIFY_CONTENT_WRITES requires STAGING_VERIFY_SCOPE=consumer-mobile");
  }
  if (provisionContentFixture && !verifyContentWrites) {
    throw new StagingVerificationError("STAGING_PROVISION_CONTENT_FIXTURE requires STAGING_VERIFY_CONTENT_WRITES=true");
  }
  if ([verifyAccountWrites, verifyCommerceWrites, verifyContentWrites].filter(Boolean).length > 1) {
    throw new StagingVerificationError("Run account, commerce, and content write verification separately");
  }
  if (verifyAccountWrites || verifyCommerceWrites || verifyContentWrites) {
    for (const [name, email] of Object.entries(RESERVED_CONSUMER_EMAILS)) {
      const [emailKey] = ACCOUNT_ENV[name];
      if (String(env[emailKey] || "").trim() !== email) {
        throw new StagingVerificationError(`Consumer write verification requires the reserved ${name} account`);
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
    verifyCommerceWrites,
    verifyContentWrites,
    provisionContentFixture,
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

const CONTENT_FIXTURE_MARKER = "ido-staging-content-interaction-v1";
const CONTENT_FIXTURE_TITLE = "IDO Staging 内容互动验收样本";

function contentCandidate(rows, viewerId) {
  return rows.find(item => (
    RESOURCE_UUID.test(String(item?.id || ""))
    && RESOURCE_UUID.test(String(item?.author?.id || ""))
    && String(item.author.id) !== viewerId
  ));
}

async function provisionContentFixture(fetchImpl, config, sessions) {
  const author = sessions.buyerB;
  const viewer = sessions.buyerA;
  const { payload:ownedPayload } = await api(fetchImpl, config, "/api/creations", {
    label:"staging content fixture ownership read",token:author.token,
  });
  let fixture = items(ownedPayload).find(item => item?.payload?.stagingVerificationFixture === CONTENT_FIXTURE_MARKER);
  if (!fixture) {
    const draftKey = crypto.randomUUID();
    const { payload:created } = await api(fetchImpl, config, "/api/creations", {
      body:{
        title:CONTENT_FIXTURE_TITLE,
        payload:{
          stagingVerificationFixture:CONTENT_FIXTURE_MARKER,
          title:CONTENT_FIXTURE_TITLE,
          story:"仅用于预发布环境的内容互动与真机验收，不代表正式用户内容。",
        },
        idempotency_key:draftKey,
      },
      expected:[201],headers:{ "Idempotency-Key":draftKey },label:"staging content fixture create",method:"POST",token:author.token,
    });
    fixture = created;
  }
  const fixtureId = String(fixture?.id || "");
  assert(RESOURCE_UUID.test(fixtureId), "Staging content fixture returned an invalid creation id");
  if (String(fixture?.publication_status || "") !== "published") {
    const key = crypto.randomUUID();
    const body = {
      expected_version:Number(fixture?.publication_version || 0),
      content_kind:"product",
      title:CONTENT_FIXTURE_TITLE,
      body:"仅用于预发布环境的内容互动与真机验收，不代表正式用户内容。",
      cover_asset_ref:null,
      video_asset_ref:null,
      related_product_ids:[],
      idempotency_key:key,
    };
    const pathname = `/api/content/publications/${encodeURIComponent(fixtureId)}`;
    const published = await api(fetchImpl, config, pathname, {
      body,headers:{ "Idempotency-Key":key },label:"staging content fixture publish",method:"PATCH",token:author.token,
    });
    assert(published.payload?.publication_status === "published", "Staging content fixture was not published");
  }
  const { payload:feedPayload } = await api(fetchImpl, config, "/api/content/feed?feed=recommend&limit=30", {
    label:"staging content fixture authoritative feed read",token:viewer.token,
  });
  const candidate = items(feedPayload).find(item => String(item?.id || "") === fixtureId);
  assert(candidate && contentCandidate([candidate], viewer.id), "Published staging content fixture is not visible to the other reserved consumer");
  return candidate;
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
    orders:"/api/orders?limit=20",
  };
  const result = {};
  for (const [label, pathname] of Object.entries(endpoints)) {
    const { payload } = await api(fetchImpl, config, pathname, { token:session.token, label:`${label} list` });
    result[label] = items(payload);
    if (label === "cart") {
      assert(RESOURCE_UUID.test(String(payload?.cart_version || "")), "cart list returned an invalid aggregate version");
      result.cartVersion = String(payload.cart_version);
    }
    if (label === "orders") {
      assert(payload?.next_cursor === null || typeof payload?.next_cursor === "string", "order list returned an invalid pagination cursor");
      result.orderNextCursor = payload.next_cursor ?? null;
    }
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

function assertMutationReceipt(result, key, replayed, label) {
  assertRequestId(result, label);
  assert(result.headers?.get("x-idempotency-key") === key, `${label} response returned the wrong idempotency key`);
  assert(result.headers?.get("x-idempotency-replayed") === String(replayed), `${label} response returned the wrong replay state`);
}

function exactItem(rows, id, label) {
  const matches = rows.filter(item => String(item?.id) === String(id));
  assert(matches.length === 1, `${label} did not contain exactly one expected item`);
  return matches[0];
}

async function removeVerificationCart(fetchImpl, config, session, cartId, runId, verifyReplay = false) {
  const { payload } = await api(fetchImpl, config, "/api/cart", { label:"cart cleanup read", token:session.token });
  const current = items(payload).find(item => String(item?.id) === String(cartId));
  if (!current) return;
  assert(current.customization?.stagingVerification === runId, "Cart cleanup refused to remove an unrecognized item");
  const key = crypto.randomUUID();
  const body = { expectedUpdatedAt:current.updated_at };
  const removed = await api(fetchImpl, config, `/api/cart/${encodeURIComponent(cartId)}`, {
    body,headers:{ "Idempotency-Key":key },label:"cart cleanup",method:"DELETE",token:session.token,
  });
  assertMutationReceipt(removed, key, false, "cart cleanup");
  if (verifyReplay) {
    const replay = await api(fetchImpl, config, `/api/cart/${encodeURIComponent(cartId)}`, {
      body,headers:{ "Idempotency-Key":key },label:"cart cleanup replay",method:"DELETE",token:session.token,
    });
    assertMutationReceipt(replay, key, true, "cart cleanup replay");
  }
}

async function removeVerificationAddress(fetchImpl, config, session, addressId, runId, verifyReplay = false) {
  const { payload } = await api(fetchImpl, config, "/api/addresses", { label:"address cleanup read", token:session.token });
  const current = items(payload).find(item => String(item?.id) === String(addressId));
  if (!current) return;
  assert(String(current.detail || "").includes(runId), "Address cleanup refused to remove an unrecognized address");
  const key = crypto.randomUUID();
  const body = { expectedUpdatedAt:current.updated_at };
  const removed = await api(fetchImpl, config, `/api/addresses/${encodeURIComponent(addressId)}`, {
    body,headers:{ "Idempotency-Key":key },label:"address cleanup",method:"DELETE",token:session.token,
  });
  assertMutationReceipt(removed, key, false, "address cleanup");
  if (verifyReplay) {
    const replay = await api(fetchImpl, config, `/api/addresses/${encodeURIComponent(addressId)}`, {
      body,headers:{ "Idempotency-Key":key },label:"address cleanup replay",method:"DELETE",token:session.token,
    });
    assertMutationReceipt(replay, key, true, "address cleanup replay");
  }
}

async function verifyCommerceWrites(fetchImpl, config, sessions, before) {
  const session = sessions.buyerA;
  const runId = crypto.randomUUID();
  const occupiedProducts = new Set([...before.buyerA.cart, ...before.buyerB.cart].map(item => String(item?.product_id || "")));
  const { payload:catalogBefore } = await api(fetchImpl, config, "/api/products", { label:"commerce verification catalog" });
  const product = items(catalogBefore).find(item => (
    RESOURCE_UUID.test(String(item?.id || ""))
    && RESOURCE_UUID.test(String(item?.price_version || ""))
    && Number(item?.base_price) > 0
    && Array.isArray(item?.product_variants)
    && item.product_variants.length === 0
    && !occupiedProducts.has(String(item.id))
  ));
  assert(product, "Commerce verification requires an active base product without variants or inventory mutation");

  let addressId = null;
  let cartId = null;
  let orderId = null;
  let verificationFailure = null;
  try {
    const addressKey = crypto.randomUUID();
    const addressBody = {
      recipient:`Staging Checkout ${runId.slice(0, 8)}`,
      phone:"18800000000",
      province:"Staging",
      city:"Staging",
      district:"Staging",
      detail:`Controlled consumer commerce verification ${runId}`,
      isDefault:false,
    };
    const addressCreate = await api(fetchImpl, config, "/api/addresses", {
      body:addressBody,expected:[201],headers:{ "Idempotency-Key":addressKey },label:"checkout address create",method:"POST",token:session.token,
    });
    addressId = String(addressCreate.payload?.id || "");
    assert(RESOURCE_UUID.test(addressId), "Checkout address create returned an invalid id");
    assertMutationReceipt(addressCreate, addressKey, false, "checkout address create");
    const addressReplay = await api(fetchImpl, config, "/api/addresses", {
      body:addressBody,expected:[200],headers:{ "Idempotency-Key":addressKey },label:"checkout address replay",method:"POST",token:session.token,
    });
    assertMutationReceipt(addressReplay, addressKey, true, "checkout address replay");
    assert(String(addressReplay.payload?.id) === addressId, "Checkout address replay returned a different address");
    const addressConflict = await api(fetchImpl, config, "/api/addresses", {
      body:{ ...addressBody,detail:`Conflicting ${runId}` },expected:[409],headers:{ "Idempotency-Key":addressKey },label:"checkout address conflict",method:"POST",token:session.token,
    });
    assert(addressConflict.payload?.code === "COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT", "Checkout address changed-payload replay did not conflict");
    const addressAfterCreate = await readAccountAssets(fetchImpl, config, session);
    const authoritativeAddress = exactItem(addressAfterCreate.addresses, addressId, "Authoritative address read");
    assert(authoritativeAddress.detail === addressBody.detail, "Authoritative address read lost the created address");
    const buyerBAfterAddress = await readAccountAssets(fetchImpl, config, sessions.buyerB);
    assert(!buyerBAfterAddress.addresses.some(item => String(item?.id) === addressId), "Buyer B can read Buyer A's checkout address");

    const cartBody = {
      productId:product.id,
      variantId:null,
      quantity:1,
      customization:{ stagingVerification:runId },
    };
    const cartKey = crypto.randomUUID();
    const cartCreate = await api(fetchImpl, config, "/api/cart", {
      body:cartBody,expected:[201],headers:{ "Idempotency-Key":cartKey },label:"cart create",method:"POST",token:session.token,
    });
    cartId = String(cartCreate.payload?.id || "");
    assert(RESOURCE_UUID.test(cartId), "Cart create returned an invalid id");
    assertMutationReceipt(cartCreate, cartKey, false, "cart create");
    assert(cartCreate.payload?.quantity === 1 && String(cartCreate.payload?.product_id) === String(product.id), "Cart create returned different content");
    const cartReplay = await api(fetchImpl, config, "/api/cart", {
      body:cartBody,expected:[200],headers:{ "Idempotency-Key":cartKey },label:"cart create replay",method:"POST",token:session.token,
    });
    assertMutationReceipt(cartReplay, cartKey, true, "cart create replay");
    assert(String(cartReplay.payload?.id) === cartId, "Cart create replay returned a different item");
    const cartConflict = await api(fetchImpl, config, "/api/cart", {
      body:{ ...cartBody,quantity:2 },expected:[409],headers:{ "Idempotency-Key":cartKey },label:"cart create conflict",method:"POST",token:session.token,
    });
    assert(cartConflict.payload?.code === "COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT", "Cart changed-payload replay did not conflict");
    const cartAfterCreate = await readAccountAssets(fetchImpl, config, session);
    const authoritativeCart = exactItem(cartAfterCreate.cart, cartId, "Authoritative cart read");
    assert(authoritativeCart.quantity === 1 && authoritativeCart.customization?.stagingVerification === runId, "Authoritative cart read lost the created item");
    const buyerBAfterCart = await readAccountAssets(fetchImpl, config, sessions.buyerB);
    assert(!buyerBAfterCart.cart.some(item => String(item?.id) === cartId), "Buyer B can read Buyer A's cart item");

    await new Promise(resolve => setTimeout(resolve, 10));
    const cartUpdateKey = crypto.randomUUID();
    const cartUpdateBody = { quantity:2,customization:cartBody.customization,expectedUpdatedAt:authoritativeCart.updated_at };
    const cartUpdate = await api(fetchImpl, config, `/api/cart/${encodeURIComponent(cartId)}`, {
      body:cartUpdateBody,headers:{ "Idempotency-Key":cartUpdateKey },label:"cart quantity update",method:"PATCH",token:session.token,
    });
    assertMutationReceipt(cartUpdate, cartUpdateKey, false, "cart quantity update");
    assert(cartUpdate.payload?.quantity === 2, "Cart quantity update returned the wrong quantity");
    const cartUpdateReplay = await api(fetchImpl, config, `/api/cart/${encodeURIComponent(cartId)}`, {
      body:cartUpdateBody,headers:{ "Idempotency-Key":cartUpdateKey },label:"cart quantity replay",method:"PATCH",token:session.token,
    });
    assertMutationReceipt(cartUpdateReplay, cartUpdateKey, true, "cart quantity replay");
    assert(cartUpdateReplay.payload?.updated_at === cartUpdate.payload?.updated_at, "Cart quantity replay changed the authoritative version");
    const cartUpdateConflict = await api(fetchImpl, config, `/api/cart/${encodeURIComponent(cartId)}`, {
      body:{ ...cartUpdateBody,quantity:3 },expected:[409],headers:{ "Idempotency-Key":cartUpdateKey },label:"cart update conflict",method:"PATCH",token:session.token,
    });
    assert(cartUpdateConflict.payload?.code === "COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT", "Cart update changed-payload replay did not conflict");
    const staleCart = await api(fetchImpl, config, `/api/cart/${encodeURIComponent(cartId)}`, {
      body:{ ...cartUpdateBody,quantity:3 },expected:[409],headers:{ "Idempotency-Key":crypto.randomUUID() },label:"cart stale version",method:"PATCH",token:session.token,
    });
    assert(staleCart.payload?.code === "CART_VERSION_CONFLICT", "Cart stale version did not return the expected conflict");

    await removeVerificationCart(fetchImpl, config, session, cartId, runId, true);
    cartId = null;
    const checkoutCartKey = crypto.randomUUID();
    const checkoutCart = await api(fetchImpl, config, "/api/cart", {
      body:{ ...cartBody,quantity:2 },expected:[201],headers:{ "Idempotency-Key":checkoutCartKey },label:"checkout cart create",method:"POST",token:session.token,
    });
    cartId = String(checkoutCart.payload?.id || "");
    assert(RESOURCE_UUID.test(cartId), "Checkout cart create returned an invalid id");
    assertMutationReceipt(checkoutCart, checkoutCartKey, false, "checkout cart create");
    const checkoutCartAuthority = await readAccountAssets(fetchImpl, config, session);
    exactItem(checkoutCartAuthority.cart, cartId, "Checkout authoritative cart read");

    const checkoutBody = {
      addressId,
      expected_cart_version:checkoutCartAuthority.cartVersion,
      items:[{
        product_id:product.id,
        variant_id:null,
        quantity:2,
        expected_price_version:product.price_version,
        customization:cartBody.customization,
      }],
      note:`staging-consumer-commerce:${runId}`,
    };
    const preflight = await api(fetchImpl, config, "/api/orders/preflight", {
      body:checkoutBody,label:"checkout preflight",method:"POST",token:session.token,
    });
    assertRequestId(preflight, "checkout preflight");
    assert(preflight.payload?.ready === true && preflight.payload?.currency === "CNY", "Checkout preflight is not ready in CNY");
    assert(Array.isArray(preflight.payload?.lines) && preflight.payload.lines.length === 1, "Checkout preflight returned the wrong line count");
    const preflightLine = preflight.payload.lines[0];
    assert(String(preflightLine.product_id) === String(product.id) && preflightLine.quantity === 2, "Checkout preflight returned a different line");
    assert(String(preflightLine.price_version) === String(product.price_version), "Checkout preflight returned a different price version");
    assert(Number(preflightLine.unit_price) === Number(product.base_price), "Checkout preflight returned a different server price");
    const stalePrice = await api(fetchImpl, config, "/api/orders/preflight", {
      body:{ ...checkoutBody,items:[{ ...checkoutBody.items[0],expected_price_version:crypto.randomUUID() }] },
      expected:[409],label:"checkout stale price",method:"POST",token:session.token,
    });
    assert(stalePrice.payload?.code === "CHECKOUT_PRICE_CHANGED", "Checkout stale price did not return the expected conflict");

    const orderKey = crypto.randomUUID();
    const orderCreate = await api(fetchImpl, config, "/api/orders", {
      body:checkoutBody,expected:[201],headers:{ "Idempotency-Key":orderKey },label:"pending order create",method:"POST",token:session.token,
    });
    orderId = String(orderCreate.payload?.id || "");
    assert(RESOURCE_UUID.test(orderId), "Pending order create returned an invalid id");
    assertRequestId(orderCreate, "pending order create");
    assertMutationReceipt(orderCreate, orderKey, false, "pending order create");
    assert(orderCreate.payload?.status === "pending_payment" && orderCreate.payload?.payment_status === "unpaid", "New order escaped the pending-payment boundary");
    assert(new Date(String(orderCreate.payload?.payment_due_at || "")).getTime() > Date.now(), "Pending order did not expose a future payment deadline");
    assert(Number(orderCreate.payload?.total) === Number(preflight.payload?.total), "Order total disagrees with checkout preflight");
    const orderReplay = await api(fetchImpl, config, "/api/orders", {
      body:checkoutBody,expected:[200],headers:{ "Idempotency-Key":orderKey },label:"pending order replay",method:"POST",token:session.token,
    });
    assertRequestId(orderReplay, "pending order replay");
    assertMutationReceipt(orderReplay, orderKey, true, "pending order replay");
    assert(String(orderReplay.payload?.id) === orderId, "Pending order replay created a second order");
    const orderConflict = await api(fetchImpl, config, "/api/orders", {
      body:{ ...checkoutBody,note:`conflicting:${runId}` },expected:[409],headers:{ "Idempotency-Key":orderKey },label:"pending order conflict",method:"POST",token:session.token,
    });
    assert(orderConflict.payload?.code === "ORDER_IDEMPOTENCY_CONFLICT", "Order changed-payload replay did not conflict");
    const orderRecovery = await api(fetchImpl, config, `/api/orders/by-idempotency/${encodeURIComponent(orderKey)}`, {
      label:"pending order idempotency recovery",token:session.token,
    });
    assert(String(orderRecovery.payload?.id) === orderId, "Order idempotency recovery returned a different order");

    const orderDetail = await api(fetchImpl, config, `/api/orders/${encodeURIComponent(orderId)}`, {
      label:"pending order authoritative detail",token:session.token,
    });
    assert(orderDetail.payload?.status === "pending_payment" && orderDetail.payload?.payment_status === "unpaid", "Authoritative order detail escaped the unpaid boundary");
    assert(Number(orderDetail.payload?.total) === Number(preflight.payload?.total), "Authoritative order total disagrees with preflight");
    const afterOrder = await readAccountAssets(fetchImpl, config, session);
    assert(afterOrder.orders.length === before.buyerA.orders.length + 1, "Buyer A order list did not advance exactly once");
    exactItem(afterOrder.orders, orderId, "Buyer A order list");
    assert(!afterOrder.cart.some(item => String(item?.id) === cartId), "Order creation did not consume the checkout cart item");
    cartId = null;
    const buyerBAfterOrder = await readAccountAssets(fetchImpl, config, sessions.buyerB);
    assert(sameValues(buyerBAfterOrder.orders, before.buyerB.orders), "Buyer A order write changed Buyer B order list");
    const buyerBDetail = await api(fetchImpl, config, `/api/orders/${encodeURIComponent(orderId)}`, {
      expected:[404],label:"buyer B order detail isolation",token:sessions.buyerB.token,
    });
    assert(buyerBDetail.payload?.code === "ORDER_NOT_FOUND", "Buyer B order detail did not fail with the expected isolation code");

    const { payload:catalogAfter } = await api(fetchImpl, config, "/api/products", { label:"post-order catalog verification" });
    const productAfter = exactItem(items(catalogAfter), product.id, "Post-order catalog");
    assert(Array.isArray(productAfter.product_variants) && productAfter.product_variants.length === 0, "Commerce verification unexpectedly introduced inventory state");
    assert(String(productAfter.price_version) === String(product.price_version) && Number(productAfter.base_price) === Number(product.base_price), "Commerce verification changed the public product price");

    await removeVerificationAddress(fetchImpl, config, session, addressId, runId, true);
    addressId = null;
    const restored = await readAccountAssets(fetchImpl, config, session);
    assert(sameValues(restored.addresses, before.buyerA.addresses), "Commerce verification did not restore Buyer A addresses");
    assert(sameValues(restored.cart, before.buyerA.cart), "Commerce verification did not restore Buyer A cart");
  } catch (error) {
    verificationFailure = error;
  }

  try {
    if (cartId) await removeVerificationCart(fetchImpl, config, session, cartId, runId);
    if (addressId) await removeVerificationAddress(fetchImpl, config, session, addressId, runId);
  } catch (error) {
    throw new StagingVerificationError(`Commerce verification cleanup failed: ${error instanceof Error ? error.message : "unknown error"}`);
  }
  if (verificationFailure) throw verificationFailure;
  return { orderId };
}

async function verifyContentWrites(fetchImpl, config, sessions) {
  const session = sessions.buyerA;
  const { payload:feedPayload } = await api(fetchImpl, config, "/api/content/feed?feed=recommend&limit=30", {
    label:"content interaction feed",token:session.token,
  });
  let candidate = contentCandidate(items(feedPayload), session.id);
  if (!candidate && config.provisionContentFixture) {
    candidate = await provisionContentFixture(fetchImpl, config, sessions);
  }
  assert(candidate, "Content verification requires a public creation owned by a different staging account");
  const contentId = String(candidate.id);
  const creatorId = String(candidate.author.id);
  const detailPath = `/api/content/creations/${encodeURIComponent(contentId)}`;
  const commentsPath = `${detailPath}/comments?limit=30`;
  const original = (await api(fetchImpl, config, detailPath, { label:"content interaction baseline",token:session.token })).payload;
  const buyerBOriginal = (await api(fetchImpl, config, detailPath, { label:"buyer B content baseline",token:sessions.buyerB.token })).payload;
  await api(fetchImpl, config, commentsPath, { label:"content comments baseline",token:session.token });
  const originalViewer = {
    liked:Boolean(original?.viewer_liked),
    saved:Boolean(original?.viewer_saved),
    following:Boolean(original?.viewer_following),
  };
  let commentId = null;
  let verificationFailure = null;

  const write = async (pathname, method, body, label, expected = [200]) => {
    const key = crypto.randomUUID();
    const payload = { ...body,idempotency_key:key };
    const result = await api(fetchImpl, config, pathname, {
      body:payload,expected,headers:{ "Idempotency-Key":key },label,method,token:session.token,
    });
    assertMutationReceipt(result, key, false, label);
    const replay = await api(fetchImpl, config, pathname, {
      body:payload,expected,headers:{ "Idempotency-Key":key },label:`${label} replay`,method,token:session.token,
    });
    assertMutationReceipt(replay, key, true, `${label} replay`);
    return { key,payload,result };
  };

  const setFollow = (active, label) => write(
    `/api/content/creators/${encodeURIComponent(creatorId)}/follow`,"PUT",{ active },label,
  );
  const setReaction = (kind, active, label) => write(
    `${detailPath}/reactions/${kind}`,"PUT",{ active },label,
  );

  try {
    const follow = await setFollow(!originalViewer.following, "content follow toggle");
    assert(Boolean(follow.result.payload?.active) === !originalViewer.following, "Follow toggle returned the wrong state");
    const followConflict = await api(fetchImpl, config, `/api/content/creators/${encodeURIComponent(creatorId)}/follow`, {
      body:{ active:originalViewer.following,idempotency_key:follow.key },expected:[409],headers:{ "Idempotency-Key":follow.key },label:"content follow idempotency conflict",method:"PUT",token:session.token,
    });
    assert(followConflict.payload?.code === "CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT", "Follow changed-payload replay did not conflict");
    let authoritative = (await api(fetchImpl, config, detailPath, { label:"follow authoritative read",token:session.token })).payload;
    assert(Boolean(authoritative?.viewer_following) === !originalViewer.following, "Follow authoritative read lost the write");

    const like = await setReaction("like", !originalViewer.liked, "content like toggle");
    assert(like.result.payload?.kind === "like" && Boolean(like.result.payload?.active) === !originalViewer.liked, "Like toggle returned the wrong state");
    const likeConflict = await api(fetchImpl, config, `${detailPath}/reactions/like`, {
      body:{ active:originalViewer.liked,idempotency_key:like.key },expected:[409],headers:{ "Idempotency-Key":like.key },label:"content like idempotency conflict",method:"PUT",token:session.token,
    });
    assert(likeConflict.payload?.code === "CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT", "Like changed-payload replay did not conflict");
    authoritative = (await api(fetchImpl, config, detailPath, { label:"like authoritative read",token:session.token })).payload;
    assert(Boolean(authoritative?.viewer_liked) === !originalViewer.liked, "Like authoritative read lost the write");

    const save = await setReaction("save", !originalViewer.saved, "content save toggle");
    assert(save.result.payload?.kind === "save" && Boolean(save.result.payload?.active) === !originalViewer.saved, "Save toggle returned the wrong state");
    authoritative = (await api(fetchImpl, config, detailPath, { label:"save authoritative read",token:session.token })).payload;
    assert(Boolean(authoritative?.viewer_saved) === !originalViewer.saved, "Save authoritative read lost the write");

    const buyerBAfterInteractions = (await api(fetchImpl, config, detailPath, { label:"buyer B content isolation",token:sessions.buyerB.token })).payload;
    assert(Boolean(buyerBAfterInteractions?.viewer_liked) === Boolean(buyerBOriginal?.viewer_liked), "Buyer A like changed Buyer B viewer state");
    assert(Boolean(buyerBAfterInteractions?.viewer_saved) === Boolean(buyerBOriginal?.viewer_saved), "Buyer A save changed Buyer B viewer state");
    assert(Boolean(buyerBAfterInteractions?.viewer_following) === Boolean(buyerBOriginal?.viewer_following), "Buyer A follow changed Buyer B viewer state");
    const anonymousDetail = (await api(fetchImpl, config, detailPath, { label:"anonymous content viewer state" })).payload;
    assert(anonymousDetail?.viewer_liked === false && anonymousDetail?.viewer_saved === false && anonymousDetail?.viewer_following === false, "Anonymous content detail leaked authenticated viewer state");

    const commentBody = `staging-consumer-content:${crypto.randomUUID()}`;
    const comment = await write(detailPath + "/comments", "POST", { body:commentBody,parent_id:null }, "content comment create", [201]);
    commentId = String(comment.result.payload?.id || "");
    assert(RESOURCE_UUID.test(commentId), "Comment create returned an invalid id");
    assert(comment.result.payload?.body === commentBody && comment.result.payload?.viewer_can_delete === true, "Comment create returned different content or ownership");
    const commentConflict = await api(fetchImpl, config, detailPath + "/comments", {
      body:{ ...comment.payload,body:`conflicting:${commentBody}` },expected:[409],headers:{ "Idempotency-Key":comment.key },label:"content comment idempotency conflict",method:"POST",token:session.token,
    });
    assert(commentConflict.payload?.code === "CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT", "Comment changed-payload replay did not conflict");
    const authoritativeComments = items((await api(fetchImpl, config, commentsPath, { label:"comment authoritative read",token:session.token })).payload);
    const authoritativeComment = exactItem(authoritativeComments, commentId, "Authoritative comments");
    assert(authoritativeComment.body === commentBody && authoritativeComment.viewer_can_delete === true, "Authoritative comment read lost the write");
    const buyerBComments = items((await api(fetchImpl, config, commentsPath, { label:"buyer B comment visibility",token:sessions.buyerB.token })).payload);
    const buyerBComment = exactItem(buyerBComments, commentId, "Buyer B comments");
    assert(buyerBComment.viewer_can_delete === false, "Buyer B can delete Buyer A's comment");

    const deletion = await write(`/api/content/comments/${encodeURIComponent(commentId)}`, "DELETE", {}, "content comment delete");
    assert(String(deletion.result.payload?.id) === commentId && deletion.result.payload?.status === "deleted", "Comment delete returned the wrong state");
    const deletedCommentId = commentId;
    commentId = null;
    const deletedComments = items((await api(fetchImpl, config, commentsPath, { label:"comment delete authoritative read",token:session.token })).payload);
    const deletedComment = exactItem(deletedComments, deletedCommentId, "Deleted comments");
    assert(deletedComment.presentation_state === "deleted" && deletedComment.viewer_can_delete === false, "Deleted comment remained active or deletable");

    await setReaction("save", originalViewer.saved, "content save restore");
    await setReaction("like", originalViewer.liked, "content like restore");
    await setFollow(originalViewer.following, "content follow restore");
    authoritative = (await api(fetchImpl, config, detailPath, { label:"content interaction restore verification",token:session.token })).payload;
    assert(Boolean(authoritative?.viewer_liked) === originalViewer.liked, "Like restore did not recover the original viewer state");
    assert(Boolean(authoritative?.viewer_saved) === originalViewer.saved, "Save restore did not recover the original viewer state");
    assert(Boolean(authoritative?.viewer_following) === originalViewer.following, "Follow restore did not recover the original viewer state");
    assert(Number(authoritative?.like_count) === Number(original?.like_count), "Like restore did not recover the original count");
    assert(Number(authoritative?.comment_count) === Number(original?.comment_count), "Comment cleanup did not recover the original count");
    await api(fetchImpl, config, commentsPath, { label:"content comments cleanup verification",token:session.token });
  } catch (error) {
    verificationFailure = error;
  }

  try {
    if (commentId) {
      await write(`/api/content/comments/${encodeURIComponent(commentId)}`, "DELETE", {}, "content comment emergency cleanup");
    }
    const current = (await api(fetchImpl, config, detailPath, { label:"content interaction cleanup read",token:session.token })).payload;
    if (Boolean(current?.viewer_saved) !== originalViewer.saved) await setReaction("save", originalViewer.saved, "content save emergency restore");
    if (Boolean(current?.viewer_liked) !== originalViewer.liked) await setReaction("like", originalViewer.liked, "content like emergency restore");
    if (Boolean(current?.viewer_following) !== originalViewer.following) await setFollow(originalViewer.following, "content follow emergency restore");
  } catch (error) {
    throw new StagingVerificationError(`Content verification cleanup failed: ${error instanceof Error ? error.message : "unknown error"}`);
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
  const { payload:reviewDetail } = await api(fetchImpl, config, `/api/admin/store-applications/${encodeURIComponent(application.id)}`, { label:"store application review snapshot",token:adminToken });
  assert(typeof reviewDetail?.review_revision === "string" && /^[a-f0-9]{64}$/u.test(reviewDetail.review_revision), "Store review snapshot is missing");
  const storeReviewKey=crypto.randomUUID();
  const { headers:storeReviewHeaders,payload:approvedStore } = await api(fetchImpl, config, `/api/admin/store-applications/${encodeURIComponent(application.id)}`, {
    body:{ decision:"approve",reason:`staging verification ${runId}`,idempotency_key:storeReviewKey,expected_revision:reviewDetail.review_revision },headers:{ "Idempotency-Key":storeReviewKey },
    label:"store application approval", method:"PATCH", token:adminToken,
  });
  assert(storeReviewHeaders.get("X-Idempotency-Key")===storeReviewKey&&["true","false"].includes(String(storeReviewHeaders.get("X-Idempotency-Replayed"))),"Store review returned an invalid idempotency receipt");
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
  const creationKey = crypto.randomUUID();
  const { payload:creation } = await api(fetchImpl, config, "/api/creations", {
    body:{ payload:{ title:`Staging Verify ${runId}`, productId:product.id, stagingVerification:runId },idempotency_key:creationKey },
    expected:[201],headers:{ "Idempotency-Key":creationKey }, label:"creation create", method:"POST", token:sessions.buyerA.token,
  });

  const idempotencyKey = crypto.randomUUID();
  const checkoutAssets = await readAccountAssets(fetchImpl, config, sessions.buyerA);
  const orderBody = {
    addressId:address.id,
    expected_cart_version:checkoutAssets.cartVersion,
    items:[{ product_id:product.id, variant_id:variant.id, quantity:1, expected_price_version:variant.price_version, customization:{ stagingVerification:runId } }],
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
    if (config.verifyCommerceWrites) {
      await verifyCommerceWrites(fetchImpl, config, sessions, before);
      logger.log("PASS address/cart writes, receipts, conflicts, checkout preflight, pending order, isolation, and cleanup");
    } else {
      logger.log("SKIP cart/checkout/order writes; set STAGING_VERIFY_COMMERCE_WRITES=true only for reserved consumers");
    }
    if (config.verifyContentWrites) {
      await verifyContentWrites(fetchImpl, config, sessions);
      logger.log("PASS content feed, follow, like, save, comments, receipts, conflicts, authoritative reads, isolation, and restore");
    } else {
      logger.log("SKIP content interaction writes; set STAGING_VERIFY_CONTENT_WRITES=true only for reserved consumers");
    }
    logger.log("SKIP other user business writes, share metrics, reports, merchant, administrator, payment, push, and real-user AI by consumer-mobile scope");
    return {
      accounts:2,
      accountWriteVerification:config.verifyAccountWrites,
      commerceWriteVerification:config.verifyCommerceWrites,
      contentWriteVerification:config.verifyContentWrites,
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
  return { accounts:4, accountWriteVerification:false, commerceWriteVerification:false, verificationScope:config.verificationScope, writeVerification:config.verifyWrites };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  runStagingVerification().catch(error => {
    console.error(`FAIL ${error instanceof StagingVerificationError ? error.message : "unexpected staging verification error"}`);
    process.exitCode = 1;
  });
}
