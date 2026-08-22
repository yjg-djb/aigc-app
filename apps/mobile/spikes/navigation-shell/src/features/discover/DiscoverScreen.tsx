import { Image, ImageBackground, StyleSheet, Text, View } from "react-native";

import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { PrimaryButton, SectionTitle } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

const hero = require("../../../assets/ski-lava-ridge.webp");
const obsidian = require("../../../assets/longsleeve-obsidian.webp");
const lilac = require("../../../assets/longsleeve-lilac.webp");

export function DiscoverScreen() {
  const navigation = useAppNavigation();

  return (
    <ScreenScaffold title="首页" lead="从灵感进入作品、商品与创作路径。当前只验证五入口之间的关系。">
      <ImageBackground source={hero} resizeMode="cover" style={styles.hero} imageStyle={styles.heroImage}>
        <View style={styles.heroScrim} />
        <View style={styles.heroTopline}>
          <Text style={styles.heroTag}>CURATED / 001</Text>
          <Text style={styles.heroTag}>极昼系列</Text>
        </View>
        <View style={styles.heroCopy}>
          <Text style={styles.heroTitle}>雪线跃迁{`\n`}极昼 × 熔岩</Text>
          <Text style={styles.heroBody}>一组以高反差雪场和熔岩纹理构成的静态设计提案。</Text>
        </View>
      </ImageBackground>

      <View style={styles.heroAction}>
        <PrimaryButton label="查看商品路径" onPress={() => navigation.open("/product/ski-lava-ridge")} accessibilityHint="进入示例商品详情并验证返回栈" />
      </View>

      <SectionTitle eyebrow="NEW MATERIALS" title="本周材质实验" />
      <View style={styles.productRail}>
        <View style={styles.productCard}>
          <Image source={obsidian} resizeMode="cover" style={styles.productImage} />
          <Text style={styles.productName}>曜石长袖</Text>
          <Text style={styles.productMeta}>静态样例 · 导航证据</Text>
        </View>
        <View style={styles.productCard}>
          <Image source={lilac} resizeMode="cover" style={styles.productImage} />
          <Text style={styles.productName}>雾紫长袖</Text>
          <Text style={styles.productMeta}>静态样例 · 导航证据</Text>
        </View>
      </View>
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  hero: { minHeight: 420, justifyContent: "space-between", padding: spacing.lg, overflow: "hidden", borderRadius: radii.lg },
  heroImage: { borderRadius: radii.lg },
  heroScrim: { position: "absolute", inset: 0, backgroundColor: colors.scrim },
  heroTopline: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
  heroTag: { ...typography.utility, color: colors.inverse, fontWeight: "700" },
  heroCopy: { gap: spacing.sm },
  heroTitle: { ...typography.display, color: colors.inverse, fontSize: 42, lineHeight: 46 },
  heroBody: { ...typography.body, color: colors.inverse, maxWidth: 300 },
  heroAction: { marginTop: spacing.md },
  productRail: { flexDirection: "row", gap: spacing.md },
  productCard: { flex: 1, minWidth: 0 },
  productImage: { width: "100%", aspectRatio: 0.78, borderRadius: radii.md, backgroundColor: colors.softFill },
  productName: { ...typography.body, color: colors.ink, fontWeight: "700", marginTop: spacing.sm },
  productMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
});
