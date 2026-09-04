import { MobileApiError } from "../../platform/network/apiError.ts";
import type {
  MobileNotification,
  MobileNotificationAuthorityRead,
  MobileNotificationMutationReceipt,
  MobileNotificationPage,
  MobileNotificationPreferences,
  MobileNotificationReadResult,
} from "./notificationTypes.ts";

type NotificationPageReader = (input: Readonly<{ cursor?: string | null; limit?: number }>) => Promise<MobileNotificationAuthorityRead<MobileNotificationPage>>;

export type NotificationReadAuthority = {
  readonly items: readonly MobileNotification[];
  readonly unreadCount: number;
  readonly nextCursor: string | null;
  readonly capped: boolean;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type NotificationPreferenceCommand = {
  readonly value: Omit<MobileNotificationPreferences, "version" | "updatedAt">;
  readonly expectedVersion: number;
};

function protocol(code: string, message: string, details: unknown, traceId: string | null = null): MobileApiError {
  return new MobileApiError({ kind: "protocol", code, message, details, traceId });
}

export function verifyNotificationReadReceipt(
  requestedIds: readonly string[],
  receipt: MobileNotificationMutationReceipt<MobileNotificationReadResult>,
): void {
  const requested = new Set(requestedIds);
  const received = new Set(receipt.value.notificationIds);
  if (received.size !== receipt.value.notificationIds.length || receipt.value.notificationIds.some((id) => !requested.has(id))) {
    throw protocol(
      "NOTIFICATION_READ_RECEIPT_MISMATCH",
      "通知已读回执包含不属于本次意图的通知，当前结果尚未确认。",
      { requestedIds, receivedIds: receipt.value.notificationIds },
      receipt.traceId,
    );
  }
}

export async function readNotificationMutationAuthority(
  readPage: NotificationPageReader,
  requestedIds: readonly string[],
  pageSize = 20,
  maxLoaded = 100,
): Promise<NotificationReadAuthority> {
  const targets = new Set(requestedIds);
  const items = new Map<string, MobileNotification>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  let nextCursor: string | null = null;
  let unreadCount = 0;
  let requestId = "";
  let traceId: string | null = null;

  while (items.size < maxLoaded) {
    const read = await readPage({ cursor, limit: pageSize });
    const page = read.value;
    requestId = read.requestId;
    traceId = read.traceId;
    unreadCount = page.unreadCount;
    for (const item of page.items) {
      if (items.has(item.id)) {
        throw protocol(
          "NOTIFICATION_READ_AUTHORITY_PAGINATION_INVALID",
          "通知权威分页出现重复项目，无法确认已读状态。",
          { notificationId: item.id },
        );
      }
      items.set(item.id, item);
    }
    nextCursor = page.nextCursor;
    const allObserved = [...targets].every((id) => items.has(id));
    if (allObserved || nextCursor === null || items.size >= maxLoaded) break;
    if (cursors.has(nextCursor)) {
      throw protocol(
        "NOTIFICATION_READ_AUTHORITY_PAGINATION_INVALID",
        "通知权威分页游标未向前推进，无法确认已读状态。",
        { cursor: nextCursor },
      );
    }
    cursors.add(nextCursor);
    cursor = nextCursor;
  }

  const missingIds = [...targets].filter((id) => !items.has(id));
  const unreadIds = [...targets].filter((id) => items.get(id)?.isRead === false);
  if (missingIds.length || unreadIds.length) {
    throw protocol(
      "NOTIFICATION_READ_AUTHORITY_INCOMPLETE",
      "通知写入后的有界权威重读尚未确认全部目标为已读。",
      { missingIds, unreadIds, maxLoaded },
    );
  }
  return { items: [...items.values()], unreadCount, nextCursor, capped: nextCursor !== null && items.size >= maxLoaded, requestId, traceId };
}

function samePreferences(
  left: Omit<MobileNotificationPreferences, "version" | "updatedAt">,
  right: Omit<MobileNotificationPreferences, "version" | "updatedAt">,
): boolean {
  return left.followEnabled === right.followEnabled
    && left.interactionEnabled === right.interactionEnabled
    && left.includeMessagePreview === right.includeMessagePreview;
}

function preferenceValue(value: MobileNotificationPreferences): Omit<MobileNotificationPreferences, "version" | "updatedAt"> {
  return {
    followEnabled: value.followEnabled,
    interactionEnabled: value.interactionEnabled,
    includeMessagePreview: value.includeMessagePreview,
  };
}

export function verifyNotificationPreferenceReceipt(
  command: NotificationPreferenceCommand,
  receipt: MobileNotificationMutationReceipt<MobileNotificationPreferences>,
): void {
  const expectedVersion = command.expectedVersion + 1;
  if (receipt.value.version !== expectedVersion || receipt.value.updatedAt === null || !samePreferences(command.value, preferenceValue(receipt.value))) {
    throw protocol(
      "NOTIFICATION_PREFERENCES_RECEIPT_MISMATCH",
      "通知偏好回执未精确绑定本次版本与设置，当前结果尚未确认。",
      { expectedVersion, receipt: receipt.value },
      receipt.traceId,
    );
  }
}

export function compareNotificationPreferenceAuthority(
  receipt: MobileNotificationMutationReceipt<MobileNotificationPreferences>,
  authority: MobileNotificationPreferences,
): "confirmed" | "advanced" {
  if (authority.version < receipt.value.version) {
    throw protocol(
      "NOTIFICATION_PREFERENCES_AUTHORITY_STALE",
      "通知偏好权威读取落后于写入回执，请复用同一意图重新核对。",
      { receiptVersion: receipt.value.version, authorityVersion: authority.version },
      receipt.traceId,
    );
  }
  if (authority.updatedAt === null || receipt.value.updatedAt === null || authority.updatedAt < receipt.value.updatedAt) {
    throw protocol(
      "NOTIFICATION_PREFERENCES_AUTHORITY_INVALID",
      "通知偏好权威版本与更新时间不一致。",
      { receipt: receipt.value, authority },
      receipt.traceId,
    );
  }
  if (authority.version > receipt.value.version) return "advanced";
  if (authority.updatedAt !== receipt.value.updatedAt || !samePreferences(preferenceValue(authority), preferenceValue(receipt.value))) {
    throw protocol(
      "NOTIFICATION_PREFERENCES_AUTHORITY_MISMATCH",
      "通知偏好权威重读与写入回执不一致。",
      { receipt: receipt.value, authority },
      receipt.traceId,
    );
  }
  return "confirmed";
}
