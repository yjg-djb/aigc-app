import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MerchantInventoryCenter } from "../../src/app/components/MerchantInventoryCenter";

const serviceMocks = vi.hoisted(() => ({
  getMerchantInventoryAlerts:vi.fn(),
  listMerchantInventoryMovements:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...(await importOriginal<typeof import("../../src/app/services/api")>()),
  ...serviceMocks,
}));

describe("merchant inventory center", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.getMerchantInventoryAlerts.mockResolvedValue({
      summary:{ total:2, out_of_stock:1, critical:1, low:0 },
      items:[
        { product_id:"product-1", product_name:"城市夹克", product_status:"active", variant_id:"variant-1", variant_name:"M / 雾岩灰", variant_sku:"JACKET-M", stock:0, low_stock_threshold:5, severity:"out_of_stock" },
        { product_id:"product-1", product_name:"城市夹克", product_status:"active", variant_id:"variant-2", variant_name:"L / 雾岩灰", variant_sku:"JACKET-L", stock:2, low_stock_threshold:5, severity:"critical" },
      ],
    });
    serviceMocks.listMerchantInventoryMovements.mockResolvedValue([
      { id:"movement-1", store_id:"store-1", product_id:"product-1", variant_id:"variant-2", event_type:"decrease", previous_stock:3, new_stock:2, delta:-1, source:"order_checkout", reason:"订单创建扣减库存", reference_type:"order", reference_id:"order-1", metadata:{}, created_at:"2026-07-28T10:00:00.000Z", product_name:"城市夹克", variant_name:"L / 雾岩灰", variant_sku:"JACKET-L" },
    ]);
  });

  it("shows threshold alerts and opens the affected product specification", async () => {
    const user = userEvent.setup();
    const onOpenProduct = vi.fn();
    render(<MerchantInventoryCenter onOpenProduct={onOpenProduct} />);

    expect(await screen.findByText("当前库存预警")).toBeInTheDocument();
    expect(screen.getByText("2 个 SKU")).toBeInTheDocument();
    expect(screen.getByText("L / 雾岩灰 · JACKET-L")).toBeInTheDocument();
    expect(screen.getByText("订单扣减 · 订单创建扣减库存")).toBeInTheDocument();
    expect(screen.getByText("3 → 2 · JACKET-L")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name:"调整规格" })[0]);
    expect(onOpenProduct).toHaveBeenCalledWith("product-1");
    await waitFor(() => expect(serviceMocks.getMerchantInventoryAlerts).toHaveBeenCalledOnce());
  });
});
