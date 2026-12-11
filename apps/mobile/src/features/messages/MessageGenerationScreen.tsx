import { useEffect, useLayoutEffect, useRef } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAiPrivateResult } from "../create/useAiPrivateResult.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { messageStyles } from "./MessageComponents.tsx";

/** Reuse the owned-result reader: authenticated, expiring media never becomes a public URL. */
export function MessageGenerationScreen({
  id,
  binding,
  onBack,
  onOpenCreationDrafts,
}: {
  readonly id: string;
  readonly binding: string;
  readonly onBack: () => void;
  readonly onOpenCreationDrafts?: () => void;
}) {
  const result = useAiPrivateResult(binding, id);
  const { phase, dataUri } = result.state;
  const loadRef = useRef(result.load);
  useLayoutEffect(() => {
    loadRef.current = result.load;
  });
  const autoLoadedKeyRef = useRef<string | null>(null);
  const scopeKey = `${binding}:${id}`;

  useEffect(() => {
    if (phase !== "idle" || autoLoadedKeyRef.current === scopeKey) return;
    autoLoadedKeyRef.current = scopeKey;
    loadRef.current();
  }, [phase, scopeKey]);

  const isLoading = phase === "loading" || phase === "idle";
  const isExpiredOrUnavailable = phase === "unavailable" || phase === "revoked";
  const isErrorOrPaused = phase === "error" || phase === "unknown" || phase === "paused";

  return (
    <View style={messageStyles.screen}>
      <DetailHeader title="创作结果" backLabel={copy.back} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={colors.ink} />
            <Text style={styles.stateTitle}>正在加载预览</Text>
            <Text style={styles.stateDesc}>正在安全读取本次 AI 创作预览图…</Text>
          </View>
        ) : phase === "ready" && dataUri ? (
          <>
            <View style={styles.previewCard}>
              <View style={styles.imageStage}>
                <Image
                  source={{ uri: dataUri }}
                  accessibilityLabel={zhCN.aiPrivateResult.imageLabel}
                  resizeMode="contain"
                  style={styles.image}
                  onError={result.imageFailed}
                />
                <View style={styles.aiBadge}>
                  <Text style={styles.aiBadgeText}>AI 生成内容</Text>
                </View>
              </View>
              <View style={styles.cardMeta}>
                <Text style={styles.cardTitle}>生成结果已就绪</Text>
                <Text style={styles.cardDesc}>当前结果暂存于创作草稿，确认后才会保存为我的作品</Text>
              </View>
            </View>
            {onOpenCreationDrafts ? (
              <Pressable accessibilityRole="button" onPress={onOpenCreationDrafts} style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}>
                <Text style={styles.primaryBtnText}>前往创作草稿继续确认</Text>
              </Pressable>
            ) : null}
          </>
        ) : isExpiredOrUnavailable ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconCircle}>
              <OutlineIcon name="alertTriangle" size={24} color={colors.secondaryInk} />
            </View>
            <Text style={styles.stateTitle}>临时预览已过期</Text>
            <Text style={styles.stateDesc}>该生成预览已超过查看有效期，可前往创作草稿继续查看或重新生成。</Text>
            {onOpenCreationDrafts ? (
              <Pressable accessibilityRole="button" onPress={onOpenCreationDrafts} style={({ pressed }) => [styles.primaryBtn, styles.stateBtn, pressed && styles.pressed]}>
                <Text style={styles.primaryBtnText}>前往创作草稿</Text>
              </Pressable>
            ) : null}
          </View>
        ) : isErrorOrPaused ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconCircle}>
              <OutlineIcon name="wand" size={24} color={colors.secondaryInk} />
            </View>
            <Text style={styles.stateTitle}>{phase === "paused" ? "预览已暂停" : "暂时无法加载预览"}</Text>
            <Text style={styles.stateDesc}>
              {phase === "paused"
                ? "安全预览已暂停，可重新加载预览图或前往创作草稿继续确认。"
                : "网络波动或预览暂未就绪，可重试加载或前往创作草稿查看。"}
            </Text>
            <View style={styles.stateActions}>
              {onOpenCreationDrafts ? (
                <Pressable accessibilityRole="button" onPress={onOpenCreationDrafts} style={({ pressed }) => [styles.primaryBtn, styles.stateBtn, pressed && styles.pressed]}>
                  <Text style={styles.primaryBtnText}>前往创作草稿</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" onPress={result.load} style={({ pressed }) => [styles.secondaryBtn, styles.stateBtn, pressed && styles.pressed]}>
                <Text style={styles.secondaryBtnText}>{phase === "paused" ? "重新加载预览" : "重试加载"}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, padding: spacing.md, gap: spacing.lg, backgroundColor: colors.canvas },
  previewCard: { borderRadius: radii.lg, backgroundColor: colors.surface, overflow: "hidden", ...shadows.card },
  imageStage: { width: "100%", aspectRatio: 1, backgroundColor: colors.raisedSurface, position: "relative" },
  image: { width: "100%", height: "100%" },
  aiBadge: { position: "absolute", top: 12, left: 12, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill, backgroundColor: "rgba(17, 24, 39, 0.72)" },
  aiBadgeText: { ...typography.caption, fontSize: 11, fontWeight: "700", color: colors.inverse },
  cardMeta: { padding: spacing.md, gap: 4 },
  cardTitle: { ...typography.heading, color: colors.ink },
  cardDesc: { ...typography.small, color: colors.muted, lineHeight: 19 },
  stateCard: { borderRadius: radii.lg, backgroundColor: colors.surface, paddingVertical: spacing.xl, paddingHorizontal: spacing.lg, alignItems: "center", gap: spacing.sm, ...shadows.card },
  stateIconCircle: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center", marginBottom: spacing.xxs },
  stateTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  stateDesc: { ...typography.small, color: colors.muted, textAlign: "center", lineHeight: 20 },
  stateActions: { width: "100%", gap: spacing.sm, marginTop: spacing.xs },
  stateBtn: { width: "100%", marginTop: spacing.xs },
  primaryBtn: { minHeight: 50, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg },
  primaryBtnText: { ...typography.label, color: colors.inverse, fontWeight: "800" },
  secondaryBtn: { minHeight: touchTargets.minimum, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg },
  secondaryBtnText: { ...typography.label, color: colors.ink },
  pressed: { opacity: 0.7 },
});
