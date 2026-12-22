import { useState } from "react";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient/types.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { useStudioWorkProduct } from "../studio/useStudioWorkProduct.ts";
import { useConfirmedWorks, type ConfirmedWorksClient } from "./useConfirmedWorks.ts";
import { confirmedProductCopy as copy } from "../../shared/messages/confirmedProduct.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { colors, productCards, spacing, typography, touchTargets } from "../../shared/theme/tokens.ts";
import { ProfileEmptyState } from "./ProfileEmptyState.tsx";

export function ProfileConfirmedWorks({ binding, onOpen, onCreate }: { binding: string; onOpen: (id: string) => void; onCreate: () => void }) {
  const works = useConfirmedWorks(binding), [visible, setVisible] = useState(6);
  const { width, fontScale } = useWindowDimensions();
  const grid = useProductGrid(width < 360 || fontScale >= 1.6 ? 1 : 2);
  return <View onLayout={grid.onLayout} style={styles.grid}>
    {works.page?.items.slice(0, visible).map(item => <Work key={item.id} item={item} client={works.page!.client} width={grid.cardWidth} onOpen={() => onOpen(item.id)} />)}
    {works.busy ? <CardsSkeleton label={copy.worksLoading} count={4} imageHeight={150} /> : null}
    {works.error ? <View accessibilityRole="alert" style={styles.state}><Text style={styles.body}>{copy.worksError}</Text><Action label={copy.retry} onPress={works.retry} /></View> : null}
    {!works.busy && !works.error && works.page && !works.page.items.length ? (
      <ProfileEmptyState
        icon="wand"
        title={copy.worksEmpty}
        body={copy.worksBody}
        actionLabel={copy.create}
        onAction={onCreate}
      />
    ) : null}
    {works.page && (works.page.items.length > visible || works.page.nextAfter) ? <Action label={copy.moreWorks} disabled={works.busy} onPress={() => { setVisible(value => value + 6); if (visible >= works.page!.items.length) void works.more(); }} /> : null}
  </View>;
}
function Work({ item, client, width, onOpen }: { item: AgentTask; client: ConfirmedWorksClient; width: number; onOpen: () => void }) {
  const image = useCanvasImage(client, item, item.assets.find(asset => asset.kind === "design")?.id);
  // The card is titled by its product (e.g. 交叠开口戒指); the generic title stays while it loads or if it cannot be read.
  const title = useStudioWorkProduct(client, item.id, false).name ?? copy.workTitle;
  return <View style={[styles.card, { width }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${title} ${item.updatedAt.slice(0, 10)}`} accessibilityHint={copy.openWork} onPress={onOpen} style={({ pressed }) => pressed && styles.pressed}>
      {image.preview ? <Image accessible={false} source={{ uri: image.preview.dataUri }} onError={image.onImageError} resizeMode="cover" style={styles.cover} /> : <View style={[styles.cover, styles.placeholder]}><Text style={styles.body}>{image.error ? copy.imageError : copy.workTitle}</Text></View>}
      <View style={styles.details}><Text numberOfLines={1} style={styles.title}>{title}</Text><Text numberOfLines={1} style={styles.meta}>{item.updatedAt.slice(0, 10)}</Text></View>
    </Pressable>
    {image.error ? <Action label={copy.retryImage} onPress={image.retry} /> : null}
  </View>;
}
function Action({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) { return <Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled }} onPress={onPress} style={({ pressed }) => [styles.action, (pressed || disabled) && styles.pressed]}><Text style={styles.body}>{label}</Text></Pressable>; }
const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: productCards.gap, marginHorizontal: productCards.gutter - spacing.md },
  card: { borderRadius: productCards.radius, backgroundColor: colors.surface, overflow: "hidden" },
  cover: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: colors.softFill }, placeholder: { alignItems: "center", justifyContent: "center", padding: spacing.sm }, details: { paddingHorizontal: 10, paddingVertical: 8, gap: 3 },
  title: { ...typography.label, lineHeight: 18, color: colors.ink }, meta: { ...typography.caption, lineHeight: 18, color: colors.secondaryInk }, body: { ...typography.small, color: colors.secondaryInk },
  state: { width: "100%", minHeight: 150, padding: spacing.lg, gap: spacing.sm, alignItems: "center", justifyContent: "center" },
  action: { minHeight: touchTargets.minimum, padding: spacing.sm, alignItems: "center", justifyContent: "center" }, pressed: { opacity: 0.55 },
});
