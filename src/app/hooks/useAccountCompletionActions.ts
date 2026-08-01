import { type Dispatch, type SetStateAction, useCallback } from "react";

import {
  type CreatedProductPayload,
} from "../domain/creation";
import { saveCreationWithRecovery } from "../orchestration/creationSaveRecovery";
import {
  createAddress,
  deleteAddress,
  type ApiAddress,
  updateAddress,
} from "../services/api";

type UseAccountCompletionActionsOptions = {
  onCreationCompleted: (payload: CreatedProductPayload) => void;
  presentationDemo: boolean;
  setAddresses: Dispatch<SetStateAction<ApiAddress[]>>;
  setCreatedProducts: Dispatch<SetStateAction<CreatedProductPayload[]>>;
  showNotice: (message: string) => void;
};

export function useAccountCompletionActions({
  onCreationCompleted,
  presentationDemo,
  setAddresses,
  setCreatedProducts,
  showNotice,
}: UseAccountCompletionActionsOptions) {
  const completeCreation = useCallback(async (payload: CreatedProductPayload) => {
    const saved = await saveCreationWithRecovery(payload);
    const completedPayload = saved.payload;
    setCreatedProducts(items => [
      completedPayload,
      ...items.filter(item => item.item.id !== completedPayload.item.id),
    ]);
    showNotice(saved.recovered
      ? "作品已保存，状态已从我的创作恢复"
      : "作品已保存到我的创作");
    try {
      onCreationCompleted(completedPayload);
    } catch {
      showNotice("作品已经保存，但展示页暂时无法打开，请从“展示”进入");
    }
  }, [onCreationCompleted, setCreatedProducts, showNotice]);

  const createCheckoutAddress = useCallback(async (input: Omit<ApiAddress, "id">) => {
    const created = presentationDemo
      ? { ...input, id:`demo-address-${Date.now()}` }
      : await createAddress(input);
    setAddresses(current => [
      created,
      ...current
        .filter(address => address.id !== created.id)
        .map(address => created.is_default ? { ...address, is_default: false } : address),
    ]);
    showNotice(presentationDemo ? "演示地址已保存到本机" : "收货地址已保存到账号");
    return created;
  }, [presentationDemo, setAddresses, showNotice]);

  const updateCheckoutAddress = useCallback(async (
    addressId: string,
    input: Omit<ApiAddress, "id">,
  ) => {
    const updated = presentationDemo
      ? { ...input, id:addressId }
      : await updateAddress(addressId, input);
    setAddresses(current => current.map(address => {
      if (address.id === updated.id) return updated;
      return updated.is_default ? { ...address, is_default:false } : address;
    }));
    showNotice(updated.is_default ? "默认收货地址已更新" : "收货地址已更新");
    return updated;
  }, [presentationDemo, setAddresses, showNotice]);

  const deleteCheckoutAddress = useCallback(async (addressId: string) => {
    if (!presentationDemo) await deleteAddress(addressId);
    setAddresses(current => current.filter(address => address.id !== addressId));
    showNotice(presentationDemo ? "演示地址已从本机删除" : "收货地址已删除");
  }, [presentationDemo, setAddresses, showNotice]);

  return {
    completeCreation,
    createCheckoutAddress,
    deleteCheckoutAddress,
    updateCheckoutAddress,
  };
}
