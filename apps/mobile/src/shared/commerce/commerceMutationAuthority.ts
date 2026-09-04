import { MobileApiError } from "../../platform/network/apiError.ts";
import { commerceMutationFingerprint } from "./commerceMutationState.ts";
import type {
  CommerceAddress,
  CommerceAddressInput,
  CommerceCartItem,
  CommerceCartSnapshot,
} from "./commerceTypes.ts";

type AddressMutationMode = "create" | "update";

export type CartMutationExpectation = {
  readonly productId: string;
  readonly variantId: string | null;
  readonly quantity: number;
  readonly customization: Readonly<Record<string, unknown>>;
};

function authorityMismatch(message: string, details: Readonly<Record<string, string | null>>): never {
  throw new MobileApiError({
    kind: "protocol",
    code: "COMMERCE_AUTHORITY_MISMATCH",
    message,
    details,
  });
}

function addressFieldsMatch(left: CommerceAddressInput, right: CommerceAddressInput): boolean {
  return left.recipient === right.recipient
    && left.phone === right.phone
    && left.province === right.province
    && left.city === right.city
    && left.district === right.district
    && left.detail === right.detail
    && left.isDefault === right.isDefault;
}

export function assertAddressMutationAuthority(
  input: CommerceAddressInput,
  receipt: CommerceAddress | null,
  authoritative: readonly CommerceAddress[],
  mode: AddressMutationMode,
): void {
  if (!receipt) {
    authorityMismatch("地址写入没有返回可核对的服务端回执，当前结果尚未确认。", { resourceId: null, mode });
  }
  const expectedReceipt = mode === "create" && !input.isDefault && receipt.isDefault
    ? { ...input, isDefault: true }
    : input;
  if (!addressFieldsMatch(receipt, expectedReceipt)) {
    authorityMismatch("地址写入回执与提交内容不一致，当前结果尚未确认。", { resourceId: receipt.id, mode });
  }
  const current = authoritative.find((item) => item.id === receipt.id);
  if (!current
    || !addressFieldsMatch(current, receipt)
    || current.createdAt !== receipt.createdAt
    || current.updatedAt !== receipt.updatedAt) {
    authorityMismatch("地址写入回执与服务端重读结果不一致，当前结果尚未确认。", { resourceId: receipt.id, mode });
  }
}

export function assertAddressDeletionAuthority(addressId: string, authoritative: readonly CommerceAddress[]): void {
  if (authoritative.some((item) => item.id === addressId)) {
    authorityMismatch("地址删除回执与服务端重读结果不一致，当前结果尚未确认。", { resourceId: addressId, mode: "delete" });
  }
}

function cartFieldsMatch(item: CommerceCartItem, expectation: CartMutationExpectation): boolean {
  return item.productId === expectation.productId
    && item.variantId === expectation.variantId
    && item.quantity === expectation.quantity
    && commerceMutationFingerprint(item.customization) === commerceMutationFingerprint(expectation.customization);
}

export function assertCartMutationAuthority(
  expectation: CartMutationExpectation,
  receipt: CommerceCartItem | null,
  authoritative: CommerceCartSnapshot,
): void {
  if (!receipt) {
    authorityMismatch("购物车写入没有返回可核对的服务端回执，当前结果尚未确认。", { resourceId: null, mode: "write" });
  }
  if (!cartFieldsMatch(receipt, expectation)) {
    authorityMismatch("购物车写入回执与提交内容不一致，当前结果尚未确认。", { resourceId: receipt.id, mode: "write" });
  }
  const current = authoritative.items.find((item) => item.id === receipt.id);
  if (!current
    || !cartFieldsMatch(current, receipt)
    || current.createdAt !== receipt.createdAt
    || current.updatedAt !== receipt.updatedAt) {
    authorityMismatch("购物车写入回执与服务端重读结果不一致，当前结果尚未确认。", { resourceId: receipt.id, mode: "write" });
  }
}

export function assertCartDeletionAuthority(cartItemId: string, authoritative: CommerceCartSnapshot): void {
  if (authoritative.items.some((item) => item.id === cartItemId)) {
    authorityMismatch("购物车删除回执与服务端重读结果不一致，当前结果尚未确认。", { resourceId: cartItemId, mode: "delete" });
  }
}
