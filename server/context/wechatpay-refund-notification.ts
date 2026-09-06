import type { WechatpayRefundNotification } from "../integrations/wechatpay-refund-notification.ts";

export interface WechatpayRefundNotificationReceipt {
  readonly refundId: string;
  readonly replayed: boolean;
  readonly terminal: boolean;
}
export interface WechatpayRefundNotificationRepository {
  record(notification: WechatpayRefundNotification): Promise<WechatpayRefundNotificationReceipt>;
  pending(merchantId: string, limit: number): Promise<readonly string[]>;
}
