#!/usr/bin/env node
/**
 * Release consistency check (offline): run against the exact runtime directory a release will select, with the
 * source tree it was built from, BEFORE any server switch or mobile build.
 *
 *   node scripts/check-release-consistency.mjs <runtime-dir> [--execution-id <id>]
 *
 * Each check is one cross-component mismatch that took the 2026-11-07/08 review33 recovery down (see
 * docs/handoff/经验教训与规则.md, checklist item 3; lessons E1–E5, E13, E16):
 *   ledger      APP_SCHEMA_VERSION is the last migration of the ledger the order host profile selects   (E1)
 *   contract    the deployment contract bytes equal what designerDeploymentEnabled() compares, and the
 *               API environment pins their digest                                                     (E2)
 *   guard       the output-review verifier's accepted guard rewrite equals the experience runtime SQL patch (E3)
 *   edge        every Agent path the API requests is admitted by the runtime edge's Agent allowlist      (E4)
 *   policy      Agent features enabled in the API need the Agent's Ark policy version (warning only)      (E5)
 *   managed     every route family the Agent host mounts is routed to it by isManagedAgentPath           (E13)
 *   client      the reviewed mobile client supports the runtime's database schema                        (E16)
 *   checksums   the code migration ledger equals the sealed database ledger (ids + checksums)           (E17)
 * Exit 1 on any FAIL. It reads files only: no network, server, database or build.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const runtime = args[0] ? resolve(args[0]) : null;
const idFlag = args.indexOf("--execution-id");
const results = [];
const report = (check, status, detail) => results.push({ check, status, detail });
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const load = relative => import(pathToFileURL(join(ROOT, relative)).href);
const source = relative => readFileSync(join(ROOT, relative), "utf8").replaceAll("\r\n", "\n");

if (!runtime || !existsSync(join(runtime, "runtime/linux-runtime-template.json"))) {
  console.error("usage: node scripts/check-release-consistency.mjs <runtime-dir> [--execution-id <id>]");
  process.exit(2);
}
const template = JSON.parse(readFileSync(join(runtime, "runtime/linux-runtime-template.json"), "utf8"));
const api = template.compose.services.api.environment, agent = template.compose.services.agent?.environment ?? {};
const releaseRoots = existsSync(join(runtime, "release")) ? readdirSync(join(runtime, "release")) : [];
const id = idFlag >= 0 ? args[idFlag + 1] : releaseRoots.length === 1 ? releaseRoots[0] : null;
const release = id ? join(runtime, "release", id) : null;

// ledger (E1)
try {
  const { selectDesignerOrderHostProfile } = await load("server/candidates/designer-order-host-profile.ts");
  const { designerOrderLedger } = await load("server/candidates/designer-order-ledger.ts");
  // DESIGNER_ORDERS_STORAGE_IDENTITY comes from the host secret env file, not the template; the switch tool verifies it
  // equals AGENT_APP_STORAGE_IDENTITY, which selection also asserts. Supply that same value so selection runs offline.
  const hostSecret = api.DESIGNER_ORDERS_STORAGE_IDENTITY === undefined;
  const profile = selectDesignerOrderHostProfile(hostSecret ? { ...api, DESIGNER_ORDERS_STORAGE_IDENTITY: api.AGENT_APP_STORAGE_IDENTITY } : api);
  if (!profile) report("ledger", "PASS", "no designer order profile: bootstrap uses its base ledger");
  else {
    const last = designerOrderLedger(profile.schema).at(-1).id;
    // E1 itself: bootstrap selected a fixed 0138 ledger for every order profile instead of the profile's own ledger.
    const bootstrapUsesProfileLedger = /selectedMigrations = orderProfile \? designerOrderLedger\(orderProfile\.schema\)/u.test(source("server/bootstrap.mjs"));
    report("ledger", bootstrapUsesProfileLedger && last === api.APP_SCHEMA_VERSION && profile.schema === api.APP_SCHEMA_VERSION ? "PASS" : "FAIL",
      `profile ${profile.id} -> ledger head ${last}; APP_SCHEMA_VERSION ${api.APP_SCHEMA_VERSION}`
      + (bootstrapUsesProfileLedger ? "" : "; bootstrap.mjs does NOT select designerOrderLedger(orderProfile.schema)")
      + (hostSecret ? " (order storage identity from host secrets)" : ""));
    // checksums: the code ledger must equal, id for id and checksum for checksum, the ledger the database holds. The
    // sealed migration inputs record it ("after"). Catches a migration edited after the seal and a checkout whose
    // checksummed .sql files differ from Git's LF bytes (Windows autocrlf), which the image would not reproduce.
    const sealedPath = args.includes("--sealed-ledger") ? resolve(args[args.indexOf("--sealed-ledger") + 1])
      : join(ROOT, "ops/unified-release-20261107/migration-inputs.json");
    const sealed = existsSync(sealedPath) ? JSON.parse(readFileSync(sealedPath, "utf8")).after : null;
    if (!sealed || sealed.at(-1)?.id !== api.APP_SCHEMA_VERSION) report("checksums", "WARN", `no sealed ledger for ${api.APP_SCHEMA_VERSION} (pass --sealed-ledger <migration-inputs.json>)`);
    else {
      const code = designerOrderLedger(profile.schema), differ = [];
      for (let index = 0; index < Math.max(code.length, sealed.length); index++)
        if (code[index]?.id !== sealed[index]?.id || code[index]?.checksum !== sealed[index]?.checksum) differ.push(code[index]?.id ?? sealed[index]?.id);
      report("checksums", differ.length ? "FAIL" : "PASS", differ.length
        ? `code ledger differs from the sealed database ledger at: ${differ.join(", ")} (edited migration, or CRLF checkout: see .gitattributes)`
        : `${code.length} migrations equal the sealed database ledger`);
    }
  }
} catch (error) { report("ledger", "FAIL", `profile/ledger selection threw: ${error.message}`); }

// contract (E2)
if (!api.DESIGNER_DEPLOYMENT_CONTRACT_PATH) report("contract", "PASS", "no deployment contract configured");
else if (!release) report("contract", "FAIL", "runtime release directory not found (pass --execution-id)");
else {
  const bytes = readFileSync(join(release, "designer-deployment-contract.json"));
  const display = api.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE === "display-products-0148";
  // Mirrors server/candidates/designer-deployment-profile.mjs: JSON.stringify(expected), key order included.
  const expected = JSON.stringify({ format: "ido-designer-edge-contract-v1", sourceCommit: api.APP_RELEASE_SHA,
    submissionScope: api.CANDIDATE_PRIVATE_OPERATIONS_SCOPE, schema: api.APP_SCHEMA_VERSION,
    api: { host: "0.0.0.0", port: 8787, publishedPorts: [] }, edge: { host: "127.0.0.1", port: 18443, admission: "required" } });
  const exact = bytes.toString() === expected, pinned = sha(bytes) === api.DESIGNER_DEPLOYMENT_CONTRACT_SHA256;
  const deploymentSource = source("server/candidates/designer-deployment-profile.mjs");
  const mirrored = deploymentSource.includes("if (bytes.toString() !== JSON.stringify(expected)) throw invalid();")
    && deploymentSource.includes("schema,\n      api: { host: '0.0.0.0', port: 8787, publishedPorts: [] }, edge: { host: '127.0.0.1', port: 18443, admission: 'required' } };");
  report("contract", exact && pinned && mirrored ? "PASS" : "FAIL",
    `bytes ${exact ? "equal" : "DIFFER from"} the API's JSON.stringify(expected)${display ? " (0148)" : ""}; env digest ${pinned ? "matches" : "MISMATCH"}`
    + (mirrored ? "" : "; designer-deployment-profile.mjs changed: update this mirror"));
}

// guard (E3)
try {
  const sql = source("server/storage/postgres/ai-experience-runtime.sql");
  const match = /\('guard_agent_app_failure\(\)', '((?:[^']|'')*)',\s*'((?:[^']|'')*)'\)/u.exec(sql);
  if (!match) report("guard", "PASS", "experience runtime does not rewrite the output review guard");
  else {
    const { EXPERIENCE_GUARD_REWRITE } = await load("server/storage/postgres/agent-output-review-schema.ts");
    const [before, after] = match.slice(1).map(text => text.replaceAll("''", "'"));
    report("guard", EXPERIENCE_GUARD_REWRITE?.before === before && EXPERIENCE_GUARD_REWRITE?.after === after ? "PASS" : "FAIL",
      "output review accepts exactly the experience runtime's guard rewrite");
  }
} catch (error) { report("guard", "FAIL", `guard check threw: ${error.message}`); }

// edge (E4)
if (!release || !existsSync(join(release, "remote-edge.mjs"))) report("edge", "FAIL", "runtime edge (remote-edge.mjs) not found");
else {
  const edge = readFileSync(join(release, "remote-edge.mjs"), "utf8");
  const literal = /\/\^\\\/api\\\/v1\\\/\(\?:health[^\n]*?\$\/u/u.exec(edge)?.[0];
  if (!literal) report("edge", "FAIL", "Agent allowlist not found in remote-edge.mjs");
  else {
    const allow = new RegExp(literal.slice(1, -2), "u");
    const paths = new Set();
    // Paths requested only when their feature is on in this runtime.
    const conditional = new Map([["/media/image-validation", api.AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION === "agent"],
      ["/mobile-contract/wearable-display", api.DISPLAY_PRODUCTS_ENABLED === "true"],
      ["/mobile-contract/vehicle-catalog-film", api.DISPLAY_PRODUCTS_ENABLED === "true" || api.VEHICLE_DISPLAY_ENABLED === "true"]]);
    for (const file of readdirSync(join(ROOT, "server/integrations")).filter(name => name.endsWith(".ts"))) {
      const text = source(`server/integrations/${file}`);
      for (const [, raw] of text.matchAll(/(?:request|displayProbe)\(\s*[`"](\/[^`"?]*)/gu)) {
        const variants = raw.includes("${path}") ? ["tasks", "presentations"].map(value => raw.replace("${path}", value)) : [raw];
        for (const variant of variants) paths.add(variant.replace(/\$\{[^}]*\}/gu, "x"));
      }
    }
    const rejected = [...paths].filter(path => !allow.test("/api/v1" + path) && conditional.get(path) !== false);
    report("edge", rejected.length ? "FAIL" : "PASS",
      rejected.length ? `edge rejects Agent paths: ${rejected.join(", ")}` : `${paths.size} Agent request paths admitted`);
  }
}

// policy (E5)
const policy = Number(agent.DIRECT_ARK_POLICY_VERSION ?? 3);
const needs = [];
if (api.DISPLAY_PRODUCTS_ENABLED === "true" && policy !== 6) needs.push("wearable display needs Ark policy 6");
if ((api.DISPLAY_PRODUCTS_ENABLED === "true" || api.VEHICLE_DISPLAY_ENABLED === "true") && ![5, 6].includes(policy)) needs.push("vehicle needs Ark policy 5 or 6");
report("policy", needs.length ? "WARN" : "PASS", needs.length
  ? `Agent Ark policy ${policy}: ${needs.join("; ")} — those features report unavailable (they no longer gate start); raising the policy needs an allowance bound to the new policy`
  : `Agent Ark policy ${policy} covers the enabled display features`);

// managed (E13)
try {
  const { isManagedAgentPath } = await load("server/api/agent-app-routing.ts");
  const runtimeSource = source("server/candidates/agent-app-runtime.ts");
  const families = new Set();
  for (const [, file] of runtimeSource.matchAll(/from "\.\.\/api\/routes\/([^"]+\.ts)"/gu))
    for (const [, family] of source(`server/api/routes/${file}`).matchAll(/["`]\/api\/ai\/([a-z0-9-]+)/gu)) families.add(family);
  const unrouted = [...families].filter(family => !isManagedAgentPath(`/api/ai/${family}/x`));
  report("managed", unrouted.length ? "FAIL" : "PASS",
    unrouted.length ? `Agent host families not routed to it: ${unrouted.join(", ")}` : `${families.size} Agent host route families routed`);
} catch (error) { report("managed", "FAIL", `managed routing check threw: ${error.message}`); }

// client (E16)
try {
  const { MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS } = await load("apps/mobile/src/shared/api/runtimeCompatibility.ts");
  report("client", MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS.includes(api.APP_SCHEMA_VERSION) ? "PASS" : "FAIL",
    `mobile client ${MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS.includes(api.APP_SCHEMA_VERSION) ? "supports" : "does NOT support"} ${api.APP_SCHEMA_VERSION}`
    + " (an installed APP only follows after an approved build)");
} catch (error) { report("client", "FAIL", `client check threw: ${error.message}`); }

for (const { check, status, detail } of results) console.log(`${status.padEnd(4)} ${check.padEnd(8)} ${detail}`);
const failed = results.filter(result => result.status === "FAIL").length;
console.log(failed ? `release-consistency: ${failed} FAIL` : "release-consistency: no FAIL");
process.exit(failed ? 1 : 0);
