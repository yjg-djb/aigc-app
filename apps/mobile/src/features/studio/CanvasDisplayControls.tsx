import { useRef } from "react";
import { studioProductCopy } from "../../shared/messages/studioProducts.ts";
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { AgentTask, TryOnSource, TryOnSourceItem, WearableSourceItem } from "../../shared/ai/agentClient/index.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { useDisplayWork } from "./useDisplayWork.ts";
import { tryOnSources } from "../../shared/ai/agentClient/tryOn.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, productCards, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { useTryOnSourceImage } from "./useTryOnSourceImage.ts";
import { AppIcon } from "../../shared/ui/AppIcon";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { savedWorkGestures } from "./savedWorkGestures.ts";
import { useFavoriteProductPreview } from "./useFavoriteProductPreview.ts";

import { useStudioWorkProduct } from "./useStudioWorkProduct.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { StudioProductInformation } from "./StudioProductInformation.tsx";
import { formatMoneyMinor } from "../../shared/commerce/money.ts";
import { classifyStudioCardSelection, type StudioStage } from "./studioSelectionUndo.ts";
import type { StudioFlySource } from "./useStudioFlyIn.ts";

type DisplayItem = TryOnSourceItem | WearableSourceItem;
type Page<T> = { readonly items: readonly T[]; readonly nextAfter: string | null; readonly loading: boolean; readonly error: string | null };
type Catalog<T> = { readonly pages: Readonly<Record<TryOnSource, Page<T>>>; readonly activeSource: TryOnSource;
  readonly activePage: Page<T>; readonly selectedItems: readonly T[]; changeSource(source: TryOnSource): void;
  more(source: TryOnSource): Promise<void>; refresh(): void };
const productKey = (item: DisplayItem) => "productKey" in item ? item.productKey : item.garmentKey;

