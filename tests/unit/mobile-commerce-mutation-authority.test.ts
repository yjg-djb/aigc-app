import { describe, expect, it } from "vitest";

import { MobileApiError } from "../../apps/mobile/src/platform/network/apiError.ts";
import {
  assertAddressDeletionAuthority,
  assertAddressMutationAuthority,
  assertCartDeletionAuthority,
  assertCartMutationAuthority,
} from "../../apps/mobile/src/shared/commerce/commerceMutationAuthority.ts";
import { classifyCommerceMutationFailure } from "../../apps/mobile/src/shared/commerce/commerceMutationState.ts";
import type { CommerceAddress, CommerceCartItem, CommerceCartSnapshot } from "../../apps/mobile/src/shared/commerce/commerceTypes.ts";

const createdAt = "2026-09-04T01:00:00.000Z";
const updatedAt = "2026-09-04T01:01:00.000Z";
const addressInput = {
  recipient: "张三",
  phone: "13800000000",
  province: "上海市",
  city: "上海市",
  district: "徐汇区",
  detail: "漕溪北路 1 号",
  isDefault: false,
} as const;
const address: CommerceAddress = {
  id: "70000000-0000-4000-8000-000000000001",
  ...addressInput,
  createdAt,
  updatedAt,
};

const cartItem: CommerceCartItem = {
  id: "70000000-0000-4000-8000-000000000002",
  productId: "70000000-0000-4000-8000-000000000003",
  variantId: "70000000-0000-4000-8000-000000000004",
  quantity: 2,
  customization: { engraving: { font: "serif", text: "IDO" }, finish: "matte" },
  product: null,
  createdAt,
  updatedAt,
};
const cartSnapshot: CommerceCartSnapshot = { items: [cartItem], version: "70000000-0000-4000-8000-000000000005" };

function expectAuthorityMismatch(action: () => void): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(MobileApiError);
    expect(error).toMatchObject({ code: "COMMERCE_AUTHORITY_MISMATCH" });
    return;
  }
  throw new Error("expected COMMERCE_AUTHORITY_MISMATCH");
}

describe("mobile commerce mutation authority", () => {
  it("binds address receipts and re-reads to every submitted field", () => {
    expect(() => assertAddressMutationAuthority(addressInput, address, [address], "create")).not.toThrow();
    const firstAddress = { ...address, isDefault: true };
    expect(() => assertAddressMutationAuthority(addressInput, firstAddress, [firstAddress], "create")).not.toThrow();
    expectAuthorityMismatch(() => assertAddressMutationAuthority(addressInput, { ...address, recipient: "李四" }, [address], "create"));
    expectAuthorityMismatch(() => assertAddressMutationAuthority(addressInput, address, [{ ...address, phone: "13900000000" }], "create"));
  });

  it("requires deleted addresses to be absent from the authority snapshot", () => {
    expect(() => assertAddressDeletionAuthority(address.id, [])).not.toThrow();
    expectAuthorityMismatch(() => assertAddressDeletionAuthority(address.id, [address]));
  });

  it("canonically binds cart customization in receipts and re-reads", () => {
    const expectation = {
      productId: cartItem.productId,
      variantId: cartItem.variantId,
      quantity: cartItem.quantity,
      customization: { finish: "matte", engraving: { text: "IDO", font: "serif" } },
    };
    expect(() => assertCartMutationAuthority(expectation, cartItem, cartSnapshot)).not.toThrow();
    expectAuthorityMismatch(() => assertCartMutationAuthority({ ...expectation, customization: { finish: "gloss" } }, cartItem, cartSnapshot));
    expectAuthorityMismatch(() => assertCartMutationAuthority(expectation, cartItem, {
      ...cartSnapshot,
      items: [{ ...cartItem, customization: { finish: "gloss" } }],
    }));
  });

  it("requires deleted cart items to be absent and refreshes authority mismatches", () => {
    expect(() => assertCartDeletionAuthority(cartItem.id, { ...cartSnapshot, items: [] })).not.toThrow();
    expectAuthorityMismatch(() => assertCartDeletionAuthority(cartItem.id, cartSnapshot));
    const failure = classifyCommerceMutationFailure(new MobileApiError({
      kind: "protocol",
      code: "COMMERCE_AUTHORITY_MISMATCH",
      message: "authority changed",
    }));
    expect(failure).toMatchObject({ kind: "conflict", retryPolicy: "refresh" });
  });
});
