import { ActivityIndicator, Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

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

export function ProfileOwnedWorks({ state, busy, onOpenPublishing, onRetry, onSignIn, filter }: {
  readonly filter?: "creation" | "sharing";
  readonly state: OwnedContentReadState;
  readonly busy: boolean;
  readonly onOpenPublishing: () => void;
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
}) {
  const viewport = useWindowDimensions();
  const singleColumn = viewport.fontScale >= 1.6 || viewport.width < 360;
  if (state.status === "loading") return <View accessibilityLiveRegion="polite" style={styles.state}><ActivityIndicator accessibilityLabel={copy.loadingLabel} color={colors.info} /><Text style={styles.stateText}>{copy.loading}</Text></View>;
  if (state.status === "authentication-required" || state.status === "offline" || state.status === "error") {
    const signIn = state.status === "authentication-required";
    return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.state}><Text accessibilityRole="header" style={styles.stateTitle}>{signIn ? copy.signInTitle : state.status === "offline" ? copy.offline : copy.errorTitle}</Text><Text style={styles.stateText}>{state.message}</Text><Text selectable style={styles.meta}>{copy.errorCode}：{state.code}{state.traceId ? ` · ${copy.traceId}：${state.traceId}` : ""}</Text><Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={signIn ? onSignIn : onRetry} style={({ pressed }) => [styles.action, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.actionText}>{signIn ? copy.signIn : copy.retry}</Text></Pressable></View>;
  }
  if (state.status === "empty") return <View style={styles.state}><Text accessibilityRole="header" style={styles.stateTitle}>{copy.emptyTitle}</Text><Text style={styles.stateText}>{copy.emptyBody}</Text><Pressable accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{copy.create}</Text></Pressable></View>;
  const filteredItems = filter ? state.items.filter(work => filter === "creation" ? work.kind === "design" || work.kind === "product" : work.kind === "scene" || work.kind === "video") : state.items;
  const visibleItems = filteredItems.slice(0, 6);
  return (
    <View style={styles.grid}>
      {visibleItems.map((work) => {
        const coverUrl = publicCover(work);
        return (
          <Pressable key={work.id} accessibilityHint={copy.openPublishing} accessibilityLabel={`${work.title || copy.unnamed}，${work.moderationStatus === "hidden" ? copy.hidden : copy.status[work.publicationStatus]}，${copy.version} ${work.publicationVersion}`} accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.card, singleColumn && styles.singleCard, pressed && styles.pressed]}>
            <View style={styles.cardContent}>
              {coverUrl ? <Image accessible={false} resizeMode="cover" source={{ uri: coverUrl }} style={styles.cover} /> : <View style={styles.cover} />}
              <View style={styles.cardDetails}>
                <View style={styles.cardTop}><Text numberOfLines={2} style={styles.cardTitle}>{work.title || copy.unnamed}</Text><View style={styles.status}><Text style={styles.statusText}>{work.moderationStatus === "hidden" ? copy.hidden : copy.status[work.publicationStatus]}</Text></View></View>
                {work.body ? <Text numberOfLines={1} style={styles.cardBody}>{work.body}</Text> : null}
              </View>
            </View>
          </Pressable>
        );
      })}
      {visibleItems.length === 0 ? <View style={styles.state}><Text style={styles.stateText}>{copy.emptyTitle}</Text></View> : null}
      {state.nextCursor || state.items.length > visibleItems.length ? <Pressable accessibilityHint={state.nextCursor ? copy.loadedHint.replace("{count}", String(state.items.length)) : copy.remainingHint.replace("{count}", String(state.items.length - visibleItems.length))} accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{state.nextCursor ? copy.all : copy.allCount.replace("{count}", String(state.items.length))}</Text></Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: spacing.sm },
  card: { width: "48.4%", borderRadius: radii.sm, backgroundColor: colors.surface, overflow: "hidden" },
  singleCard: { width: "100%" },
  cardContent: { position: "relative" },
  cover: { width: "100%", aspectRatio: 0.84, backgroundColor: colors.softFill },
  cardDetails: { padding: spacing.sm },
  cardTop: { gap: spacing.xxs },
  cardTitle: { ...typography.label, color: colors.ink },
  cardBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.sm },
  status: { alignSelf: "flex-start", borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.xs, alignItems: "center", justifyContent: "center" },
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
