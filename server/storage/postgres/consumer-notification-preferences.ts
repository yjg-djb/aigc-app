import type { QueryExecutor } from "../../core/database.ts";
import { commerceError, type NotificationPreferencesInput, type NotificationPreferencesRecord } from "../../context/commerce.ts";

export async function saveConsumerNotificationPreferences(tx: QueryExecutor, input: NotificationPreferencesInput, fingerprint: string) {
  try {
    const result = await tx.query<{ item: NotificationPreferencesRecord; replayed: boolean }>(
      "select item,replayed from ido_consumer_receipts.set_preferences($1,$2,$3,$4,$5,$6)",
      [input.expectedVersion,input.follow_enabled,input.interaction_enabled,input.include_message_preview,input.idempotencyKey,fingerprint]);
    if (!result.rows[0]) throw commerceError("通知偏好保存失败",409,"NOTIFICATION_PREFERENCES_WRITE_FAILED");
    return {status:200 as const, ...result.rows[0]};
  } catch (error) {
    const code = (error as {code?:string} | null)?.code;
    if (code==="P4328") throw commerceError("通知偏好已在其他位置更新，请重新读取后再保存",409,"NOTIFICATION_PREFERENCES_VERSION_CONFLICT");
    if (code==="P4322") throw commerceError("该操作标识已用于其他内容，请刷新后重试",409,"NOTIFICATION_IDEMPOTENCY_CONFLICT");
    if (code==="P4320") throw commerceError("请重新登录",403,"CONSUMER_REQUIRED");
    if (code==="P4321") throw commerceError("通知偏好输入无效",400,"NOTIFICATION_PREFERENCES_INPUT_INVALID");
    throw error;
  }
}
