import { createHash } from "node:crypto";
import type { Database } from "../core/database.ts";
import { governanceError } from "../context/platform-governance.ts";
import type { PlatformSupervisionRepository } from "../context/platform-supervision.ts";

type Operations = Pick<PlatformSupervisionRepository, "users" | "user" | "mutate">;
interface ListRow {
  id: string;
  display_name: string;
  account_status: string;
  created_at: Date;
  management_version: number;
  ai_month: string;
  order_count: string;
}

export function managementUserLimits(db: Database): Operations {
  return {
    async users({ query, cursor, limit }) {
      const result = await db.query<ListRow>("select * from ido_management_ops.user_list($1,$2,$3)", [query,cursor,limit+1]);
      const items = result.rows.slice(0,limit).map(row => ({...row,ai_month:Number(row.ai_month),order_count:Number(row.order_count)}));
      const hasMore = result.rows.length > limit;
      return {items, has_more:hasMore, next_cursor:hasMore ? items.at(-1)?.id : null};
    },
    async user(id) {
      const result = await db.query<{detail: object | null}>("select ido_management_ops.user_detail($1) detail",[id]);
      if (!result.rows[0]?.detail) throw governanceError("用户不存在",404);
      return result.rows[0].detail;
    },
    async mutate(_actor, target, input) {
      const fingerprint = createHash("sha256").update(JSON.stringify({target,input})).digest("hex");
      if (input.action === "suspend" || input.action === "restore") {
        const result = await db.query<{outcome:string; snapshot:object | null}>(
          "select outcome,snapshot from ido_management_ops.set_user_account_status($1,$2,$3,$4,$5,$6)",
          [target,input.key,input.version,input.action,input.reason,fingerprint]
        );
        const row = result.rows[0];
        switch (row?.outcome) {
          case "ok":
          case "replay": return {replayed:row.outcome === "replay",snapshot:row.snapshot};
          case "denied": throw governanceError("请确认当前管理账号的权限",403,"PLATFORM_PERMISSION_DENIED");
          case "conflict": throw governanceError("幂等键已用于其他操作",409,"SUPERVISION_IDEMPOTENCY_CONFLICT");
          case "missing": throw governanceError("用户不存在",404);
          case "stale": throw governanceError("账号状态已变化，请刷新",409,"SUPERVISION_VERSION_CONFLICT");
          case "state": throw governanceError("当前账号状态不能执行此操作，注销流程不能由此恢复",409);
          case "privileged": throw governanceError("管理账号须先通过角色治理处理，不能在普通用户管理中停用",409,"PRIVILEGED_ACCOUNT_PROTECTED");
          case "self": throw governanceError("不能停用或恢复当前管理账号",409);
          default: throw new Error("Unexpected account status result");
        }
      }
      if (input.action !== "quota" || input.creditDelta !== 0) throw governanceError("此入口仅支持修改任务限额",403,"TASK_LIMITS_ONLY");
      const result = await db.query<{outcome:string; snapshot:object | null}>(
        "select outcome,snapshot from ido_management_ops.set_task_limits($1,$2,$3,$4,$5,$6,$7,$8)",
        [target,input.key,input.version,input.dailyLimit,input.activeLimit,input.expiresAt,input.reason,fingerprint]
      );
      const row = result.rows[0];
      switch (row?.outcome) {
        case "ok":
        case "replay": return {replayed:row.outcome === "replay",snapshot:row.snapshot};
        case "paid": throw governanceError("付费积分有效期仅供查询",403,"PAID_CREDITS_READ_ONLY");
        case "conflict": throw governanceError("幂等键已用于其他操作",409,"SUPERVISION_IDEMPOTENCY_CONFLICT");
        case "missing": throw governanceError("用户不存在",404);
        case "inactive": throw governanceError("只能调整正常账号的任务限额",409);
        case "stale": throw governanceError("任务限额已变化，请刷新",409,"SUPERVISION_VERSION_CONFLICT");
        case "policy": throw governanceError("平台已启用每日免费次数，请在创作与展示规则中调整",409,"SUPERVISION_LEGACY_DAILY_LIMIT_INACTIVE");
        case "no_credit_record": throw governanceError("该用户尚无额度记录",409,"AI_CREDIT_ACCOUNT_UNAVAILABLE");
        default: throw new Error("Unexpected task limit result");
      }
    },
  };
}
