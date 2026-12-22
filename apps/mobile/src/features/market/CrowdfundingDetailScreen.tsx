import { useEffect, useState } from "react";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { Bone, Skeleton } from "../../shared/ui/Skeleton.tsx";
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import type { Campaign, Reservation } from "../../shared/catalog/crowdfundingRepository.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { useToast } from "../../shared/ui/toastContext.ts";
import { crowdfundingMessages as copy } from "./crowdfundingMessages.ts";
import { campaignBadge, CampaignProgress } from "./MarketCrowdfundingSection.tsx";
import { MarketStateCard } from "./MarketStateCard.tsx";
import { useCrowdfundingDetail } from "./useCrowdfunding.ts";

/** One campaign (user-approved preview ④): progress first, the price range, time left and shipping, the four-step rules,
 * and "预约支持" that never pays. A priced campaign leads to its product. */
export function CrowdfundingDetailScreen({ campaignId, onBack, onOpenProduct, onOpenStore }: {
  readonly campaignId: string; readonly onBack: () => void;
  readonly onOpenProduct: (id: string) => void; readonly onOpenStore: (store: Campaign["store"]) => void;
}) {
  const detail = useCrowdfundingDetail(campaignId);
  const session = useMobileSession();
  const requestLogin = useLoginRedirect();
  const toast = useToast();
  const reducedMotion = useReducedMotion();
  const [sheet, setSheet] = useState(false), [share, setShare] = useState(false), [rulesOpen, setRulesOpen] = useState(false), [headerProgress, setHeaderProgress] = useState(0);
  // Tabs stay mounted while hidden (2026-11-09): only the visible one answers the Android back button.
  const backActive = useScreenActivity();
  useEffect(() => {
    if (!backActive) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { if (sheet) setSheet(false); else if (share) setShare(false); else onBack(); return true; });
    return () => subscription.remove();
  }, [onBack, share, sheet, backActive]);
  const header = (overImage: boolean, titleText?: string) => {
    const progress = !overImage ? 1 : headerProgress;
    const solid = progress >= 0.5;
    return (
      <View
        pointerEvents="box-none"
        style={[
          styles.header,
          !overImage && styles.headerRelative,
          overImage
            ? { backgroundColor: `rgba(255, 255, 255, ${progress.toFixed(3)})`, borderBottomWidth: progress > 0.05 ? StyleSheet.hairlineWidth : 0, borderBottomColor: `rgba(229, 231, 235, ${progress.toFixed(3)})` }
            : styles.headerSolid,
        ]}
      >
        <Pressable accessibilityRole="button" accessibilityLabel={copy.back} onPress={onBack}
          style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}>
          <View style={[styles.headerIconFrame, !solid && styles.headerIconGlass]}>
            <OutlineIcon name="back" size={24} color={solid ? colors.ink : colors.inverse} />
          </View>
        </Pressable>
        {titleText && progress > 0.05 ? <Text numberOfLines={1} style={[styles.headerTitle, { opacity: progress }]}>{titleText}</Text> : <View style={styles.headerSpacer} />}
        {overImage ? (
          <Pressable accessibilityRole="button" accessibilityLabel={copy.share} onPress={() => setShare(true)}
            style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}>
            <View style={[styles.headerIconFrame, !solid && styles.headerIconGlass]}>
              <OutlineIcon name="productShare" size={22} color={solid ? colors.ink : colors.inverse} />
            </View>
          </Pressable>
        ) : <View style={styles.headerButton} />}
      </View>
    );
  };
  if (detail.read.status !== "ready") return <View style={styles.screen}>{header(false)}
    {detail.read.status === "loading" ? <Skeleton label={copy.loading} style={{ padding: spacing.md, gap: spacing.sm }}><Bone height={220} radius={12} /><Bone width="70%" height={20} /><Bone width="45%" /><Bone height={10} radius={5} /><Bone width="85%" /><Bone width="60%" /></Skeleton>
      : <MarketStateCard alert title={copy.error} body={copy.errorBody} action={copy.retry} onAction={detail.retry} />}</View>;
  const campaign = detail.read.data;
  const live = campaign.status === "live";
  const primary = campaign.status === "priced" && campaign.productId ? { label: copy.buy, onPress: () => onOpenProduct(campaign.productId!) }
    : live ? { label: campaign.viewerReservation ? copy.supported : copy.support, onPress: () => session.status === "authenticated" ? setSheet(true) : (requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn))() }
    : null;
  const facts = live
    ? [[copy.facts.price, copy.range(campaign.priceMin, campaign.priceMax, campaign.currency)], [copy.facts.left, copy.days(campaign.endsAt).replace(/^剩 /u, "")], [copy.facts.ship, `${campaign.shipDays} 天`]]
    : [[campaign.finalPrice !== null ? copy.facts.finalPrice : copy.facts.price, campaign.finalPrice !== null ? formatMoney(campaign.finalPrice, campaign.currency) : copy.range(campaign.priceMin, campaign.priceMax, campaign.currency)],
      [copy.facts.ended, campaignBadge(campaign)], [copy.facts.ship, `${campaign.shipDays} 天`]];
  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} scrollEventThrottle={16}
      onScroll={event => {
        const y = event.nativeEvent.contentOffset.y;
        const next = reducedMotion ? (y > 180 ? 1 : 0) : Math.max(0, Math.min(1, (y - 60) / 140));
        setHeaderProgress(prev => Math.abs(prev - next) >= 0.02 || next === 0 || next === 1 ? next : prev);
      }}>
      <View style={styles.hero}>{campaign.coverUrl ? <RemoteImage uri={campaign.coverUrl} label={`${campaign.title}封面`} usage="display" resizeMode="cover" style={StyleSheet.absoluteFill} /> : null}</View>
      <View style={styles.panel}>
        <View style={styles.tags}>
          <Text style={[styles.tag, styles.tagStatus]}>{campaignBadge(campaign)}</Text>
          <Pressable accessibilityRole="button" onPress={() => onOpenStore(campaign.store)} style={({ pressed }) => pressed && styles.pressed}>
            <Text style={styles.tag}>{campaign.store.name} ›</Text>
          </Pressable>
        </View>
        <Text accessibilityRole="header" style={styles.title}>{campaign.title}</Text>
        <View style={styles.big}><Text style={styles.bigNumber}>{campaign.reservedQuantity}</Text><Text style={styles.meta}>{copy.of(campaign.targetQuantity)}</Text></View>
        <CampaignProgress campaign={campaign} thick />
        <View style={styles.facts}>{facts.map(([label, value]) => <View key={label} style={styles.fact}><Text style={styles.factValue}>{value}</Text><Text style={styles.caption}>{label}</Text></View>)}</View>
        {campaign.status === "priced" && campaign.priorityUntil && campaign.viewerReservation ? <Text style={styles.notice}>{copy.priority(copy.time(campaign.priorityUntil))}</Text> : null}
        {campaign.viewerReservation ? <Text style={styles.notice}>我的预约：{Object.values(campaign.viewerReservation.selection).join(" · ") || "默认规格"} × {campaign.viewerReservation.quantity}</Text> : null}
        <View style={styles.rulesCard}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: rulesOpen }} onPress={() => setRulesOpen(value => !value)} style={({ pressed }) => [styles.rulesToggle, pressed && styles.pressed]}>
            <Text numberOfLines={1} style={styles.rulesSummary}>0元预约 → 满额开产 → 定价 → 发货</Text>
            <Text style={styles.rulesAction}>{rulesOpen ? "收起 ▴" : `${copy.rules} ▾`}</Text>
          </Pressable>
          {rulesOpen ? <View style={styles.rulesBody}>
            {copy.steps.map((step, index) => <View key={step.title} style={styles.step}>
              <View style={[styles.dot, index === 0 && styles.dotDone]} /><Text style={styles.stepText}><Text style={styles.strong}>{step.title}</Text>{"  "}{step.body}</Text></View>)}
          </View> : null}
        </View>
        <Text style={styles.section}>{copy.intro}</Text>
        <Text style={styles.body}>{campaign.description}</Text>
        {campaign.imageUrls.map(url => <RemoteImage key={url} uri={url} label={campaign.title} usage="display" resizeMode="cover" style={styles.gallery} />)}
      </View>
    </ScrollView>
    {header(true, campaign.title)}
    <View style={styles.footer}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.store} onPress={() => onOpenStore(campaign.store)} style={styles.utility}>
        <OutlineIcon name="store" size={20} color={colors.ink} /><Text style={styles.caption}>{copy.store}</Text></Pressable>
      {primary ? <Pressable accessibilityRole="button" onPress={primary.onPress} style={({ pressed }) => [styles.primary, pressed && styles.pressed]}>
        <Text style={styles.primaryText}>{live && !campaign.viewerReservation ? `${primary.label}（0元）` : primary.label}</Text></Pressable>
        : <View style={[styles.primary, styles.primaryDisabled]}><Text style={[styles.primaryText, styles.primaryTextDisabled]}>{campaign.viewerReservation ? copy.waiting : copy.ended}</Text></View>}
    </View>
    <ReserveSheet key={campaign.viewerReservation ? JSON.stringify(campaign.viewerReservation) : "new"} visible={sheet} campaign={campaign} saving={detail.saving} error={detail.saveError}
      onClose={() => setSheet(false)} onSave={async wanted => {
        const hadExisting = Boolean(campaign.viewerReservation);
        if (await detail.reserve(wanted)) {
          setSheet(false);
          toast.show(wanted ? (hadExisting ? "预约规格已更新" : "预约成功，成团后将优先通知") : "已取消本次众筹预约", "success");
        }
      }} />
    <ShareSheet title={campaign.title} target={{ kind: "crowdfunding", id: campaign.id, title: campaign.title }} coverUrl={campaign.coverUrl} authorName={campaign.store?.name ?? null} visible={share} onClose={() => setShare(false)} />
  </View>;
}

