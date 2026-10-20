import { useEffect, useState } from "react";
import { ActivityIndicator, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import type { PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { publicEntityCopy as copy } from "../../shared/messages/publicEntity.ts";
import { usePublicEntity } from "./usePublicEntity.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid.ts";
import { formatMarketPrice, MarketProductCard, MarketProductRow } from "../market/MarketProductCard.tsx";

type PublicEntitySummary = Pick<PublicSearchResult, "type" | "id" | "title" | "subtitle" | "imageUrl" | "badge">;
export function contentAuthorSummary(author: PublicContent["author"]): PublicEntitySummary {
  return { type: "creator", id: author.id, title: author.name, subtitle: "", imageUrl: author.avatarUrl, badge: "" };
}

/** Navigation summaries identify the entity; the endpoint supplies its current owned data. */
export function PublicEntityDetailScreen({ entity, onBack, onOpenContent, onOpenProduct, backLabel = "返回搜索" }: {
  readonly entity: PublicEntitySummary;
  readonly onBack: () => void;
  readonly onOpenContent?: (id: string) => void;
  readonly onOpenProduct?: (id: string) => void;
  readonly backLabel?: string;
}) {
  const creator = entity.type === "creator";
  const [tab, setTab] = useState<"content" | "product" | "about">(creator ? "content" : "product");
  const [shareVisible, setShareVisible] = useState(false);
  const directory = usePublicEntity(creator ? "creator" : "store", entity.id, tab === "product" ? "product" : "content");
  const page = directory.state.status === "content" || directory.state.status === "empty" ? directory.state.data : null;
  const profile = page?.profile ?? entity;
  const counts = page?.profile.counts;
  const viewport = useWindowDimensions();
  const columns = viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2;
  const grid = useProductGrid(columns);
  // A store shows its products in the market grid (2026-10-20); a creator keeps the list.
  const storeProducts = !creator && tab === "product" ? (page?.items ?? []).filter((item) => item.type === "product") : null;
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { if (shareVisible) setShareVisible(false); else onBack(); return true; });
    return () => subscription.remove();
  }, [onBack, shareVisible]);
  const readStatus = directory.state.status === "loading" ? <ActivityIndicator accessibilityLabel={copy.loading} color={colors.ink} />
    : directory.state.status === "error" ? <View style={styles.state}><Text style={styles.body}>{copy.unavailable}</Text><Pressable accessibilityRole="button" onPress={directory.retry} style={styles.retry}><Text style={styles.label}>{copy.retry}</Text></Pressable></View> : null;
  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={[styles.hero, creator && styles.creatorHero]}>
        {!creator && profile.imageUrl ? <Image accessibilityLabel={`${profile.title}店铺图片`} source={{ uri: profile.imageUrl }} resizeMode="cover" style={styles.heroImage} /> : null}
        <View pointerEvents="none" style={styles.shade} />
        <Pressable accessibilityLabel={backLabel} accessibilityRole="button" onPress={onBack} style={[styles.heroAction, styles.back]}><AppIcon name="back" color={colors.inverse} size={20} /></Pressable>
        <Pressable accessibilityLabel="分享" accessibilityRole="button" onPress={() => setShareVisible(true)} style={[styles.heroAction, styles.share]}><AppIcon name="share" color={colors.inverse} size={20} /></Pressable>
        {!creator ? <View style={styles.heroCopy}>{profile.badge ? <Text style={styles.heroBadge}>{profile.badge}</Text> : null}<Text accessibilityRole="header" style={styles.heroTitle}>{profile.title}</Text>{profile.subtitle ? <Text style={styles.heroMeta}>{profile.subtitle}</Text> : null}</View> : null}
      </View>
      {creator ? <View style={styles.creatorSummary}>
        <View style={styles.creatorIdentity}>
          {profile.imageUrl ? <Image accessibilityLabel={`${profile.title}头像`} source={{ uri: profile.imageUrl }} style={styles.avatar} /> : <View style={styles.avatarPlaceholder}><Text style={styles.avatarLetter}>{profile.title.slice(0, 1)}</Text></View>}
          <View style={styles.identityCopy}><Text accessibilityRole="header" style={styles.title}>{profile.title}</Text>{profile.badge ? <Text style={styles.meta}>{profile.badge}</Text> : null}</View>
        </View>
        <Text style={styles.body}>{profile.subtitle || (page ? copy.creatorIntroductionMissing : copy.creatorIntroductionUnavailable)}</Text>
        <View style={styles.stats}>{([{ label: "作品", value: counts?.works }, { label: "粉丝", value: counts?.followers }, { label: "商品", value: counts?.products }]).map(({ label, value }) => <View key={label} style={styles.stat}><Text style={styles.statValue}>{value == null ? "—" : value.toLocaleString("zh-CN")}</Text><Text style={styles.meta}>{label}</Text></View>)}</View>
        <Pressable accessibilityRole="button" onPress={() => setShareVisible(true)} style={styles.shareProfile}><Text style={styles.inverseLabel}>分享主页</Text></Pressable>
        <View style={styles.tabs}>{([{ key: "content", label: "作品" }, { key: "product", label: "商品" }, { key: "about", label: "介绍" }] as const).map((item) => <Pressable key={item.key} accessibilityRole="button" accessibilityState={{ selected: tab === item.key }} onPress={() => setTab(item.key)} style={[styles.tab, tab === item.key && styles.activeTab]}><Text style={tab === item.key ? styles.label : styles.meta}>{item.label}</Text></Pressable>)}</View>
      </View> : <View style={styles.about}><Text style={styles.heading}>店铺介绍</Text><Text style={styles.body}>{profile.subtitle || "店铺还未填写介绍。"}</Text></View>}
      {tab === "about" ? <View style={styles.about}><Text style={styles.heading}>关于创作者</Text>{readStatus ?? <Text style={styles.body}>{profile.subtitle || (page ? copy.creatorIntroductionMissing : copy.creatorIntroductionUnavailable)}</Text>}</View> : <View style={styles.results}>
        <Text accessibilityRole="header" style={styles.heading}>{tab === "content" ? "作品" : "商品"}</Text>
        {readStatus}
        {directory.state.status === "empty" ? <Text style={styles.empty}>{tab === "content" ? copy.noWorks : copy.noProducts}</Text> : null}
        {storeProducts ? <View onLayout={grid.onLayout}>{rowsOf(storeProducts, columns).map((row) => <MarketProductRow key={row[0]!.id} single={columns === 1}>{row.map((item) => <MarketProductCard key={item.id}
          name={item.title} imageUrl={item.imageUrl} storeName={profile.title} showStore={false} price={item.product ? formatMarketPrice(item.product.basePrice, item.product.currency) : ""}
          customizable={item.product?.customizable ?? false} width={grid.cardWidth} onOpen={() => onOpenProduct?.(item.target.resourceId)} />)}</MarketProductRow>)}</View> : null}
        {storeProducts ? null : page?.items.filter((item) => item.type === tab).map((item) => <Pressable key={`${item.type}:${item.id}`} accessibilityRole="button" accessibilityLabel={`查看${item.type === "content" ? "作品" : "商品"}${item.title}`} disabled={item.type === "content" ? !onOpenContent : !onOpenProduct} onPress={() => item.type === "content" ? onOpenContent?.(item.contentId ?? item.target.resourceId) : onOpenProduct?.(item.target.resourceId)} style={({ pressed }) => [styles.result, pressed && styles.pressed]}>
          {item.imageUrl ? <Image accessibilityLabel={`${item.title}图片`} source={{ uri: item.imageUrl }} style={styles.resultImage} /> : <View style={styles.resultPlaceholder}><Text style={styles.meta}>IDO</Text></View>}
          <View style={styles.resultCopy}><Text style={styles.heading}>{item.title}</Text>{item.subtitle ? <Text style={styles.meta}>{item.subtitle}</Text> : null}{item.product ? <Text style={styles.heading}>{item.product.currency === "CNY" ? "¥" : `${item.product.currency} `}{item.product.basePrice.toLocaleString("zh-CN")}</Text> : null}</View>
          <AppIcon name="chevron-right" color={colors.muted} size={16} />
        </Pressable>)}
        {directory.pageFailure ? <Text accessibilityRole="alert" style={styles.meta}>更多结果加载失败，请重试。</Text> : null}
        {page?.nextCursor && !page.capped ? <Pressable accessibilityRole="button" disabled={directory.loadingMore} onPress={directory.loadMore} style={styles.more}><Text style={styles.label}>{directory.loadingMore ? "正在加载…" : "加载更多"}</Text></Pressable> : null}
      </View>}
    </ScrollView>
    <ShareSheet title={profile.title} visible={shareVisible} onClose={() => setShareVisible(false)} />
  </View>;
}

