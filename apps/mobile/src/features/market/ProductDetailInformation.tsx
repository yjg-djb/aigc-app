import type { ReactNode } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { PublicProductDetailPageView } from "./publicProductReviewPagination";
import { productDetailPresentation } from "./productDetailPresentation";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon";
import { colors, spacing, typography } from "../../shared/theme/tokens";

export function ProductDetailInformation({ detail }: { readonly detail: PublicProductDetailPageView }) {
  const { product } = detail;
  const presentation = productDetailPresentation(detail);
  const { fontScale } = useWindowDimensions();
  const facts = [
    ...(product.category.trim() ? [{ label: copy.category, value: product.category }] : []),
    ...(product.store ? [{ label: copy.store, value: product.store.name }] : []),
    { label: copy.customization, value: product.customizable ? copy.customizable : copy.standardProduct },
    ...(presentation.material ? [{ label: copy.material, value: presentation.material }] : []),
    ...(presentation.sizeReference ? [{ label: copy.sizeReference, value: presentation.sizeReference }] : []),
  ];
  return <View testID="product-detail-information" style={styles.section}>
    <InformationRow icon="document" title={copy.information}>
      <View style={styles.facts}>
        {facts.map(fact => <View key={fact.label} style={[styles.fact, fontScale >= 1.5 && styles.largeFact]}>
          <Text style={styles.value}>{fact.value}</Text>
          <Text style={styles.caption}>{fact.label}</Text>
        </View>)}
      </View>
    </InformationRow>
    {presentation.customizationScope || presentation.customizationFee ? <InformationRow icon="wand" title={copy.customizationDetails} divided>
      {presentation.customizationScope ? <Text style={styles.value}>{presentation.customizationScope}</Text> : null}
      {presentation.customizationFee ? <Text style={presentation.customizationScope ? styles.caption : styles.value}>{presentation.customizationFee}</Text> : null}
    </InformationRow> : null}
    {/* Only what the store filled in (2026-10-27 D1); "待店铺补充" placeholders were merchant wording. */}
    {presentation.delivery || presentation.shipping ? <InformationRow icon="truck" title={copy.fulfillment} divided>
      {presentation.delivery ? <Text style={styles.value}>{presentation.delivery}</Text> : null}
      {presentation.shipping ? <Text style={presentation.delivery ? styles.caption : styles.value}>{presentation.shipping}</Text> : null}
    </InformationRow> : null}
    {presentation.service ? <InformationRow icon="shield" title={copy.servicePolicy} divided>
      <Text style={styles.value}>{presentation.service}</Text>
    </InformationRow> : null}
  </View>;
}

function InformationRow({ icon, title, children, divided = false }: {
  readonly icon: OutlineIconName; readonly title: string; readonly children: ReactNode; readonly divided?: boolean;
}) {
  return <View style={[styles.row, divided && styles.divided]}>
    <View style={styles.icon}><OutlineIcon name={icon} size={20} color={colors.muted} /></View>
    <View style={styles.copy}>
      <Text accessibilityRole="header" style={styles.label}>{title}</Text>
      {children}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  section: { marginHorizontal: -spacing.md, marginTop: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  row: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, paddingVertical: spacing.md },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  icon: { paddingTop: 1 },
  copy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  label: { ...typography.label, color: colors.ink, marginBottom: spacing.xxs },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  fact: { flex: 1, minWidth: 108, gap: spacing.xxs },
  largeFact: { flexBasis: "100%" },
  value: { ...typography.body, color: colors.secondaryInk },
  caption: { ...typography.small, color: colors.muted },
});
