import { useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import type { AgentTask, SystemModel } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { useCommerceCart } from "../commerce/useCommerceReads";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation";
import type { CommerceCartItem } from "../../shared/commerce/commerceTypes";

function DesignChoice({ client, task, selected, disabled, onSelect }: {
  client: AgentWorkspaceClient | null; task: AgentTask; selected: boolean; disabled: boolean; onSelect: () => void;
}) {
  const image = useCanvasImage(client, task, task.assets.find(asset => asset.kind === "design")?.id);
  return <Pressable accessibilityRole="button" accessibilityLabel={`${copy.selectDesign} · ${task.updatedAt}`} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={() => { onSelect(); if (image.error) image.retry(); }} style={[styles.work, selected && styles.selected]}>
    <View style={styles.workImageWrap}>
      {image.preview ? <Image onError={image.onImageError} accessibilityLabel={copy.design} source={{ uri: image.preview.dataUri }} resizeMode="cover" style={styles.workImage} /> : <View accessibilityLabel={image.error ?? copy.imageLoading} style={styles.imageState}>{image.loading ? <ActivityIndicator color={colors.muted} /> : <OutlineIcon name="refund" />}</View>}
      <View style={[styles.selectMark, selected && styles.selectMarkActive]}><AppIcon color={selected ? colors.inverse : colors.ink} name={selected ? "check" : "plus"} size={15} /></View>
    </View>
    <View style={styles.workFooter}><Text style={styles.title}>{copy.design}</Text><Text style={styles.workAction}>{image.error ? copy.retryImage : selected ? copy.selected : copy.selectDesign}</Text></View>
  </Pressable>;
}

/** The original three tabs and two-column cards also own the real account data. */
export function CanvasDisplayControls({ client, designs, selectedDesign, onSelectDesign, disabled, moreWorks, onCreate, onMarket, onOpenAccount, onOpenProduct }: {
  client: AgentWorkspaceClient | null; designs: readonly AgentTask[]; selectedDesign: AgentTask | null; onSelectDesign: (id: string) => void;
  disabled: boolean; moreWorks?: () => void; onCreate: () => void;
  onMarket: () => void; onOpenAccount: () => void; onOpenProduct?: (id: string) => void;
}) {
  const [tab, setTab] = useState(0);
  const cart = useCommerceCart();
  const layout = resolveMobileLayoutPolicy(useWindowDimensions());
  const cartItems = cart.state.status === "content" ? cart.state.data.items : [];
  const counts = [designs.length, 0, cart.state.status === "content" || cart.state.status === "empty" ? cartItems.length : "—"];
  const columns = layout.isLargeText ? 1 : 2;
  return <><View accessibilityRole="tablist" style={styles.tabs}>{[copy.source, copy.favorites, copy.cart].map((name, index) => <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: tab === index }} onPress={() => setTab(index)} style={[styles.tab, tab === index && styles.activeTab]}><Text style={[styles.tabText, tab === index && styles.activeText]}>{name}</Text><Text style={[styles.count, tab === index && styles.activeText]}>{counts[index]}</Text></Pressable>)}</View>
    {tab === 0 ? <FlatList<AgentTask> key={`works-${columns}`} style={styles.scroll} contentContainerStyle={styles.content} data={designs} numColumns={columns} keyExtractor={task => task.id}
      columnWrapperStyle={columns === 2 ? styles.workRow : undefined} initialNumToRender={4} windowSize={3}
      renderItem={({ item }) => <View style={[styles.cell, columns === 1 && styles.cellLargeText]}><DesignChoice client={client} task={item} selected={selectedDesign?.id === item.id} disabled={disabled} onSelect={() => onSelectDesign(item.id)} /></View>}
      ListEmptyComponent={<View style={styles.empty}><Text style={styles.body}>{copy.noDesign}</Text><Pressable accessibilityRole="button" onPress={onCreate} style={styles.choice}><Text style={styles.title}>{copy.create}</Text></Pressable></View>}
      ListFooterComponent={moreWorks ? <Pressable accessibilityRole="button" onPress={moreWorks} style={styles.choice}><Text style={styles.body}>{copy.moreWorks}</Text></Pressable> : null} />
      : tab === 1 ? <View style={styles.empty}><Text style={styles.body}>{copy.noFavorites}</Text></View>
      : <FlatList<CommerceCartItem> key={`cart-${columns}`} style={styles.scroll} contentContainerStyle={styles.content} data={cartItems} numColumns={columns} keyExtractor={item => item.id}
        columnWrapperStyle={columns === 2 ? styles.workRow : undefined}
        renderItem={({ item }) => <View style={[styles.cell, columns === 1 && styles.cellLargeText]}><Pressable accessibilityRole="button" accessibilityLabel={`${copy.openProduct}：${item.product?.name ?? copy.cart}`} onPress={() => onOpenProduct?.(item.productId)} style={styles.work}>
          <View style={styles.workImageWrap}>{item.product?.coverUrl ? <Image source={{ uri: item.product.coverUrl }} style={styles.workImage} /> : <View style={styles.imageState}><AppIcon name="cart" color={colors.muted} size={24} /></View>}</View>
          <View style={styles.workFooter}><Text numberOfLines={1} style={styles.title}>{item.product?.name ?? copy.cart}</Text><Text style={styles.workAction}>{item.product ? formatCommerceMoney(item.product.basePrice, item.product.currency) : copy.openProduct}</Text></View>
        </Pressable></View>}
        ListEmptyComponent={<View style={styles.empty}>{cart.state.status === "loading" ? <ActivityIndicator color={colors.muted} /> : <>
          <Text style={styles.body}>{cart.state.status === "empty" ? copy.emptyCart : cart.state.status === "content" ? "" : cart.state.message}</Text>
          <Pressable accessibilityRole="button" onPress={cart.state.status === "empty" ? onMarket : cart.state.status === "authentication-required" ? onOpenAccount : cart.retry} style={styles.choice}><Text style={styles.title}>{cart.state.status === "empty" ? copy.openProduct : copy.retryRead}</Text></Pressable>
        </>}</View>} />}
  </>;
}