function DesignChoice({ client, item, work: knownWork, onSelectWork, onManageWork, selected, disabled, onSelect, onSelectFeedback, onOpen, sceneMode, activeStage }: {
  client: AgentWorkspaceClient | null; item: DisplayItem; work?: AgentTask; onSelectWork?: (task: AgentTask) => void;
  selected: boolean; disabled: boolean; onSelect: () => void; onSelectFeedback?: (source: StudioFlySource) => void; onOpen?: () => void; onManageWork?: (id: string, title: string) => void; sceneMode: boolean;
  activeStage: StudioStage;
}) {
  const selectNodeRef = useRef<View | null>(null);
  const singleWork = item.source === "work" && (sceneMode || item.unavailableReason === "AI_TRY_ON_SLOT_UNAVAILABLE") && !!onSelectWork;
  const detail = useDisplayWork(client, singleWork ? item.id : undefined, knownWork);
  const work = singleWork ? detail.task : undefined;
  const favorite = item.source === "favorite";
  const vehicleProduct = item.unavailableReason === "AI_VEHICLE_PRODUCT_READY";
  const catalogProduct = item.source !== "work";
  const productId = item.productId ?? (favorite && item.unavailableReason !== "AI_TRY_ON_SOURCE_UNAVAILABLE" ? item.id : undefined);
  const product = useFavoriteProductPreview(client, catalogProduct ? productId : undefined, item.source === "cart" ? item.variantId : null);
  const workProduct = useStudioWorkProduct(client, item.source === "work" ? item.id : undefined);
  const garmentImage = useTryOnSourceImage(work || catalogProduct ? null : client, item);
  const workImage = useCanvasImage(work ? client : null, work, work?.assets.find(asset => asset.kind === "design")?.id);
  const image = work ? workImage : garmentImage;
  const amount = workProduct.priceMinor === undefined ? undefined : formatMoneyMinor(workProduct.priceMinor);
  const workPrice = amount && workProduct.priceKind === "from" ? studioProductCopy.fromPrice(amount) : amount;
  const unavailable = !singleWork && !vehicleProduct && (item.unavailableReason !== null || item.slot === null);
  const selectVisual = classifyStudioCardSelection({
    activeStage,
    selected,
    unavailable,
    isVehicle: vehicleProduct,
    isSingleWork: singleWork,
  });
  const title = workProduct.name ?? product.name ?? (work && item.unavailableReason ? copy.sceneWork(new Date(work.updatedAt).toLocaleString()) : item.title);
  const unavailableLabel = item.unavailableReason === "AI_TRY_ON_SLOT_UNAVAILABLE" ? copy.slotUnavailable
    : item.unavailableReason === "AI_TRY_ON_VARIANT_REQUIRED" ? copy.variantRequired
      : item.unavailableReason === "AI_TRY_ON_IMAGE_UNAVAILABLE" ? copy.catalogImageUnavailable : copy.sourceUnavailable;
  const manage = item.source === "work" && onManageWork && !disabled ? () => onManageWork(item.id, title) : undefined;
  const blocked = disabled || detail.loading;
  const retryPreview = product.error ? product.retry : image.error ? image.retry : null;
  const select = () => {
    if (detail.error) detail.retry();
    else if (work) onSelectWork?.(work);
    else {
      onSelectFeedback?.({
        node: selectNodeRef.current,
        imageSource: product.cover ? { uri: product.cover } : image.preview?.dataUri ? { uri: image.preview.dataUri } : null,
      });
      onSelect();
    }
  };
  return <View style={styles.work}>
    <Pressable accessibilityRole="button" {...savedWorkGestures(manage)} accessibilityLabel={studioProductCopy.view(title)}
      accessibilityState={{ selected, disabled: disabled || !onOpen }} disabled={disabled || !onOpen} onPress={onOpen} style={({ pressed }) => pressed && styles.pressed}>
    <View style={styles.workImageWrap}>
      {product.cover ? <RemoteImage uri={product.cover} label={title} usage="thumbnail" resizeMode="cover" style={styles.workImage} />
        : image.preview ? <Image onError={image.onImageError} accessibilityLabel={copy.design} source={{ uri: image.preview.dataUri }} resizeMode="cover" fadeDuration={0} style={styles.workImage} /> : <View accessibilityLabel={detail.error ?? (unavailable ? unavailableLabel : image.error ?? copy.imageLoading)} style={styles.imageState}>{image.loading || detail.loading || product.loading ? <ActivityIndicator color={colors.muted} />
          : retryPreview ? <Pressable accessibilityRole="button" accessibilityLabel={`${copy.retryImage} · ${title}`} onPress={event => { event.stopPropagation(); retryPreview(); }} style={styles.previewRetry}><Text style={styles.body}>{copy.retryImage}</Text></Pressable>
            : <Text style={styles.body}>{detail.error ? copy.retryRead : favorite ? copy.catalogImageUnavailable : unavailable ? copy.sourceRemoved : copy.imageLoading}</Text>}</View>}
    </View>
    <StudioProductInformation title={title} storeName={workProduct.storeName ?? product.storeName}
      price={workPrice ?? product.price}
      loading={workProduct.loading || workProduct.priceLoading || product.loading} error={workProduct.priceError || workProduct.error || product.error} onRetry={item.source === "work" ? workProduct.retry : product.retry}>
      {detail.error ? <Text style={styles.workAction}>{detail.error}</Text> : null}
    </StudioProductInformation>
    </Pressable>
    <View pointerEvents="none" style={[styles.cardOutline, selected && styles.selectedOutline]} />
    {selectVisual !== "hidden" ? (
      <Pressable accessibilityRole="checkbox" accessibilityLabel={studioProductCopy.select(title)}
        accessibilityState={{ checked: selected, disabled: blocked }} disabled={blocked} onPress={select} style={({ pressed }) => [styles.selectTarget, pressed && styles.pressed]}>
        <View
          ref={selectNodeRef}
          collapsable={false}
          style={[
            styles.selectMark,
            selectVisual === "selected" && styles.selectMarkActive,
            selectVisual === "muted_switch" && styles.selectMarkMuted,
          ]}
        >
          <AppIcon
            color={selectVisual === "selected" ? colors.inverse : selectVisual === "muted_switch" ? colors.signal : colors.ink}
            name={selectVisual === "selected" ? "check" : "plus"}
            size={15}
          />
        </View>
      </Pressable>
    ) : null}
  </View>;
}

