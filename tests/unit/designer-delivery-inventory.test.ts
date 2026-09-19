// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { captureDesignerDeliveryCopy } from "../../server/context/designer-delivery-copy.ts";
import type { DesignerDeliveryInventoryEntry } from "../../server/context/designer-delivery-inventory.ts";
import { createDesignerDeliveryInventoryService } from "../../server/orchestration/designer-delivery-inventory-service.ts";

function setup() {
  const bytes = Buffer.from("synthetic inventory image");
  const copy = captureDesignerDeliveryCopy({ userId: randomUUID(), designVersionId: randomUUID(), sourceSha256: "a".repeat(64),
    storageIdentity: `s3-v1:${"b".repeat(64)}`, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" });
  const entry: DesignerDeliveryInventoryEntry = { copy, state: "uncertain", attempt: 1, token: randomUUID(), revision: "r1", activeLease: false };
  const inventory = { page: vi.fn(async () => ({ items: [entry], nextCursor: null })), current: vi.fn(async (): Promise<DesignerDeliveryInventoryEntry | null> => entry) };
  const reader = { storageIdentity: copy.storageIdentity, read: vi.fn(async () => bytes) };
  const service = createDesignerDeliveryInventoryService(inventory, reader);
  const inspect = (signal = new AbortController().signal) => service.inspect(undefined, 10, signal);
  return { bytes, copy, entry, inventory, reader, inspect };
}
it("reports verified presence without leaking image bytes, paths, owner, hash or token", async () => {
  const t = setup(), report = await t.inspect();
  expect(report).toEqual({ items: [{ designVersionId: t.copy.designVersionId, attempt: 1, state: "uncertain", observation: "present_verified" }], nextCursor: null });
  expect(t.inventory.current).toHaveBeenCalledTimes(2);
  expect(t.reader.read).toHaveBeenCalledWith(t.copy.objectKey, expect.objectContaining({ maxBytes: t.bytes.length, storageIdentity: t.copy.storageIdentity }));
});
it("skips active leases without object IO", async () => {
  const t = setup(); t.inventory.page.mockResolvedValue({ items: [{ ...t.entry, activeLease: true }], nextCursor: null });
  expect((await t.inspect()).items[0]?.observation).toBe("skipped_active"); expect(t.reader.read).not.toHaveBeenCalled();
});
it("does not read a task that changed since pagination", async () => {
  const t = setup(); t.inventory.current.mockResolvedValue({ ...t.entry, revision: "r2" });
  expect((await t.inspect()).items[0]?.observation).toBe("task_changed"); expect(t.reader.read).not.toHaveBeenCalled();
});
it.each(["revision", "active", "missing"])("invalidates a probe when the post-read task is %s", async change => {
  const t = setup(); t.inventory.current.mockResolvedValueOnce(t.entry).mockResolvedValueOnce(change === "missing" ? null : { ...t.entry, ...(change === "revision" ? { revision: "r2" } : { activeLease: true }) });
  expect((await t.inspect()).items[0]?.observation).toBe("task_changed");
});
it("rejects another storage identity before object IO", async () => {
  const t = setup(); t.reader.storageIdentity = `s3-v1:${"c".repeat(64)}`;
  expect((await t.inspect()).items[0]?.observation).toBe("storage_mismatch"); expect(t.reader.read).not.toHaveBeenCalled();
});
it("checks returned bytes rather than trusting a successful read", async () => {
  const t = setup(); t.reader.read.mockResolvedValue(Buffer.alloc(t.bytes.length));
  expect((await t.inspect()).items[0]?.observation).toBe("content_mismatch");
});
it.each(["AccessDenied", "NoSuchKey", "network secret/path", "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID", "AI_PRIVATE_RESULT_CONTENT_INVALID"])("preserves a safe failure category without claiming absence: %s", async message => {
  const t = setup(); t.reader.read.mockRejectedValue(Object.assign(Error(message), { code: message }));
  const item = (await t.inspect()).items[0]!;
  expect(item.observation).toBe(message === "AI_PRIVATE_RESULT_CONTENT_INVALID" ? "content_mismatch" : "read_unverified");
  expect(item.failureCode).toBe(message.startsWith("AI_PRIVATE_RESULT_") ? message : "UNCLASSIFIED_READ_FAILURE");
  expect(JSON.stringify(item)).not.toContain("secret/path");
});
it("propagates cancellation instead of returning a misleading partial report", async () => {
  const t = setup(), controller = new AbortController();
  t.reader.read.mockImplementation(async () => { controller.abort(); throw Error("cancelled"); });
  await expect(t.inspect(controller.signal)).rejects.toThrow();
});
it("stops before pagination when cancelled", async () => {
  const t = setup(), controller = new AbortController(); controller.abort();
  await expect(t.inspect(controller.signal)).rejects.toThrow(); expect(t.inventory.page).not.toHaveBeenCalled();
});
it("does not swallow a database revalidation failure", async () => {
  const t = setup(); t.inventory.current.mockResolvedValueOnce(t.entry).mockRejectedValueOnce(Error("DB_FAILURE"));
  await expect(t.inspect()).rejects.toThrow("DB_FAILURE");
});
