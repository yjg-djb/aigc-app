import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MerchantCatalogTaskCenter } from "../../src/app/components/MerchantCatalogTaskCenter";

const serviceMocks = vi.hoisted(() => ({
  createMerchantCatalogTask:vi.fn(),
  listMerchantCatalogTasks:vi.fn(),
  preflightMerchantCatalogTask:vi.fn(),
  rollbackMerchantCatalogTask:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...(await importOriginal<typeof import("../../src/app/services/api")>()),
  ...serviceMocks,
}));

const products = [
  { id:"product-1", sku:"P-001", name:"城市夹克", category:"服装", resource_type:"product" as const, base_price:699, status:"active" as const },
  { id:"product-2", sku:"P-002", name:"滑雪服", category:"滑雪装备", resource_type:"product" as const, base_price:1299, status:"draft" as const },
];

const completedTask = {
  id:"task-1",
  store_id:"store-1",
  task_type:"price_adjust" as const,
  status:"completed" as const,
  input:{ task_type:"price_adjust" as const, product_ids:["product-1", "product-2"], operation:"increase" as const, value:20 },
  total_items:2,
  processed_items:2,
  succeeded_items:2,
  failed_items:0,
  rollback_supported:true,
  rollback_deadline:"2099-01-01T00:00:00.000Z",
  created_at:"2026-07-28T10:00:00.000Z",
  updated_at:"2026-07-28T10:00:00.000Z",
  items:[
    { id:"item-1", task_id:"task-1", target_type:"product" as const, product_id:"product-1", label:"城市夹克", status:"succeeded" as const, before_value:{ base_price:699 }, after_value:{ base_price:719 }, created_at:"2026-07-28T10:00:00.000Z", updated_at:"2026-07-28T10:00:00.000Z" },
  ],
};

describe("merchant catalog task center", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.listMerchantCatalogTasks.mockResolvedValue([]);
    serviceMocks.preflightMerchantCatalogTask.mockResolvedValue({ input:{}, total_items:2, eligible_items:2, failed_items:0, issues:[] });
    serviceMocks.createMerchantCatalogTask.mockResolvedValue(completedTask);
    serviceMocks.rollbackMerchantCatalogTask.mockResolvedValue({ ...completedTask, status:"rolled_back", rollback_supported:false });
  });

  it("preflights selected products before creating a batch price task", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn().mockResolvedValue(undefined);
    render(<MerchantCatalogTaskCenter products={products} onChanged={onChanged} />);

    await screen.findByText("还没有批量任务记录");
    await user.click(screen.getByRole("button", { name:"全选" }));
    await user.type(screen.getByLabelText("价格调整值"), "20");
    await user.click(screen.getByRole("button", { name:"预检任务" }));
    expect(await screen.findByText("预检：可执行 2 项，失败 0 项")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"确认执行" }));
    expect(screen.getByRole("alertdialog", { name:"确认执行批量改价" })).toHaveTextContent(
      "将处理 2 个通过预检的商品",
    );
    await user.click(screen.getByRole("button", { name:"确认并加入队列" }));

    await waitFor(() => expect(serviceMocks.createMerchantCatalogTask).toHaveBeenCalledWith(
      {
        task_type:"price_adjust",
        product_ids:["product-1", "product-2"],
        operation:"set",
        value:20,
      },
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    ));
    expect(await screen.findByRole("status")).toHaveTextContent("任务已进入后台队列");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("shows item evidence and rolls back an eligible completed task", async () => {
    serviceMocks.listMerchantCatalogTasks.mockResolvedValue([completedTask]);
    const user = userEvent.setup();
    render(<MerchantCatalogTaskCenter products={products} onChanged={vi.fn().mockResolvedValue(undefined)} />);

    expect(await screen.findByText(/成功 2 \/ 失败 0/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"结果明细" }));
    expect(screen.getAllByText("城市夹克", { selector:"p" }).length).toBeGreaterThan(1);
    const rollbackButton = screen.getByRole("button", { name:"回滚任务" });
    await user.click(rollbackButton);
    expect(screen.getByRole("alertdialog", { name:"回滚批量改价" })).toHaveTextContent(
      "不会覆盖后续经营数据",
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(rollbackButton).toHaveFocus();

    await user.click(rollbackButton);
    await user.click(screen.getByRole("button", { name:"确认回滚" }));
    await waitFor(() => expect(serviceMocks.rollbackMerchantCatalogTask).toHaveBeenCalledWith("task-1"));
    expect(await screen.findByRole("status")).toHaveTextContent("批量任务已完整回滚");
  });
});
