import { describe, expect, it, vi } from "vitest";

import {
  compareNotificationPreferenceAuthority,
  readNotificationMutationAuthority,
  verifyNotificationPreferenceReceipt,
  verifyNotificationReadReceipt,
} from "../../apps/mobile/src/shared/notifications/notificationMutationAuthority.ts";
import type { MobileNotificationMutationReceipt, MobileNotificationPreferences, MobileNotificationReadResult } from "../../apps/mobile/src/shared/notifications/notificationTypes.ts";

const firstId = "93000000-0000-4000-8000-000000000001";
const secondId = "93000000-0000-4000-8000-000000000002";

function receipt<T>(value: T): MobileNotificationMutationReceipt<T> {
  return { value, idempotencyKey: "94000000-0000-4000-8000-000000000001", replayed: false, requestId: "request-1", traceId: "trace-1" };
}

function authority<T>(value:T,requestId:string){return{value,clientRequestId:`client-${requestId}`,requestId,traceId:`trace-${requestId}`};}

function preferences(version: number, updatedAt: string, followEnabled = false): MobileNotificationPreferences {
  return { followEnabled, interactionEnabled: true, includeMessagePreview: false, version, updatedAt };
}

describe("mobile notification mutation authority", () => {
  it("accepts only changed read IDs that belong to the caller intent", () => {
    expect(() => verifyNotificationReadReceipt([firstId, secondId], receipt<MobileNotificationReadResult>({ ok: true, updatedCount: 1, notificationIds: [secondId] }))).not.toThrow();
    expect(() => verifyNotificationReadReceipt([firstId], receipt<MobileNotificationReadResult>({ ok: true, updatedCount: 1, notificationIds: [secondId] }))).toThrow(expect.objectContaining({ code: "NOTIFICATION_READ_RECEIPT_MISMATCH", traceId: "trace-1" }));
    expect(() => verifyNotificationReadReceipt([firstId], receipt<MobileNotificationReadResult>({ ok: true, updatedCount: 2, notificationIds: [firstId, firstId] }))).toThrow(expect.objectContaining({ code: "NOTIFICATION_READ_RECEIPT_MISMATCH" }));
  });

  it("performs a bounded paginated authority reread instead of trusting local rows", async () => {
    const readPage = vi.fn()
      .mockResolvedValueOnce(authority({ items: [{ id: firstId, type: "order", title: "一", body: "一", isRead: true, createdAt: "2026-09-04T01:00:00.000Z" }], nextCursor: "cursor-1", hasMore: true, unreadCount: 1 },"request-1"))
      .mockResolvedValueOnce(authority({ items: [{ id: secondId, type: "order", title: "二", body: "二", isRead: true, createdAt: "2026-09-04T00:00:00.000Z" }], nextCursor: null, hasMore: false, unreadCount: 0 },"request-2"));
    await expect(readNotificationMutationAuthority(readPage, [firstId, secondId], 1, 2)).resolves.toMatchObject({ items: [{ id: firstId }, { id: secondId }], unreadCount: 0, nextCursor: null, capped: false, requestId:"request-2", traceId:"trace-request-2" });
    expect(readPage).toHaveBeenNthCalledWith(1, { cursor: null, limit: 1 });
    expect(readPage).toHaveBeenNthCalledWith(2, { cursor: "cursor-1", limit: 1 });
  });

  it("fails visibly when a bounded reread misses or does not confirm a target", async () => {
    const unread = vi.fn().mockResolvedValue(authority({ items: [{ id: firstId, type: "order", title: "一", body: "一", isRead: false, createdAt: "2026-09-04T01:00:00.000Z" }], nextCursor: null, hasMore: false, unreadCount: 1 },"request-1"));
    await expect(readNotificationMutationAuthority(unread, [firstId, secondId])).rejects.toMatchObject({ code: "NOTIFICATION_READ_AUTHORITY_INCOMPLETE" });
  });

  it("rejects duplicate rows across authority pages", async () => {
    const item = { id: firstId, type: "order", title: "一", body: "一", isRead: true, createdAt: "2026-09-04T01:00:00.000Z" };
    const readPage = vi.fn()
      .mockResolvedValueOnce(authority({ items: [item], nextCursor: "cursor-1", hasMore: true, unreadCount: 0 },"request-1"))
      .mockResolvedValueOnce(authority({ items: [item], nextCursor: null, hasMore: false, unreadCount: 0 },"request-2"));
    await expect(readNotificationMutationAuthority(readPage, [secondId], 1, 2)).rejects.toMatchObject({ code: "NOTIFICATION_READ_AUTHORITY_PAGINATION_INVALID" });
  });

  it("binds a preference receipt to exact fields and the next version", () => {
    const command = { value: { followEnabled: false, interactionEnabled: true, includeMessagePreview: false }, expectedVersion: 2 };
    expect(() => verifyNotificationPreferenceReceipt(command, receipt(preferences(3, "2026-09-04T01:00:00.000Z")))).not.toThrow();
    expect(() => verifyNotificationPreferenceReceipt(command, receipt(preferences(4, "2026-09-04T01:00:00.000Z")))).toThrow(expect.objectContaining({ code: "NOTIFICATION_PREFERENCES_RECEIPT_MISMATCH" }));
    expect(() => verifyNotificationPreferenceReceipt(command, receipt({ ...preferences(3, "2026-09-04T01:00:00.000Z"), updatedAt: null }))).toThrow(expect.objectContaining({ code: "NOTIFICATION_PREFERENCES_RECEIPT_MISMATCH" }));
  });

  it("separates exact preference confirmation, later authority, and stale reads", () => {
    const saved = receipt(preferences(3, "2026-09-04T01:00:00.000Z"));
    expect(compareNotificationPreferenceAuthority(saved, preferences(3, "2026-09-04T01:00:00.000Z"))).toBe("confirmed");
    expect(compareNotificationPreferenceAuthority(saved, preferences(4, "2026-09-04T01:00:01.000Z", true))).toBe("advanced");
    expect(() => compareNotificationPreferenceAuthority(saved, preferences(2, "2026-09-04T00:59:59.000Z"))).toThrow(expect.objectContaining({ code: "NOTIFICATION_PREFERENCES_AUTHORITY_STALE" }));
    expect(() => compareNotificationPreferenceAuthority(saved, preferences(3, "2026-09-04T01:00:00.000Z", true))).toThrow(expect.objectContaining({ code: "NOTIFICATION_PREFERENCES_AUTHORITY_MISMATCH" }));
  });
});
