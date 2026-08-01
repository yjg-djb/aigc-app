import { describe, expect, it } from "vitest";

import { parseAuditQuery, sanitizeAuditValue } from "../../server/routes/platform-admin.mjs";

describe("platform audit query and privacy boundary", () => {
  it("accepts bounded filters and a stable cursor", () => {
    const cursor = Buffer.from(JSON.stringify({
      createdAt:"2026-07-29T08:00:00.000Z",
      id:"26000000-0000-4000-8000-000000000001",
    })).toString("base64url");
    const params = new URLSearchParams({
      permission:"platform.ai.manage",
      action:"ai_manual_task.claim",
      resource_type:"ai_manual_task",
      resource_id:"ai-task-demo",
      limit:"250",
      cursor,
    });
    const parsed = parseAuditQuery(params);
    expect(parsed.limit).toBe(100);
    expect(parsed.filters.resourceId).toBe("ai-task-demo");
    expect(parsed.cursor).toEqual({
      createdAt:"2026-07-29T08:00:00.000Z",
      id:"26000000-0000-4000-8000-000000000001",
    });
  });

  it("rejects filter injection and malformed cursors", () => {
    expect(() => parseAuditQuery(new URLSearchParams({ permission:"eq.platform.ai.manage,or(1=1)" }))).toThrow("权限筛选值不正确");
    expect(() => parseAuditQuery(new URLSearchParams({ cursor:"not-a-cursor" }))).toThrow("审计分页游标不正确");
  });

  it("redacts secrets and personal fields while bounding nested payloads", () => {
    const safe = sanitizeAuditValue({
      status:"active",
      phone:"13800000000",
      qualification_number:"LICENSE-001",
      metadata:{ provider_secret:"do-not-return", note:"保留的运营说明" },
    });
    expect(safe).toEqual({
      status:"active",
      phone:"[已脱敏]",
      qualification_number:"[已脱敏]",
      metadata:{ provider_secret:"[已脱敏]", note:"保留的运营说明" },
    });
  });
});
