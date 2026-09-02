export type ApiNotification = {
  id: string;
  type: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
};

export type NotificationPage = {
  items: ApiNotification[];
  next_cursor: string | null;
  has_more: boolean;
  unread_count: number;
};

export type NotificationReadResult = { ok:true;updated_count:number;notification_ids:string[] };
export type NotificationPreferences = { follow_enabled:boolean;interaction_enabled:boolean;include_message_preview:boolean;version:number;updated_at:string|null };
