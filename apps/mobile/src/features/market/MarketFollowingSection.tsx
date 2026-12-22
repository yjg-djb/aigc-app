import { useState, type ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import type { FollowedStore, FollowingProduct, MarketFollowingSource } from "../../shared/catalog/marketFollowingRepository.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid.ts";
import { publicEntityCopy } from "../../shared/messages/publicEntity.ts";
import { colors, productCards, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";
import { useCreatorFollow } from "../content/useCreatorFollow.ts";
import { marketMessages } from "./marketMessages.ts";
import { formatMarketPrice, MarketProductCard, MarketProductRow } from "./MarketProductCard.tsx";
import { MarketStateCard } from "./MarketStateCard.tsx";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { MarketRetainedPane } from "./MarketRetainedPane.tsx";
import { MarketList } from "./MarketList.tsx";
import { MarketRefreshNotice } from "./MarketRefreshNotice.tsx";
import { useMarketFollowing } from "./useMarketFollowing.ts";

const copy = marketMessages.following;

type FollowingSectionProps = {
  readonly onOpenStore: (store: FollowedStore) => void;
  readonly onOpenProduct: (id: string) => void;
  readonly onFindStores: () => void;
  readonly header?: ReactNode;
};

/** Each source retains its visited list; the shared stores snapshot remains owned by the data cache. */
export function MarketFollowingSection(props: FollowingSectionProps) {
  const [source, setSource] = useState<MarketFollowingSource>("stores");
  return <View style={styles.panes}>{(["stores", "favorites"] as const).map(value =>
    <MarketRetainedPane key={value} selected={source === value}>
      <FollowingSourceList {...props} source={value} onSource={setSource} />
    </MarketRetainedPane>)}</View>;
}

function FollowingSourceList({ source, onSource, header, onOpenStore, onOpenProduct, onFindStores }: FollowingSectionProps & {
  readonly source: MarketFollowingSource; readonly onSource: (value: MarketFollowingSource) => void;
}) {
  const [allVisible, setAllVisible] = useState(false);
  const following = useMarketFollowing(source, true);
  const active = useScreenActivity();
  const session = useMobileSession();
  const requestLogin = useLoginRedirect();
  const viewport = useWindowDimensions();
  const columns = viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2;
  const grid = useProductGrid(columns, productCards.gutter * 2);
  const view = following.view;
  const showLoadingSkeleton = useDelayedFlag(view.status === "loading", 220);
  const stores = following.stores;
  const suggestions = following.suggestions;
  const rows: FollowingProduct[][] = [];
  if (view.status === "ready") for (let index = 0; index < view.products.length; index += columns) rows.push(view.products.slice(index, index + columns));
  return <View style={styles.panes}>
    <MarketList<FollowingProduct[]> testID={`market-following-${source}-list`} data={rows} keyExtractor={row => row[0]!.id}
      ListHeaderComponent={<View onLayout={grid.onLayout}>
        {header}
        {view.status !== "signed-out" ? <>
          {stores.length ? <View style={styles.storesCard}>
            <View style={styles.sectionHead}><Text accessibilityRole="header" style={styles.heading}>{copy.stores}</Text>
              <Pressable accessibilityRole="button" onPress={() => setAllVisible(true)} style={styles.more}><Text style={styles.meta}>{copy.all(stores.length)}</Text></Pressable></View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
              {stores.map(store => <Pressable key={store.id} accessibilityRole="button" accessibilityLabel={copy.openStore(store.name)} onPress={() => onOpenStore(store)} style={({ pressed }) => [styles.storeTile, pressed && styles.pressed]}>
                <StoreAvatar store={store} ring={store.newProducts > 0} />
                <Text numberOfLines={1} style={styles.storeName}>{store.name}</Text>
                {store.newProducts > 0 ? <Text numberOfLines={1} style={styles.storeNew}>{copy.newCount(store.newProducts)}</Text> : null}
              </Pressable>)}
              <Pressable accessibilityRole="button" accessibilityLabel={copy.findStores} onPress={onFindStores} style={({ pressed }) => [styles.storeTile, pressed && styles.pressed]}>
                <View style={[styles.avatar, styles.findAvatar]}><Text style={styles.findPlus}>＋</Text></View>
                <Text numberOfLines={1} style={styles.storeQuiet}>{copy.findStores}</Text>
              </Pressable>
            </ScrollView>
          </View> : !following.storesLoading && !following.storesError ? <View style={styles.emptyStores}>
            {suggestions.length ? (
              <Text style={styles.suggestionsHeader}>{copy.suggestions}</Text>
            ) : (
              <Text style={styles.heading}>{copy.emptyTitle}</Text>
            )}
            {suggestions.map(store => <FollowRow key={store.id} store={store} following={false} onOpen={() => onOpenStore(store)} onSettled={following.refresh} />)}
          </View> : null}
          <View accessibilityRole="tablist" style={styles.pillBar}>{(["stores", "favorites"] as const).map(value =>
            <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: source === value }} onPress={() => onSource(value)} style={[styles.pillTab, source === value && styles.pillTabActive]}>
              <Text style={source === value ? styles.pillTextActive : styles.pillText}>{copy.sources[value]}</Text></Pressable>)}</View>
          <MarketRefreshNotice visible={Boolean(following.refreshError && view.status === "ready")} busy={following.refreshing} onRetry={following.retry} />
        </> : null}
      </View>}
      ListEmptyComponent={view.status === "signed-out" ? <MarketStateCard title={copy.signInTitle} body={copy.signInBody} action={copy.signIn}
        onAction={requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn)} />
        : view.status === "loading" ? (
          showLoadingSkeleton ? <CardsSkeleton label={copy.loading} count={4} imageHeight={170} style={styles.loadingSkeleton} /> : null
        )
        : view.status === "error" ? <MarketStateCard alert title={copy.error} body={copy.errorBody} action={marketMessages.retry} onAction={following.retry} />
        : source === "stores" && stores.length === 0 && suggestions.length > 0 ? (
          <Text style={styles.quietEmpty}>关注上方店铺后，最新上架会显示在这里</Text>
        )
        : <MarketStateCard title={source === "stores" ? copy.storesEmpty : copy.favoritesEmpty} action={copy.browseRecommended} onAction={onFindStores} />}
      renderItem={({ item: row }) => <MarketProductRow single={columns === 1}>{row.map(product => <MarketProductCard key={product.id}
        name={product.name} imageUrl={product.coverUrl} storeName={product.storeName} price={formatMarketPrice(product.basePrice, product.currency)}
        customizable={product.customizable} width={grid.cardWidth} badge={source === "stores" && product.isNew ? copy.newBadge : undefined} productId={product.id} onOpen={() => onOpenProduct(product.id)} />)}</MarketProductRow>}
      ItemSeparatorComponent={ProductRowGap}
      ListFooterComponent={view.status === "ready" ? <>
        {following.pageFailure ? <Text accessibilityRole="alert" style={styles.empty}>{copy.moreFailed}</Text> : null}
        {following.capped ? <Text style={styles.empty}>{copy.capped}</Text>
          : view.nextCursor ? <Pressable accessibilityRole="button" disabled={following.loadingMore || following.refreshing} onPress={following.loadMore} style={({ pressed }) => [styles.loadMore, pressed && styles.pressed]}>
            <Text style={styles.label}>{following.loadingMore && !following.refreshing ? copy.loadingMore : copy.more}</Text></Pressable> : null}
      </> : null} />
    <ConsumerSheet visible={active && allVisible} onClose={() => setAllVisible(false)} title={copy.allTitle} expanded>
      <ScrollView contentContainerStyle={styles.sheetList}>
        {stores.map(store => <FollowRow key={store.id} store={store} following onOpen={() => { setAllVisible(false); onOpenStore(store); }} onSettled={following.refresh} />)}
      </ScrollView>
    </ConsumerSheet>
  </View>;
}

