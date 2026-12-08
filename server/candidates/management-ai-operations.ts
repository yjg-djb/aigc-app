import { createHash } from "node:crypto";
import { aiOperationsChecksum } from "../storage/postgres/ai-operations-schema.ts";
import { governanceError } from "../context/platform-governance.ts";
import type { Database } from "../core/database.ts";
import type { AiOperationsRepository } from "../context/ai-operations.ts";

export function managementAiOperations(db: Database): AiOperationsRepository {
  return {
    async read() {
      const row=(await db.query<{value:object}>("select ido_management_ops.ai_operations_status($1) value",[aiOperationsChecksum])).rows[0];
      if(!row?.value)throw governanceError("AI 运营配置缺失",503);
      return row.value;
    },
    async update(_actor,input){
      const fingerprint=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const row=(await db.query<{outcome:string;snapshot:object}>("select * from ido_management_ops.ai_operations_save($1::jsonb,$2,$3)",
        [JSON.stringify(input),fingerprint,aiOperationsChecksum])).rows[0];
      switch(row?.outcome){
        case "ok":case "replay":return {replayed:row.outcome==="replay",snapshot:row.snapshot};
        case "stale":throw governanceError("AI 运营设置已变化，请刷新后再保存",409,"AI_OPERATIONS_VERSION_CONFLICT");
        case "conflict":throw governanceError("同一请求不能更改 AI 运营设置",409,"AI_OPERATIONS_INTENT_CONFLICT");
        case "unbound":throw governanceError("AI 服务尚未完成部署绑定，暂不能启用",409,"AI_OPERATIONS_BINDING_REQUIRED");
        default:throw governanceError("AI 运营配置缺失",503);
      }
    }
  };
}
