import type {Database} from "../core/database.ts";
import {contentError,type ContentRepository,type ContentModerationEventItem} from "../context/content-community.ts";

export function caseOperations(db:Database):Pick<ContentRepository,"moderate"> {
  return {
    async moderate(_actor,type,id,input,key,fingerprint) {
      const row=(await db.query<{outcome:string;item:ContentModerationEventItem}>(
        "select * from ido_management_ops.moderate_case($1,$2,$3::jsonb,$4,$5)",
        [type,id,JSON.stringify(input),key,fingerprint])).rows[0];
      switch(row?.outcome){
        case "ok":return {...row.item,created_at:new Date(row.item.created_at).toISOString()};
        case "missing":throw contentError("内容不存在",404);
        case "state":throw contentError("案件或内容状态已经变化，请刷新",409,"CONTENT_MODERATION_STATE_CONFLICT");
        case "key":throw contentError("幂等键已用于其他治理操作",409,"CONTENT_MODERATION_IDEMPOTENCY_CONFLICT");
        case "audit":throw contentError("治理事件缺少匹配的不可变平台审计",409,"CONTENT_MODERATION_AUDIT_INVALID");
        case "video":throw contentError("视频素材需要重新核对",409,"CONTENT_VIDEO_ASSET_TYPE_CONFLICT");
        default:throw new Error("Missing moderation receipt");
      }
    },
  };
}
