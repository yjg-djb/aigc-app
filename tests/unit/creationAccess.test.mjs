import { describe, expect, it } from "vitest";

import {
  buildOwnedCreationQuery,
  findOwnedLocalCreation,
  privateCreationNotFoundError,
  requireCreationResourceId,
} from "../../server/services/creation-access.mjs";

const creationId = "33333333-3333-4333-8333-333333333333";

describe("private creation access", () => {
  it("accepts only opaque UUID resource identifiers", () => {
    expect(requireCreationResourceId(creationId.toUpperCase())).toBe(creationId);
    expect(() => requireCreationResourceId("my-public-work")).toThrow("作品标识无效");
    expect(() => requireCreationResourceId("../other-user")).toThrow("作品标识无效");
  });

  it("always scopes database reads by both creation id and current user", () => {
    const query = buildOwnedCreationQuery(creationId, "user+scope@example.test");

    expect(query).toContain(`&id=eq.${creationId}`);
    expect(query).toContain("&user_id=eq.user%2Bscope%40example.test");
    expect(query).toContain("&limit=1");
  });

  it("does not return another local user's creation", () => {
    const creations = [{ id: creationId, user_id: "user:a", payload: {} }];

    expect(findOwnedLocalCreation(creations, creationId, "user:a")).toBe(creations[0]);
    expect(findOwnedLocalCreation(creations, creationId, "user:b")).toBeNull();
  });

  it("uses the same public 404 for missing and unauthorized creations", () => {
    expect(privateCreationNotFoundError()).toMatchObject({
      statusCode: 404,
      code: "CREATION_NOT_FOUND",
      expose: true,
      message: "作品不存在或无权访问",
    });
  });
});
