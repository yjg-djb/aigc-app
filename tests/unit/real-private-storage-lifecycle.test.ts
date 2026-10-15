// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { verifyPrivateStorageConnection } from "../../scripts/verify-private-storage-connection.ts";
import { realPrivateStorageLifecycle } from "../fixtures/real-private-storage-lifecycle.ts";

vi.mock("../../scripts/verify-private-storage-connection.ts", () => ({ verifyPrivateStorageConnection: vi.fn() }));
const database: Database = {
  query: vi.fn(async () => { throw Error("DATABASE_MUST_NOT_BE_TOUCHED"); }),
  run: vi.fn(async () => { throw Error("DATABASE_MUST_NOT_BE_TOUCHED"); }),
  health: vi.fn(async () => { throw Error("DATABASE_MUST_NOT_BE_TOUCHED"); }), close: vi.fn(async () => {}),
};
const config = { endpoint: "https://synthetic.invalid", region: "us-east-1", bucket: "synthetic-private", expectedBucketOwner: "123456789012",
  credentials: { accessKeyId: "synthetic", secretAccessKey: "synthetic" } };

it("does not touch PostgreSQL or objects when read-only storage preflight fails", async () => {
  const preflight = { mode: "read-only", storageIdentity: "s3-v1:" + "a".repeat(64), checks: {},
    observedReadChecksPassed: false, objectLifecycleVerified: false, deploymentReady: false };
  vi.mocked(verifyPrivateStorageConnection).mockResolvedValue(preflight as Awaited<ReturnType<typeof verifyPrivateStorageConnection>>);
  expect(await realPrivateStorageLifecycle({ mode: "authorized-isolated-lifecycle", database, config })).toEqual({
    preflight, objectLifecycleVerified: false, deploymentReady: false,
  });
  expect(database.query).not.toHaveBeenCalled(); expect(database.run).not.toHaveBeenCalled();
  const received = vi.mocked(verifyPrivateStorageConnection).mock.calls.at(-1)![0];
  expect(received.mode).toBe("read-only"); expect(received.config).toEqual(config);
  expect(received.config).not.toBe(config); expect(received.config.credentials).not.toBe(config.credentials);
});

it("rejects an unauthorized execution mode before preflight", async () => {
  vi.mocked(verifyPrivateStorageConnection).mockClear();
  await expect(realPrivateStorageLifecycle({ mode: "read-only" as "authorized-isolated-lifecycle", database, config })).rejects.toThrow("C6_LIFECYCLE_MODE_INVALID");
  expect(verifyPrivateStorageConnection).not.toHaveBeenCalled();
});
