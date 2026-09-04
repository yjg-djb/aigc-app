import { MobileApiError } from "../../platform/network/apiError.ts";
import type { MobileNotification, MobileNotificationPage } from "./notificationTypes.ts";

export type NotificationPageMerge = {
  readonly items: readonly MobileNotification[];
  readonly unreadCount: number;
  readonly nextCursor: string | null;
  readonly capped: boolean;
};

function sort(items: readonly MobileNotification[]): readonly MobileNotification[] {
  return [...items].sort((left,right)=>right.createdAt.localeCompare(left.createdAt)||right.id.localeCompare(left.id));
}

export function mergeNotificationAuthorityPage(
  currentItems: readonly MobileNotification[],
  requestedCursor: string,
  page: MobileNotificationPage,
  maxLoaded: number,
): NotificationPageMerge {
  const existingIds = new Set(currentItems.map((item) => item.id));
  const duplicateIds = page.items.filter((item) => existingIds.has(item.id)).map((item) => item.id);
  if (duplicateIds.length || page.nextCursor === requestedCursor) {
    throw new MobileApiError({
      kind: "protocol",
      code: "NOTIFICATION_PAGE_CONTINUITY_INVALID",
      message: "通知续页与已加载范围重叠或游标未推进。",
      details: { duplicateIds, requestedCursor, nextCursor: page.nextCursor },
    });
  }
  const merged = sort([...currentItems, ...page.items]);
  const capped = merged.length > maxLoaded || (merged.length === maxLoaded && page.nextCursor !== null);
  return {
    items: merged.slice(0,maxLoaded),
    unreadCount: page.unreadCount,
    nextCursor: capped ? null : page.nextCursor,
    capped,
  };
}
