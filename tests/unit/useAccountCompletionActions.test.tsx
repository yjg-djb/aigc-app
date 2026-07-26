import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PRODUCTS } from "../../src/app/domain/catalog";
import type { CreatedProductPayload } from "../../src/app/domain/creation";
import { useAccountCompletionActions } from "../../src/app/hooks/useAccountCompletionActions";
import type { ApiAddress } from "../../src/app/services/api";

const serviceMocks = vi.hoisted(() => ({
  createAddress: vi.fn(),
  saveCreation: vi.fn(),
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
  showNotice = vi.fn(),
}: {
  onCreationCompleted?: (payload: CreatedProductPayload) => void;
  showNotice?: (message: string) => void;
} = {}) {
  const [addresses, setAddresses] = useState<ApiAddress[]>(existingAddresses);
  const [createdProducts, setCreatedProducts] = useState<CreatedProductPayload[]>([
    existingCreation,
    creationInput,
  ]);
  const actions = useAccountCompletionActions({
    onCreationCompleted,
    setAddresses,
    setCreatedProducts,
    showNotice,
  });
  return { ...actions, addresses, createdProducts };
}

describe("useAccountCompletionActions", () => {
  beforeEach(() => {
    serviceMocks.createAddress.mockReset();
    serviceMocks.saveCreation.mockReset();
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
});
