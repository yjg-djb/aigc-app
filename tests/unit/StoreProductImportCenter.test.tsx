import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StoreProductImportCenter } from "../../src/app/components/StoreProductImportCenter";

const preflight = {
  input:{ task_type:"product_import" as const, source_format:"csv" as const, row_count:2 },
  total_items:2,
  eligible_items:1,
  failed_items:1,
  rows:[
    { source_row:2, label:"合格短袖", status:"eligible" as const, message:null },
    { source_row:3, label:"重复短袖", status:"failed" as const, message:"文件内 SKU 重复" },
  ],
};

afterEach(cleanup);

describe("StoreProductImportCenter", () => {
  it("exposes preflight state and action gates to assistive technology", () => {
    const onImport = vi.fn();

    render(
      <StoreProductImportCenter
        busy={false}
        bulkText={"sku,name\nTEE-001,合格短袖"}
        preflight={preflight}
        storeName="测试店铺"
        task={null}
        onFileReadError={vi.fn()}
        onImport={onImport}
        onOpenTaskCenter={vi.fn()}
        onPreflight={vi.fn()}
        onTextChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("textbox", { name:"商品导入内容" })).toHaveAccessibleDescription(
      expect.stringContaining("预检完成，可导入 1 行，失败 1 行"),
    );
    expect(screen.getByRole("status")).toHaveTextContent("预检：可导入 1 行，失败 1 行");
    expect(screen.getByRole("button", { name:"确认导入合格行" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name:"确认导入合格行" }));
    expect(onImport).toHaveBeenCalledOnce();
  });

  it("rejects unsupported and oversized local files before reading them", () => {
    const onFileReadError = vi.fn();

    render(
      <StoreProductImportCenter
        busy={false}
        bulkText=""
        preflight={null}
        storeName="测试店铺"
        task={null}
        onFileReadError={onFileReadError}
        onImport={vi.fn()}
        onOpenTaskCenter={vi.fn()}
        onPreflight={vi.fn()}
        onTextChange={vi.fn()}
      />,
    );

    const fileInput = screen.getByLabelText("选择文件");
    fireEvent.change(fileInput, {
      target:{ files:[new File(["sku,name"], "products.txt", { type:"text/plain" })] },
    });
    expect(onFileReadError).toHaveBeenLastCalledWith("仅支持 CSV 或 JSON 商品导入文件");

    fireEvent.change(fileInput, {
      target:{
        files:[new File([new Uint8Array((2 * 1024 * 1024) + 1)], "products.csv", { type:"text/csv" })],
      },
    });
    expect(onFileReadError).toHaveBeenLastCalledWith("导入文件不能超过 2 MB，请拆分后分批导入");
  });
});
