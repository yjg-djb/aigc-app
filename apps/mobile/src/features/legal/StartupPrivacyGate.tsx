import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { readLocalPreference, writeLocalPreference } from "../../platform/auth/localPreferenceStore.ts";
import {
  APP_DISPLAY_NAME,
  LEGAL_POLICY_VERSION,
  OPERATOR_NAME,
  resolveAppIcpNumber,
  STARTUP_PRIVACY_CONSENT_KEY,
  type LegalDocumentKind,
} from "../../shared/legal/appLegalMetadata.ts";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import { LegalDocumentModal } from "./LegalDocumentModal.tsx";

type ConsentState = "loading" | "pending" | "declined" | "accepted";

/** First-launch privacy and user-agreement gate required by App Store & domestic Android stores.
 *  Children (network session, video player, Alipay session) are NOT mounted until consent is recorded. */
export function StartupPrivacyGate({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<ConsentState>("loading");
  const [activeDoc, setActiveDoc] = useState<LegalDocumentKind | null>(null);
  const icpNumber = resolveAppIcpNumber();

  useEffect(() => {
    let active = true;
    void readLocalPreference(STARTUP_PRIVACY_CONSENT_KEY)
      .then((stored) => {
        if (!active) return;
        setState(stored === LEGAL_POLICY_VERSION ? "accepted" : "pending");
      })
      .catch(() => {
        if (active) setState("pending");
      });
    return () => { active = false; };
  }, []);

  if (state === "accepted") {
    return <>{children}</>;
  }

  const accept = () => {
    setState("accepted");
    void writeLocalPreference(STARTUP_PRIVACY_CONSENT_KEY, LEGAL_POLICY_VERSION);
  };

  if (state === "loading") {
    return (
      <View style={styles.loadingScreen}>
        <Text style={styles.brandMark}>{APP_DISPLAY_NAME}</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>
          {state === "declined" ? "仅浏览协议说明" : `欢迎使用${APP_DISPLAY_NAME}`}
        </Text>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          {state === "declined" ? (
            <>
              <Text style={styles.paragraph}>
                您已选择暂不同意《{APP_DISPLAY_NAME}用户协议》与《{APP_DISPLAY_NAME} APP 隐私政策》。在此状态下，本应用不会发起任何业务网络请求，也不会初始化第三方 SDK 或收集您的设备与个人信息。
              </Text>
              <Text style={styles.paragraph}>
                您可随时查阅下方完整协议，或在准备好后点击「重新查看并同意」进入应用。
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.paragraph}>
                感谢信任由{OPERATOR_NAME}提供的「{APP_DISPLAY_NAME}」。在您点击「同意并继续」之前，我们不会发起业务网络请求，也不会初始化支付宝等任何第三方 SDK。
              </Text>
              <Text style={styles.bullet}>• 账号登录与交易：仅在您主动登录或下单实体商品时收集必要手机号、收货信息与订单数据。</Text>
              <Text style={styles.bullet}>• 权限按需申请：相册、麦克风与系统语音识别仅在您主动传图或按住说话时申请，不申请通讯录或广告跟踪权限。</Text>
              <Text style={styles.bullet}>• 第三方 SDK 透明披露：支付宝 App 支付 SDK 仅在您主动发起实体订单付款并确认后调用。</Text>
              <Text style={styles.bullet}>• 自主权利保障：您可随时在设置中导出个人数据或申请免费注销账号。</Text>
            </>
          )}
          <View style={styles.linkRow}>
            <Pressable accessibilityRole="link" onPress={() => setActiveDoc("terms")}>
              <Text style={styles.link}>《{APP_DISPLAY_NAME}用户协议》</Text>
            </Pressable>
            <Pressable accessibilityRole="link" onPress={() => setActiveDoc("privacy")}>
              <Text style={styles.link}>《{APP_DISPLAY_NAME} APP 隐私政策》</Text>
            </Pressable>
            <Pressable accessibilityRole="link" onPress={() => setActiveDoc("third-parties")}>
              <Text style={styles.link}>《第三方 SDK 清单》</Text>
            </Pressable>
          </View>
          <Text style={styles.icp}>{OPERATOR_NAME} · {icpNumber}</Text>
        </ScrollView>
        <View style={styles.actions}>
          {state === "declined" ? (
            <Pressable accessibilityRole="button" onPress={() => setState("pending")} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryText}>重新查看并同意</Text>
            </Pressable>
          ) : (
            <>
              <Pressable accessibilityRole="button" onPress={accept} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
                <Text style={styles.primaryText}>同意并继续</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setState("declined")} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
                <Text style={styles.secondaryText}>暂不同意</Text>
              </Pressable>
            </>
          )}
        </View>
      </View>
      <LegalDocumentModal kind={activeDoc} onClose={() => setActiveDoc(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  loadingScreen: { flex: 1, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center" },
  brandMark: { ...typography.title, fontSize: 28, color: colors.ink, letterSpacing: 2 },
  screen: { flex: 1, backgroundColor: colors.canvas, justifyContent: "center", paddingHorizontal: spacing.lg, paddingVertical: spacing.xl },
  card: { maxHeight: "86%", borderRadius: radii.xxl, backgroundColor: colors.surface, padding: spacing.lg, gap: spacing.md, borderWidth: 1, borderColor: colors.strongLine },
  title: { ...typography.title, color: colors.ink, textAlign: "center" },
  scroll: { flexShrink: 1 },
  body: { gap: spacing.sm, paddingBottom: spacing.xs },
  paragraph: { ...typography.body, color: colors.secondaryInk, lineHeight: 22 },
  bullet: { ...typography.small, color: colors.secondaryInk, lineHeight: 20 },
  linkRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, paddingTop: spacing.xs },
  link: { ...typography.label, color: colors.brandBlue },
  icp: { ...typography.small, color: colors.muted, paddingTop: spacing.xs },
  actions: { gap: spacing.xs },
  primaryButton: { minHeight: 50, borderRadius: radii.md, backgroundColor: colors.brandBlue, alignItems: "center", justifyContent: "center" },
  primaryText: { ...typography.heading, color: colors.inverse },
  secondaryButton: { minHeight: 44, borderRadius: radii.md, alignItems: "center", justifyContent: "center" },
  secondaryText: { ...typography.label, color: colors.muted },
  pressed: { opacity: 0.78 },
});
