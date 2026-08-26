import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { ConsumerProtectedDeepLinkTarget } from "../../platform/navigation/deepLinkPolicy.ts";
import { consumerProtectedLinkLabel } from "../../platform/navigation/protectedLinkRecovery.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";

export function ProtectedLinkRecoveryScreen({ target, onBack }: {
  target: ConsumerProtectedDeepLinkTarget;
  onBack: () => void;
}) {
  const targetLabel = consumerProtectedLinkLabel(target);
  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的" title="受保护链接" subtitle="安全登录续接结果" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View accessibilityLiveRegion="polite" style={styles.statusCard}>
          <Text style={styles.eyebrow}>AUTHENTICATED · AUTHORITATIVE READ REQUIRED</Text>
          <Text accessibilityRole="header" style={styles.title}>安全登录已恢复</Text>
          <Text style={styles.body}>已恢复目标“{targetLabel}”。链接本身不会携带或裁决订单状态。</Text>
        </View>
        <View accessibilityRole="alert" style={styles.boundaryCard}>
          <Text accessibilityRole="header" style={styles.boundaryTitle}>真实订单读取尚未在本步骤开放</Text>
          <Text style={styles.boundaryBody}>订单页面必须按标识从服务端重新读取权威状态。当前版本已停止展示本地演示订单；真实订单 UI 将在后续购物车与订单阶段接入。</Text>
        </View>
        <Pressable
          accessibilityHint="关闭受保护链接结果并返回我的页面"
          accessibilityRole="button"
          onPress={onBack}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Text style={styles.actionText}>返回我的</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { flexGrow: 1, padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  statusCard: { borderRadius: radii.lg, backgroundColor: colors.ink, padding: spacing.md },
  eyebrow: { ...typography.utility, color: colors.inverseQuiet },
  title: { ...typography.title, color: colors.inverse, marginTop: spacing.xxs },
  body: { ...typography.body, color: colors.inverseMuted, marginTop: spacing.xs },
  boundaryCard: { borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, padding: spacing.md },
  boundaryTitle: { ...typography.heading, color: colors.ink },
  boundaryBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  action: { minHeight: Math.max(48, touchTargets.minimum), borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  actionText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.7 },
});
