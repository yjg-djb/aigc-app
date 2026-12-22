import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const picker = vi.hoisted(() => ({
  status: "ready" as "loading" | "ready",
  items: [] as { id: string; name: string; coverUrl: string | null; price: number; currency: string }[],
}));
vi.mock("../src/features/publication/useLinkableProducts.ts", () => ({
  useLinkableProducts: () => ({
    view: picker.status === "loading" ? { status: "loading" } : { status: "ready", items: picker.items },
    retry: vi.fn(),
  }),
  useLinkedProductDetails: () => [],
}));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: ({ visible, children }: { visible: boolean; children: unknown }) => visible ? <div role="dialog">{children as never}</div> : null }));

import { LinkedProductsField, type LinkedProduct } from "../src/features/publication/LinkedProductsField.tsx";
import { createLinkableProducts, productIdFromText } from "../src/shared/content/linkableProducts.ts";
import { createOwnedContentRepository } from "../src/shared/content/ownedContentRepository.ts";

afterEach(() => {
  picker.status = "ready";
  vi.useRealTimers();
  cleanup();
});
const id = (n: number) => `94000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (n: number) => ({ id: id(n), name: `商品${n}`, coverUrl: null, price: 99 + n, currency: "CNY" });

describe("linking products to a post", () => {
  it("reads a pasted platform share link or a bare id, and treats anything else as a search word", () => {
    expect(productIdFromText(`https://staging.fcztcx.com/share/products/${id(1)}`)).toBe(id(1));
    expect(productIdFromText(`  ${id(2).toUpperCase()} `)).toBe(id(2));
    expect(productIdFromText("丹宁长裤")).toBeNull();
  });

  it("decodes linkable products strictly", async () => {
    const responses = [
      { status: 200, data: { source: "bought", items: [{ id: id(1), name: "商品1", cover_url: "/p.webp", price: 99, currency: "CNY" }] } },
      { status: 200, data: { source: "favorites", items: [{ id: id(1), name: "商品1", cover_url: null, price: -1, currency: "CNY" }] } },
    ];
    const client = { requestWithMetadata: vi.fn(async () => responses.shift()) };
    const linkable = createLinkableProducts(client as never, "https://api.example");
    await expect(linkable.list("bought")).resolves.toEqual([{ id: id(1), name: "商品1", coverUrl: "https://api.example/p.webp", price: 99, currency: "CNY" }]);
    await expect(linkable.list("favorites")).rejects.toMatchObject({ code: "LINKABLE_PRODUCTS_RESPONSE_INVALID" });
    expect(client.requestWithMetadata).toHaveBeenCalledWith("/api/content/linkable-products?source=bought", expect.objectContaining({ auth: "required" }));
  });

  it("sends linked products with a publish only when given, and refuses more than six or duplicates", async () => {
    const bodies: unknown[] = [];
    const client = { requestWithMetadata: vi.fn(async (_path: string, options: { body: unknown }) => { bodies.push(options.body); throw new Error("stop after capture"); }) };
    const owned = createOwnedContentRepository(client as never);
    const base = { creationId: id(50), expectedVersion: 1, kind: "product" as const, title: "穿搭", body: "上衣和裤子" };
    const key = "96000000-0000-4000-8000-000000000001";
    await expect(owned.publish({ ...base, relatedProductIds: [id(1), id(2)] }, key)).rejects.toThrow();
    await expect(owned.publish(base, key)).rejects.toThrow();
    expect(bodies).toEqual([expect.objectContaining({ related_product_ids: [id(1), id(2)] }), expect.not.objectContaining({ related_product_ids: expect.anything() })]);
    await expect(owned.publish({ ...base, relatedProductIds: [1, 2, 3, 4, 5, 6, 7].map(id) }, key)).rejects.toMatchObject({ code: "INVALID_LINKED_PRODUCTS" });
    await expect(owned.publish({ ...base, relatedProductIds: [id(1), id(1)] }, key)).rejects.toMatchObject({ code: "INVALID_LINKED_PRODUCTS" });
    expect(bodies).toHaveLength(2);  // Refused before any request.
  });

  it("adds from the picker, moves an item up, removes one, and stops at six", () => {
    picker.items = [1, 2, 3, 4, 5, 6, 7].map(product);
    let latest: readonly LinkedProduct[] = [];
    function Harness() {
      const [value, setValue] = useState<readonly LinkedProduct[]>([]);
      latest = value;
      return <LinkedProductsField value={value} disabled={false} onChange={setValue} />;
    }
    const view = render(<Harness />);
    fireEvent.click(view.getByRole("button", { name: /关联商品 0\/6/ }));
    for (const n of [1, 2]) fireEvent.click(view.getByRole("button", { name: `商品${n}，¥${99 + n}` }));
    expect(latest.map(item => item.id)).toEqual([id(1), id(2)]);
    fireEvent.click(view.getByRole("button", { name: "上移商品2" }));
    expect(latest.map(item => item.id)).toEqual([id(2), id(1)]);
    fireEvent.click(view.getByRole("button", { name: "移除商品1" }));
    expect(latest.map(item => item.id)).toEqual([id(2)]);
    for (const n of [3, 4, 5, 6, 7]) fireEvent.click(view.getByRole("button", { name: `商品${n}，¥${99 + n}` }));
    expect(latest.map(item => item.id)).toEqual([id(2), id(3), id(4), id(5), id(6), id(7)]);
    fireEvent.click(view.getByRole("button", { name: "商品1，¥100" }));  // Seventh: refused.
    expect(latest).toHaveLength(6);
  });

  it("delays the picker loading spinner by 220ms so fast opens do not flash", () => {
    vi.useFakeTimers();
    picker.status = "loading";
    const view = render(<LinkedProductsField value={[]} disabled={false} onChange={vi.fn()} />);
    act(() => { vi.advanceTimersByTime(500); });
    fireEvent.click(view.getByRole("button", { name: /关联商品 0\/6/ }));
    expect(view.queryByRole("progressbar")).toBeNull();
    act(() => { vi.advanceTimersByTime(219); });
    expect(view.queryByRole("progressbar")).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(view.getByRole("progressbar")).toBeDefined();
  });
});
