import { useLayoutEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { createDesignerOrderClient, type DesignerIntent, type DesignerOrderInput, type DesignerRecent } from "../../shared/commerce/designerOrderClient.ts";
import type { CommerceAddress } from "../../shared/commerce/commerceTypes.ts";
import type { PurchaseQuote } from "../../shared/ai/designerPurchaseClient.ts";
import { designerOrderCopy as copy } from "../../shared/messages/designerPurchase.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";

type Pending = { input: DesignerOrderInput; address: CommerceAddress; quote: PurchaseQuote };
/** Server history survives process loss. Unknown historic requests are read-only:
 * their payload is not available for the user to review, so never commit them here. */
export function DesignerOrderPanel({ binding, quote, onLock }: { binding: string; quote: PurchaseQuote | null; onLock: () => void }) {
  const gate = useScreenRequestGate(), epoch = useRef(0), flight = useRef(false), pending = useRef<Pending | null>(null);
  const [addresses, setAddresses] = useState<readonly CommerceAddress[]>([]), [addressId, setAddressId] = useState<string | null>(null);
  const [history, setHistory] = useState<readonly DesignerRecent[]>([]), [cursor, setCursor] = useState<string | null>(null), [checked, setChecked] = useState(false);
  const [intent, setIntent] = useState<DesignerIntent | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [captured, setCaptured] = useState<Pending | null>(null), [uncertain, setUncertain] = useState(false);
  const scope = `${binding}:${gate.active}:${gate.revision}`, [observed, setObserved] = useState(scope);
  if (scope !== observed) { setObserved(scope); setBusy(false); setChecked(false); setIntent(null); setUncertain(true); }
  useLayoutEffect(() => { const counter = epoch; counter.current++; flight.current = false;
    return () => { counter.current++; }; }, [scope]);
  async function run(operation: "load" | "older" | "prepare" | "inspect" | "commit", key?: string) {
    if (!gate.isActive() || flight.current) return;
    const ticket = ++epoch.current;
    const fence = () => { if (ticket !== epoch.current || !gate.isActive()) throw Error("DESIGNER_ORDER_SCOPE_CHANGED"); };
    const client = createDesignerOrderClient({ requestWithMetadata: (path, options) => gate.client.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    flight.current = true; setBusy(true); setError(false);
    try {
      if (operation === "load" || operation === "older") {
        setChecked(false);
        const page = await client.recent(operation === "older" ? cursor ?? undefined : undefined);
        const nextAddresses = await client.addresses(); fence();
        const rows = operation === "older" ? [...history, ...page.items] : page.items;
        setHistory(rows); setCursor(page.nextKey); setAddresses(nextAddresses); setAddressId(null);
        setChecked(!page.hasMore && !rows.some(row => row.state === "prepared"));
      } else if (operation === "prepare") {
        if (!pending.current) {
          const address = addresses.find(row => row.id === addressId);
          if (!checked || !quote || !address) return;
          const line = { designVersionId: quote.designVersionId, variantId: quote.variantId, quantity: quote.quantity, expectedQuoteVersion: quote.quoteVersion };
          const body = { addressId: address.id, note: "", lines: [line] };
          const input = { ...body, idempotencyKey: createSessionBoundIdempotencyKey(binding, "commerce-order-create") };
          pending.current = { input, address, quote }; setCaptured(pending.current); onLock();
        }
        setUncertain(true); const result = await client.prepare(pending.current.input); fence(); setIntent(result); setUncertain(false);
      } else if (operation === "inspect") {
        const target = pending.current?.input.idempotencyKey ?? key; if (!target) return;
        const result = await client.inspect(target); fence(); setIntent(result); setUncertain(false);
      } else {
        const current = pending.current;
        if (!current || uncertain || intent?.state !== "prepared" || intent.idempotencyKey !== current.input.idempotencyKey) return;
        setUncertain(true); const result = await client.commit(current.input.idempotencyKey); fence(); setIntent(result); setUncertain(false);
      }
    } catch { if (ticket === epoch.current && gate.isActive()) setError(true); }
    finally { if (ticket === epoch.current) { flight.current = false; setBusy(false); } }
  }
  const disabled = busy || !gate.active;
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.body}>{copy.title}</Text>
    {!captured ? <>
      <Action label={copy.load} disabled={disabled} onPress={() => void run("load")} />
      {cursor ? <Action label={copy.older} disabled={disabled} onPress={() => void run("older")} /> : null}
      {history.some(row => row.state === "prepared") ? <Text style={styles.body}>{copy.historicPending}</Text> : null}
      {history.map(row => <Action key={row.idempotencyKey} label={`${copy.inspect} ${row.idempotencyKey}`} disabled={disabled} onPress={() => void run("inspect", row.idempotencyKey)} />)}
      {checked && !addresses.length ? <Text style={styles.body}>{copy.noAddress}</Text> : null}
      {addresses.map(address => <Action key={address.id} label={`${address.recipient} · ${address.phone} · ${address.province}${address.city}${address.district}${address.detail}`}
        selected={addressId === address.id} disabled={disabled} onPress={() => setAddressId(address.id)} />)}
      <Action label={copy.prepare} disabled={disabled || !checked || !quote || !addressId} onPress={() => void run("prepare")} />
    </> : <>
      <Text style={styles.body}>{captured.address.recipient} · {captured.address.phone} · {captured.address.province}{captured.address.city}{captured.address.district}{captured.address.detail}</Text>
      <Text style={styles.body}>{copy.total} ¥{(captured.quote.totalMinor / 100).toFixed(2)} · {captured.quote.quantity}{copy.units}</Text>
      <Text selectable style={styles.body}>{copy.reference} {captured.input.idempotencyKey}</Text>
      <Action label={copy.inspect} disabled={disabled} onPress={() => void run("inspect")} />
      {!intent && !uncertain ? <Action label={copy.retryPrepare} disabled={disabled} onPress={() => void run("prepare")} /> : null}
      {intent?.state === "prepared" && !uncertain ? <Action label={copy.commit} disabled={disabled} onPress={() => void run("commit")} /> : null}
    </>}
    {busy ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.busy}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={styles.body}>{copy.error}</Text> : null}
    {captured && uncertain ? <Text style={styles.body}>{copy.uncertain}</Text> : null}
    {intent?.state === "expired" ? <Text style={styles.body}>{copy.expired}</Text> : null}
    {intent?.order ? <Text selectable accessibilityLiveRegion="polite" style={styles.body}>{copy.created} {intent.order.orderNo} · {intent.order.paymentStatus === "paid" ? copy.paid : copy.orderStatus}</Text> : null}
    <Text style={styles.body}>{copy.paymentBoundary}</Text>
  </View>;
}
function Action({ label, onPress, disabled, selected = false }: { label: string; onPress: () => void; disabled: boolean; selected?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.action, (pressed || disabled) && styles.dim]}><Text style={styles.body}>{selected ? `✓ ${label}` : label}</Text></Pressable>;
}
const styles = StyleSheet.create({ card: { padding: spacing.md, gap: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface },
  body: { ...typography.body, color: colors.ink }, action: { minHeight: touchTargets.minimum, padding: spacing.md, justifyContent: "center", borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm }, dim: { opacity: 0.5 } });
