import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon, type AppIconName } from "../../shared/ui/AppIcon.tsx";
import { ContentMutationFeedbackView } from "./ContentMutationFeedbackView.tsx";
import { PublicContentCommentsSheet } from "./PublicContentCommentsSheet.tsx";
import { usePublicContentActions } from "./usePublicContentActions.ts";

export function PublicContentInteractionBar({ content, onContentChange, compact = false }: {
  readonly content: PublicContent;
  readonly onContentChange: (content: PublicContent) => void;
  readonly compact?: boolean;
}) {
  const [commentsVisible, setCommentsVisible] = useState(false);
  const actions = usePublicContentActions(content, onContentChange);
  const disabled = actions.mutation.busy || actions.sessionBusy;
  const authenticated = actions.sessionStatus === "authenticated";
  const run = (operation: () => Promise<unknown>) => authenticated ? void operation() : void actions.authenticate();

  return (
    <View style={styles.root}>
      <View accessibilityLabel="真实作品互动" style={[styles.actions, compact && styles.actionsCompact]}>
        <InteractionButton
          active={content.viewer.liked}
          disabled={disabled}
          icon="favorite"
          label={content.viewer.liked ? "取消点赞" : "点赞"}
          value={formatCount(content.metrics.likes)}
          onPress={() => run(actions.toggleLike)}
        />
        <InteractionButton
          disabled={disabled}
          icon="comment"
          label="查看真实评论"
          value={formatCount(content.metrics.comments)}
          onPress={() => setCommentsVisible(true)}
        />
        <InteractionButton
          active={content.viewer.saved}
          disabled={disabled}
          icon="bookmark"
          label={content.viewer.saved ? "取消收藏" : "收藏"}
          value={content.viewer.saved ? "已收藏" : "收藏"}
          onPress={() => run(actions.toggleSave)}
        />
        <Pressable
          accessibilityLabel={content.viewer.followingAuthor ? "取消关注创作者" : "关注创作者"}
          accessibilityRole="button"
          accessibilityState={{ disabled, selected: content.viewer.followingAuthor }}
          disabled={disabled}
          onPress={() => run(actions.toggleFollow)}
          style={({ pressed }) => [styles.follow, content.viewer.followingAuthor && styles.followActive, pressed && styles.pressed]}
        >
          <Text style={[styles.followText, content.viewer.followingAuthor && styles.followTextActive]}>{content.viewer.followingAuthor ? "已关注" : authenticated ? "关注" : "登录关注"}</Text>
        </Pressable>
      </View>
      {actions.mutation.feedback.status === "submitting" ? <Text accessibilityLiveRegion="polite" style={styles.submitting}>正在提交真实互动并重读服务端…</Text> : null}
      <ContentMutationFeedbackView feedback={actions.mutation.feedback} onAuthenticate={() => void actions.authenticate()} onRetry={() => void actions.mutation.retry()} />
      <PublicContentCommentsSheet content={content} onClose={() => setCommentsVisible(false)} onContentChange={onContentChange} visible={commentsVisible} />
    </View>
  );
}

function InteractionButton({ active = false, disabled, icon, label, value, onPress }: {
  readonly active?: boolean;
  readonly disabled: boolean;
  readonly icon: AppIconName;
  readonly label: string;
  readonly value: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable accessibilityLabel={`${label}，${value}`} accessibilityRole="button" accessibilityState={{ disabled, selected: active }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, active && styles.actionActive, pressed && styles.pressed]}>
      <AppIcon color={active ? colors.inverse : colors.secondaryInk} filled={active} name={icon} size={18} />
      <Text style={[styles.actionText, active && styles.actionTextActive]}>{value}</Text>
    </Pressable>
  );
}

function formatCount(value: number): string {
  if (value >= 10_000) return `${(value / 10_000).toFixed(value >= 100_000 ? 0 : 1)}万`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}千`;
  return String(value);
}

const styles = StyleSheet.create({
  root: { gap: spacing.xs },
  actions: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  actionsCompact: { flexWrap: "wrap" },
  action: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xxs, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm },
  actionActive: { backgroundColor: colors.ink },
  actionText: { ...typography.label, color: colors.secondaryInk },
  actionTextActive: { color: colors.inverse },
  follow: { minHeight: touchTargets.minimum, marginLeft: "auto", borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  followActive: { backgroundColor: colors.softFill },
  followText: { ...typography.label, color: colors.inverse },
  followTextActive: { color: colors.secondaryInk },
  submitting: { ...typography.utility, color: colors.info },
  pressed: { opacity: 0.64 },
});
