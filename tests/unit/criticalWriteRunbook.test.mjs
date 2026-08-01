import { existsSync,readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const root=process.cwd();
const runbookPath=resolve(root,"docs/上线前待办/07-API与数据库变更运维手册.md");
const runbook=readFileSync(runbookPath,"utf8");

describe("critical write API and database runbook",() => {
  it("tracks every policy enforcement migration by its real filename",() => {
    const migrations=[
      "20260731161303_add_policy_enforcement_read_models_v1.sql",
      "20260731163743_add_atomic_policy_enforcement_writes_v2.sql",
      "20260731170548_add_atomic_comment_and_ai_admission_v3.sql",
    ];
    for (const migration of migrations) {
      expect(runbook).toContain(migration);
      expect(existsSync(resolve(root,"supabase/migrations",migration))).toBe(true);
    }
  });

  it("keeps stable failure handling and privacy/rollback warnings documented",() => {
    for (const code of [
      "POLICY_SNAPSHOT_CHANGED",
      "POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE",
      "AI_ADMISSION_IDEMPOTENCY_CONFLICT",
      "AI_SAFETY_EVENT_INVALID",
    ]) expect(runbook).toContain(code);
    expect(runbook).toMatch(/标准化原文[\s\S]+不进入事件元数据/u);
    expect(runbook).toMatch(/不能回滚到仍调用旧 RPC 的 API/u);
    expect(runbook).toMatch(/不得直接删除账本、审计或安全事件/u);
  });
});
