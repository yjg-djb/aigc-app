// @vitest-environment node
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
const { guardMutation } = createRequire(import.meta.url)("../../scripts/eas-ios-single-build.cjs");
const directories: string[] = [];
function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "ido-one-build-")); directories.push(directory);
  return { projectId: "expected-project", attemptFile: path.join(directory, "attempt.json"), receiptFile: path.join(directory, "receipt.json"), manifestSha256: "fixed-digest", verifySource() {} };
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    if (path.dirname(directory) !== tmpdir() || !path.basename(directory).startsWith("ido-one-build-")) throw Error("unowned fixture");
    rmSync(directory, { recursive: true });
  }
});
it("writes the attempt before dispatch and denies simultaneous duplicate jobs", async () => {
  const options = fixture(); let calls = 0;
  const mutation = { async createIosBuildAsync(_client: unknown, _input: unknown) { calls++; expect(existsSync(options.attemptFile)).toBe(true); return { build: { id: "one-job", status: "NEW" } }; } };
  guardMutation(mutation, options);
  await Promise.all([mutation.createIosBuildAsync({}, { appId: options.projectId }), expect(mutation.createIosBuildAsync({}, { appId: options.projectId })).rejects.toThrow("ALREADY_ATTEMPTED")]);
  expect(calls).toBe(1); expect(JSON.parse(readFileSync(options.receiptFile, "utf8")).id).toBe("one-job");
});
it("an uncertain remote failure remains consumed across a fresh guard", async () => {
  const options = fixture(); let calls = 0;
  const make = () => ({ async createIosBuildAsync(_client: unknown, _input: unknown) { calls++; throw Error("connection lost after dispatch"); } });
  const first = make(); guardMutation(first, options);
  await expect(first.createIosBuildAsync({}, { appId: options.projectId })).rejects.toThrow("connection lost");
  const next = make(); guardMutation(next, options);
  await expect(next.createIosBuildAsync({}, { appId: options.projectId })).rejects.toThrow("ALREADY_ATTEMPTED");
  expect(calls).toBe(1);
});
it("Android authorization permits one Android job and rejects iOS and retries", async () => {
  const options = { ...fixture(), platform: "android" }; let calls = 0;
  const mutation = {
    async createAndroidBuildAsync(_client: unknown, _input: unknown) { calls++; return { build: { id: "android-only", status: "NEW" } }; },
    createIosBuildAsync() { calls++; }, retryAndroidBuildAsync() { calls++; },
  };
  guardMutation(mutation, options);
  expect(() => mutation.createIosBuildAsync()).toThrow("OTHER_JOB_DENIED");
  expect(() => mutation.retryAndroidBuildAsync()).toThrow("OTHER_JOB_DENIED");
  await mutation.createAndroidBuildAsync({}, { appId: options.projectId });
  await expect(mutation.createAndroidBuildAsync({}, { appId: options.projectId })).rejects.toThrow("ALREADY_ATTEMPTED");
  expect(calls).toBe(1);
  expect(JSON.parse(readFileSync(options.attemptFile, "utf8")).platform).toBe("android");
});
it("rejects another project, retry, Android and changed source before dispatch", async () => {
  const options = fixture(); let calls = 0;
  const mutation = { async createIosBuildAsync(_client: unknown, _input: unknown) { calls++; }, retryIosBuildAsync() { calls++; }, createAndroidBuildAsync() { calls++; } };
  guardMutation(mutation, options);
  await expect(mutation.createIosBuildAsync({}, { appId: "other" })).rejects.toThrow("WRONG_PROJECT");
  expect(() => mutation.retryIosBuildAsync()).toThrow("OTHER_JOB_DENIED");
  expect(() => mutation.createAndroidBuildAsync()).toThrow("OTHER_JOB_DENIED");
  const invalidSource = { async createIosBuildAsync(_client: unknown, _input: unknown) { calls++; } };
  guardMutation(invalidSource, { ...options, verifySource() { throw Error("source changed"); } });
  await expect(invalidSource.createIosBuildAsync({}, { appId: options.projectId })).rejects.toThrow("source changed");
  expect(calls).toBe(0); expect(existsSync(options.attemptFile)).toBe(false);
});

