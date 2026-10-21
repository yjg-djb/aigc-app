/**
 * Offline tests against exact committed TypeScript, not a substitute old parser.
 * Three runtime modules per commit; type-only manufacturing imports are erased by Node.
 * No install, bootstrap, database, provider, network or service is invoked.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { classifyRawZones } from "./rollback-zone-compatibility.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const COMMITS = {
  old: "185e140a586dbfd07561ea8b4ee8efc74b1aa9fb",
  candidate: "631f201c90eafcd9560931a756e0b5f4a7f4556c",
};
const FILES = ["design-zones.ts", "design-styles.ts", "design-text.ts"];
const OLD = ["数码直喷", "热转印", "电脑刺绣", "贴片刺绣", "反光贴膜"];
const NEW = ["UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案"];
const sourcePins = {};
let fixtureRoot;
let oldModule;
let newModule;

const pin = raw => ({ bytes: raw.length, sha256: createHash("sha256").update(raw).digest("hex") });
const copy = value => structuredClone(value);

before(async () => {
  fixtureRoot = mkdtempSync(path.join(tmpdir(), "ido-r11-zone-"));
  for (const [label, commit] of Object.entries(COMMITS)) {
    const folder = path.join(fixtureRoot, label);
    mkdirSync(folder);
    writeFileSync(path.join(folder, "package.json"), '{"type":"module"}\n', { flag: "wx" });
    sourcePins[commit] = {};
    for (const name of FILES) {
      const relative = "server/context/" + name;
      const raw = execFileSync("git", ["show", commit + ":" + relative], { cwd: ROOT, maxBuffer: 1_000_000 });
      const source = raw.toString("utf8");
      // This fixed, tiny closure has no dynamic imports and only these two runtime edges.
      assert.equal(/\bimport\s*\(/u.test(source), false);
      const runtimeEdges = [...source.matchAll(/^import\s+(?!type\b)[^\n]*\bfrom\s+["']([^"']+)["']/gmu)]
        .map(match => match[1]).sort();
      assert.deepEqual(runtimeEdges, name === "design-zones.ts"
        ? ["./design-styles.ts", "./design-text.ts"] : []);
      assert.equal(/\b(?:fetch|require)\s*\(/u.test(source), false);
      writeFileSync(path.join(folder, name), raw, { flag: "wx" });
      assert.deepEqual(pin(readFileSync(path.join(folder, name))), pin(raw));
      sourcePins[commit][relative] = pin(raw);
    }
  }
  oldModule = await import(pathToFileURL(path.join(fixtureRoot, "old", "design-zones.ts")).href);
  newModule = await import(pathToFileURL(path.join(fixtureRoot, "candidate", "design-zones.ts")).href);
});

after(() => {
  console.log(JSON.stringify({
    format: "ido-review11-zone-compatibility-source-evidence-v1",
    nodeVersion: process.version,
    sourceCommits: COMMITS,
    sourcePins,
    runtimeClosureFilesPerCommit: 3,
    typeOnlyImportsExecuted: false,
    databaseAccessed: false,
    networkAccessed: false,
    productionIntegrationChanged: false,
    scope: "raw design zone arrays only; not composition or whole-database compatibility",
  }));
  if (fixtureRoot) {
    const base = realpathSync(tmpdir());
    const actual = realpathSync(fixtureRoot);
    assert.equal(path.dirname(actual), base);
    assert.equal(path.basename(actual).startsWith("ido-r11-zone-"), true);
    rmSync(actual, { recursive: true, force: false });
  }
});

function area(processes = ["数码直喷"], option = "合成区域") {
  return {
    kind: "area", option, processes,
    photo: {
      url: "https://staging.fcztcx.com/public/synthetic-zone.png",
      sha256: "a".repeat(64), mime_type: "image/png",
    },
    view: "front", center_x: 200, center_y: 220,
    max_width_cm: 3, max_height_cm: 4, px_per_cm: 20,
    rotate_degrees: 0, max_colors: 6,
    avoid: [{ left: 1, top: 1, right: 4, bottom: 4 }],
  };
}

function expect(value, status, reason) {
  const actual = classifyRawZones(value, oldModule);
  assert.deepEqual(actual, {
    compatible: Number(status === "compatible"),
    incompatible: Number(status === "incompatible"),
    unknown: Number(status === "unknown"),
    reason,
  });
  assert.equal(Object.isFrozen(actual), true);
  assert.equal(actual.compatible + actual.incompatible + actual.unknown, 1);
  return actual;
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

test("all five old area processes are completely preserved by actual old and candidate parsers", () => {
  for (const process of OLD) {
    const raw = [area([process])];
    assert.equal(oldModule.designZones(raw).length, 1);
    assert.deepEqual(oldModule.designZones(raw), newModule.designZones(raw));
    expect(raw, "compatible", "OLD_PARSER_PRESERVED");
  }
  expect([area(OLD)], "compatible", "OLD_PARSER_PRESERVED");
});

test("each new area process is accepted by candidate and actually dropped by old parser", () => {
  for (const process of NEW) {
    const raw = [area([process])];
    assert.equal(oldModule.zoneGeometryIssue(raw[0]), null);
    assert.equal(oldModule.designZones(raw).length, 0);
    assert.equal(newModule.designZones(raw).length, 1);
    expect(raw, "incompatible", "NEW_PROCESS");
  }
});

test("mixed old/new processes and mixed old/new array items cannot be compatible", () => {
  for (const raw of [[area([OLD[0], NEW[0]])], [area(), area([NEW[2]], "另一区域")]]) {
    assert.equal(newModule.designZones(raw).length, raw.length);
    assert.ok(oldModule.designZones(raw).length < raw.length);
    expect(raw, "incompatible", "NEW_PROCESS");
  }
});

test("all ten candidate processes remain new-process incompatible despite old seven-process limit", () => {
  const raw = [area([...OLD, ...NEW])];
  assert.equal(oldModule.zoneGeometryIssue(raw[0]), "processes");
  assert.equal(oldModule.designZones(raw).length, 0);
  assert.equal(newModule.designZones(raw).length, 1);
  expect(raw, "incompatible", "NEW_PROCESS");
});

test("duplicate process is malformed; duplicate option accepted by both parsers is retained", () => {
  const duplicate = [area([OLD[0], OLD[0]])];
  assert.equal(oldModule.zoneGeometryIssue(duplicate[0]), "processes");
  assert.equal(oldModule.designZones(duplicate).length, 0);
  expect(duplicate, "unknown", "INVALID_GEOMETRY");
  const sameOption = [area(), area([OLD[1]])];
  assert.equal(oldModule.designZones(sameOption).length, 2);
  assert.deepEqual(oldModule.designZones(sameOption), newModule.designZones(sameOption));
  expect(sameOption, "compatible", "OLD_PARSER_PRESERVED");
});

test("legacy band and plate engraving are still compatible", () => {
  const photo = area().photo;
  const band = { kind: "band", option: "合成环面", processes: ["激光刻字"], photo,
    side: "outer", center_x: 120, center_y: 90, radius_x: 60, radius_y: 20,
    letter_height_px: 12, letter_height_mm: 2, max_arc_degrees: 60, max_characters: 16 };
  const plate = { kind: "plate", option: "合成背面", processes: ["激光刻字"], photo,
    view: "pendant_back", center_x: 120, center_y: 90, width_px: 100, height_px: 80,
    letter_height_mm: 2, max_characters: 16 };
  expect([band, plate], "compatible", "OLD_PARSER_PRESERVED");
});

test("bad, missing or unknown geometry is unknown without leaking the field", () => {
  const cases = [
    zone => { zone.px_per_cm = 0; },
    zone => { delete zone.center_y; },
    zone => { zone.view = "side"; },
    zone => { zone.rotate_degrees = 46; },
    zone => { zone.avoid[0].right = 0; },
    zone => { zone["private-field-name"] = "private-note"; },
  ];
  for (const mutate of cases) {
    const zone = area();
    mutate(zone);
    assert.notEqual(oldModule.zoneGeometryIssue(zone), null);
    const report = expect([zone], "unknown", "INVALID_GEOMETRY");
    assert.equal(JSON.stringify(report).includes("private"), false);
  }
});

test("old parser photo rejection and oversized option are reported as actual drops", () => {
  const cases = [
    zone => { zone.photo.url = "https://other.invalid/private-photo"; },
    zone => { zone.photo.url += "?private=example"; },
    zone => { zone.photo.url += "#private"; },
    zone => { zone.photo.sha256 = "not-a-hash"; },
    zone => { zone.photo.mime_type = "image/gif"; },
    zone => { zone.option = "长".repeat(4200); },
  ];
  for (const mutate of cases) {
    const zone = area();
    mutate(zone);
    assert.equal(oldModule.designZones([zone]).length, 0);
    expect([zone], "incompatible", "OLD_PARSER_DROPPED");
  }
});

test("unknown photo fields cannot disappear through the permissive legacy photo parser", () => {
  const zone = area();
  zone.photo.privateMetadata = { text: "secret-note" };
  assert.equal(oldModule.designZones([zone]).length, 1);
  expect([zone], "unknown", "UNKNOWN_PHOTO_FIELD");
});

test("nonstring process which old parser silently filters is never considered compatible", () => {
  const zone = area([OLD[0], 7]);
  assert.equal(oldModule.designZones([zone]).length, 1);
  assert.deepEqual(oldModule.designZones([zone])[0].processes, [OLD[0]]);
  expect([zone], "unknown", "MALFORMED_PROCESSES");
});

test("malformed new-process data is not mislabelled as a recognized new-process rejection", () => {
  const broken = area([NEW[0]]);
  broken.photo.url = "https://other.invalid/photo.png";
  expect([broken], "unknown", "MALFORMED_NEW_PROCESS_ZONE");
  const geometry = area([NEW[0]]);
  geometry.center_x = -1;
  expect([area([NEW[1]]), geometry], "unknown", "INVALID_GEOMETRY");
  expect([area([NEW[0], "unrecognized-process"])], "unknown", "UNKNOWN_PROCESS");
});

test("empty arrays are compatible; nonarrays and malformed item shapes are unknown", () => {
  assert.deepEqual(oldModule.designZones([]), []);
  expect([], "compatible", "EMPTY_ZONES");
  for (const raw of [null, {}, "not-array", 17, false]) expect(raw, "unknown", "NOT_ARRAY");
  for (const raw of [[null], [3], ["raw-text"], [{ kind: "unknown" }]]) {
    expect(raw, "unknown", "MALFORMED_ZONE");
  }
  const malformedPhoto = area();
  malformedPhoto.photo = null;
  expect([malformedPhoto], "unknown", "MALFORMED_PHOTO");
});

test("more than twelve zones cannot silently truncate and the thirteenth is inspected", () => {
  const raw = Array.from({ length: 13 }, (_, index) => area([OLD[0]], "区域" + index));
  assert.equal(oldModule.designZones(raw).length, 12);
  assert.equal(newModule.designZones(raw).length, 12);
  expect(raw, "incompatible", "OLD_PARSER_TRUNCATED");
  raw[12].px_per_cm = 0;
  expect(raw, "unknown", "INVALID_GEOMETRY");
});

test("ordinary old photo defaults and option trimming remain old-contract behavior", () => {
  const zone = area();
  zone.option = "  合成区域  ";
  delete zone.photo.mime_type;
  zone.photo.provenance_marked = false;
  assert.equal(oldModule.designZones([zone])[0].option, "合成区域");
  expect([zone], "compatible", "OLD_PARSER_PRESERVED");
});

test("frozen original input including nested arrays is unchanged on every result path", () => {
  for (const raw of [[area()], [area([NEW[0]])], [area([OLD[0], 5])]]) {
    const beforeValue = copy(raw);
    freeze(raw);
    classifyRawZones(raw, oldModule);
    assert.deepEqual(raw, beforeValue);
  }
});

test("non-JSON input does not invoke getters or leak values", () => {
  let invoked = 0;
  const zone = area();
  Object.defineProperty(zone, "trap", { enumerable: true, get() { invoked += 1; return "secret"; } });
  expect([zone], "unknown", "MALFORMED_JSON");
  assert.equal(invoked, 0);
  const sparse = new Array(1);
  expect(sparse, "unknown", "MALFORMED_JSON");
  const cyclic = area();
  cyclic.photo.self = cyclic;
  expect([cyclic], "unknown", "MALFORMED_JSON");
  const nonfinite = area();
  nonfinite.center_x = Infinity;
  expect([nonfinite], "unknown", "MALFORMED_JSON");
});

test("results contain only fixed reason and record counts, never photos/options/UUID/text", () => {
  const zone = area();
  zone.option = "privacy-marker";
  zone.photo.url = "https://staging.fcztcx.com/private/123e4567-e89b-12d3-a456-426614174000.png";
  const report = classifyRawZones([zone], oldModule);
  assert.deepEqual(Object.keys(report).sort(), ["compatible", "incompatible", "reason", "unknown"]);
  for (const secret of [zone.option, zone.photo.url, zone.photo.sha256, "123e4567"]) {
    assert.equal(JSON.stringify(report).includes(secret), false);
  }
});
