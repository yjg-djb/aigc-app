export type MessageFilter = "all" | "conversation" | "interaction" | "notification";
export type MessageTarget = { readonly kind: "content" | "product" | "order" | "after-sale" | "generation"; readonly id: string; readonly commentId?: string };
export interface MessageContact { readonly id: string; readonly name: string; readonly role: "creator" | "customer" | "merchant" }
export interface MessageContext { readonly target: MessageTarget; readonly title: string; readonly imageUrl: string | null; readonly contacts: readonly MessageContact[]; readonly orderId?: string; readonly comment?: { readonly id: string; readonly body: string; readonly authorName: string; readonly status: "active" | "reviewing" } }
export interface MessageSummary { readonly total: number; readonly conversation: number; readonly interaction: number; readonly notification: number }
export interface MessageTradeMeta {
  readonly orderId?: string;
  readonly orderNo?: string;
  readonly afterSaleId?: string;
  readonly requestNo?: string;
  readonly status?: string;
  readonly reason?: string;
  readonly afterSaleMessageId?: string;
  readonly amount?: number;
}
export interface MessageInboxItem {
  readonly id: string; readonly kind: "conversation" | "notification"; readonly category: Exclude<MessageFilter, "all">;
  readonly title: string; readonly preview: string; readonly role: string; readonly unread: number; readonly updatedAt: string;
  readonly peerId?: string | null;
  readonly notificationType?: string;
  readonly target?: MessageTarget | null;
  readonly tradeMeta?: MessageTradeMeta;
}
export interface MessageInboxPage { readonly items: readonly MessageInboxItem[]; readonly nextCursor: string | null; readonly summary: MessageSummary }
export interface ConversationMessage { readonly id: string; readonly conversationId: string; readonly sequence: number; readonly mine: boolean; readonly body: string; readonly createdAt: string }
export interface ConversationDetail { readonly id: string; readonly peer: MessageContact; readonly context: MessageContext | null; readonly contextUnavailable: boolean; readonly canSend: boolean }
export interface ConversationPage { readonly items: readonly ConversationMessage[]; readonly nextBefore: number | null; readonly throughSequence: number }
export interface MessageNotice { readonly id: string; readonly title: string; readonly body: string; readonly type: string; readonly category: "interaction" | "notification"; readonly createdAt: string; readonly isRead: boolean; readonly target: MessageTarget | null }