/** The original three tabs and two-column cards also own the real account data. */
export function CanvasDisplayControls<T extends DisplayItem>({ client, catalog, onSelect, onSelectFeedback, works = [], selectedWorkId, selectedProductKey, onSelectWork, onManageWork, onOpenItem, disabled, onCreate, onMarket, onOpenAccount, sceneMode = false, activeStage = "idle" }: {
  client: AgentWorkspaceClient | null; catalog: Catalog<T>; onSelect: (item: T) => void;
  onSelectFeedback?: (source: StudioFlySource) => void;
  disabled: boolean; onCreate: () => void; onMarket: () => void; onOpenAccount: () => void;
  onManageWork?: (id: string, title: string) => void;
  onOpenItem?: (item: T) => void;
  works?: readonly AgentTask[]; selectedWorkId?: string | null; selectedProductKey?: string | null; onSelectWork?: (task: AgentTask) => void;
  sceneMode?: boolean; activeStage?: StudioStage;
}) {
  const layout = resolveMobileLayoutPolicy(useWindowDimensions());
  const tab = tryOnSources.indexOf(catalog.activeSource), page = catalog.activePage;
  const counts = tryOnSources.map(source => catalog.pages[source].loading || catalog.pages[source].error ? "—" : catalog.pages[source].items.length);
  const columns = layout.isLargeText ? 1 : 2;
  const grid = useProductGrid(columns);
  const retry = () => { if (!client) onOpenAccount(); else catalog.refresh(); };
  const sourceTabs = <View accessibilityRole="tablist" style={styles.tabs}>{[copy.source, copy.favorites, copy.cart].map((name, index) => {
    const selected = tab === index;
    return <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected }}
      onPress={() => catalog.changeSource(tryOnSources[index]!)} style={({ pressed }) => [styles.tab, layout.isLargeText && styles.tabLargeText, pressed && styles.pressed]}>
      <View style={styles.tabInner}>
        <View style={styles.tabLabelRow}>
          <Text style={[styles.tabText, selected && styles.activeText]}>{name}</Text>
          <Text style={[styles.count, selected && styles.activeCount]}>{counts[index]}</Text>
        </View>
        {selected ? <View style={styles.tabUnderline} /> : null}
      </View>
    </Pressable>;
  })}</View>;
  return <>{layout.isLargeText ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabScroller}>{sourceTabs}</ScrollView> : sourceTabs}
    <FlatList<T> onLayout={grid.onLayout} key={`${catalog.activeSource}-${columns}`} style={styles.scroll} contentContainerStyle={styles.content} data={page.items} numColumns={columns} keyExtractor={item => item.id}
      columnWrapperStyle={columns === 2 ? styles.workRow : undefined} initialNumToRender={4} windowSize={3}
      renderItem={({ item }) => {
        const work = item.source === "work" && (sceneMode || item.unavailableReason === "AI_TRY_ON_SLOT_UNAVAILABLE") && onSelectWork
          ? works.find(task => task.id === item.id) : undefined;
        return <View style={[{ width: grid.cardWidth }, columns === 1 && styles.cellLargeText]}><DesignChoice client={client} item={item} work={work} onSelectWork={onSelectWork} onManageWork={onManageWork} sceneMode={sceneMode} activeStage={activeStage}
          selected={selectedProductKey ? selectedProductKey === productKey(item) : selectedWorkId ? selectedWorkId === item.id && item.source === "work" : catalog.selectedItems.some(value => productKey(value) === productKey(item))} disabled={disabled}
          onSelect={() => onSelect(item)} onSelectFeedback={onSelectFeedback} onOpen={onOpenItem ? () => onOpenItem(item) : undefined} /></View>;
      }}
      ListEmptyComponent={<View style={styles.empty}>{page.loading && client ? <ActivityIndicator color={colors.muted} /> : <>
        <Text style={styles.body}>{page.error ?? (tab === 0 ? copy.noDesign : tab === 1 ? copy.noFavorites : copy.emptyCart)}</Text>
        {page.error || !client ? <Pressable accessibilityRole="button" onPress={retry} style={styles.choice}><Text style={styles.title}>{copy.retryRead}</Text></Pressable>
          : <Pressable accessibilityRole="button" onPress={tab === 0 ? onCreate : onMarket} style={styles.choice}><Text style={styles.title}>{tab === 0 ? copy.create : copy.browseProducts}</Text></Pressable>}
      </>}</View>}
      ListFooterComponent={page.items.length && page.error ? <Pressable accessibilityRole="button" onPress={() => { void catalog.more(catalog.activeSource); }} style={styles.choice}><Text style={styles.body}>{copy.retryRead}</Text></Pressable>
        : page.nextAfter ? <Pressable accessibilityRole="button" onPress={() => { void catalog.more(catalog.activeSource); }} style={styles.choice}><Text style={styles.body}>{copy.moreWorks}</Text></Pressable> : null} />
  </>;
}

