import { KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { evaluateIncomingUrl } from "../../platform/linking/linkPolicy";
import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { evaluateLayout } from "../../shared/theme/layoutPolicy";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { MetaRow, PrimaryButton, Surface } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

const valid = evaluateIncomingUrl("ido-nav-spike:///product/demo-001");
const invalid = evaluateIncomingUrl("https://evil.example/orders");

export function RouteCheckScreen() {
  const navigation = useAppNavigation();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = evaluateLayout({
    width: window.width,
    height: window.height,
    fontScale: window.fontScale,
    keyboardHeight: 0,
    insets,
  });
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.flex}>
      <ScreenScaffold title="路由诊断" lead="本地展示 allowlist、状态重取与布局边界。Release 真机仍需验证未安装链接。">
        <View style={styles.banner}>
          <Text style={styles.bannerLabel}>POLICY SNAPSHOT</Text>
          <Text style={styles.bannerTitle}>只接受已声明的 scheme、host 与 path</Text>
        </View>
        <View style={styles.meta}>
          <Surface>
            <MetaRow label="合法商品链接" value={valid.allowed ? "允许" : "拒绝"} />
            <MetaRow label="外部恶意链接" value={invalid.allowed ? "允许" : "拒绝"} />
            <MetaRow label="订单入口" value="重新鉴权 + 服务端重取" />
            <MetaRow label="当前视口" value={`${Math.round(window.width)} × ${Math.round(window.height)}`} />
            <MetaRow label="字体倍率" value={`${window.fontScale.toFixed(2)}×`} />
            <MetaRow label="水平边距" value={`${layout.horizontalPadding}px`} />
          </Surface>
        </View>
        <Text style={styles.inputLabel}>键盘避让检查</Text>
        <TextInput
          accessibilityLabel="键盘避让检查输入框"
          placeholder="点击输入，确认按钮仍可滚动到可见区域"
          style={styles.input}
        />
        <PrimaryButton label="关闭诊断弹层" onPress={navigation.back} />
      </ScreenScaffold>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  banner: { minHeight: 240, backgroundColor: colors.ink, borderRadius: radii.lg, padding: spacing.lg, justifyContent: "space-between" },
  bannerLabel: { ...typography.utility, color: colors.quiet },
  bannerTitle: { ...typography.title, color: colors.inverse },
  meta: { marginVertical: spacing.md },
  inputLabel: { ...typography.label, color: colors.muted, marginBottom: spacing.sm },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    ...typography.body,
    marginBottom: spacing.md,
  },
});
