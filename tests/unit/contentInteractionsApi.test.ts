import { beforeEach,describe,expect,it,vi } from "vitest";

const apiRequest=vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/api/client",() => ({ apiRequest }));

import {
  createContentComment,
  deleteContentComment,
  listPublicContentComments,
  recordContentShare,
  setContentFollow,
  setContentReaction,
} from "../../src/app/services/api/contentInteractions";

const creationId="11111111-1111-4111-8111-111111111111";
const creatorId="22222222-2222-4222-8222-222222222222";

describe("content interaction API",() => {
  beforeEach(() => apiRequest.mockReset().mockResolvedValue({}));

  it("uses explicit mutation methods and caller-owned idempotency keys",async () => {
    await setContentFollow(creatorId,true,"follow-key-123");
    await setContentReaction(creationId,"like",true,"like-key-123");
    await createContentComment(creationId,"公开评论",null,"comment-key-123");
    await deleteContentComment("44444444-4444-4444-8444-444444444444","delete-key-123");
    await recordContentShare(creationId,"link","share-key-123");

    expect(apiRequest.mock.calls).toEqual([
      [`/api/content/creators/${creatorId}/follow`,expect.objectContaining({ method:"PUT",body:expect.stringContaining("follow-key-123") })],
      [`/api/content/creations/${creationId}/reactions/like`,expect.objectContaining({ method:"PUT",body:expect.stringContaining("like-key-123") })],
      [`/api/content/creations/${creationId}/comments`,expect.objectContaining({ method:"POST",body:expect.stringContaining("comment-key-123") })],
      ["/api/content/comments/44444444-4444-4444-8444-444444444444",expect.objectContaining({ method:"DELETE",body:expect.stringContaining("delete-key-123") })],
      [`/api/content/creations/${creationId}/shares`,expect.objectContaining({ method:"POST",body:expect.stringContaining("share-key-123") })],
    ]);
  });

  it("encodes comment cursors in the query string",async () => {
    await listPublicContentComments(creationId,"opaque+/cursor=",25);
    expect(apiRequest).toHaveBeenCalledWith(`/api/content/creations/${creationId}/comments?limit=25&cursor=opaque%2B%2Fcursor%3D`);
  });
});
