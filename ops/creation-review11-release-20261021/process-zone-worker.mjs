/** Isolated old-API worker. stdin contains private internal data; stdout contains verdicts only. */
import { createHash } from "node:crypto";
import { constants, closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MAX_BYTES = 24 * 1024 * 1024;
export const SOURCE_PINS = Object.freeze({
  "design-zones.ts": { bytes: 20149, sha256: "ee1eee4dbccc6f8397ca40df28c2c85e299d65f4341383c82d64dd56da94c620" },
  "design-styles.ts": { bytes: 8778, sha256: "59923c2d754bca3a8206f7c06909fbc3febf1ee8e6e1bc2b57b9976606aadd43" },
  "design-text.ts": { bytes: 4363, sha256: "7615e4f75b6e4f970f0bc2865071e1f32e100d862a59ace3e309e02186c76ae3" },
});
export const CLASSIFIER_PIN = Object.freeze({
  bytes: 7988, sha256: "6860e7e1a98883f7f13eb5c527434466e51b0f4f2acfcc950b216f14fe58fe07",
});
const TABLES = new Set(["product_templates", "ai_designer_turns"]);
const CATEGORIES = ["compatible", "incompatible", "unknown"];
const digest = raw => createHash("sha256").update(raw).digest("hex");

export class WorkerRefused extends Error {
  constructor(code) { super("REVIEW11_ZONE_WORKER_" + code); }
}

function require(ok, code) { if (!ok) throw new WorkerRefused(code); }
function record(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function keys(value, expected) {
  return record(value) && Object.keys(value).sort().join("|") === [...expected].sort().join("|");
}

export function verifiedBytes(filename, expected) {
  const descriptor = openSync(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = fstatSync(descriptor);
    require(before.isFile() && before.nlink === 1 && before.size === expected.bytes, "SOURCE_FILE");
    const raw = readFileSync(descriptor);
    const after = fstatSync(descriptor);
    require(before.size === after.size && before.mtimeMs === after.mtimeMs
      && before.ctimeMs === after.ctimeMs && digest(raw) === expected.sha256, "SOURCE_CHANGED");
    return raw;
  } finally { closeSync(descriptor); }
}

export async function loadContracts(sourceRoot, classifierPath) {
  const held = new Map(Object.entries(SOURCE_PINS).map(([name, pin]) =>
    [name, verifiedBytes(path.join(sourceRoot, name), pin)]));
  const classifierRaw = verifiedBytes(classifierPath, CLASSIFIER_PIN);
  // Exact classifier has no imports. The TS closure imports only the three pinned files.
  const classifier = await import("data:text/javascript;base64," + classifierRaw.toString("base64"));
  const old = await import(pathToFileURL(path.join(sourceRoot, "design-zones.ts")).href);
  for (const [name, raw] of held) {
    require(raw.equals(verifiedBytes(path.join(sourceRoot, name), SOURCE_PINS[name])), "SOURCE_CHANGED");
  }
  return { classifier: classifier.classifyRawZones, old };
}

export function classifyInputs(inputs, classifier, old) {
  require(Array.isArray(inputs) && inputs.length <= 5000, "INPUT_SCOPE");
  const positions = new Set();
  return inputs.map(item => {
    require(keys(item, ["table", "rowIndex", "sha256", "zones"])
      && TABLES.has(item.table) && Number.isSafeInteger(item.rowIndex)
      && item.rowIndex >= 0 && item.rowIndex < 5000
      && typeof item.sha256 === "string" && /^[a-f0-9]{64}$/u.test(item.sha256)
      && Array.isArray(item.zones), "INPUT_SCOPE");
    const position = item.table + ":" + item.rowIndex;
    require(!positions.has(position), "DUPLICATE_POSITION");
    positions.add(position);
    let verdict;
    try { verdict = classifier(item.zones, old); }
    catch { throw new WorkerRefused("CLASSIFIER_FAILED"); }
    require(keys(verdict, [...CATEGORIES, "reason"])
      && CATEGORIES.every(key => Number.isInteger(verdict[key]) && [0, 1].includes(verdict[key]))
      && CATEGORIES.reduce((sum, key) => sum + verdict[key], 0) === 1
      && typeof verdict.reason === "string" && /^[A-Z_]{1,80}$/u.test(verdict.reason), "VERDICT");
    // sha256 binds the original held snapshot in the Python worker. Echo it; do not
    // reserialize Python numeric spellings in JS or claim independent snapshot authority.
    return { table: item.table, rowIndex: item.rowIndex, sha256: item.sha256, verdict };
  });
}

export async function readInput(stream) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const raw = Buffer.from(chunk);
    bytes += raw.length;
    require(bytes <= MAX_BYTES, "INPUT_LIMIT");
    chunks.push(raw);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new WorkerRefused("INPUT_JSON"); }
  require(keys(value, ["inputs"]), "INPUT_SCOPE");
  return value.inputs;
}

async function main() {
  try {
    require(process.platform === "linux" && process.argv.length === 2, "ENTRYPOINT");
    const inputs = await readInput(process.stdin);
    const { classifier, old } = await loadContracts(
      "/app/server/context", "/proof/rollback-zone-compatibility.mjs");
    const rawZoneVerdicts = classifyInputs(inputs, classifier, old);
    process.stdout.write(JSON.stringify({
      format: "ido-review11-zone-worker-v1", rawZoneVerdicts,
      oldApiModulesVerified: true, oldApiSourceCommit: "185e140a586dbfd07561ea8b4ee8efc74b1aa9fb",
      rawRowsEmitted: false, rolloutReady: false,
    }) + "\n");
  } catch (error) {
    const code = error instanceof WorkerRefused ? error.message : "REVIEW11_ZONE_WORKER_REFUSED";
    process.stdout.write(JSON.stringify({ status: "zone-worker-refused", code, rawRowsEmitted: false,
      rolloutReady: false }) + "\n");
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
