import { useState, type ReactNode } from "react";
import { OrdersSkeleton } from "../../shared/ui/Skeleton.tsx";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { Campaign, CampaignFilter } from "../../shared/catalog/crowdfundingRepository.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { crowdfundingMessages as copy } from "./crowdfundingMessages.ts";
import { MarketStateCard } from "./MarketStateCard.tsx";
import { MarketList } from "./MarketList.tsx";
import { MarketRetainedPane } from "./MarketRetainedPane.tsx";
import { MarketRefreshNotice } from "./MarketRefreshNotice.tsx";
import { useCrowdfundingList } from "./useCrowdfunding.ts";

type CrowdfundingSectionProps = {
  readonly onOpenCampaign: (campaign: Campaign) => void;
  readonly onBrowseRecommended?: () => void;
  readonly header?: ReactNode;
};

/** A bounded pane per filter preserves the loaded window and scroll position on return. */
export function MarketCrowdfundingSection(props: CrowdfundingSectionProps) {
  const [filter, setFilter] = useState<CampaignFilter>("live");
  return <View style={styles.panes}>{(["live", "ending", "succeeded"] as const).map(value =>
    <MarketRetainedPane key={value} selected={filter === value}>
      <CampaignList {...props} filter={value} onFilter={setFilter} />
    </MarketRetainedPane>)}</View>;
}

function CampaignList({ filter, onFilter, header, onOpenCampaign, onBrowseRecommended }: CrowdfundingSectionProps & {
  readonly filter: CampaignFilter; readonly onFilter: (value: CampaignFilter) => void;
}) {
  const list = useCrowdfundingList(filter, true);
  const read = list.read;
  return <MarketList<Campaign> testID={`market-crowdfunding-${filter}-list`} data={read.status === "ready" ? read.data.items : []} keyExtractor={campaign => campaign.id}
    ListHeaderComponent={<>
      {header}
      <View accessibilityRole="tablist" style={styles.segBar}>{(["live", "ending", "succeeded"] as const).map(value =>
        <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: filter === value }} onPress={() => onFilter(value)} style={[styles.segTab, filter === value && styles.segTabActive]}>
          <Text style={filter === value ? styles.segTextActive : styles.segText}>{copy.filters[value]}</Text></Pressable>)}</View>
      <MarketRefreshNotice visible={Boolean(list.refreshError && read.status === "ready")} busy={list.refreshing} onRetry={list.retry} />
    </>}
    ListEmptyComponent={read.status === "loading" ? <OrdersSkeleton label={copy.loading} count={2} style={{ marginTop: spacing.sm }} />
      : read.status === "error" ? <MarketStateCard alert title={copy.error} body={copy.errorBody} action={copy.retry} onAction={list.retry} />
      : <View style={styles.emptyCard}>
          <View style={styles.emptyMark}><Text style={styles.emptyGlyph}>✦</Text></View>
          <Text style={styles.emptyTitle}>{copy.empty[filter]}</Text>
          <Text style={styles.emptyHint}>{copy.emptyHint}</Text>
          {onBrowseRecommended ? <Pressable accessibilityRole="button" onPress={onBrowseRecommended} style={({ pressed }) => [styles.emptyCta, pressed && styles.pressed]}>
            <Text style={styles.emptyCtaText}>{copy.browseRecommended}</Text>
          </Pressable> : null}
        </View>}
    renderItem={({ item: campaign }) => <CampaignCard campaign={campaign} onOpen={() => onOpenCampaign(campaign)} />}
    ListFooterComponent={<>
      {list.moreFailed ? <Text accessibilityRole="alert" style={styles.empty}>{copy.moreFailed}</Text> : null}
      {list.capped ? <Text style={styles.empty}>{copy.capped}</Text> : read.status === "ready" && read.data.nextCursor
        ? <Pressable accessibilityRole="button" disabled={list.loadingMore || list.refreshing} onPress={list.loadMore} style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
          <Text style={styles.label}>{list.loadingMore && !list.refreshing ? copy.loadingMore : copy.more}</Text></Pressable> : null}
    </>} />;
}

export function CampaignProgress({ campaign, thick = false }: { readonly campaign: Campaign; readonly thick?: boolean }) {
  const share = campaign.targetQuantity ? Math.min(1, campaign.reservedQuantity / campaign.targetQuantity) : 0;
  const done = campaign.status === "succeeded" || campaign.status === "priced";
  return <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: campaign.targetQuantity, now: campaign.reservedQuantity }} style={[styles.track, thick && styles.trackThick]}>
    <View style={[styles.fill, done && styles.fillDone, { width: `${share * 100}%` }]} />
  </View>;
}

export function campaignBadge(campaign: Campaign): string {
  return campaign.status === "live" ? copy.badge.live(copy.days(campaign.endsAt)) : copy.badge[campaign.status];
}

