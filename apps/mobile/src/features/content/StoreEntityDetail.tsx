import { useEffect, useState } from "react";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { PUBLIC_ENTITY_SEARCH_MAX, type PublicEntitySort } from "../../shared/content/publicEntityTypes.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid.ts";
import { publicEntityCopy as copy } from "../../shared/messages/publicEntity.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { formatMarketPrice, MarketProductCard, MarketProductRow } from "../market/MarketProductCard.tsx";
import type { PublicEntitySummary } from "./contentAuthorSummary.ts";
import { useCreatorFollow } from "./useCreatorFollow.ts";
import { usePublicEntity } from "./usePublicEntity.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { getPublicStoreCompliance, type PublicStoreCompliance } from "../../shared/account/trustRepository.ts";

type Tab = "product" | "content" | "about";

/** A store's page (user-approved 2026-11-03): product-page line icons, follow beside the name,
 * tappable product/work counts, product/work/about tabs, product order and in-store search. */
export function StoreEntityDetail({ entity, onBack, onOpenContent, onOpenProduct, backLabel }: {
  readonly entity: PublicEntitySummary;
  readonly onBack: () => void;
  readonly onOpenContent?: (id: string) => void;
  readonly onOpenProduct?: (id: string) => void;
  readonly backLabel: string;
}) {
  const [tab, setTab] = useState<Tab>("product");
  const [sort, setSort] = useState<PublicEntitySort>("popular");
  const [searching, setSearching] = useState(false);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [shareVisible, setShareVisible] = useState(false);
  const [compliance, setCompliance] = useState<PublicStoreCompliance | null>(null);
  const directory = usePublicEntity("store", entity.id, tab === "content" ? "content" : "product", { sort, q: query });

  useEffect(() => {
    if (mobileApiConfiguration.status !== "configured") return;
    let active = true;
    void getPublicStoreCompliance(mobileApi, entity.id).then(data => {
      if (active) setCompliance(data);
    });
    return () => { active = false; };
  }, [entity.id]);
  const page = directory.state.status === "content" || directory.state.status === "empty" ? directory.state.data : null;
  // Keep the last profile while another order, tab or keyword loads, so the header does not blink.
  const pageProfileKey = page ? JSON.stringify(page.profile) : null;
  const [cachedProfile, setCachedProfile] = useState<{ readonly key: string; readonly value: NonNullable<typeof page>["profile"] } | null>(
    () => (page && pageProfileKey ? { key: pageProfileKey, value: page.profile } : null),
  );
  if (page && pageProfileKey && cachedProfile?.key !== pageProfileKey) {
    setCachedProfile({ key: pageProfileKey, value: page.profile });
  }
  const profile = page?.profile ?? cachedProfile?.value ?? null;
  const follow = useCreatorFollow(profile?.creatorId ?? null, profile?.viewer.following ?? false, page?.profile ?? null, directory.refresh);
  const viewport = useWindowDimensions();
  const columns = viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2;
  const grid = useProductGrid(columns);
  const closeSearch = () => { setSearching(false); setDraft(""); setQuery(""); };
  // Tabs stay mounted while hidden (2026-11-09): only the visible one answers the Android back button.
  const backActive = useScreenActivity();
  useEffect(() => {
    if (!backActive) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (shareVisible) setShareVisible(false); else if (searching) closeSearch(); else onBack();
      return true;
    });
    return () => subscription.remove();
  });
  const submitSearch = () => { setQuery(draft.trim()); setTab("product"); };
  const title = profile?.title ?? entity.title, subtitle = profile?.subtitle || entity.subtitle, imageUrl = profile?.imageUrl ?? entity.imageUrl;
  const counts = profile?.counts;
  const products = tab === "product" ? (page?.items ?? []).filter(item => item.type === "product") : [];
  const works = tab === "content" ? (page?.items ?? []).filter(item => item.type === "content") : [];
  const readStatus = directory.state.status === "loading" ? <CardsSkeleton label={copy.loading} count={4} imageHeight={140} style={{ marginTop: spacing.sm }} />
    : directory.state.status === "error" ? <View style={styles.state}><Text style={styles.body}>{copy.unavailable}</Text>
      <Pressable accessibilityRole="button" onPress={directory.retry} style={styles.retry}><Text style={styles.label}>{copy.retry}</Text></Pressable></View> : null;

  return <View style={styles.screen}>
    <View style={styles.header}>
      <Pressable accessibilityLabel={backLabel} accessibilityRole="button" onPress={searching ? closeSearch : onBack} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><OutlineIcon name="back" size={24} /></Pressable>
      {searching ? <View style={styles.searchBox}>
        <OutlineIcon name="search" size={18} color={colors.muted} />
        <TextInput autoFocus accessibilityLabel={copy.search} placeholder={copy.searchPlaceholder} placeholderTextColor={colors.quiet} maxLength={PUBLIC_ENTITY_SEARCH_MAX}
          returnKeyType="search" value={draft} onChangeText={setDraft} onSubmitEditing={submitSearch} style={styles.searchInput} />
        {draft ? <Pressable accessibilityLabel={copy.clearSearch} accessibilityRole="button" hitSlop={touchTargets.compactIconHitSlop} onPress={() => { setDraft(""); setQuery(""); }}><OutlineIcon name="close" size={16} color={colors.muted} /></Pressable> : null}
      </View> : <View style={styles.headerActions}>
        <Pressable accessibilityLabel={copy.search} accessibilityRole="button" onPress={() => setSearching(true)} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><OutlineIcon name="search" size={24} /></Pressable>
        <Pressable accessibilityLabel="分享" accessibilityRole="button" onPress={() => setShareVisible(true)} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><OutlineIcon name="productShare" size={24} /></Pressable>
      </View>}
    </View>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <View style={styles.summary}>
        <View style={styles.identity}>
          {imageUrl ? <Image accessibilityLabel={`${title}头像`} source={{ uri: imageUrl }} style={styles.avatar} />
            : <View style={styles.avatar}><Text style={styles.avatarLetter}>{title.slice(0, 1)}</Text></View>}
          <View style={styles.identityCopy}>
            <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
            <View style={styles.tagRow}>
              <Text style={styles.tag}>{copy.storeLabel}</Text>
              {compliance?.qualification_verified ? (
                <Pressable accessibilityRole="button" onPress={() => setTab("about")} style={styles.verifiedTag}>
                  <Text style={styles.verifiedTagText}>已核验 ›</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          {follow.available ? <Pressable accessibilityRole="button" accessibilityLabel={follow.following ? copy.unfollowStore : copy.followStore}
            accessibilityState={{ selected: follow.following, busy: follow.busy, disabled: follow.busy }} disabled={follow.busy} onPress={() => void follow.toggle()}
            style={({ pressed }) => [styles.follow, follow.following && styles.following, (pressed || follow.busy) && styles.pressed]}>
            <Text style={follow.following ? styles.label : styles.inverseLabel}>{follow.following ? copy.following : `＋ ${copy.follow}`}</Text>
          </Pressable> : null}
        </View>
        {follow.error ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{follow.error}</Text> : null}
        <View style={styles.statsInline}>
          {([["product", copy.tabs.product, counts?.products], ["content", copy.tabs.content, counts?.works]] as const).map(([target, label, value], index) =>
            <View key={target} style={styles.statInlineGroup}>
              {index > 0 ? <Text style={styles.statDot}>·</Text> : null}
              <Pressable accessibilityRole="button" accessibilityLabel={`${label} ${value ?? "—"}`} onPress={() => setTab(target)} style={({ pressed }) => [styles.statInlineBtn, pressed && styles.pressed]}>
                <Text style={styles.statInlineValue}>{value == null ? "—" : value.toLocaleString("zh-CN")}</Text>
                <Text style={styles.statInlineLabel}>{label}</Text>
              </Pressable>
            </View>)}
          <Text style={styles.statDot}>·</Text>
          <View style={styles.statInlineBtn}>
            <Text style={styles.statInlineValue}>{counts?.followers == null ? "—" : counts.followers.toLocaleString("zh-CN")}</Text>
            <Text style={styles.statInlineLabel}>粉丝</Text>
          </View>
        </View>
        {subtitle && tab !== "about" ? <Text numberOfLines={2} style={styles.body}>{subtitle}</Text> : null}
        <View accessibilityRole="tablist" style={styles.tabs}>{(["product", "content", "about"] as const).map(key =>
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} onPress={() => setTab(key)} style={styles.tab}>
            <Text style={tab === key ? styles.label : styles.meta}>{copy.tabs[key]}</Text>
            {tab === key ? <View style={styles.tabIndicator} /> : null}
          </Pressable>)}</View>
      </View>
      {tab === "about" ? <View style={styles.aboutWrap}>
        <View style={styles.about}><Text style={styles.heading}>{copy.storeAbout}</Text><Text style={styles.body}>{subtitle || copy.storeIntroductionMissing}</Text></View>
        {compliance ? (
          <View style={styles.about}>
            <Text style={styles.heading}>经营主体与资质公示</Text>
            <View style={styles.complianceRow}><Text style={styles.meta}>核验状态</Text><Text style={styles.label}>{compliance.qualification_verified ? "平台已核验 · 有效营业中" : "核验更新中"}</Text></View>
            <View style={styles.complianceRow}><Text style={styles.meta}>主体类型</Text><Text style={styles.label}>{compliance.entity_type === "sole_proprietor" ? "个体工商户" : compliance.entity_type === "company" ? "企业主体" : "商家主体"}</Text></View>
            {compliance.entity_name ? <View style={styles.complianceRow}><Text style={styles.meta}>登记主体</Text><Text style={styles.label}>{compliance.entity_name}</Text></View> : null}
            {compliance.masked_credit_code ? <View style={styles.complianceRow}><Text style={styles.meta}>信用代码</Text><Text style={styles.label}>{compliance.masked_credit_code}</Text></View> : null}
            {compliance.qualification_expires_at ? <View style={styles.complianceRow}><Text style={styles.meta}>资质有效期至</Text><Text style={styles.label}>{formatStoreQualificationExpiry(compliance.qualification_expires_at)}</Text></View> : null}
          </View>
        ) : null}
      </View> : <View style={styles.results}>
        {tab === "product" ? <View style={styles.sortRow}>
          {(["popular", "newest"] as const).map(value => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: sort === value }} onPress={() => setSort(value)} style={styles.sortButton}>
            <Text style={sort === value ? styles.label : styles.meta}>{copy.sorts[value]}</Text></Pressable>)}
          <Pressable accessibilityRole="button" accessibilityLabel={sort === "price_asc" ? copy.priceDescending : copy.priceAscending} accessibilityState={{ selected: sort === "price_asc" || sort === "price_desc" }}
            onPress={() => setSort(sort === "price_asc" ? "price_desc" : "price_asc")} style={styles.sortButton}>
            <Text style={sort === "price_asc" || sort === "price_desc" ? styles.label : styles.meta}>{copy.sorts.price} {sort === "price_asc" ? "↑" : sort === "price_desc" ? "↓" : "↕"}</Text></Pressable>
          {query ? <Pressable accessibilityRole="button" accessibilityLabel={copy.clearSearch} onPress={closeSearch} style={styles.queryChip}><Text numberOfLines={1} style={[styles.meta, styles.queryChipText]}>“{query}”</Text><OutlineIcon name="close" size={14} color={colors.muted} /></Pressable> : null}
        </View> : null}
        {readStatus}
        {directory.state.status === "empty" ? <Text style={styles.empty}>{tab === "content" ? copy.noWorks : query ? copy.searchEmpty : copy.noProducts}</Text> : null}
        {products.length ? <View onLayout={grid.onLayout}>{rowsOf(products, columns).map(row => <MarketProductRow key={row[0]!.id} single={columns === 1}>{row.map(item => <MarketProductCard key={item.id}
          name={item.title} imageUrl={item.imageUrl} storeName={title} showStore={false} price={item.product ? formatMarketPrice(item.product.basePrice, item.product.currency) : ""}
          customizable={item.product?.customizable ?? false} width={grid.cardWidth} productId={item.target.resourceId} onOpen={() => onOpenProduct?.(item.target.resourceId)} />)}</MarketProductRow>)}</View> : null}
        {works.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`查看作品${item.title}`} disabled={!onOpenContent} onPress={() => onOpenContent?.(item.contentId ?? item.target.resourceId)} style={({ pressed }) => [styles.result, pressed && styles.pressed]}>
          {item.imageUrl ? <RemoteImage uri={item.imageUrl} label={`${item.title}图片`} usage="thumbnail" resizeMode="cover" style={styles.resultImage} /> : <View style={styles.resultImage} />}
          <View style={styles.resultCopy}><Text numberOfLines={2} style={styles.heading}>{item.title}</Text>{item.subtitle ? <Text numberOfLines={2} style={styles.meta}>{item.subtitle}</Text> : null}{item.product ? <Text style={styles.heading}>{formatMoney(item.product.basePrice, item.product.currency)}</Text> : null}</View>
        </Pressable>)}
        {directory.pageFailure ? <Text accessibilityRole="alert" style={styles.meta}>更多结果加载失败，请重试。</Text> : null}
        {page?.nextCursor && !page.capped ? <Pressable accessibilityRole="button" disabled={directory.loadingMore} onPress={directory.loadMore} style={styles.more}><Text style={styles.label}>{directory.loadingMore ? "正在加载…" : "加载更多"}</Text></Pressable> : null}
      </View>}
    </ScrollView>
    <ShareSheet title={title} visible={shareVisible} onClose={() => setShareVisible(false)} />
  </View>;
}

