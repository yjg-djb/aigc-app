import { ActivityIndicator, Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { publicOwnedCover } from "../../shared/content/publicOwnedCover";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { confirmedProductCopy } from "../../shared/messages/confirmedProduct.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { colors, productCards, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import type { OwnedContentReadState } from "../publication/useOwnedContentPublications.ts";

const copy = zhCN.profileWorks;

export function ProfileOwnedWorks({ state, busy, onOpenPublishing, onRetry, onSignIn, filter, onOpenSharedWork, sessionAuthenticated = false }: {
  readonly onOpenSharedWork?: (id: string) => void;
  readonly sessionAuthenticated?: boolean;
  readonly filter?: "creation" | "sharing";
  readonly state: OwnedContentReadState;
  readonly busy: boolean;
  readonly onOpenPublishing: () => void;
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
}) {
  const viewport = useWindowDimensions();
  const grid = useProductGrid(viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2);
  if (state.status === "loading") return <View accessibilityLiveRegion="polite" style={styles.state}><ActivityIndicator accessibilityLabel={copy.loadingLabel} color={colors.info} /><Text style={styles.stateText}>{copy.loading}</Text></View>;
  if (state.status === "authentication-required" || state.status === "offline" || state.status === "error") {
    const signIn = state.status === "authentication-required";
    const sessionReadFailed = signIn && sessionAuthenticated;
    return (
      <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.state}>
        <Text accessibilityRole="header" style={styles.stateTitle}>{sessionReadFailed ? copy.sessionReadTitle : signIn ? copy.signInTitle : state.status === "offline" ? copy.offline : copy.errorTitle}</Text>
        <Text style={styles.stateText}>{sessionReadFailed ? copy.sessionReadBody : state.message}</Text>
        <Text selectable style={styles.meta}>{copy.errorCode}：{state.code}{state.traceId ? ` · ${copy.traceId}：${state.traceId}` : ""}{state.requestId ? ` · ${copy.requestId}：${state.requestId}` : ""}</Text>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={signIn && !sessionReadFailed ? onSignIn : onRetry} style={({ pressed }) => [styles.action, busy && styles.disabled, pressed && !busy && styles.pressed]}>
          <Text style={styles.actionText}>{sessionReadFailed ? copy.reread : signIn ? copy.signIn : copy.retry}</Text>
        </Pressable>
        {sessionReadFailed ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onSignIn} style={({ pressed }) => [styles.secondaryAction, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.secondaryActionText}>{copy.signInAgain}</Text></Pressable> : null}
      </View>
    );
  }
  if (state.status === "empty") return <View style={styles.state}><Text accessibilityRole="header" style={styles.stateTitle}>{copy.emptyTitle}</Text><Text style={styles.stateText}>{copy.emptyBody}</Text><Pressable accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{copy.create}</Text></Pressable></View>;
  const filteredItems = filter === "creation" ? state.items.filter(work => work.kind === "design" || work.kind === "product") : state.items;
  const visibleItems = filteredItems.slice(0, 6);
  return (
    <View onLayout={grid.onLayout} style={styles.grid}>
      {visibleItems.map((work) => {
        const coverUrl = publicOwnedCover(work);
        const openShared = onOpenSharedWork && work.publicationStatus === "published" && work.visibility === "public" && work.moderationStatus === "active" && work.policyDecision === "allow";
        return (
          <Pressable key={work.id} accessibilityHint={openShared ? confirmedProductCopy.shared : copy.openPublishing} accessibilityLabel={`${work.title || copy.unnamed}，${work.moderationStatus === "hidden" ? copy.hidden : copy.status[work.publicationStatus]}，${copy.version} ${work.publicationVersion}`} accessibilityRole="button" onPress={() => openShared ? onOpenSharedWork(work.id) : onOpenPublishing()} style={({ pressed }) => [styles.card, { width: grid.cardWidth }, pressed && styles.pressed]}>
            <View style={styles.cardContent}>
              {coverUrl ? <Image accessible={false} resizeMode="cover" source={{ uri: coverUrl }} style={styles.cover} /> : <View style={styles.cover} />}
              <View style={styles.status}><Text style={styles.statusText}>{work.moderationStatus === "hidden" ? copy.hidden : copy.status[work.publicationStatus]}</Text></View>
              <View style={styles.cardDetails}>
                <View style={styles.cardTop}><Text numberOfLines={2} style={styles.cardTitle}>{work.title || copy.unnamed}</Text></View>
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
  grid: { flexDirection: "row", flexWrap: "wrap", gap: productCards.gap, marginHorizontal: productCards.gutter - spacing.md },
  card: { borderRadius: productCards.radius, backgroundColor: colors.surface, overflow: "hidden" },
  singleCard: { width: "100%" },
  cardContent: { position: "relative" },
  cover: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: colors.softFill },
  cardDetails: { padding: spacing.sm },
  cardTop: { gap: spacing.xxs },
  cardTitle: { ...typography.label, color: colors.ink },
  cardBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.sm },
  status: { position: "absolute", left: 6, top: 6, alignSelf: "flex-start", borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: spacing.xs, alignItems: "center", justifyContent: "center" },
  statusText: { ...typography.utility, color: colors.secondaryInk, fontWeight: "800" },
  meta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  state: { minHeight: 150, borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.lg, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  stateTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  stateText: { ...typography.small, color: colors.secondaryInk, textAlign: "center" },
  action: { minWidth: 96, minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  actionText: { ...typography.label, color: colors.inverse },
  secondaryAction: { minWidth: 96, minHeight: 48, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  secondaryActionText: { ...typography.label, color: colors.secondaryInk },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.72 },
});
