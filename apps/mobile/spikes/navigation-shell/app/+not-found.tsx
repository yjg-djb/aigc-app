import { StyleSheet, Text, View } from "react-native";

import { useAppNavigation } from "../src/platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../src/shared/theme/tokens";
import { PrimaryButton } from "../src/shared/ui/Primitives";
import { ScreenScaffold } from "../src/shared/ui/ScreenScaffold";

export default function NotFoundRoute() {
  const navigation = useAppNavigation();
  return (
    <ScreenScaffold title="链接不可用" lead="该路径不在导航 allowlist 中，已停止继续处理。">
      <View style={styles.panel}>
        <Text style={styles.code}>404 / ROUTE REJECTED</Text>
        <Text style={styles.body}>不要相信未知链接携带的订单、身份或任务状态。</Text>
      </View>
      <View style={styles.action}><PrimaryButton label="安全返回首页" onPress={() => navigation.replace("/discover")} /></View>
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  panel: { minHeight: 300, borderRadius: radii.lg, backgroundColor: colors.ink, padding: spacing.lg, justifyContent: "space-between" },
  code: { ...typography.utility, color: colors.quiet },
  body: { ...typography.title, color: colors.inverse },
  action: { marginTop: spacing.md },
});
