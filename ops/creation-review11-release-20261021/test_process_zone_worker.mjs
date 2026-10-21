import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { before, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CLASSIFIER_PIN, MAX_BYTES, SOURCE_PINS, WorkerRefused,
  classifyInputs, loadContracts, readInput, verifiedBytes } from "./process-zone-worker.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OLD = "185e140a586dbfd07561ea8b4ee8efc74b1aa9fb";
let directory, contracts;

before(async () => {
  directory = mkdtempSync(path.join(tmpdir(), "ido-r11-zone-worker-"));
  mkdirSync(path.join(directory, "source"));
  writeFileSync(path.join(directory, "source", "package.json"), '{"type":"module"}\n');
  for (const name of Object.keys(SOURCE_PINS)) {
    const raw = execFileSync("git", ["show", OLD + ":server/context/" + name], { cwd: ROOT });
    writeFileSync(path.join(directory, "source", name), raw, { flag: "wx" });
  }
  contracts = await loadContracts(path.join(directory, "source"), path.join(HERE, "rollback-zone-compatibility.mjs"));
});
after(() => {
  if (!directory) return;
  const resolved = realpathSync(directory);
  assert.equal(path.dirname(resolved), realpathSync(tmpdir()));
  assert.equal(path.basename(resolved).startsWith("ido-r11-zone-worker-"), true);
  rmSync(resolved, { recursive: true, force: false });
});

function item(process = "数码直喷", rowIndex = 0) {
  return { table: "product_templates", rowIndex, sha256: "a".repeat(64), zones: [{
    kind: "area", option: "synthetic", processes: [process],
    photo: { url: "https://staging.fcztcx.com/public/synthetic.png", sha256: "b".repeat(64) },
    view: "front", center_x: 200, center_y: 200, max_width_cm: 4, max_height_cm: 4, px_per_cm: 20,
  }] };
}
const classify = values => classifyInputs(values, contracts.classifier, contracts.old);

test("fixed actual old TS modules classify ten processes without exposing zones", () => {
  const old = ["数码直喷", "热转印", "电脑刺绣", "贴片刺绣", "反光贴膜"];
  const added = ["UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案"];
  const input = [...old, ...added].map((value, index) => item(value, index));
  const before = structuredClone(input);
  const answers = classify(input);
  assert.deepEqual(input, before);
  assert.deepEqual(answers.map(value => value.verdict.compatible), [1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
  assert.equal(answers.every((value, index) => value.rowIndex === index && value.sha256 === input[index].sha256), true);
  assert.equal(JSON.stringify(answers).includes("synthetic.png"), false);
});

test("empty packet returns no synthetic verdicts", () => assert.deepEqual(classify([]), []));

test("duplicate positions, unsupported tables and malformed metadata refuse", () => {
  for (const values of [[item(), item()], [{ ...item(), table: "orders" }],
    [{ ...item(), rowIndex: true }], [{ ...item(), rowIndex: 5000 }],
    [{ ...item(), sha256: "bad" }], [{ ...item(), extra: "DO_NOT_EMIT" }]]) {
    assert.throws(() => classify(values), WorkerRefused);
  }
});

test("malformed zone remains unknown, not an omitted compatible row", () => {
  const input = item(); input.zones[0].processes = ["unknown-process"];
  assert.equal(classify([input])[0].verdict.unknown, 1);
});

test("unexpected classifier error is replaced with a fixed refusal", () => {
  assert.throws(() => classifyInputs([item()], () => { throw new Error("DO_NOT_EMIT"); }, {}),
    error => error.message === "REVIEW11_ZONE_WORKER_CLASSIFIER_FAILED");
});

test("fixed code file pins refuse altered bytes before module import", () => {
  const filename = path.join(directory, "altered.mjs");
  writeFileSync(filename, readFileSync(path.join(HERE, "rollback-zone-compatibility.mjs")));
  verifiedBytes(filename, CLASSIFIER_PIN);
  const raw = readFileSync(filename); raw[0] ^= 1; writeFileSync(filename, raw);
  assert.throws(() => verifiedBytes(filename, CLASSIFIER_PIN), /SOURCE_CHANGED/u);
});

test("stdin packet is bounded and malformed input does not expose content", async () => {
  const values = [item()];
  assert.deepEqual(await readInput(Readable.from([JSON.stringify({ inputs: values })])), values);
  await assert.rejects(readInput(Readable.from(["DO_NOT_EMIT"])), /INPUT_JSON/u);
  await assert.rejects(readInput(Readable.from([JSON.stringify({ inputs: [], extra: true })])), /INPUT_SCOPE/u);
  await assert.rejects(readInput(Readable.from([Buffer.alloc(MAX_BYTES), Buffer.alloc(1)])), /INPUT_LIMIT/u);
});

test("stdin accepts exactly 24 MiB without changing zone value limits", async () => {
  assert.equal(MAX_BYTES, 24 * 1024 * 1024);
  const head = Buffer.from('{"inputs":[]}');
  const padding = Buffer.alloc(MAX_BYTES - head.length, 32);
  assert.deepEqual(await readInput(Readable.from([head, padding])), []);
  await assert.rejects(readInput(Readable.from([head, padding, Buffer.from(" ")])), /INPUT_LIMIT/u);
});