export { CanvasModelSettings } from "./CanvasModelSettings.tsx";
const styles = StyleSheet.create({
  scroll: { flex: 1 }, content: { paddingTop: 8, paddingBottom: 10 },
  tabs: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  tab: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  tabInner: { position: "relative", minHeight: touchTargets.minimum, paddingHorizontal: 2, alignItems: "center", justifyContent: "center" },
  tabLabelRow: { flexDirection: "row", alignItems: "baseline", gap: spacing.xxs },
  tabUnderline: { position: "absolute", left: 4, right: 4, bottom: 0, height: 2.5, borderRadius: 1.5, backgroundColor: colors.ink },
  tabScroller: { flexGrow: 0, flexShrink: 0 },
  tabLargeText: { flex: 0, paddingHorizontal: spacing.md },
  tabText: { ...typography.label, color: colors.muted, fontWeight: "600" },
  count: { ...typography.utility, color: colors.muted, fontWeight: "600" },
  activeText: { color: colors.ink, fontWeight: "800" },
  activeCount: { color: colors.secondaryInk, fontWeight: "700" },
  settings: { borderRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.sm, gap: spacing.xs },
  title: { ...typography.small, fontWeight: "800", color: colors.ink }, heading: { ...typography.heading, color: colors.ink },
  body: { ...typography.small, color: colors.secondaryInk }, choices: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  choice: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, justifyContent: "center", borderWidth: 1, borderColor: colors.line, borderRadius: radii.pill, backgroundColor: colors.surface },
  selected: { borderColor: colors.ink, borderWidth: 2 },
  input: { ...typography.input, color: colors.ink, textAlignVertical: "top", minHeight: 64, borderRadius: radii.md, padding: spacing.xs, borderWidth: 1, borderColor: colors.line },
  workRow: { gap: productCards.gap, marginBottom: productCards.gap }, cellLargeText: { marginBottom: productCards.gap },
  work: { borderRadius: productCards.radius, backgroundColor: colors.surface, overflow: "hidden", flex: 1 },
  cardOutline: { ...StyleSheet.absoluteFill, borderRadius: productCards.radius, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  selectedOutline: { borderColor: colors.ink, borderWidth: 2 },
  workImageWrap: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: colors.softFill }, workImage: { width: "100%", height: "100%" },
  imageState: { flex: 1, alignItems: "center", justifyContent: "center" },
  previewRetry: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, justifyContent: "center" },
  pressed: { opacity: 0.72 },
  selectTarget: { position: "absolute", right: spacing.xs, bottom: spacing.xs, width: touchTargets.minimum, height: touchTargets.minimum, justifyContent: "center", alignItems: "center" },
  selectMark: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.raisedSurface, borderWidth: 1, borderColor: colors.ink, alignItems: "center", justifyContent: "center" },
  selectMarkMuted: { backgroundColor: colors.softFill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  selectMarkActive: { backgroundColor: colors.ink, borderColor: colors.ink }, workFooter: { minHeight: 60, padding: spacing.sm, paddingRight: touchTargets.minimum + spacing.sm }, workAction: { ...typography.utility, color: colors.ink, fontWeight: "900", marginTop: spacing.xxs },
  empty: { flex: 1, minHeight: 150, alignItems: "center", justifyContent: "center", padding: spacing.md, gap: spacing.sm },
});