function ProductRowGap() { return <View style={styles.rowGap} />; }

function StoreAvatar({ store, ring = false }: { readonly store: FollowedStore; readonly ring?: boolean }) {
  return <View style={[styles.avatar, ring && styles.avatarRing]}>
    {store.logoUrl ? <Image accessible={false} source={{ uri: store.logoUrl }} style={styles.avatarImage} /> : <Text style={styles.avatarLetter}>{store.name.slice(0, 1)}</Text>}
  </View>;
}

/** One store with its follow toggle; the list is reread after each change. */
function FollowRow({ store, following, onOpen, onSettled }: { readonly store: FollowedStore; readonly following: boolean; readonly onOpen: () => void; readonly onSettled: () => Promise<void> }) {
  const follow = useCreatorFollow(store.creatorId, following, store, onSettled);
  return <View style={styles.row}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.openStore(store.name)} onPress={onOpen} style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
      <StoreAvatar store={store} />
      <View style={styles.rowCopy}><Text numberOfLines={1} style={styles.label}>{store.name}</Text><Text style={styles.meta}>{copy.productCount(store.products)}</Text></View>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={follow.following ? publicEntityCopy.unfollowStore : publicEntityCopy.followStore}
      accessibilityState={{ selected: follow.following, busy: follow.busy, disabled: follow.busy }} disabled={follow.busy} onPress={() => void follow.toggle()}
      style={({ pressed }) => [styles.follow, follow.following && styles.followingButton, (pressed || follow.busy) && styles.pressed]}>
      <Text style={follow.following ? styles.label : styles.inverseLabel}>{follow.following ? publicEntityCopy.following : `＋ ${publicEntityCopy.follow}`}</Text>
    </Pressable>
    {follow.error ? <Text accessibilityLiveRegion="polite" style={styles.rowError}>{follow.error}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  panes: { flex: 1 }, rowGap: { height: productCards.gap },
  storesCard: { marginTop: spacing.xs, paddingHorizontal: spacing.sm, paddingTop: spacing.xs, paddingBottom: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heading: { ...typography.heading, fontSize: 15, color: colors.ink }, meta: { ...typography.small, color: colors.muted },
  label: { ...typography.label, color: colors.ink }, inverseLabel: { ...typography.label, color: colors.inverse },
  more: { minHeight: touchTargets.minimum, justifyContent: "center", paddingLeft: spacing.sm },
  strip: { gap: spacing.sm, paddingTop: spacing.xxs },
  storeTile: { width: 64, alignItems: "center", gap: spacing.xxs },
  avatar: { width: 50, height: 50, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", overflow: "hidden", borderWidth: 1.5, borderColor: colors.surface },
  avatarRing: { borderColor: colors.ink },
  avatarImage: { width: "100%", height: "100%" }, avatarLetter: { ...typography.heading, color: colors.ink },
  findAvatar: { backgroundColor: colors.raisedSurface, borderWidth: 1, borderStyle: "dashed", borderColor: colors.strongLine }, findPlus: { ...typography.title, color: colors.muted },
  storeName: { ...typography.caption, color: colors.ink, fontWeight: "600", maxWidth: 64 },
  storeNew: { ...typography.caption, color: colors.muted, fontWeight: "600" }, storeQuiet: { ...typography.caption, color: colors.muted },
  emptyStores: { marginTop: spacing.sm, padding: spacing.md, borderRadius: radii.xl, backgroundColor: colors.surface, gap: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  suggestionsHeader: { ...typography.small, color: colors.muted, fontWeight: "700" },
  pillBar: { flexDirection: "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.sm, marginBottom: spacing.sm },
  pillTab: { minHeight: 34, paddingHorizontal: 14, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, justifyContent: "center", alignItems: "center" },
  pillTabActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  pillText: { ...typography.small, color: colors.secondaryInk, fontWeight: "600" },
  pillTextActive: { ...typography.small, color: colors.inverse, fontWeight: "700" },
  quietEmpty: { ...typography.small, color: colors.quiet, textAlign: "center", paddingVertical: spacing.xl, paddingHorizontal: spacing.lg },
  loadingSkeleton: { marginTop: spacing.sm },
  grid: { gap: productCards.gap },
  empty: { ...typography.body, color: colors.muted, textAlign: "center", padding: spacing.lg },
  loadMore: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.xl, alignSelf: "center", borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center" },
  sheetList: { gap: spacing.xs, paddingBottom: spacing.lg },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xs },
  rowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  rowError: { ...typography.small, color: colors.warning, width: "100%" },
  follow: { minWidth: 76, minHeight: 36, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  followingButton: { backgroundColor: colors.softFill },
  pressed: { opacity: 0.65 },
});
