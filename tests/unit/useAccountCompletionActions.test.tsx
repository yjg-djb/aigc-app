import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PRODUCTS } from "../../src/app/domain/catalog";
import type { CreatedProductPayload } from "../../src/app/domain/creation";
import { useAccountCompletionActions } from "../../src/app/hooks/useAccountCompletionActions";
import type { ApiAddress } from "../../src/app/services/api";
import { ApiRequestError } from "../../src/app/services/api/errors";

const serviceMocks = vi.hoisted(() => ({
  createAddress: vi.fn(),
  deleteAddress: vi.fn(),
  listCreations: vi.fn(),
  saveCreation: vi.fn(),
  updateAddress: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => serviceMocks);

const existingCreation: CreatedProductPayload = {
  item: { ...PRODUCTS[0], id: 7001 },
  attrs: { prompt: "已有版本" },
};
const creationInput: CreatedProductPayload = {
  item: { ...PRODUCTS[1], id: 7002 },
  attrs: { prompt: "新设计" },
};
const existingAddresses: ApiAddress[] = [
  {
    id: "address-default",
    recipient: "旧默认",
    phone: "13800000000",
    detail: "旧默认地址",
    is_default: true,
  },
  {
    id: "address-replaced",
    recipient: "旧记录",
    phone: "13900000000",
    detail: "待替换地址",
    is_default: false,
  },
];

function useCompletionHarness({
  onCreationCompleted = vi.fn(),
  presentationDemo = false,
  showNotice = vi.fn(),
}: {
  onCreationCompleted?: (payload: CreatedProductPayload) => void;
  presentationDemo?: boolean;
  showNotice?: (message: string) => void;
} = {}) {
  const [addresses, setAddresses] = useState<ApiAddress[]>(existingAddresses);
  const [createdProducts, setCreatedProducts] = useState<CreatedProductPayload[]>([
    existingCreation,
    creationInput,
  ]);
  const actions = useAccountCompletionActions({
    onCreationCompleted,
    presentationDemo,
    setAddresses,
    setCreatedProducts,
    showNotice,
  });
  return { ...actions, addresses, createdProducts };
}

describe("useAccountCompletionActions", () => {
  beforeEach(() => {
    serviceMocks.createAddress.mockReset();
    serviceMocks.deleteAddress.mockReset();
    serviceMocks.listCreations.mockReset();
    serviceMocks.saveCreation.mockReset();
    serviceMocks.updateAddress.mockReset();
  });

  it("validates the saved creation, replaces the same item, and opens the server result", async () => {
    const savedCreation = {
      ...creationInput,
      generationId: "generation-server",
      attrs: { ...creationInput.attrs, prompt: "服务端确认版本" },
    };
    serviceMocks.saveCreation.mockResolvedValue(savedCreation);
    const onCreationCompleted = vi.fn();
    const showNotice = vi.fn();
    const { result } = renderHook(() => useCompletionHarness({
      onCreationCompleted,
      showNotice,
    }));

    await act(async () => result.current.completeCreation(creationInput));

    expect(serviceMocks.saveCreation).toHaveBeenCalledWith(creationInput);
    expect(result.current.createdProducts).toEqual([savedCreation, existingCreation]);
    expect(showNotice).toHaveBeenCalledWith("作品已保存到我的创作");
    expect(onCreationCompleted).toHaveBeenCalledWith(savedCreation);
  });

  it("rejects an invalid server creation without changing state or navigation", async () => {
    serviceMocks.saveCreation.mockResolvedValue({ item: { id: 7002 } });
    const onCreationCompleted = vi.fn();
    const showNotice = vi.fn();
    const { result } = renderHook(() => useCompletionHarness({
      onCreationCompleted,
      showNotice,
    }));

    await act(async () => {
      await expect(result.current.completeCreation(creationInput)).rejects.toThrow(
        "服务器返回的作品数据不完整，请重试",
      );
    });

    expect(result.current.createdProducts).toEqual([existingCreation, creationInput]);
    expect(showNotice).not.toHaveBeenCalled();
    expect(onCreationCompleted).not.toHaveBeenCalled();
  });

  it("deduplicates a saved address and clears the previous default", async () => {
    const createdAddress: ApiAddress = {
      id: "address-replaced",
      recipient: "新默认",
      phone: "13700000000",
      detail: "服务端地址",
      is_default: true,
    };
    serviceMocks.createAddress.mockResolvedValue(createdAddress);
    const showNotice = vi.fn();
    const { result } = renderHook(() => useCompletionHarness({ showNotice }));

    let returned: ApiAddress | undefined;
    await act(async () => {
      returned = await result.current.createCheckoutAddress({
        recipient: createdAddress.recipient,
        phone: createdAddress.phone,
        detail: createdAddress.detail,
        is_default: true,
      });
    });

    expect(returned).toBe(createdAddress);
    expect(result.current.addresses).toEqual([
      createdAddress,
      { ...existingAddresses[0], is_default: false },
    ]);
    expect(showNotice).toHaveBeenCalledWith("收货地址已保存到账号");
  });

  it("manages demo addresses locally without calling address APIs", async () => {
    const showNotice = vi.fn();
    const { result } = renderHook(() => useCompletionHarness({
      presentationDemo:true,
      showNotice,
    }));

    let created: ApiAddress | undefined;
    await act(async () => {
      created = await result.current.createCheckoutAddress({
        recipient:"演示用户",
        phone:"13800138000",
        province:"广东省",
        city:"深圳市",
        district:"南山区",
        detail:"科技园演示路 88 号",
        is_default:true,
      });
    });
    expect(created?.id).toMatch(/^demo-address-/);
    expect(result.current.addresses[0]).toEqual(created);
    expect(result.current.addresses[1].is_default).toBe(false);

    await act(async () => {
      await result.current.updateCheckoutAddress(created!.id, {
        ...created!,
        recipient:"演示用户（已编辑）",
        is_default:false,
      });
    });
    expect(result.current.addresses[0].recipient).toBe("演示用户（已编辑）");

    await act(async () => {
      await result.current.deleteCheckoutAddress(created!.id);
    });
    expect(result.current.addresses).toEqual([
      { ...existingAddresses[0], is_default:false },
      existingAddresses[1],
    ]);
    expect(serviceMocks.createAddress).not.toHaveBeenCalled();
    expect(serviceMocks.updateAddress).not.toHaveBeenCalled();
    expect(serviceMocks.deleteAddress).not.toHaveBeenCalled();
    expect(showNotice).toHaveBeenCalledWith("演示地址已从本机删除");
  });

  it("keeps current data when creation or address APIs fail", async () => {
    serviceMocks.saveCreation.mockRejectedValue(new Error("作品服务不可用"));
    serviceMocks.createAddress.mockRejectedValue(new Error("地址服务不可用"));
    const onCreationCompleted = vi.fn();
    const showNotice = vi.fn();
    const { result } = renderHook(() => useCompletionHarness({
      onCreationCompleted,
      showNotice,
    }));

    await act(async () => {
      await expect(result.current.completeCreation(creationInput)).rejects.toThrow("作品服务不可用");
      await expect(result.current.createCheckoutAddress({
        recipient: "新地址",
        phone: "13600000000",
        detail: "未保存地址",
      })).rejects.toThrow("地址服务不可用");
    });

    expect(result.current.createdProducts).toEqual([existingCreation, creationInput]);
    expect(result.current.addresses).toEqual(existingAddresses);
    expect(showNotice).not.toHaveBeenCalled();
    expect(onCreationCompleted).not.toHaveBeenCalled();
  });

  it("recovers a saved creation after the POST response is lost without saving twice", async () => {
    const savedCreation = {
      ...creationInput,
      designSessionId: "design-session-recovery",
      generationId: "generation-recovery",
    };
    serviceMocks.saveCreation.mockRejectedValueOnce(new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { code: "NETWORK_ERROR", retryable: true },
    ));
    serviceMocks.listCreations.mockResolvedValueOnce([savedCreation]);
    const onCreationCompleted = vi.fn();
    const showNotice = vi.fn();
    const { result } = renderHook(() => useCompletionHarness({
      onCreationCompleted,
      showNotice,
    }));

    await act(async () => result.current.completeCreation(savedCreation));

    expect(serviceMocks.saveCreation).toHaveBeenCalledOnce();
    expect(serviceMocks.listCreations).toHaveBeenCalledOnce();
    expect(result.current.createdProducts[0]).toEqual(savedCreation);
    expect(showNotice).toHaveBeenCalledWith("作品已保存，状态已从我的创作恢复");
    expect(onCreationCompleted).toHaveBeenCalledWith(savedCreation);
  });

  it("does not query the library when a save request was definitively rate limited", async () => {
    serviceMocks.saveCreation.mockRejectedValueOnce(new ApiRequestError(
      "作品保存请求过于频繁",
      429,
      { retryable: true, retryAfterSeconds: 6 },
    ));
    const { result } = renderHook(() => useCompletionHarness());

    await act(async () => {
      await expect(result.current.completeCreation(creationInput))
        .rejects.toThrow("作品保存请求过于频繁");
    });

    expect(serviceMocks.listCreations).not.toHaveBeenCalled();
    expect(result.current.createdProducts).toEqual([existingCreation, creationInput]);
  });

  it("reports an uncertain save without exposing the library lookup failure", async () => {
    serviceMocks.saveCreation.mockRejectedValueOnce(new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { code: "NETWORK_ERROR", retryable: true },
    ));
    serviceMocks.listCreations.mockRejectedValueOnce(new Error("database password leaked"));
    const { result } = renderHook(() => useCompletionHarness());

    await act(async () => {
      await expect(result.current.completeCreation(creationInput))
        .rejects.toThrow("作品保存结果暂时无法确认，请勿重复提交");
    });

    expect(result.current.createdProducts).toEqual([existingCreation, creationInput]);
  });

  it("keeps the save success when opening the display page fails locally", async () => {
    serviceMocks.saveCreation.mockResolvedValueOnce(creationInput);
    const onCreationCompleted = vi.fn(() => {
      throw new Error("navigation failed");
    });
    const showNotice = vi.fn();
    const { result } = renderHook(() => useCompletionHarness({
      onCreationCompleted,
      showNotice,
    }));

    await act(async () => result.current.completeCreation(creationInput));

    expect(result.current.createdProducts[0]).toEqual(creationInput);
    expect(showNotice).toHaveBeenLastCalledWith(
      "作品已经保存，但展示页暂时无法打开，请从“展示”进入",
    );
  });
});
