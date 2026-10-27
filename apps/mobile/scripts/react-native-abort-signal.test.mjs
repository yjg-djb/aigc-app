import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 2026-10-27 iOS build 25: album upload showed "undefined is not a function". React Native installs the
// abort-controller@3 polyfill as AbortSignal, which has no throwIfAborted(); Node tests have it, so they passed.
const root = fileURLToPath(new URL("..", import.meta.url)), require = createRequire(import.meta.url);
const nativeAbort = require(createRequire(require.resolve("react-native/package.json")).resolve("abort-controller/dist/abort-controller"));

async function sources(directory) {
  const names = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) names.push(...await sources(file));
    else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) names.push(file);
  }
  return names;
}

test("the React Native AbortSignal polyfill really lacks throwIfAborted", () => {
  const controller = new nativeAbort.AbortController();
  assert.equal(typeof controller.signal.throwIfAborted, "undefined");
});

test("app source never calls AbortSignal methods the React Native polyfill lacks", async () => {
  const offenders = [];
  for (const file of [...await sources(path.join(root, "src")), path.join(root, "App.tsx")]) {
    const text = await readFile(file, "utf8");
    if (/\.throwIfAborted\(|AbortSignal\.(?:timeout|any)\(/u.test(text)) offenders.push(path.relative(root, file));
  }
  assert.deepEqual(offenders, [], "use assertNotAborted(signal) from src/platform/network/assertNotAborted.ts");
});
