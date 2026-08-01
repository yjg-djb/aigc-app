import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readModelMocks = vi.hoisted(() => ({
  creation: vi.fn(),
  order: vi.fn(),
}));

vi.mock("../../src/app/hooks/useCreationDetailReadModel", () => ({
  useCreationDetailReadModel: readModelMocks.creation,
}));
vi.mock("../../src/app/hooks/useOrderDetailReadModel", () => ({
  useOrderDetailReadModel: readModelMocks.order,
}));

import type { ProductItem } from "../../src/app/domain/catalog";
import { ResourceRouteBoundary } from "../../src/app/components/ResourceRouteBoundary";

const product: ProductItem = {
  id: 7,
  remoteId: "remote-product-7",
  title: "Route product",
  type: "Accessory",
  creator: "Store",
  lvl: "Lv.1",
  canProduce: true,
  custom: 80,
  price: "¥299",
  remixes: 0,
  rating: 5,
  reviews: 0,
  material: "Alloy",
  size: "Standard",
  tag: "",
  story: "Route test",
  img: "/route-product.png",
};
const order = {
  id: "#PRIVATE",
  remoteId: "11111111-1111-4111-8111-111111111111",
  title: "Private order",
  status: "Paid",
  step: 1,
  date: "2026-07-27",
  delivery: "Processing",
  price: "¥299",
  material: "Alloy",
  size: "Standard",
  tracking: "",
  itemIds: [7],
  img: "/route-product.png",
};

function baseProps() {
  return {
    catalogLoading: false,
    catalogProducts: [product],
    catalogUnavailable: false,
    identityScope: "user:a",
    onBackCreation: vi.fn(),
    onBackOrder: vi.fn(),
    onBackProduct: vi.fn(),
    onRefreshCatalog: vi.fn().mockResolvedValue(undefined),
    privateReadsEnabled: true,
    replaceRoute: vi.fn(),
  };
}

afterEach(cleanup);

describe("ResourceRouteBoundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readModelMocks.order.mockReturnValue({
      order: null,
      refresh: vi.fn().mockResolvedValue(undefined),
      status: "idle",
    });
    readModelMocks.creation.mockReturnValue({
      creation: null,
      refresh: vi.fn().mockResolvedValue(undefined),
      status: "idle",
    });
  });

  it("resolves a public product lookup through the shared catalog", async () => {
    const props = baseProps();
    render(
      <ResourceRouteBoundary
        {...props}
        route={{
          view: "productDetailLookup",
          data: { resourceId: product.remoteId ?? "" },
        }}
      />,
    );

    await waitFor(() => expect(props.replaceRoute).toHaveBeenCalledWith({
      view: "productDetail",
      data: product,
    }));
  });

  it("passes account scope into private reads and replaces a resolved order", async () => {
    readModelMocks.order.mockReturnValue({
      order,
      refresh: vi.fn().mockResolvedValue(undefined),
      status: "ready",
    });
    const props = baseProps();
    render(
      <ResourceRouteBoundary
        {...props}
        route={{
          view: "orderDetailLookup",
          data: { resourceId: order.remoteId },
        }}
      />,
    );

    expect(readModelMocks.order).toHaveBeenCalledWith(expect.objectContaining({
      identityScope: "user:a",
      resourceId: order.remoteId,
    }));
    await waitFor(() => expect(props.replaceRoute).toHaveBeenCalledWith({
      view: "orderDetail",
      data: order,
    }));
  });

  it("keeps a private not-found state inside the shared boundary", () => {
    readModelMocks.creation.mockReturnValue({
      creation: null,
      refresh: vi.fn().mockResolvedValue(undefined),
      status: "not_found",
    });
    const props = baseProps();
    render(
      <ResourceRouteBoundary
        {...props}
        route={{
          view: "creationDetailLookup",
          data: { resourceId: "33333333-3333-4333-8333-333333333333" },
        }}
      />,
    );

    expect(screen.getByRole("heading", { name: "作品不存在或无权访问" })).toBeVisible();
    expect(props.replaceRoute).not.toHaveBeenCalled();
  });
});
