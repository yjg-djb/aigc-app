// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createDesignerWorkspaceClient } from "../../apps/mobile/src/shared/ai/designerWorkspaceClient.ts";

const id = "80000000-0000-4000-8000-000000000701";
const row = { sessionId: id, text: "尚未发送", attributes: {}, revision: 1, pendingTurnId: null, updatedAt: "2026-10-01T00:00:00.000Z" };
function client(data: unknown) {
  const transport = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 5000 },
    metadata: { platform: "ios", version: "test" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: "synthetic", sessionBinding: id }), recoverAccessSession: async () => null,
    }, fetchImplementation: vi.fn(async () => new Response(JSON.stringify(data), { status: 200 })) });
  return createDesignerWorkspaceClient(transport);
}
it.each([null, 7, {}, "a".repeat(241), "😀".repeat(121), "\u0007", "\u007f"])("rejects malformed draft text instead of coercing or truncating it: %j", async text => {
  await expect(client({ item: { ...row, text } }).readDraft(id)).rejects.toMatchObject({ code: "AI_AGENT_APP_RESPONSE_INVALID" });
});
it("keeps required template metadata strict even when a draft summary contains whitespace", async () => {
  const item = { sessionId: id, template: { id: "necklace", title: " ", productType: "首饰", productId: null, storeId: null, storeName: null },
    coverUrl: null, summary: " ", updatedAt: row.updatedAt };
  await expect(client({ items: [item], nextCursor: null }).drafts()).rejects.toMatchObject({ code: "AI_AGENT_APP_RESPONSE_INVALID" });
});
it("accepts the exact draft length boundary without changing its content", async () => {
  const text = "😀".repeat(119) + "\r\n";
  expect(await client({ item: { ...row, text } }).readDraft(id)).toMatchObject({ text });
});
