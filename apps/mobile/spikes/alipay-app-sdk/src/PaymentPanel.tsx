import { Text, View } from "react-native";
import type { CommerceOrder } from "../../../src/shared/commerce/commerceTypes.ts";
import type { PaymentRuntime } from "../../../src/shared/payments/paymentRuntime.ts";
import type { PaymentRecoveryOwner } from "../../../src/shared/payments/paymentRecoveryOwner.ts";
import { useOrderPaymentStatus } from "../../../src/features/commerce/useOrderPaymentStatus.ts";
import { presentOrderPayment } from "../../../src/features/commerce/paymentStatusPresentation.ts";
import { copy } from "./messages.ts";
import { Action } from "./ui";
import { styles } from "./styles";

export function PaymentPanel({ order, binding, runtime, owner, onBack }: {
  readonly order: CommerceOrder; readonly binding: string; readonly runtime: PaymentRuntime; readonly owner: PaymentRecoveryOwner; readonly onBack: () => void;
}) {
  const payment = useOrderPaymentStatus(order.id, binding, runtime, undefined, owner);
  const view = presentOrderPayment(order, payment.state, { available: runtime.adapter?.availability("alipay").status === "available", provider: "alipay" });
  const authority = payment.state.authority;
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.heading}>{order.number}</Text>
    <Text style={styles.body}>{authority ? `${authority.order.currency} ${(authority.order.totalMinor / 100).toFixed(2)}` : `${order.currency} ${order.total.toFixed(2)}`}</Text>
    <View accessibilityLiveRegion="polite" accessibilityState={{ busy: view.busy }}>
      <Text style={styles.heading}>{view.title}</Text><Text style={styles.body}>{view.body}</Text>
      {view.activity ? <Text style={styles.note}>{view.activity}</Text> : null}
      {view.failureBody ? <Text accessibilityRole="alert" style={styles.error}>{view.failureBody}</Text> : null}
      {view.pauseBody ? <Text style={styles.note}>{view.pauseBody}</Text> : null}
    </View>
    {view.showPay ? <Action label={copy.pay} disabled={!view.canBegin || authority === null} onPress={() => payment.begin("alipay")} /> : null}
    {view.canRetry ? <Action label={copy.retry} onPress={payment.retry} /> : null}
    {view.canRead ? <Action label={copy.check} onPress={payment.read} /> : null}
    {view.canObserve ? <Action label={copy.observe} onPress={payment.observe} /> : null}
    {view.canPause ? <Action label={copy.pause} onPress={payment.pause} /> : null}
    <Text style={styles.note}>{copy.authority}</Text>
    <Action label={copy.back} disabled={view.busy} onPress={onBack} />
  </View>;
}
