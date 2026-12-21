import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import type { DirectPurchaseSelection } from "../../shared/commerce/directPurchase.ts";
import { checkoutCopy as copy } from "../../shared/messages/checkout.ts";
import { colors } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { CheckoutCashier } from "./CheckoutCashier.tsx";
import { CheckoutSessionContent } from "./ConnectedCheckoutScreen.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceAddresses } from "./useCommerceReads.ts";

/** Direct purchase does not load or write the saved cart. */
export function DirectCheckoutScreen({ purchase, onBack, onOpenAddresses, onOpenOrder }: {
  readonly purchase: DirectPurchaseSelection; readonly onBack: () => void;
  readonly onOpenAddresses: () => void; readonly onOpenOrder: (id: string) => void;
}) {
  const session = useMobileSession();
  const addresses = useCommerceAddresses();
  const requestLogin = useLoginRedirect();
  const authenticate = requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn);
  const state = addresses.state;
  const [changedReason, setChangedReason] = useState<string | null>(null);
  const [committedOrder, setCommittedOrder] = useState<{ readonly binding: string | null; readonly order: CommerceOrder } | null>(null);
  const rememberCommittedOrder = useCallback((order: CommerceOrder) => {
    setCommittedOrder({ binding: session.sessionBinding, order });
  }, [session.sessionBinding]);
  const refreshSelection = useCallback((reasonCode?: string) => setChangedReason(reasonCode ?? "CHANGED"), []);
  if (committedOrder && committedOrder.binding === session.sessionBinding) {
    return <CheckoutCashier order={committedOrder.order} onBack={() => onOpenOrder(committedOrder.order.id)} onOpenOrder={onOpenOrder} />;
  }
  if (changedReason !== null) {
    const isVariantUnavailable = changedReason === "CHECKOUT_VARIANT_UNAVAILABLE";
    const isProductUnavailable = changedReason === "CHECKOUT_PRODUCT_UNAVAILABLE";
    const title = isVariantUnavailable ? copy.variantUnavailableTitle : isProductUnavailable ? copy.productUnavailable : copy.selectionChanged;
    const body = isVariantUnavailable ? copy.variantUnavailableBody : isProductUnavailable ? "该商品已下架或暂不可售，请返回浏览其他商品。" : "";
    return <View style={styles.screen}><DetailHeader backLabel={copy.backProduct} title={copy.title} onBack={onBack} /><CommerceReadStateView title={title} body={body} actionLabel={copy.reselect} onAction={onBack} /></View>;
  }
  if (state.status === "content" || state.status === "empty") return <CheckoutSessionContent
    key={`${session.sessionBinding}:${purchase.productId}:${purchase.variantId}:${state.status === "content" ? JSON.stringify(state.data.map(item => [item.id, item.updatedAt])) : "empty"}`}
    addresses={state.status === "content" ? state.data : []} authenticate={authenticate} cart={null} purchase={purchase} onBack={onBack}
    onOpenOrder={onOpenOrder} onOrderCreated={rememberCommittedOrder} onOpenAddresses={onOpenAddresses} onRefreshAuthority={refreshSelection} sessionBinding={session.sessionBinding} />;
  const failure = state.status === "authentication-required" || state.status === "error" || state.status === "offline" ? state : undefined;
  return <View style={styles.screen}>
    <DetailHeader backLabel={copy.backProduct} title={copy.title} onBack={onBack} />
    <CommerceReadStateView busy={state.status === "loading"} title={state.status === "loading" ? copy.loading : copy.unavailable}
      body={failure?.message ?? ""} failure={failure} actionLabel={state.status === "loading" ? undefined : state.status === "authentication-required" ? copy.signIn : copy.refresh}
      onAction={state.status === "loading" ? undefined : state.status === "authentication-required" ? () => void authenticate() : addresses.retry} />
  </View>;
}
const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.canvas } });
