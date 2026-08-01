export type ApiNotification = {
  id: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
};

export type NotificationPreferences = { follow_enabled:boolean;interaction_enabled:boolean;include_message_preview:boolean };
