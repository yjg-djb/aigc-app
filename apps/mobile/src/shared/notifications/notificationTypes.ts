export type MobileNotification = {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly body: string;
  readonly isRead: boolean;
  readonly createdAt: string;
};

export type MobileNotificationPage = {
  readonly items: readonly MobileNotification[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
  readonly unreadCount: number;
};

export type MobileNotificationPreferences = {
  readonly followEnabled: boolean;
  readonly interactionEnabled: boolean;
  readonly includeMessagePreview: boolean;
  readonly version: number;
  readonly updatedAt: string | null;
};

export type MobileNotificationReadResult = {
  readonly ok: true;
  readonly updatedCount: number;
  readonly notificationIds: readonly string[];
};

export type MobileNotificationMutationReceipt<T> = {
  readonly value: T;
  readonly idempotencyKey: string;
  readonly replayed: boolean;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type MobileNotificationAuthorityRead<T> = {
  readonly value: T;
  readonly clientRequestId: string;
  readonly requestId: string;
  readonly traceId: string | null;
};
