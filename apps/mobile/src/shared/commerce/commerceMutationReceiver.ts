import type { CommerceAddress, CommerceCartSnapshot } from "./commerceTypes.ts";

export type CommerceMutationAuthorities = {
  readonly addresses: readonly CommerceAddress[];
  readonly cart: CommerceCartSnapshot;
};
export type CommerceMutationResource = keyof CommerceMutationAuthorities;
/** One committed read scope, never a callback that looks up a replacement scope. */
export type CommerceAuthorityReceiver<Resource extends CommerceMutationResource> = {
  readonly resource: Resource;
  readonly sessionBinding: string | null;
  readonly scope: object | null;
  isCurrent(): boolean;
  accept(value: CommerceMutationAuthorities[Resource]): boolean;
};
