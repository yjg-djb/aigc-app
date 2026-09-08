import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";

import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetUrl } from "../../shared/api/publicAssetUrl.ts";
import type { OwnedContentPublication } from "../../shared/content/ownedContentTypes.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import type { OwnedContentReadState } from "../publication/useOwnedContentPublications.ts";

const copy = zhCN.profileWorks;

function publicCover(work: OwnedContentPublication): string | null {
  // Owned records can also contain private storage references, which are not public image URLs.
  if (work.publicationStatus !== "published" || work.visibility !== "public" || work.moderationStatus !== "active" || work.policyDecision !== "allow") return null;
  if (!work.coverAssetRef || !/^https:\/\//i.test(work.coverAssetRef.trim())) return null;
  try {
    return normalizePublicAssetUrl(work.coverAssetRef, null);
  } catch (error) {
    if (error instanceof MobileApiError && error.code === "INVALID_PUBLIC_ASSET_URL") return null;
    throw error;
  }
}

export function ProfileOwnedWorks({ state, busy, onOpenPublishing, onRetry, onSignIn }: {
  readonly state: OwnedContentReadState;
  readonly busy: boolean;
  readonly onOpenPublishing: () => void;
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
}) {
  if (state.status === "loading") return <View accessibilityLiveRegion="polite" style={styles.state}><ActivityIndicator accessibilityLabel={copy.loadingLabel} color={colors.info} /><Text style={styles.stateText}>{copy.loading}</Text></View>;
  if (state.status === "authentication-required" || state.status === "offline" || state.status === "error") {
    const signIn = state.status === "authentication-required";
    return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.state}><Text accessibilityRole="header" style={styles.stateTitle}>{signIn ? copy.signInTitle : state.status === "offline" ? copy.offline : copy.errorTitle}</Text><Text style={styles.stateText}>{state.message}</Text><Text selectable style={styles.meta}>{copy.errorCode}：{state.code}{state.traceId ? ` · ${copy.traceId}：${state.traceId}` : ""}</Text><Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={signIn ? onSignIn : onRetry} style={({ pressed }) => [styles.action, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.actionText}>{signIn ? copy.signIn : copy.retry}</Text></Pressable></View>;
  }
  if (state.status === "empty") return <View style={styles.state}><Text accessibilityRole="header" style={styles.stateTitle}>{copy.emptyTitle}</Text><Text style={styles.stateText}>{copy.emptyBody}</Text><Pressable accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{copy.create}</Text></Pressable></View>;
  const visibleItems = state.items.slice(0, 6);
  return (
    <View style={styles.grid}>
      {visibleItems.map((work) => {
        const coverUrl = publicCover(work);
        return (
          <Pressable key={work.id} accessibilityHint={copy.openPublishing} accessibilityLabel={`${work.title || copy.unnamed}，${work.moderationStatus === "hidden" ? copy.hidden : copy.status[work.publicationStatus]}，${copy.version} ${work.publicationVersion}`} accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
            <View style={styles.cardContent}>
              {coverUrl ? <Image accessible={false} resizeMode="cover" source={{ uri: coverUrl }} style={styles.cover} /> : null}
              <View style={styles.cardDetails}>
                <View style={styles.cardTop}><Text numberOfLines={2} style={styles.cardTitle}>{work.title || copy.unnamed}</Text><View style={styles.status}><Text style={styles.statusText}>{work.moderationStatus === "hidden" ? copy.hidden : copy.status[work.publicationStatus]}</Text></View></View>
                {work.body ? <Text numberOfLines={3} style={styles.cardBody}>{work.body}</Text> : null}
                <Text style={styles.meta}>{copy.version} {work.publicationVersion} · {new Date(work.updatedAt).toLocaleDateString("zh-CN")}</Text>
              </View>
            </View>
          </Pressable>
        );
      })}
      {state.nextCursor || state.items.length > visibleItems.length ? <Pressable accessibilityHint={state.nextCursor ? copy.loadedHint.replace("{count}", String(state.items.length)) : copy.remainingHint.replace("{count}", String(state.items.length - visibleItems.length))} accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{state.nextCursor ? copy.all : copy.allCount.replace("{count}", String(state.items.length))}</Text></Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: spacing.sm },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md },
  cardContent: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: spacing.sm },
  cover: { width: 80, maxWidth: "100%", aspectRatio: 0.8, borderRadius: radii.sm, backgroundColor: colors.softFill },
  cardDetails: { flex: 1, minWidth: 160 },
  cardTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: spacing.sm },
  cardTitle: { ...typography.heading, color: colors.ink, flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  cardBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.sm },
  status: { minHeight: 28, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  statusText: { ...typography.utility, color: colors.secondaryInk, fontWeight: "800" },
  meta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  state: { minHeight: 150, borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.lg, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  stateTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  stateText: { ...typography.small, color: colors.secondaryInk, textAlign: "center" },
  action: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  actionText: { ...typography.label, color: colors.inverse },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.72 },
});
