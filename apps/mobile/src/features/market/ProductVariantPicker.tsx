import type { ReactNode } from "react";
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { PublicProduct, PublicProductVariant } from "../../shared/catalog/publicCatalogTypes";
import { productVariantCopy as copy } from "../../shared/messages/productVariants.zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage";
import { attributeAvailable, isVariantBuyable, matchingVariants, variantStockHint } from "./productVariantOptions";
import type { useProductVariantPresentation } from "./useProductVariantPresentation";

type Presentation = ReturnType<typeof useProductVariantPresentation>;
type Option = { key: string; label: string; imageUrl: string | null; visual: boolean; selected: boolean; available: boolean; choose: () => void; price?: number };
type Row = { key: string; title?: string; axisLabel?: string; columns?: number; options?: readonly Option[] };
export function ProductVariantPicker({ product, presentation, selected, disabled, footer }: {
  product: PublicProduct; presentation: Presentation; selected: PublicProductVariant | null; disabled: boolean; footer: ReactNode;
}) {
  const { fontScale, height, width } = useWindowDimensions(), compact = fontScale >= 1.5 || height < width;
  const rows: Row[] = [], { model, choices } = presentation;
  const append = (key: string, title: string, options: Option[], columns: number) => {
    rows.push({ key: `${key}-title`, title });
    for (let i = 0; i < options.length; i += columns) rows.push({ key: `${key}-${i}`, axisLabel: title, columns, options: options.slice(i, i + columns) });
  };
  if (model.axes.length) for (const axis of model.axes) {
    const visual = axis.key === model.primaryKey;
    append(axis.key, axis.label, axis.values.map(value => ({ key: value, label: value, visual,
      imageUrl: matchingVariants(model, { [axis.key]: value }).find(v => v.imageUrl)?.imageUrl ?? null,
      selected: choices[axis.key] === value, available: attributeAvailable(model, choices, axis.key, value),
      choose: () => presentation.choose(axis.key, value),
    })), compact ? 2 : 4);
  } else if (model.variants.length) append("variants", copy.style, model.variants.map(variant => ({
    key: variant.id, label: Object.values(variant.attributes).join(" · ") || variant.name, imageUrl: variant.imageUrl,
    visual: true, selected: variant.id === selected?.id, available: isVariantBuyable(variant), price: variant.price,
    choose: () => presentation.chooseVariant(variant),
  })), compact ? 1 : 3);  // Whole SKUs carry a price line, so they keep the wider tiles.
  const imageUrl = presentation.hasPreview ? presentation.imageUrl : product.coverUrl;
  const remaining = presentation.remaining.join("、"), chosen = Object.values(choices).join(" · ");
  const status = selected ? copy.selectedValue(Object.values(selected.attributes).join(" · ") || selected.name)
    : remaining ? (chosen ? copy.partial(chosen, remaining) : copy.chooseRemaining(remaining)) : model.variants.length ? copy.choose : copy.standard;
  const stockHint = variantStockHint(selected);
  return <FlatList<Row> testID="product-variant-picker" style={styles.list} contentContainerStyle={styles.content} data={rows} keyExtractor={row => row.key}
    initialNumToRender={6} windowSize={5} ListFooterComponent={<>{footer}</>}
    ListHeaderComponent={<View style={[styles.summary, compact && styles.summaryCompact]}>
      {imageUrl ? <RemoteImage uri={imageUrl} label={presentation.label || product.name} usage="thumbnail" style={styles.summaryImage} />
        : <View style={[styles.summaryImage, styles.emptyImage]}><Text style={styles.meta}>{copy.noImage}</Text></View>}
      <View style={styles.summaryCopy}><Text style={styles.price}>{`${copy.amount(presentation.previewPrice ?? selected?.price ?? product.basePrice, product.currency)}${presentation.previewPriceIsRange ? " 起" : ""}`}</Text>
        <Text numberOfLines={2} style={styles.productName}>{product.name}</Text>
        <Text accessibilityLiveRegion="polite" style={styles.meta}>{status}</Text>
        {stockHint ? <Text style={stockHint.tone === "urgent" ? styles.lowStock : styles.meta}>{stockHint.tone === "urgent" ? copy.lowStock(stockHint.count) : copy.stockCount(stockHint.count)}</Text> : null}
      </View>
    </View>}
    renderItem={({ item }) => item.title ? <Text accessibilityRole="header" style={styles.axisTitle}>{item.title}</Text> : <View style={styles.row}>{item.options?.map(option =>
      <Pressable key={option.key} accessibilityRole="radio" accessibilityLabel={copy.chooseValue(item.axisLabel ?? copy.style, option.label)}
        accessibilityHint={!option.available ? copy.unavailable : undefined} accessibilityState={{ selected: option.selected, disabled: disabled || !option.available }}
        disabled={disabled || !option.available} onPress={option.choose}
        style={({ pressed }) => [styles.option, !option.visual && styles.chip, option.selected && styles.optionSelected, !option.available && styles.unavailable, pressed && styles.pressed]}>
        {option.visual && !compact ? option.imageUrl ? <RemoteImage uri={option.imageUrl} label={option.label} usage="thumbnail" resizeMode="cover" style={styles.optionImage} />
          : <View style={[styles.optionImage, styles.emptyImage]}><Text style={styles.meta}>{copy.noImage}</Text></View> : null}
        {option.visual ? <View style={styles.optionCopy}><View style={styles.labelRow}><Text numberOfLines={2} style={styles.tileLabel}>{option.label}</Text>{option.selected ? <AppIcon name="check" size={14} color={colors.ink} /> : null}</View>
          {option.price !== undefined ? <Text style={styles.meta}>{copy.amount(option.price, product.currency)}</Text> : null}
          {!option.available ? <Text style={styles.meta}>{copy.soldOut}</Text> : null}
        </View> : <View style={styles.chipCopy}><Text numberOfLines={1} style={[styles.chipLabel, option.selected && styles.chipLabelSelected]}>{option.label}</Text>
          {!option.available ? <Text style={styles.chipMeta}>{copy.soldOut}</Text> : null}</View>}
      </Pressable>)}{Array.from({ length: (item.columns ?? 0) - (item.options?.length ?? 0) }, (_, index) => <View key={`empty-${index}`} style={styles.spacer} />)}</View>} />;
}
const styles = StyleSheet.create({
  // Content height inside the fitted spec sheet (approved 2026-11-04); shrinks and scrolls only past the sheet's max height.
  list: { flexGrow: 0, flexShrink: 1, minHeight: 0 }, content: { padding: spacing.md },
  summary: { flexDirection: "row", gap: spacing.md, alignItems: "center", marginBottom: spacing.md }, summaryCompact: { alignItems: "flex-start" },
  summaryImage: { width: 84, height: 96, borderRadius: radii.sm, overflow: "hidden", backgroundColor: colors.softFill }, summaryCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  price: { ...typography.title, color: colors.ink }, productName: { ...typography.label, color: colors.ink }, meta: { ...typography.small, color: colors.muted },
  axisTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.sm, marginBottom: spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.sm },
  spacer: { flex: 1 },
  option: { flex: 1, minWidth: 0, borderWidth: 2, borderColor: colors.line, borderRadius: radii.sm, overflow: "hidden", backgroundColor: colors.raisedSurface },
  optionSelected: { borderColor: colors.ink, backgroundColor: colors.softFill }, optionImage: { width: "100%", aspectRatio: 1 },
  emptyImage: { alignItems: "center", justifyContent: "center" }, optionCopy: { minHeight: 36, paddingHorizontal: spacing.xs, paddingVertical: spacing.xxs, justifyContent: "center", gap: 2 },
  labelRow: { flexDirection: "row", alignItems: "center", gap: spacing.xxs },
  tileLabel: { ...typography.small, color: colors.ink, flex: 1 }, unavailable: { opacity: 0.45 }, pressed: { opacity: 0.68 },
  chip: { minHeight: touchTargets.minimum, borderWidth: 1.5, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  chipCopy: { alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xxs },
  chipLabel: { ...typography.label, color: colors.ink, textAlign: "center" }, chipLabelSelected: { fontWeight: "800" },
  chipMeta: { ...typography.utility, color: colors.muted, textAlign: "center" },
  lowStock: { ...typography.small, color: colors.rose },
});
