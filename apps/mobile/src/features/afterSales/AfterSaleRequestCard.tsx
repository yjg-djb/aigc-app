import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { AfterSaleActionInput, AfterSaleMessage, AfterSaleRequest } from "../../../../../clients/after-sales/contract.ts";
import type { createMobileAfterSaleApplication } from "../../shared/afterSales/afterSalesRepository.ts";
import { afterSalesLifecycle as copy } from "../../shared/messages/afterSales.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { pickAlbumFile, readAlbumImageBytes } from "../../platform/media/materials/albumPicker.ts";
import { formatMoney } from "../../shared/commerce/money.ts";

type Controller = ReturnType<typeof createMobileAfterSaleApplication>;
type Props = { readonly initiallyExpanded?: boolean; readonly item: AfterSaleRequest; readonly currency: string | null; readonly controller: Controller;
  readonly onUpdated: (item: AfterSaleRequest) => void; readonly onRefresh: () => Promise<void> };
const withdrawalStatuses: readonly AfterSaleRequest["status"][] = ["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform"];

function date(value: string) { return new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }); }
function deadline(item: AfterSaleRequest) {
  if (item.status === "refund_confirmed" && item.refund_confirmed_at) return copy.refundConfirmed + " · " + date(item.refund_confirmed_at);
  if (item.resolved_at) return copy.completed + " · " + date(item.resolved_at);
  if (item.status === "awaiting_consumer_return" && item.return_due_at) return copy.returnDue + " · " + date(item.return_due_at);
  if (["refund_processing", "refund_failed"].includes(item.status) && item.refund_due_at) return copy.refundDue + " · " + date(item.refund_due_at);
  if (["pending_merchant", "awaiting_consumer", "pending_platform"].includes(item.status) && item.response_due_at) return copy.responseDue + " · " + date(item.response_due_at);
  return null;
}

