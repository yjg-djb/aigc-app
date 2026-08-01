import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  findManagedStore: vi.fn(),
  requestUser: vi.fn(),
}));

vi.mock("../../server/auth.mjs", () => ({
  findManagedStore: auth.findManagedStore,
  requestUser: auth.requestUser,
  requestUserId: vi.fn(),
  requirePlatformAdmin: vi.fn(),
  requirePlatformPermission: vi.fn(),
  requireStoreManager: vi.fn(),
}));

import { handleCatalogRoutes } from "../../server/routes/catalog.mjs";

function createResponseRecorder() {
  let status = null;
  let payload = null;
  return {
    response: {
      writeHead(nextStatus) {
        status = nextStatus;
      },
      end(body) {
        payload = JSON.parse(body);
      },
    },
    result() {
      return { status, payload };
    },
  };
}

describe("catalog identity routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requestUser.mockResolvedValue({ id: "consumer-user" });
  });

  it("returns a successful null store identity for a consumer", async () => {
    auth.findManagedStore.mockResolvedValue(null);
    const recorder = createResponseRecorder();

    await handleCatalogRoutes(
      { method: "GET" },
      recorder.response,
      new URL("http://localhost/api/merchant/store"),
    );

    expect(auth.findManagedStore).toHaveBeenCalledWith({ id: "consumer-user" });
    expect(recorder.result()).toEqual({
      status: 200,
      payload: { store: null },
    });
  });

  it("keeps returning the managed store for an active merchant", async () => {
    const store = {
      id: "merchant-store",
      name: "认证店铺",
      status: "active",
    };
    auth.findManagedStore.mockResolvedValue(store);
    const recorder = createResponseRecorder();

    await handleCatalogRoutes(
      { method: "GET" },
      recorder.response,
      new URL("http://localhost/api/merchant/store"),
    );

    expect(recorder.result()).toEqual({
      status: 200,
      payload: { store },
    });
  });
});
