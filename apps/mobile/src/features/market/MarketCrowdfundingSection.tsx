import { useState } from "react";
import { OrdersSkeleton } from "../../shared/ui/Skeleton.tsx";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { Campaign, CampaignFilter } from "../../shared/catalog/crowdfundingRepository.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { crowdfundingMessages as copy } from "./crowdfundingMessages.ts";
import { MarketStateCard } from "./MarketStateCard.tsx";
import { useCrowdfundingList } from "./useCrowdfunding.ts";

/** Market 众筹 (user-approved preview 2026-11-03): campaigns with progress, reservations, what is still missing and the estimated price. */
export function MarketCrowdfundingSection({ onOpenCampaign }: { readonly onOpenCampaign: (campaign: Campaign) => void }) {
  const [filter, setFilter] = useState<CampaignFilter>("live");
  const list = useCrowdfundingList(filter);
  const read = list.read;
  return <View>
    <View accessibilityRole="tablist" style={styles.chips}>{(["live", "ending", "succeeded"] as const).map(value =>
      <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: filter === value }} onPress={() => setFilter(value)} style={[styles.chip, filter === value && styles.chipActive]}>
        <Text style={filter === value ? styles.chipTextActive : styles.chipText}>{copy.filters[value]}</Text></Pressable>)}</View>
    {read.status === "loading" ? <OrdersSkeleton label={copy.loading} count={2} style={{ marginTop: spacing.sm }} />
      : read.status === "error" ? <MarketStateCard alert title={copy.error} body={copy.errorBody} action={copy.retry} onAction={list.retry} />
      : read.data.items.length === 0 ? <Text style={styles.empty}>{copy.empty[filter]}</Text>
      : read.data.items.map(campaign => <CampaignCard key={campaign.id} campaign={campaign} onOpen={() => onOpenCampaign(campaign)} />)}
    {list.moreFailed ? <Text accessibilityRole="alert" style={styles.empty}>{copy.moreFailed}</Text> : null}
    {list.capped ? <Text style={styles.empty}>{copy.capped}</Text> : read.status === "ready" && read.data.nextCursor
      ? <Pressable accessibilityRole="button" disabled={list.loadingMore} onPress={list.loadMore} style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
        <Text style={styles.label}>{list.loadingMore ? copy.loadingMore : copy.more}</Text></Pressable> : null}
  </View>;
}

export function CampaignProgress({ campaign, thick = false }: { readonly campaign: Campaign; readonly thick?: boolean }) {
  const share = campaign.targetQuantity ? Math.min(1, campaign.reservedQuantity / campaign.targetQuantity) : 0;
  return <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: campaign.targetQuantity, now: campaign.reservedQuantity }} style={[styles.track, thick && styles.trackThick]}>
    <View style={[styles.fill, { width: `${share * 100}%` }]} />
  </View>;
}

export function campaignBadge(campaign: Campaign): string {
  return campaign.status === "live" ? copy.badge.live(copy.days(campaign.endsAt)) : copy.badge[campaign.status];
}

function CampaignCard({ campaign, onOpen }: { readonly campaign: Campaign; readonly onOpen: () => void }) {
  const done = campaign.status !== "live";
  const reservedByViewer = campaign.viewerReservation !== null;
  return <Pressable accessibilityRole="button" accessibilityLabel={copy.openCampaign(campaign.title)} onPress={onOpen} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
    <View style={[styles.image, done && styles.imageShort]}>
      {campaign.coverUrl ? <RemoteImage uri={campaign.coverUrl} label={`${campaign.title}封面`} usage="thumbnail" resizeMode="cover" style={StyleSheet.absoluteFill} /> : null}
      <Text style={[styles.badge, (campaign.status === "succeeded" || campaign.status === "priced") && styles.badgeDone]}>{campaignBadge(campaign)}</Text>
    </View>
    <View style={styles.body}>
      <Text numberOfLines={1} style={styles.title}>{campaign.title}</Text>
      <Text numberOfLines={1} style={styles.meta}>{copy.target(campaign.store.name, campaign.targetQuantity)}</Text>
      <CampaignProgress campaign={campaign} />
      <View style={styles.row}><Text style={styles.meta}><Text style={styles.strong}>{campaign.reservedQuantity}</Text> 件已预约</Text>
        <Text style={styles.meta}>{copy.remaining(campaign.targetQuantity - campaign.reservedQuantity)}</Text></View>
      <View style={styles.cta}>
        {campaign.finalPrice !== null ? <Text style={styles.meta}>{copy.finalPrice} <Text style={styles.price}>{formatMoney(campaign.finalPrice, campaign.currency)}</Text></Text>
          : <Text style={styles.meta}>{copy.estimate} <Text style={styles.price}>{formatMoney(campaign.priceMin, campaign.currency)}</Text> {copy.from}</Text>}
        <Text style={[styles.action, (done || reservedByViewer) && styles.actionQuiet]}>{campaign.status === "priced" ? copy.buy : done ? reservedByViewer ? copy.waiting : copy.ended : reservedByViewer ? copy.supported : copy.support}</Text>
      </View>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.md, marginBottom: spacing.sm },
  chip: { minHeight: 34, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center" },
  chipActive: { backgroundColor: colors.ink },
  chipText: { ...typography.small, color: colors.secondaryInk }, chipTextActive: { ...typography.small, color: colors.inverse, fontWeight: "700" },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, overflow: "hidden", marginBottom: spacing.sm },
  image: { height: 190, backgroundColor: colors.softFill }, imageShort: { height: 140 },
  badge: { position: "absolute", left: spacing.sm, top: spacing.sm, ...typography.caption, fontWeight: "700", color: colors.inverse, backgroundColor: colors.darkGlass, borderRadius: radii.pill, overflow: "hidden", paddingHorizontal: spacing.sm, paddingVertical: 3 },
  badgeDone: { backgroundColor: colors.success },
  body: { padding: spacing.md, paddingTop: spacing.sm },
  title: { ...typography.heading, color: colors.ink }, meta: { ...typography.small, color: colors.muted }, strong: { ...typography.label, color: colors.ink },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.softFill, overflow: "hidden", marginTop: spacing.sm, marginBottom: spacing.xs }, trackThick: { height: 8, borderRadius: 4 },
  fill: { height: "100%", borderRadius: 3, experimental_backgroundImage: brandGradients.primary, backgroundColor: colors.brandBlue },
  row: { flexDirection: "row", justifyContent: "space-between" },
  cta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.sm },
  price: { ...typography.heading, color: colors.ink },
  action: { ...typography.label, color: colors.inverse, backgroundColor: colors.ink, borderRadius: radii.pill, overflow: "hidden", paddingHorizontal: spacing.md, paddingVertical: spacing.xs, minHeight: 32, textAlignVertical: "center" },
  actionQuiet: { color: colors.ink, backgroundColor: colors.softFill },
  empty: { ...typography.body, color: colors.muted, textAlign: "center", padding: spacing.lg },
  label: { ...typography.label, color: colors.ink },
  more: { minHeight: touchTargets.minimum, marginTop: spacing.sm, paddingHorizontal: spacing.xl, alignSelf: "center", borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center" },
  pressed: { opacity: 0.65 },
});