export function AfterSaleRequestCard({ item, currency, controller, onUpdated, onRefresh, initiallyExpanded = false }: Props) {
  const [expanded, setExpanded] = useState(initiallyExpanded), [note, setNote] = useState("");
  const [carrier, setCarrier] = useState(""), [trackingNo, setTrackingNo] = useState("");
  const [confirmWithdraw, setConfirmWithdraw] = useState(false), [busy, setBusy] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false), [evidenceNames, setEvidenceNames] = useState<readonly string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [messages, setMessages] = useState<readonly AfterSaleMessage[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const [reading, setReading] = useState(false), [readError, setReadError] = useState<string | null>(null);
  const alive = useRef(true), flight = useRef(false), readFlight = useRef(false), readVersion = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; readVersion.current++; readFlight.current = false; }; }, []);

  async function load(older = false) {
    if (readFlight.current) return;
    readFlight.current = true; const version = ++readVersion.current;
    setReading(true); setReadError(null);
    try {
      const page = await controller.messages(item.id, older ? cursor : null);
      if (!alive.current || version !== readVersion.current) return;
      if (older && page.next_cursor && page.next_cursor === cursor) throw new Error(copy.messageFailure);
      setMessages(current => older ? [...current, ...page.items.filter(value => !current.some(existing => existing.id === value.id))] : page.items);
      setCursor(page.next_cursor);
    } catch (error) { if (alive.current && version === readVersion.current) setReadError(error instanceof Error ? error.message : copy.messageFailure); }
    finally { readFlight.current = false; if (alive.current && version === readVersion.current) setReading(false); }
  }
  useEffect(() => { if (initiallyExpanded) void load(); }, [controller, item.id, initiallyExpanded]);
  async function run(input?: AfterSaleActionInput) {
    if (flight.current) return;
    flight.current = true; setBusy(true); setFeedback(null);
    try {
      if (input) {
        const value = await controller.act(item.id, input);
        if (!alive.current) return;
        onUpdated(value); setFeedback(copy.actionSuccess); setConfirmWithdraw(false);
      } else {
        const value = await controller.sendMessage(item.id, note);
        if (!alive.current) return;
        // An older history read must not erase the just-confirmed message.
        readVersion.current++; setReading(false);
        setMessages(current => [value, ...current.filter(message => message.id !== value.id)]); setFeedback(copy.sent);
      }
      setNote("");
    } catch (error) {
      if (!alive.current) return;
      setFeedback(error instanceof Error ? error.message : copy.actionFailure);
      await onRefresh();
    } finally { flight.current = false; if (alive.current) setBusy(false); }
  }
  async function uploadEvidence() {
    if (evidenceBusy || busy) return;
    setEvidenceBusy(true); setFeedback(null);
    try { const file=await pickAlbumFile(true); if(!file)return; const bytes=await readAlbumImageBytes(file); await controller.uploadEvidence(item.id,bytes,file.contentType as "image/jpeg"|"image/png"|"image/webp",file.name); bytes.fill(0); if(alive.current)setEvidenceNames(current=>[...current,file.name]); }
    catch(error){if(alive.current)setFeedback(error instanceof Error?error.message:copy.evidenceUploadFailed);}
    finally{if(alive.current)setEvidenceBusy(false);}
  }
  const due = deadline(item), money = (value: number) => formatMoney(value, currency ?? "CNY");
  const button = (label: string, onPress: () => void, disabled = false) => <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || disabled }} disabled={busy || disabled} onPress={onPress} style={[styles.button, (busy || disabled) && styles.disabled]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
  return <View style={styles.card}>
    <Text selectable style={styles.title}>{item.request_no}</Text>
    <Text style={styles.status}>{copy.status[item.status]}</Text>
    {due ? <Text style={styles.caption}>{due}</Text> : null}
    <Text style={styles.caption}>{copy.requestedAmount} · {money(item.requested_amount)}</Text>
    {item.approved_amount !== null ? <Text style={styles.status}>{copy.approvedAmount} · {money(item.approved_amount)}</Text> : null}
    {button(expanded ? copy.close : copy.history, () => { setExpanded(!expanded); if (!expanded) void load(); })}
    {expanded ? <View style={styles.details}>
      <Text style={styles.caption}>{copy.requestedReason}</Text><Text style={styles.body}>{item.reason}</Text>
      {button(evidenceBusy ? copy.uploadingEvidence : copy.chooseEvidence, () => void uploadEvidence(), evidenceBusy)}
      {evidenceNames.map(name=><Text key={name} style={styles.caption}>{name}</Text>)}
      {reading ? <Text style={styles.caption}>{copy.working}</Text> : null}
      {readError ? <Text accessibilityRole="alert" style={styles.body}>{readError}</Text> : null}
      {button(copy.refresh, () => { void load(); void onRefresh(); }, reading)}
      {!reading && !readError && !messages.length ? <Text style={styles.caption}>{copy.messageEmpty}</Text> : null}
      {messages.map(message => <View key={message.id} style={styles.message}><Text style={styles.caption}>{copy.roles[message.sender_role]} · {date(message.created_at)}</Text><Text selectable style={styles.body}>{message.body}</Text></View>)}
      {cursor ? button(copy.more, () => void load(true), reading) : null}
      <TextInput accessibilityLabel={copy.note} value={note} onChangeText={setNote} editable={!busy} multiline maxLength={1000} placeholder={copy.notePlaceholder} placeholderTextColor={colors.muted} style={styles.input} />
      {button(copy.send, () => void run(), note.trim().length < 4)}
      {item.status === "awaiting_consumer" ? button(copy.supplement, () => void run({ action: "supplement", note }), note.trim().length < 4) : null}
      {item.status === "merchant_rejected" ? button(copy.escalate, () => void run({ action: "escalate", note }), note.trim().length < 4) : null}
      {item.status === "awaiting_consumer_return" ? <>
        <Text style={styles.caption}>{copy.returnReminder}</Text>
        <TextInput accessibilityLabel={copy.carrier} placeholder={copy.carrier} placeholderTextColor={colors.muted} value={carrier} onChangeText={setCarrier} editable={!busy} maxLength={80} style={styles.input} />
        <TextInput accessibilityLabel={copy.tracking} placeholder={copy.tracking} placeholderTextColor={colors.muted} value={trackingNo} onChangeText={setTrackingNo} editable={!busy} maxLength={100} style={styles.input} />
        {button(copy.submitReturn, () => void run({ action: "submit_return", note: copy.submitReturn, logistics: { carrier, trackingNo } }), !carrier.trim() || trackingNo.trim().length < 5)}
      </> : null}
      {item.status === "replacement_shipped" ? button(copy.confirmResolution, () => void run({ action: "confirm_resolution", note: copy.confirmResolution })) : null}
      {withdrawalStatuses.includes(item.status) ? confirmWithdraw ? <View style={styles.actions}>
        {button(copy.confirmWithdrawal, () => void run({ action: "withdraw", note: copy.confirmWithdrawal }))}
        {button(copy.cancel, () => setConfirmWithdraw(false))}
      </View> : button(copy.withdraw, () => setConfirmWithdraw(true)) : null}
    </View> : null}
    {busy ? <Text style={styles.caption}>{copy.working}</Text> : null}
    {feedback ? <Text accessibilityRole="alert" style={styles.body}>{feedback}</Text> : null}
  </View>;
}
const styles = StyleSheet.create({
  card: { gap: spacing.sm, paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  title: { ...typography.body, color: colors.ink, fontWeight: "700" }, status: { ...typography.body, color: colors.ink },
  body: { ...typography.body, color: colors.ink }, caption: { ...typography.small, color: colors.muted },
  details: { gap: spacing.sm }, message: { gap: spacing.xs, backgroundColor: colors.softFill, borderRadius: radii.sm, padding: spacing.sm },
  button: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: radii.sm, justifyContent: "center", alignItems: "center" },
  buttonText: { ...typography.label, color: colors.ink }, disabled: { opacity: 0.45 },
  input: { ...typography.body, color: colors.ink, minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.softFill, padding: spacing.md, textAlignVertical: "top" },
  actions: { gap: spacing.sm },
});
