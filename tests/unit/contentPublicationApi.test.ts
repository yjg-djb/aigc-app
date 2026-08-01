import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequest = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/api/client",() => ({ apiRequest }));

import {
  createContentPublication,
  deleteContentPublication,
  listPublicContentFeed,
  reviewContentPublication,
  reviewContentPublicationAppeal,
  submitContentPublicationAppeal,
  updateContentPublication,
} from "../../src/app/services/api/contentPublication";

const creationId = "11111111-1111-4111-8111-111111111111";
const input = { title:"公开标题",body:"公开说明",content_kind:"product" as const,expected_version:0 };

describe("content publication API", () => {
  beforeEach(() => apiRequest.mockReset().mockResolvedValue({ items:[] }));

  it("encodes feed cursors without placing them in the path", async () => {
    await listPublicContentFeed("opaque+/cursor=",20,"following");
    expect(apiRequest).toHaveBeenCalledWith("/api/content/feed?limit=20&cursor=opaque%2B%2Fcursor%3D&feed=following");
  });

  it("uses explicit methods and carries stable idempotency keys", async () => {
    await createContentPublication({ ...input,creation_id:creationId },"publish-key-123");
    await updateContentPublication(creationId,input,"update-key-123");
    await deleteContentPublication(creationId,1,"作者主动删除","delete-key-123");
    await reviewContentPublication(creationId,"approve","资料与内容符合发布规则","review-key-123");
    await submitContentPublicationAppeal(creationId,1,"作品为原创并已补充创作依据","appeal-key-123");
    await reviewContentPublicationAppeal(creationId,"reject","提交材料不足以推翻原审核结论","appeal-review-key-123");

    expect(apiRequest.mock.calls).toEqual([
      ["/api/content/publications",expect.objectContaining({ method:"POST",body:expect.stringContaining("publish-key-123") })],
      [`/api/content/publications/${creationId}`,expect.objectContaining({ method:"PATCH",body:expect.stringContaining("update-key-123") })],
      [`/api/content/publications/${creationId}`,expect.objectContaining({ method:"DELETE",body:expect.stringContaining("delete-key-123") })],
      [`/api/admin/content-publications/${creationId}`,expect.objectContaining({ method:"PATCH",body:expect.stringContaining("review-key-123") })],
      [`/api/content/publications/${creationId}/appeals`,expect.objectContaining({ method:"POST",body:expect.stringContaining("appeal-key-123") })],
      [`/api/admin/content-publication-appeals/${creationId}`,expect.objectContaining({ method:"PATCH",body:expect.stringContaining("appeal-review-key-123") })],
    ]);
  });
});