function rowsOf<T>(items: readonly T[], columns: number): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += columns) rows.push(items.slice(index, index + columns));
  return rows;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas }, content: { paddingBottom: spacing.lg },
  hero: { minHeight: 216, justifyContent: "flex-end", backgroundColor: colors.ink }, creatorHero: { minHeight: 166 },
  heroImage: { ...StyleSheet.absoluteFill, width: undefined, height: undefined }, shade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: brandGradients.story },
  heroAction: { position: "absolute", top: spacing.xs, width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.imageShadeStrong, alignItems: "center", justifyContent: "center" }, back: { left: spacing.xs }, share: { right: spacing.xs },
  heroCopy: { padding: spacing.md, paddingTop: 84, gap: spacing.xs }, heroBadge: { ...typography.label, color: colors.inverseMuted }, heroTitle: { ...typography.title, color: colors.inverse }, heroMeta: { ...typography.small, color: colors.inverseMuted },
  creatorSummary: { backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, marginTop: -spacing.lg, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  creatorIdentity: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginTop: -spacing.xxl }, identityCopy: { flex: 1, minWidth: 0, paddingTop: spacing.xl },
  avatar: { width: 86, height: 86, borderRadius: radii.pill, borderWidth: 3, borderColor: colors.surface, backgroundColor: colors.softFill }, avatarPlaceholder: { width: 86, height: 86, borderRadius: radii.pill, borderWidth: 3, borderColor: colors.surface, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" }, avatarLetter: { ...typography.title, color: colors.ink },
  title: { ...typography.title, color: colors.ink }, heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.muted, marginTop: spacing.sm }, meta: { ...typography.small, color: colors.muted }, label: { ...typography.label, color: colors.ink }, inverseLabel: { ...typography.label, color: colors.inverse },
  stats: { flexDirection: "row", marginVertical: spacing.md }, stat: { flex: 1, alignItems: "center", flexDirection: "row", justifyContent: "center", gap: spacing.xs }, statValue: { ...typography.heading, color: colors.ink },
  shareProfile: { minHeight: touchTargets.minimum, backgroundColor: colors.ink, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  tabs: { flexDirection: "row", marginTop: spacing.md }, tab: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" }, activeTab: { borderBottomWidth: 2, borderBottomColor: colors.ink },
  about: { margin: spacing.md, marginBottom: 0, padding: spacing.md, minHeight: 116, borderRadius: radii.xl, backgroundColor: colors.surface }, results: { padding: spacing.md, gap: spacing.sm },
  state: { alignItems: "center", padding: spacing.lg }, empty: { ...typography.body, color: colors.muted, textAlign: "center", padding: spacing.xl }, retry: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.md },
  result: { minHeight: 104, borderRadius: radii.md, padding: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm }, resultImage: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.softFill }, resultPlaceholder: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" }, resultCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  more: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.xl, alignSelf: "center", borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center" }, pressed: { opacity: 0.65 },
});
