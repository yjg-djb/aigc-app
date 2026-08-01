import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequest = vi.hoisted(() => vi.fn());

vi.mock("../../src/app/services/api/client", () => ({ apiRequest }));

import {
  getCreation,
  listCreations,
  saveCreation,
} from "../../src/app/services/api/creations";

const creationId = "33333333-3333-4333-8333-333333333333";
const payload = { item: { id: 7 }, attrs: { prompt: "private" } };

describe("creation API mapping", () => {
  beforeEach(() => vi.clearAllMocks());

  it("preserves the server project id after save and list reads", async () => {
    apiRequest
      .mockResolvedValueOnce({ id: creationId, payload })
      .mockResolvedValueOnce({ items: [{ id: creationId, payload }] });

    await expect(saveCreation(payload)).resolves.toMatchObject({ projectId: creationId });
    await expect(listCreations()).resolves.toEqual([
      expect.objectContaining({ projectId: creationId }),
    ]);
  });

  it("reads one creation through the encoded private resource endpoint", async () => {
    apiRequest.mockResolvedValueOnce({ id: creationId, payload });

    await expect(getCreation(creationId)).resolves.toMatchObject({ projectId: creationId });
    expect(apiRequest).toHaveBeenCalledWith(`/api/creations/${creationId}`);
  });
});
