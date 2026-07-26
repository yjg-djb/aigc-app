import { type Dispatch, type SetStateAction, useCallback } from "react";

import {
  requireValidCreationPayload,
  type CreatedProductPayload,
} from "../domain/creation";
import {
  createAddress,
  saveCreation,
  type ApiAddress,
} from "../services/api";

type UseAccountCompletionActionsOptions = {
  onCreationCompleted: (payload: CreatedProductPayload) => void;
  setAddresses: Dispatch<SetStateAction<ApiAddress[]>>;
  setCreatedProducts: Dispatch<SetStateAction<CreatedProductPayload[]>>;
  showNotice: (message: string) => void;
};

export function useAccountCompletionActions({
  onCreationCompleted,
  setAddresses,
  setCreatedProducts,
  showNotice,
}: UseAccountCompletionActionsOptions) {
  const completeCreation = useCallback(async (payload: CreatedProductPayload) => {
    const savedPayload = await saveCreation(payload);
    const completedPayload = requireValidCreationPayload(savedPayload);
    setCreatedProducts(items => [
      completedPayload,
      ...items.filter(item => item.item.id !== completedPayload.item.id),
    ]);
    showNotice("作品已保存到我的创作");
    onCreationCompleted(completedPayload);
  }, [onCreationCompleted, setCreatedProducts, showNotice]);

  const createCheckoutAddress = useCallback(async (input: Omit<ApiAddress, "id">) => {
    const created = await createAddress(input);
    setAddresses(current => [
      created,
      ...current
        .filter(address => address.id !== created.id)
        .map(address => created.is_default ? { ...address, is_default: false } : address),
    ]);
    showNotice("收货地址已保存到账号");
    return created;
  }, [setAddresses, showNotice]);

  return {
    completeCreation,
    createCheckoutAddress,
  };
}
