import { Image, StyleSheet, Text, View } from "react-native";

import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { MetaRow, PrimaryButton, QuietButton, SectionTitle, Surface } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

const image = require("../../../assets/ski-lava-ridge.webp");

export function ProductDetailScreen({ id }: { id: string }) {
  const navigation = useAppNavigation();
  return (
    <ScreenScaffold title="商品路径" lead="验证从首页或市场 push 到详情、再正确返回。此处没有真实价格、库存或购买。">
      <Image source={image} resizeMode="cover" style={styles.image} />
      <SectionTitle eyebrow="STATIC PRODUCT CONTRACT" title="极昼机能上衣" />
      <Surface>
        <MetaRow label="路由参数" value={id} />
        <MetaRow label="价格" value="未接入" />
        <MetaRow label="库存" value="未接入" />
      </Surface>
      <View style={styles.actions}>
        <PrimaryButton label="转到创作入口" onPress={() => navigation.open("/create")} accessibilityHint="切换到创作主入口" />
        <QuietButton label="返回上一页" onPress={navigation.back} />
      </View>
      <Text style={styles.notice}>客户端页面不会把静态文案当作库存、订单或支付的权威状态。</Text>
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  image: { width: "100%", aspectRatio: 1.05, borderRadius: radii.lg, backgroundColor: colors.softFill },
  actions: { gap: spacing.sm, marginTop: spacing.md },
  notice: { ...typography.utility, color: colors.muted, marginTop: spacing.md },
});
