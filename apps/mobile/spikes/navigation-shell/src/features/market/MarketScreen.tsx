import { Image, Pressable, StyleSheet, Text, View } from "react-native";

import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { SectionTitle } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

const products = [
  { id: "ski-lava-ridge", name: "极昼机能上衣", meta: "服饰模板", image: require("../../../assets/ski-lava-ridge.webp") },
  { id: "obsidian-long-sleeve", name: "曜石长袖", meta: "基础款", image: require("../../../assets/longsleeve-obsidian.webp") },
  { id: "archive-bag-001", name: "档案手袋", meta: "配饰模板", image: require("../../../assets/bags-1.jpg") },
] as const;

export function MarketScreen() {
  const navigation = useAppNavigation();

  return (
    <ScreenScaffold title="市场" lead="浏览可被个性化的商品与模板。价格、库存和购买均未接入。">
      <View style={styles.editorial}>
        <Text style={styles.editorialIndex}>MARKET EDIT / 01</Text>
        <Text style={styles.editorialTitle}>从一个版型{`\n`}开始你的表达</Text>
        <Text style={styles.editorialBody}>模板是创作入口，不是已确认库存或交易承诺。</Text>
      </View>

      <SectionTitle eyebrow="SELECTED TEMPLATES" title="编辑精选" />
      <View style={styles.grid}>
        {products.map((product, index) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`查看${product.name}`}
            key={product.id}
            onPress={() => navigation.open(`/product/${product.id}`)}
            style={({ pressed }) => [styles.card, index === 0 && styles.featuredCard, pressed && styles.pressed]}
          >
            <Image source={product.image} resizeMode="cover" style={[styles.image, index === 0 && styles.featuredImage]} />
            <Text style={styles.name}>{product.name}</Text>
            <Text style={styles.meta}>{product.meta} · 静态样例</Text>
          </Pressable>
        ))}
      </View>
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  editorial: { minHeight: 270, backgroundColor: colors.ink, borderRadius: radii.lg, padding: spacing.lg, justifyContent: "space-between" },
  editorialIndex: { ...typography.utility, color: colors.quiet },
  editorialTitle: { ...typography.title, color: colors.inverse, fontSize: 32, lineHeight: 39 },
  editorialBody: { ...typography.body, color: colors.inverse, maxWidth: 300 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  card: { width: "47%", minWidth: 0 },
  featuredCard: { width: "100%" },
  image: { width: "100%", aspectRatio: 0.82, borderRadius: radii.md, backgroundColor: colors.softFill },
  featuredImage: { aspectRatio: 1.2 },
  name: { ...typography.body, color: colors.ink, fontWeight: "700", marginTop: spacing.sm },
  meta: { ...typography.utility, color: colors.muted, marginTop: 2 },
  pressed: { opacity: 0.72 },
});