function CampaignCard({ campaign, onOpen }: { readonly campaign: Campaign; readonly onOpen: () => void }) {
  const done = campaign.status !== "live";
  const succeeded = campaign.status === "succeeded" || campaign.status === "priced";
  const reservedByViewer = campaign.viewerReservation !== null;
  const percent = campaign.targetQuantity > 0 ? Math.round((campaign.reservedQuantity / campaign.targetQuantity) * 100) : 0;
  return <Pressable accessibilityRole="button" accessibilityLabel={copy.openCampaign(campaign.title)} onPress={onOpen} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
    <View style={[styles.image, done && styles.imageShort]}>
      {campaign.coverUrl ? <RemoteImage uri={campaign.coverUrl} label={`${campaign.title}封面`} usage="thumbnail" resizeMode="cover" style={StyleSheet.absoluteFill} /> : null}
      <View style={[styles.badgeWrap, succeeded && styles.badgeDone]}>
        {!done ? <View style={styles.liveDot} /> : null}
        <Text style={styles.badgeText}>{campaignBadge(campaign)}</Text>
      </View>
      <View style={styles.percentPill}>
        <Text style={[styles.percentText, succeeded && styles.percentDone]}>{succeeded ? `${percent}%` : copy.progressPercent(percent)}</Text>
      </View>
    </View>
    <View style={styles.body}>
      <Text numberOfLines={1} style={styles.title}>{campaign.title}</Text>
      <Text numberOfLines={1} style={styles.meta}>{copy.target(campaign.store.name, campaign.targetQuantity)}</Text>
      <CampaignProgress campaign={campaign} />
      <View style={styles.row}><Text style={styles.meta}><Text style={styles.strong}>{campaign.reservedQuantity}</Text> / {campaign.targetQuantity} 件已预约</Text>
        <Text style={[styles.meta, succeeded && styles.remainingDone]}>{copy.remaining(campaign.targetQuantity - campaign.reservedQuantity)}</Text></View>
      <View style={styles.cta}>
        <View style={styles.priceGroup}>
          {campaign.finalPrice !== null ? <Text style={styles.meta}>{copy.finalPrice} <Text style={styles.price}>{formatMoney(campaign.finalPrice, campaign.currency)}</Text></Text>
            : <Text style={styles.meta}>{copy.estimate} <Text style={styles.price}>{formatMoney(campaign.priceMin, campaign.currency)}</Text> {copy.from}</Text>}
          {!done && campaign.finalPrice === null ? <View style={styles.zeroBadge}><Text style={styles.zeroBadgeText}>{copy.zeroDeposit}</Text></View> : null}
        </View>
        <Text style={[styles.action, (done && campaign.status !== "priced" || reservedByViewer) && styles.actionQuiet]}>{campaign.status === "priced" ? copy.buy : done ? reservedByViewer ? copy.waiting : copy.ended : reservedByViewer ? copy.supported : copy.support}</Text>
      </View>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  panes: { flex: 1 },
  segBar: { alignSelf: "flex-start", flexDirection: "row", backgroundColor: colors.subduedFill, borderRadius: 10, padding: 3, marginTop: spacing.xs, marginBottom: spacing.sm },
  segTab: { minHeight: 32, paddingHorizontal: 14, borderRadius: 7, justifyContent: "center", alignItems: "center" },
  segTabActive: { backgroundColor: colors.surface },
  segText: { ...typography.small, color: colors.muted, fontWeight: "600" }, segTextActive: { ...typography.small, color: colors.ink, fontWeight: "800" },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, overflow: "hidden", marginBottom: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  image: { height: 168, backgroundColor: colors.softFill }, imageShort: { height: 134 },
  badgeWrap: { position: "absolute", left: spacing.sm, top: spacing.sm, flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: colors.darkGlass, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  badgeDone: { backgroundColor: colors.success },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#34D399" },
  badgeText: { ...typography.caption, fontWeight: "700", color: colors.inverse },
  percentPill: { position: "absolute", right: spacing.sm, bottom: spacing.sm, backgroundColor: colors.glass, borderRadius: radii.xs, paddingHorizontal: spacing.xs, paddingVertical: 3 },
  percentText: { ...typography.caption, fontWeight: "800", color: colors.ink },
  percentDone: { color: colors.success },
  body: { padding: spacing.md, paddingTop: spacing.sm },
  title: { ...typography.heading, color: colors.ink }, meta: { ...typography.small, color: colors.muted }, strong: { ...typography.label, color: colors.ink },
  remainingDone: { color: colors.success, fontWeight: "700" },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.softFill, overflow: "hidden", marginTop: spacing.sm, marginBottom: spacing.xs }, trackThick: { height: 8, borderRadius: 4 },
  fill: { height: "100%", borderRadius: 3, experimental_backgroundImage: brandGradients.primary, backgroundColor: colors.brandBlue },
  fillDone: { experimental_backgroundImage: undefined, backgroundColor: colors.success },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  priceGroup: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 1, flexWrap: "wrap" },
  zeroBadge: { backgroundColor: colors.tealSoft, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
  zeroBadgeText: { ...typography.caption, color: colors.teal, fontWeight: "700" },
  price: { ...typography.heading, color: colors.ink },
  action: { ...typography.label, color: colors.inverse, backgroundColor: colors.ink, borderRadius: radii.pill, overflow: "hidden", paddingHorizontal: spacing.md, paddingVertical: spacing.xs, minHeight: 32, textAlignVertical: "center" },
  actionQuiet: { color: colors.ink, backgroundColor: colors.softFill },
  emptyCard: { marginTop: spacing.xs, backgroundColor: colors.surface, borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: spacing.lg, paddingVertical: spacing.xl, alignItems: "center" },
  emptyMark: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center", marginBottom: spacing.sm },
  emptyGlyph: { fontSize: 20, color: colors.ink },
  emptyTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  emptyHint: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: spacing.xxs },
  emptyCta: { minHeight: 38, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  emptyCtaText: { ...typography.small, color: colors.inverse, fontWeight: "700" },
  empty: { ...typography.body, color: colors.muted, textAlign: "center", padding: spacing.lg },
  label: { ...typography.label, color: colors.ink },
  more: { minHeight: touchTargets.minimum, marginTop: spacing.sm, paddingHorizontal: spacing.xl, alignSelf: "center", borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center" },
  pressed: { opacity: 0.65 },
});