function ReserveSheet({ visible, campaign, saving, error, onClose, onSave }: {
  readonly visible: boolean; readonly campaign: Campaign; readonly saving: boolean; readonly error: string | null;
  readonly onClose: () => void; readonly onSave: (wanted: Reservation | null) => void;
}) {
  const current = campaign.viewerReservation;
  const [selection, setSelection] = useState<Record<string, string>>(() => ({ ...current?.selection,
    ...Object.fromEntries(campaign.options.filter(option => option.values.length === 1 && !current?.selection[option.name]).map(option => [option.name, option.values[0]!])) }));
  const [quantity, setQuantity] = useState(current?.quantity ?? 1);
  const complete = campaign.options.every(option => selection[option.name]);
  return <ConsumerSheet visible={visible} onClose={onClose} title={copy.reserveTitle}>
    <Text style={styles.meta}>{copy.reserveNote}</Text>
    {campaign.options.map(option => <View key={option.name} style={styles.option}>
      <Text style={styles.strong}>{option.name}</Text>
      <View style={styles.values}>{option.values.map(value => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: selection[option.name] === value }}
        onPress={() => setSelection(currentSelection => ({ ...currentSelection, [option.name]: value }))} style={[styles.value, selection[option.name] === value && styles.valueActive]}>
        <Text style={selection[option.name] === value ? styles.valueTextActive : styles.valueText}>{value}</Text></Pressable>)}</View>
    </View>)}
    <View style={styles.quantity}><Text style={styles.strong}>{copy.quantity}</Text>
      <View style={styles.stepper}>
        <Pressable accessibilityRole="button" accessibilityLabel="减少件数" disabled={quantity <= 1} onPress={() => setQuantity(value => Math.max(1, value - 1))} style={styles.stepButton}><Text style={styles.stepSign}>−</Text></Pressable>
        <Text accessibilityLiveRegion="polite" style={styles.stepValue}>{quantity}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="增加件数" disabled={quantity >= campaign.perUserLimit} onPress={() => setQuantity(value => Math.min(campaign.perUserLimit, value + 1))} style={styles.stepButton}><Text style={styles.stepSign}>＋</Text></Pressable>
      </View></View>
    <Text style={styles.caption}>{copy.limit(campaign.perUserLimit)}</Text>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    <Pressable accessibilityRole="button" disabled={saving || !complete} onPress={() => onSave({ quantity, selection })} style={({ pressed }) => [styles.confirm, (!complete || saving) && styles.confirmDisabled, pressed && styles.pressed]}>
      <Text style={styles.primaryText}>{saving ? "正在保存…" : !complete ? copy.chooseAll : current ? copy.update : copy.confirm}</Text></Pressable>
    {current ? <Pressable accessibilityRole="button" disabled={saving} onPress={() => onSave(null)} style={styles.cancel}><Text style={styles.cancelText}>{copy.cancelReservation}</Text></Pressable> : null}
  </ConsumerSheet>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas }, content: { paddingBottom: spacing.lg }, loading: { padding: spacing.xl },
  header: { position: "absolute", left: 0, right: 0, top: 0, zIndex: 10, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  headerRelative: { position: "relative" },
  headerSolid: { backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  headerButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  headerIconFrame: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  headerIconGlass: { backgroundColor: "rgba(17, 24, 39, 0.42)" },
  headerTitle: { flex: 1, ...typography.heading, color: colors.ink, textAlign: "center" },
  headerSpacer: { flex: 1 },
  hero: { height: 320, backgroundColor: colors.softFill },
  panel: { marginTop: -spacing.md, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.md },
  tags: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  tag: { ...typography.caption, color: colors.secondaryInk, backgroundColor: colors.softFill, borderRadius: radii.pill, overflow: "hidden", paddingHorizontal: 10, paddingVertical: 3 },
  tagStatus: { color: colors.inverse, backgroundColor: colors.ink, fontWeight: "600" },
  title: { ...typography.title, color: colors.ink, marginTop: spacing.xs },
  big: { flexDirection: "row", alignItems: "baseline", gap: spacing.xs, marginTop: spacing.sm }, bigNumber: { ...typography.display, color: colors.ink },
  facts: { flexDirection: "row", marginTop: spacing.sm, borderRadius: radii.md, backgroundColor: colors.raisedSurface },
  fact: { flex: 1, alignItems: "center", paddingVertical: spacing.sm, gap: 2 }, factValue: { ...typography.label, color: colors.ink, textAlign: "center" },
  notice: { ...typography.small, color: colors.ink, fontWeight: "600", marginTop: spacing.sm },
  rulesCard: { marginTop: spacing.md, borderRadius: radii.md, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, overflow: "hidden" },
  rulesToggle: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm + 2, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  rulesSummary: { ...typography.caption, color: colors.secondaryInk, fontWeight: "600", flex: 1 },
  rulesAction: { ...typography.caption, color: colors.muted, fontWeight: "600" },
  rulesBody: { paddingHorizontal: spacing.sm + 2, paddingBottom: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  section: { ...typography.heading, color: colors.ink, marginTop: spacing.md, marginBottom: spacing.xs },
  step: { flexDirection: "row", gap: spacing.sm, paddingVertical: spacing.xs },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5, borderWidth: 1.5, borderColor: colors.signal, backgroundColor: colors.softFill }, dotDone: { backgroundColor: colors.ink, borderColor: colors.ink },
  stepText: { flex: 1, ...typography.small, color: colors.muted }, strong: { ...typography.label, color: colors.ink },
  body: { ...typography.body, color: colors.muted }, meta: { ...typography.small, color: colors.muted }, caption: { ...typography.caption, color: colors.muted },
  gallery: { width: "100%", aspectRatio: 1, borderRadius: radii.md, marginTop: spacing.sm, backgroundColor: colors.softFill },
  footer: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: Platform.OS === "android" ? spacing.lg : spacing.sm,
    backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  utility: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  primary: { flex: 1, minHeight: touchTargets.minimum + spacing.xxs, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  primaryDisabled: { backgroundColor: colors.softFill },
  primaryText: { ...typography.label, color: colors.inverse }, primaryTextDisabled: { color: colors.muted }, primaryNote: { ...typography.caption, color: colors.inverseMuted },
  option: { marginTop: spacing.md, gap: spacing.xs }, values: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  value: { minHeight: 36, minWidth: 52, paddingHorizontal: spacing.md, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  valueActive: { borderColor: colors.ink, backgroundColor: colors.ink }, valueText: { ...typography.small, color: colors.ink }, valueTextActive: { ...typography.small, color: colors.inverse, fontWeight: "700" },
  quantity: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.md },
  stepper: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  stepButton: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  stepSign: { ...typography.heading, color: colors.ink }, stepValue: { ...typography.heading, color: colors.ink, minWidth: 28, textAlign: "center" },
  error: { ...typography.small, color: colors.rose, marginTop: spacing.sm },
  confirm: { minHeight: touchTargets.minimum + spacing.xxs, marginTop: spacing.md, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  confirmDisabled: { backgroundColor: colors.signal },
  cancel: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" }, cancelText: { ...typography.small, color: colors.muted },
  pressed: { opacity: 0.65 },
});
