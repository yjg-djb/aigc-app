import { describe, expect, it, vi } from "vitest";
import type { IncomingMessage } from "node:http";
import { createManagementAiAuthorization } from "../../server/api/routes/management-ai-authorization.ts";

describe("management AI permission guard", () => {
  it.each([["GET", "platform.ai.read"], ["POST", "platform.ai.manage"], ["PATCH", "platform.ai.manage"]])("requires live role permission for %s", async (method, permission) => {
    const authenticate = vi.fn(async () => ({ accountId: "actor" })), authorize = vi.fn(async () => {});
    const guard = createManagementAiAuthorization({ authenticate, authorize });
    expect(await guard({ req: { method } as IncomingMessage, url: new URL("http://local/api/admin/operations/ai/tasks/task-id") })).toBe(false);
    expect(authorize).toHaveBeenCalledWith({ accountId: "actor" }, permission);
  });
  it("stops dispatch on authorization failure", async () => {
    const guard = createManagementAiAuthorization({ authenticate: async () => ({ accountId: "store-user" }), authorize: async () => { throw Object.assign(new Error("Denied"), { statusCode: 403 }); } });
    await expect(guard({ req: { method: "GET" } as IncomingMessage, url: new URL("http://local/api/admin/operations/ai") })).rejects.toMatchObject({ statusCode: 403 });
  });
  it("does not intercept consumer AI generation", async () => {
    const authenticate = vi.fn(), authorize = vi.fn();
    const guard = createManagementAiAuthorization({ authenticate, authorize });
    expect(await guard({ req: { method: "POST" } as IncomingMessage, url: new URL("http://local/api/ai/orchestrate") })).toBe(false);
    expect(authenticate).not.toHaveBeenCalled(); expect(authorize).not.toHaveBeenCalled();
  });
});