export function formatStoreQualificationExpiry(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("9999-")) return "长期有效";
  return trimmed.slice(0, 10);
}

function rowsOf<T>(items: readonly T[], columns: number): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += columns) rows.push(items.slice(index, index + columns));
  return rows;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  header: { minHeight: touchTargets.minimum + spacing.xs, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs, paddingHorizontal: spacing.xs, backgroundColor: colors.surface },
  headerActions: { flexDirection: "row", gap: spacing.xs },
  headerButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  searchBox: { flex: 1, minHeight: 38, flexDirection: "row", alignItems: "center", gap: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.raisedSurface, paddingHorizontal: spacing.sm, marginRight: spacing.xs },
  searchInput: { flex: 1, minWidth: 0, ...typography.small, color: colors.ink, paddingVertical: 0 },
  content: { paddingBottom: spacing.lg },
  summary: { backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingTop: spacing.xs },
  identity: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: { width: 64, height: 64, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  avatarLetter: { ...typography.title, color: colors.ink },
  identityCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  tagRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  tag: { ...typography.caption, color: colors.secondaryInk, backgroundColor: colors.softFill, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1, overflow: "hidden" },
  verifiedTag: { backgroundColor: colors.softFill, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1 },
  verifiedTagText: { ...typography.caption, color: colors.secondaryInk, fontWeight: "600" },
  follow: { minWidth: 76, minHeight: 36, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  following: { backgroundColor: colors.softFill },
  notice: { ...typography.small, color: colors.warning, marginTop: spacing.xs },
  title: { ...typography.title, color: colors.ink }, heading: { ...typography.heading, color: colors.ink },
  body: { ...typography.small, color: colors.muted, marginTop: spacing.xs }, meta: { ...typography.small, color: colors.muted },
  label: { ...typography.label, color: colors.ink }, inverseLabel: { ...typography.label, color: colors.inverse },
  statsInline: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.sm },
  statInlineGroup: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  statInlineBtn: { flexDirection: "row", alignItems: "baseline", gap: 3, minHeight: 32, justifyContent: "center" },
  statInlineValue: { ...typography.label, color: colors.ink, fontWeight: "700" },
  statInlineLabel: { ...typography.caption, color: colors.muted },
  statDot: { ...typography.caption, color: colors.quiet },
  tabs: { flexDirection: "row", marginTop: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  tab: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  tabIndicator: { position: "absolute", bottom: 0, width: 28, height: 2.5, borderRadius: 2, backgroundColor: colors.ink },
  sortRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  sortButton: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.xs },
  queryChip: { marginLeft: "auto", maxWidth: 152, minHeight: 30, borderRadius: radii.pill, backgroundColor: colors.surface, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xxs },
  queryChipText: { flexShrink: 1 },
  aboutWrap: { gap: spacing.sm },
  about: { margin: spacing.md, marginBottom: 0, padding: spacing.md, minHeight: 116, borderRadius: radii.xl, backgroundColor: colors.surface },
  complianceRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: spacing.xs, marginTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: spacing.sm },
  results: { padding: spacing.md, paddingTop: spacing.xs, gap: spacing.sm },
  loading: { padding: spacing.lg },
  state: { alignItems: "center", padding: spacing.lg }, empty: { ...typography.body, color: colors.muted, textAlign: "center", padding: spacing.xl },
  retry: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.md },
  result: { minHeight: 104, borderRadius: radii.md, padding: spacing.sm, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  resultImage: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.softFill }, resultCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  more: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.xl, alignSelf: "center", borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center" },
  pressed: { opacity: 0.65 },
});
