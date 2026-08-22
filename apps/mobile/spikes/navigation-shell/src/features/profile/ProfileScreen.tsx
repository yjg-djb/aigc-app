import { StyleSheet, Text, View } from "react-native";

import { getPublicAppConfig } from "../../shared/config/appConfig";
import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { MetaRow, PrimaryButton, QuietButton, SectionTitle, Surface } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

export function ProfileScreen() {
  const navigation = useAppNavigation();
  const config = getPublicAppConfig();

  return (
    <ScreenScaffold title="我的" lead="个人资产与账户入口的静态信息架构。当前保持未登录，不保存任何凭据。">
      <View style={styles.identity}>
        <View style={styles.avatar}><Text style={styles.avatarText}>ID</Text></View>
        <View style={styles.identityCopy}>
          <Text style={styles.name}>访客设计者</Text>
          <Text style={styles.identityMeta}>未登录 · 无生产数据</Text>
        </View>
      </View>

      <View style={styles.stats}>
        {[['作品', '—'], ['收藏', '—'], ['消息', '—']].map(([label, value]) => (
          <View key={label} style={styles.stat}>
            <Text style={styles.statValue}>{value}</Text>
            <Text style={styles.statLabel}>{label}</Text>
          </View>
        ))}
      </View>

      <View style={styles.action}><PrimaryButton label="验证受保护订单入口" onPress={() => navigation.open("/orders")} accessibilityHint="验证未登录状态会被拦截" /></View>
      <View style={styles.action}><QuietButton label="打开路由诊断弹层" onPress={() => navigation.open("/route-check")} /></View>

      <SectionTitle eyebrow="PUBLIC BUILD METADATA" title="公开构建信息" />
      <Surface>
        <MetaRow label="能力边界" value={config.capabilityId} />
        <MetaRow label="环境" value={config.environment} />
        <MetaRow label="生产可用" value="否" />
      </Surface>
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  identity: { minHeight: 150, backgroundColor: colors.ink, borderRadius: radii.lg, padding: spacing.lg, flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.inverse, alignItems: "center", justifyContent: "center" },
  avatarText: { ...typography.heading, color: colors.ink },
  identityCopy: { flex: 1 },
  name: { ...typography.title, color: colors.inverse },
  identityMeta: { ...typography.utility, color: colors.quiet, marginTop: spacing.xs },
  stats: { flexDirection: "row", marginTop: spacing.md, backgroundColor: colors.surface, borderRadius: radii.md, paddingVertical: spacing.md },
  stat: { flex: 1, alignItems: "center", gap: spacing.xs },
  statValue: { ...typography.heading, color: colors.ink },
  statLabel: { ...typography.utility, color: colors.muted },
  action: { marginTop: spacing.md },
});
