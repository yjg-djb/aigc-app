import { StyleSheet, Text, View } from "react-native";

import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { PrimaryButton, QuietButton } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

export function OrdersGateScreen() {
  const navigation = useAppNavigation();
  return (
    <ScreenScaffold title="订单入口已保护" lead="当前没有登录会话，因此不能读取订单。深链和页面跳转都必须重新检查身份与授权。">
      <View style={styles.gate}>
        <Text style={styles.icon}>↯</Text>
        <Text style={styles.title}>需要登录后查看</Text>
        <Text style={styles.body}>本 Spike 不接入 Keycloak，也不会伪造登录成功。身份与安全存储将在后续独立 Spike 验证。</Text>
      </View>
      <View style={styles.actions}>
        <PrimaryButton label="返回“我的”" onPress={() => navigation.replace("/profile")} />
        <QuietButton label="返回上一页" onPress={navigation.back} />
      </View>
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  gate: { minHeight: 360, backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.xl, alignItems: "center", justifyContent: "center", gap: spacing.md },
  icon: { fontSize: 48, color: colors.warning },
  title: { ...typography.title, color: colors.ink, textAlign: "center" },
  body: { ...typography.body, color: colors.muted, textAlign: "center" },
  actions: { gap: spacing.sm, marginTop: spacing.md },
});
