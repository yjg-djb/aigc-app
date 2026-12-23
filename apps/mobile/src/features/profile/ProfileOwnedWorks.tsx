import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";

import { publicOwnedCover } from "../../shared/content/publicOwnedCover";
import { cleanPublicContentBody, cleanPublicContentTitle } from "../../shared/content/storyBody.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { confirmedProductCopy } from "../../shared/messages/confirmedProduct.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { colors, productCards, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import type { OwnedContentReadState } from "../publication/useOwnedContentPublications.ts";
import { AppIcon } from "../../shared/ui/AppIcon";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";
import { ProfileEmptyState } from "./ProfileEmptyState.tsx";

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
  const showLoadingSkeleton = useDelayedFlag(state.status === "loading", 220);
  if (state.status === "loading") return showLoadingSkeleton ? <CardsSkeleton label={copy.loadingLabel} count={4} imageHeight={150} /> : null;
  if (state.status === "authentication-required" || state.status === "offline" || state.status === "error") {
    const signIn = state.status === "authentication-required";
    const sessionReadFailed = signIn && sessionAuthenticated;
    return (
      <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.state}>
        <Text accessibilityRole="header" style={styles.stateTitle}>{sessionReadFailed ? copy.sessionReadTitle : signIn ? copy.signInTitle : state.status === "offline" ? copy.offline : copy.errorTitle}</Text>
        <Text style={styles.stateText}>{sessionReadFailed ? copy.sessionReadBody : state.message}</Text>
        <ProblemReference code={state.code} traceId={state.traceId ?? state.requestId} style={styles.meta} />
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={signIn && !sessionReadFailed ? onSignIn : onRetry} style={({ pressed }) => [styles.action, busy && styles.disabled, pressed && !busy && styles.pressed]}>
          <Text style={styles.actionText}>{sessionReadFailed ? copy.reread : signIn ? copy.signIn : copy.retry}</Text>
        </Pressable>
        {sessionReadFailed ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onSignIn} style={({ pressed }) => [styles.secondaryAction, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.secondaryActionText}>{copy.signInAgain}</Text></Pressable> : null}
      </View>
    );
  }
  if (state.status === "empty") {
    return (
      <ProfileEmptyState
        icon="shareUp"
        title={copy.emptyTitle}
        body={copy.emptyBody}
        actionLabel={copy.create}
        onAction={onOpenPublishing}
      />
    );
  }
  const filteredItems = filter === "creation" ? state.items.filter(work => work.kind === "design" || work.kind === "product") : state.items;
  const visibleItems = filteredItems.slice(0, 6);
  return (
    <View onLayout={grid.onLayout} style={styles.grid}>
      {visibleItems.map((work) => {
        const coverUrl = publicOwnedCover(work);
        const displayTitle = cleanPublicContentTitle(work.title) || cleanPublicContentBody(work.body) || "我的分享";
        const statusLabel = work.moderationStatus === "hidden" ? copy.hidden : copy.status[work.publicationStatus];
        const showStatusBadge = work.moderationStatus === "hidden" || work.publicationStatus !== "published";
        const isVideo = work.kind === "video" || Boolean(work.videoAssetRef);
        const dateText = (work.publishedAt ?? work.updatedAt).slice(0, 10);
        const metaText = dateText ? `${statusLabel} · ${dateText}` : statusLabel;
        const openShared = onOpenSharedWork && work.publicationStatus === "published" && work.visibility === "public" && work.moderationStatus === "active" && work.policyDecision === "allow";
        return (
          <Pressable key={work.id} accessibilityHint={openShared ? confirmedProductCopy.shared : copy.openPublishing} accessibilityLabel={`${displayTitle}，${statusLabel}，${copy.version} ${work.publicationVersion}`} accessibilityRole="button" onPress={() => openShared ? onOpenSharedWork(work.id) : onOpenPublishing()} style={({ pressed }) => [styles.card, { width: grid.cardWidth }, pressed && styles.pressed]}>
            <View style={styles.cardContent}>
              <View style={styles.coverWrap}>
                {coverUrl ? <Image accessible={false} resizeMode="cover" source={{ uri: coverUrl }} style={styles.cover} /> : <View style={styles.cover} />}
                {showStatusBadge ? <View style={styles.status}><Text style={styles.statusText}>{statusLabel}</Text></View> : null}
                {isVideo ? (
                  <View pointerEvents="none" accessible={false} style={styles.videoBadge}>
                    <AppIcon color={colors.inverse} name="play" size={9} />
                  </View>
                ) : null}
              </View>
              <View style={styles.cardDetails}>
                <Text numberOfLines={1} style={styles.cardTitle}>{displayTitle}</Text>
                <Text numberOfLines={1} style={styles.cardMeta}>{metaText}</Text>
              </View>
            </View>
          </Pressable>
        );
      })}
      {visibleItems.length === 0 ? (
        <ProfileEmptyState
          icon="shareUp"
          title={copy.emptyTitle}
          body={copy.emptyBody}
          actionLabel={copy.create}
          onAction={onOpenPublishing}
        />
      ) : null}
      {state.nextCursor || state.items.length > visibleItems.length ? <Pressable accessibilityHint={state.nextCursor ? copy.loadedHint.replace("{count}", String(state.items.length)) : copy.remainingHint.replace("{count}", String(state.items.length - visibleItems.length))} accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{state.nextCursor ? copy.all : copy.allCount.replace("{count}", String(state.items.length))}</Text></Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: productCards.gap, marginHorizontal: productCards.gutter - spacing.md },
  card: { borderRadius: productCards.radius, backgroundColor: colors.surface, overflow: "hidden" },
  singleCard: { width: "100%" },
  cardContent: { position: "relative" },
  coverWrap: { position: "relative" },
  cover: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: colors.softFill },
  cardDetails: { paddingHorizontal: 10, paddingVertical: 8, gap: 3 },
  cardTitle: { ...typography.label, lineHeight: 18, color: colors.ink },
  cardMeta: { ...typography.caption, lineHeight: 18, color: colors.secondaryInk },
  status: { position: "absolute", left: 8, top: 8, alignSelf: "flex-start", borderRadius: 6, backgroundColor: colors.glass, paddingHorizontal: spacing.xs, paddingVertical: 2, alignItems: "center", justifyContent: "center" },
  statusText: { ...typography.caption, lineHeight: 16, color: colors.secondaryInk, fontWeight: "700" },
  videoBadge: { position: "absolute", top: 8, right: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: "rgba(17,19,24,0.52)", alignItems: "center", justifyContent: "center", paddingLeft: 2 },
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