export function CanvasModelSettings({ models, modelId, onSelectModel, scene, onScene, disabled, credits, moreModels }: {
  models: readonly SystemModel[]; modelId: string | null; onSelectModel: (id: string | null) => void;
  scene: string; onScene: (value: string) => void; disabled: boolean; credits?: number;
  moreModels?: () => void;
}) {
  return <View style={styles.settings}>
      <Text style={styles.title}>{copy.model}</Text>
      <View style={styles.choices}>{models.map(model => <Pressable accessibilityRole="button" accessibilityState={{ selected: modelId === model.id, disabled }} disabled={disabled} key={model.id} onPress={() => onSelectModel(model.id)} style={[styles.choice, modelId === model.id && styles.selected]}><Text style={styles.body}>{model.title}</Text></Pressable>)}
        <Pressable accessibilityRole="button" accessibilityState={{ selected: modelId === null, disabled }} disabled={disabled} onPress={() => onSelectModel(null)} style={[styles.choice, modelId === null && styles.selected]}><Text style={styles.body}>{copy.noModel}</Text></Pressable>
      </View>
      {moreModels ? <Pressable accessibilityRole="button" onPress={moreModels} style={styles.choice}><Text style={styles.body}>{copy.moreModels}</Text></Pressable> : null}
      <Text style={styles.title}>{copy.scene}</Text>
      <TextInput accessibilityLabel={copy.scene} value={scene} onChangeText={onScene} editable={!disabled} multiline maxLength={1000} placeholder={copy.scenePlaceholder} placeholderTextColor={colors.muted} style={styles.input} />
      {credits !== undefined ? <Text style={styles.body}>{copy.price(credits)}</Text> : null}
    </View>;
}
const styles = StyleSheet.create({
  scroll: { flex: 1 }, content: { paddingTop: 8, paddingBottom: 10 },
  tabs: { flexDirection: "row", backgroundColor: colors.surface, borderRadius: radii.pill, padding: spacing.xxs, marginTop: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  tab: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", alignContent: "center", justifyContent: "center", borderRadius: radii.pill, flexDirection: "row", gap: spacing.xxs, flexWrap: "wrap" },
  tabText: { ...typography.label, color: colors.muted }, count: { ...typography.utility, color: colors.muted },
  activeTab: { backgroundColor: colors.ink }, activeText: { color: colors.inverse },
  settings: { borderRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.sm, gap: spacing.xs },
  title: { ...typography.small, fontWeight: "800", color: colors.ink }, heading: { ...typography.heading, color: colors.ink },
  body: { ...typography.small, color: colors.secondaryInk }, choices: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  choice: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, justifyContent: "center", borderWidth: 1, borderColor: colors.line, borderRadius: radii.pill, backgroundColor: colors.surface },
  selected: { borderColor: colors.ink, borderWidth: 2 },
  input: { ...typography.small, color: colors.ink, textAlignVertical: "top", minHeight: 64, borderRadius: radii.md, padding: spacing.xs, borderWidth: 1, borderColor: colors.line },
  workRow: { gap: 8, marginBottom: 8 }, cell: { width: "48.8%" }, cellLargeText: { width: "100%", marginBottom: spacing.sm },
  work: { borderRadius: 18, backgroundColor: colors.surface, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, flex: 1 },
  workImageWrap: { width: "100%", aspectRatio: 1.14, backgroundColor: colors.softFill }, workImage: { width: "100%", height: "100%" },
  imageState: { flex: 1, alignItems: "center", justifyContent: "center" },
  selectMark: { position: "absolute", right: 8, top: 8, width: 28, height: 28, borderRadius: 14, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center" },
  selectMarkActive: { backgroundColor: colors.ink }, workFooter: { minHeight: 54, padding: 9 }, workAction: { ...typography.utility, color: colors.ink, fontWeight: "900", marginTop: spacing.xxs },
  empty: { flex: 1, minHeight: 150, alignItems: "center", justifyContent: "center", padding: spacing.md, gap: spacing.sm },
});
