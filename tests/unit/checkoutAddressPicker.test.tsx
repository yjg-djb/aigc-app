import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CheckoutAddressPicker } from "../../src/app/components/CheckoutAddressPicker";
import type { ApiAddress } from "../../src/app/services/api";

afterEach(cleanup);

const addresses: ApiAddress[] = [
  {
    id:"address-1",
    recipient:"张三",
    phone:"13800138000",
    province:"上海市",
    city:"上海市",
    district:"静安区",
    detail:"南京西路 100 号 2 楼",
    is_default:true,
  },
  {
    id:"address-2",
    recipient:"李四",
    phone:"13900139000",
    province:"浙江省",
    city:"杭州市",
    district:"西湖区",
    detail:"文三路 88 号 5 幢",
    is_default:false,
  },
];

describe("CheckoutAddressPicker", () => {
  it("collects structured regions and validates the mobile number", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockImplementation(input => Promise.resolve({ id:"created-address", ...input }));
    const onSelect = vi.fn();

    render(
      <CheckoutAddressPicker
        addresses={[]}
        selectedId={null}
        onSelect={onSelect}
        onCreate={onCreate}
        onDelete={vi.fn()}
        onUpdate={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name:/新增收货地址/ }));
    await user.type(screen.getByRole("textbox", { name:"收货人" }), "测试用户");
    await user.type(screen.getByRole("textbox", { name:"手机号" }), "12345");
    await user.type(screen.getByRole("textbox", { name:"省或直辖市" }), "广东省");
    await user.type(screen.getByRole("textbox", { name:"市" }), "深圳市");
    await user.type(screen.getByRole("textbox", { name:"区或县" }), "南山区");
    await user.type(screen.getByRole("textbox", { name:"详细地址" }), "科技园科苑路 15 号");
    await user.click(screen.getByRole("button", { name:"保存并使用" }));

    expect(screen.getByRole("alert")).toHaveTextContent("有效的 11 位中国大陆手机号");
    expect(onCreate).not.toHaveBeenCalled();

    await user.clear(screen.getByRole("textbox", { name:"手机号" }));
    await user.type(screen.getByRole("textbox", { name:"手机号" }), "13800138000");
    await user.click(screen.getByRole("button", { name:"保存并使用" }));

    expect(onCreate).toHaveBeenCalledWith({
      recipient:"测试用户",
      phone:"13800138000",
      province:"广东省",
      city:"深圳市",
      district:"南山区",
      detail:"科技园科苑路 15 号",
      is_default:true,
    });
    expect(onSelect).toHaveBeenCalledWith("created-address");
  });

  it("supports setting a default, editing, and confirmed deletion", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn().mockImplementation((id, input) => Promise.resolve({ id, ...input }));
    const onDelete = vi.fn().mockResolvedValue(undefined);

    render(
      <CheckoutAddressPicker
        addresses={addresses}
        selectedId="address-1"
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onDelete={onDelete}
        onUpdate={onUpdate}
      />,
    );

    await user.click(screen.getByRole("button", { name:/张三.*管理/ }));
    const secondCard = screen.getByText(/李四/).closest("article");
    expect(secondCard).not.toBeNull();
    if (!secondCard) throw new Error("未找到第二条地址");

    await user.click(within(secondCard).getByRole("button", { name:"设为默认" }));
    expect(onUpdate).toHaveBeenCalledWith("address-2", expect.objectContaining({ is_default:true }));

    await user.click(within(secondCard).getByRole("button", { name:"编辑" }));
    const detail = screen.getByRole("textbox", { name:"详细地址" });
    await user.clear(detail);
    await user.type(detail, "文二路 66 号 3 幢 201");
    await user.click(screen.getByRole("button", { name:"保存修改并使用" }));
    expect(onUpdate).toHaveBeenLastCalledWith("address-2", expect.objectContaining({ detail:"文二路 66 号 3 幢 201" }));

    await user.click(screen.getByRole("button", { name:/张三.*管理/ }));
    const firstCard = within(screen.getByRole("dialog")).getByText(/张三/).closest("article");
    expect(firstCard).not.toBeNull();
    if (!firstCard) throw new Error("未找到第一条地址");
    await user.click(within(firstCard).getByRole("button", { name:"删除" }));
    await user.click(within(firstCard).getByRole("button", { name:"确认删除" }));
    expect(onDelete).toHaveBeenCalledWith("address-1");
  });
});
