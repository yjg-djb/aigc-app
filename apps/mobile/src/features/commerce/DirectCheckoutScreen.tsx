import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import type { DirectPurchaseSelection } from "../../shared/commerce/directPurchase.ts";
import { checkoutCopy as copy } from "../../shared/messages/checkout.ts";
import { colors } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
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
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;
  const state = addresses.state;
  const [changed, setChanged] = useState(false);
  const refreshSelection = useCallback(() => setChanged(true), []);
  if (changed) return <View style={styles.screen}><DetailHeader backLabel={copy.backProduct} title={copy.title} onBack={onBack} /><CommerceReadStateView title={copy.selectionChanged} body="" actionLabel={copy.reselect} onAction={onBack} /></View>;
  if (state.status === "content") return <CheckoutSessionContent
    key={`${session.sessionBinding}:${purchase.productId}:${purchase.variantId}:${JSON.stringify(state.data.map(item => [item.id, item.updatedAt]))}`}
    addresses={state.data} authenticate={authenticate} cart={null} purchase={purchase} onBack={onBack}
    onOpenOrder={onOpenOrder} onOpenAddresses={onOpenAddresses} onRefreshAuthority={refreshSelection} sessionBinding={session.sessionBinding} />;
  const failure = state.status === "authentication-required" || state.status === "error" || state.status === "offline" ? state : undefined;
  return <View style={styles.screen}>
    <DetailHeader backLabel={copy.backProduct} title={copy.title} onBack={onBack} />
    <CommerceReadStateView busy={state.status === "loading"} title={state.status === "empty" ? copy.addAddress : state.status === "loading" ? copy.loading : copy.unavailable}
      body={failure?.message ?? ""} failure={failure} actionLabel={state.status === "loading" ? undefined : state.status === "empty" ? copy.addAddress : state.status === "authentication-required" ? copy.signIn : copy.refresh}
      onAction={state.status === "loading" ? undefined : state.status === "empty" ? onOpenAddresses : state.status === "authentication-required" ? () => void authenticate() : addresses.retry} />
  </View>;
}
const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.canvas } });
