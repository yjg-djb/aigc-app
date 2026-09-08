import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { SectionHeading } from "../../shared/ui/Primitives.tsx";
import { marketMessages as copy } from "./marketMessages.ts";
import type { MarketProductFilter, selectMarketPresentation } from "./marketPresentation.ts";

type Presentation = ReturnType<typeof selectMarketPresentation>;
export function MarketCatalogSections({ presentation, ready, category, filter, onCategory, onFilter, onOpenProduct }: {
  readonly presentation: Presentation; readonly ready: boolean; readonly category: string | null; readonly filter: MarketProductFilter;
  readonly onCategory: (value: string | null) => void; readonly onFilter: (value: MarketProductFilter) => void; readonly onOpenProduct: (id: string) => void;
}) {
  return <>
    <View style={styles.section} testID="market-template-section"><SectionHeading title={copy.templates} />
      {presentation.templates.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>{presentation.templates.map(product => <Pressable key={product.id} accessibilityRole="button" accessibilityLabel={`${copy.openProduct} ${product.name}`} onPress={() => onOpenProduct(product.id)} style={styles.template}>
        {product.coverUrl ? <Image source={{ uri: product.coverUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <View style={styles.placeholder}><Text style={styles.muted}>{copy.imageMissing}</Text></View>}
        <View style={styles.shade} /><View style={styles.templateCopy}><Text style={styles.templateTitle}>{product.name}</Text><Text style={styles.templateBody}>{copy.productInfo}</Text></View>
      </Pressable>)}</ScrollView> : <SectionPlaceholder label={ready ? copy.templatesEmpty : copy.pending} tall />}
    </View>
    <View style={styles.section} testID="market-brand-section"><SectionHeading title={copy.brands} /><MarketBrandRail items={presentation.brands} ready={ready} /></View>
    {presentation.topics.length ? <View style={styles.section}><SectionHeading title={copy.topics} /><ScrollView horizontal contentContainerStyle={styles.rail}>{presentation.topics.map(item => <View key={item.id} style={styles.topic}>{item.assetUrl ? <Image source={{ uri: item.assetUrl }} style={styles.topicImage} /> : null}<Text style={styles.topicTitle}>{item.title}</Text><Text style={styles.muted}>{item.subtitle}</Text></View>)}</ScrollView></View> : null}
    <View style={styles.section} testID="market-category-section"><Text accessibilityRole="header" style={styles.categoryTitle}>{copy.categories}</Text><View style={styles.categoryCard}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}><FilterChip label={copy.all} selected={category === null} onPress={() => onCategory(null)} />{presentation.categories.map(value => <FilterChip key={value} label={value} selected={category === value} onPress={() => onCategory(value)} />)}</ScrollView>
      <View style={styles.divider} /><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{(["all", "customizable", "template"] as const).map(value => <FilterChip key={value} label={copy[value]} selected={filter === value} onPress={() => onFilter(value)} />)}</ScrollView>
    </View></View>
  </>;
}
export function MarketBrandRail({ items, ready }: { readonly items: Presentation["brands"]; readonly ready: boolean }) {
  return items.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>{items.map(item => <View key={item.id} style={styles.brand}>
    {item.assetUrl ? <Image source={{ uri: item.assetUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <View style={styles.placeholder} />}
    <View style={styles.shade} /><View style={styles.templateCopy}><Text style={styles.templateTitle}>{item.title}</Text><Text style={styles.templateBody}>{item.subtitle}</Text></View>
  </View>)}</ScrollView> : <SectionPlaceholder label={ready ? copy.brandsEmpty : copy.pending} />;
}
function FilterChip({ label, selected, onPress }: { readonly label: string; readonly selected: boolean; readonly onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.chip, selected && styles.chipActive]}><Text style={[styles.chipText, selected && styles.chipTextActive]}>{label}</Text></Pressable>;
}
function SectionPlaceholder({ label, tall = false }: { readonly label: string; readonly tall?: boolean }) {
  return <View style={[styles.sectionPlaceholder, tall && styles.tallPlaceholder]}><Text style={styles.muted}>{label}</Text></View>;
}
const styles = StyleSheet.create({
  section: { marginTop: spacing.xl }, rail: { gap: spacing.sm, paddingTop: spacing.sm, paddingBottom: spacing.xs },
  template: { width: 260, minHeight: 230, borderRadius: radii.xl, overflow: "hidden", justifyContent: "flex-end" },
  brand: { width: 220, minHeight: 160, borderRadius: radii.lg, overflow: "hidden", justifyContent: "flex-end" },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: colors.imageShadeStrong }, templateCopy: { padding: spacing.md },
  templateTitle: { ...typography.heading, color: colors.inverse }, templateBody: { ...typography.small, color: colors.inverse, marginTop: spacing.xxs },
  placeholder: { ...StyleSheet.absoluteFill, backgroundColor: colors.softFill, justifyContent: "center", alignItems: "center" },
  muted: { ...typography.small, color: colors.muted }, sectionPlaceholder: { minHeight: 130, marginTop: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.softFill, justifyContent: "center", alignItems: "center", padding: spacing.md },
  tallPlaceholder: { minHeight: 200 }, topic: { width: 240, padding: spacing.md, backgroundColor: colors.surface, borderRadius: radii.lg },
  topicImage: { width: "100%", height: 120, borderRadius: radii.sm }, topicTitle: { ...typography.heading, color: colors.ink, marginVertical: spacing.xs },
  categoryTitle: { ...typography.heading, color: colors.ink, marginBottom: spacing.sm }, categoryCard: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.sm },
  chips: { gap: spacing.xs }, chip: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, justifyContent: "center", alignItems: "center" },
  chipActive: { backgroundColor: colors.ink }, chipText: { ...typography.label, color: colors.secondaryInk }, chipTextActive: { color: colors.inverse },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: spacing.xs },
});
