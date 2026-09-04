import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { OwnedPublicationList } from "./OwnedPublicationList.tsx";
import { PublicationComposer } from "./PublicationComposer.tsx";
import { PublicationMutationFeedback } from "./PublicationMutationFeedback.tsx";
import { useOwnedContentMutationController } from "./useOwnedContentMutationController.ts";
import { useOwnedContentPublications, type OwnedContentReadState } from "./useOwnedContentPublications.ts";

export function ContentPublishingScreen({ onBack }: { onBack: () => void }) {
  const publications = useOwnedContentPublications();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const readyState = publications.state.status === "content" || publications.state.status === "empty" ? publications.state : null;
  const ready = readyState !== null;
  const items = readyState?.items ?? [];
  const nextCursor = readyState?.nextCursor ?? null;
  const capped=readyState?.capped??false;
  const selected = items.find((item) => item.id === selectedId) ?? null;
  const mutations = useOwnedContentMutationController({
    sessionBinding: publications.session.sessionBinding,
    acceptAuthority: publications.acceptAuthoritative,
    refreshAuthority: publications.retry,
  });

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的" title="内容发布" subtitle="草稿、发布、审核与撤回均以服务端为准" onBack={onBack} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.flex}>
        <OwnedPublicationList
          busy={mutations.busy||publications.loadingMore}
          capped={capped}
          header={<>
            <View style={styles.authorityBanner}>
            <Text style={styles.authorityEyebrow}>SERVER AUTHORITY · IDEMPOTENT WRITES</Text>
            <Text accessibilityRole="header" style={styles.authorityTitle}>只确认真实草稿与发布状态</Text>
            <Text style={styles.authorityBody}>每次写入都校验幂等回执，再重新读取作品权威状态。当前不提供视频上传、分享、举报、支付、推送或真实 AI。</Text>
            </View>
            <PublicationReadState state={publications.state} busy={publications.session.busy} onRetry={publications.retry} onSignIn={() => void publications.session.signIn()} />
            {ready ? (
            <>
              <PublicationMutationFeedback feedback={mutations.feedback} onDismiss={mutations.reset} onRetry={() => void mutations.retry()} onSignIn={() => void publications.session.signIn()} />
              <PublicationComposer
                key={selected ? `${selected.id}:${selected.updatedAt}` : mutations.feedback.status === "success" && mutations.feedback.operation === "content-draft-create" ? `new:${mutations.feedback.requestId}` : "new"}
                busy={mutations.busy||publications.loadingMore}
                onClearSelection={() => setSelectedId(null)}
                onCreateDraft={(input) => void mutations.createDraft(input)}
                onPublish={(input) => void mutations.publish(input)}
                payloadLocked={mutations.payloadLocked}
                selected={selected}
              />
            </>
          ) : null}
          </>}
          items={items}
          loadingMore={publications.loadingMore}
          maxLoaded={publications.maxLoaded}
          nextCursor={nextCursor}
          onLoadMore={publications.loadMore}
          onRestart={publications.retry}
          onSelect={(publication) => setSelectedId(publication.id)}
          onWithdraw={(publication, reason) => void mutations.withdraw({ creationId: publication.id, expectedVersion: publication.publicationVersion, reason })}
          pageFailure={publications.pageFailure}
          ready={ready}
          selectedId={selectedId}
        />
      </KeyboardAvoidingView>
    </View>
  );
}

function PublicationReadState({ state, busy, onRetry, onSignIn }: {
  readonly state: OwnedContentReadState;
  readonly busy: boolean;
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
}) {
  if (state.status === "content" || state.status === "empty") return <Text accessibilityLiveRegion="polite" selectable style={styles.readMeta}>列表权威 Request ID：{state.authority.requestId}{state.authority.traceId?` · Trace ID：${state.authority.traceId}`:""}</Text>;
  if (state.status === "loading") return <View accessibilityLiveRegion="polite" style={[styles.readPanel, styles.readLoading]}><ActivityIndicator accessibilityLabel="正在读取个人作品" color={colors.info} /><View style={styles.readCopy}><Text accessibilityRole="header" style={styles.readTitle}>正在读取个人作品</Text><Text style={styles.readBody}>正在向服务端确认当前账号的草稿和发布版本。</Text></View></View>;
  const signIn = state.status === "authentication-required";
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.readPanel, state.status === "offline" ? styles.readOffline : styles.readError]}>
      <Text accessibilityRole="header" style={styles.readTitle}>{signIn ? "需要安全登录" : state.status === "offline" ? "网络不可用" : "个人作品读取失败"}</Text>
      <Text style={styles.readBody}>{state.message}</Text>
      <Text selectable style={styles.readMeta}>错误代码：{state.code}{state.traceId ? ` · Trace ID：${state.traceId}` : ""}</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={signIn ? onSignIn : onRetry} style={({ pressed }) => [styles.readAction, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.readActionText}>{signIn ? "安全登录" : "重新读取"}</Text></Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  flex: { flex: 1 },
  authorityBanner: { borderRadius: radii.lg, backgroundColor: colors.ink, padding: spacing.md },
  authorityEyebrow: { ...typography.utility, color: colors.inverseQuiet },
  authorityTitle: { ...typography.heading, color: colors.inverse, marginTop: spacing.xxs },
  authorityBody: { ...typography.small, color: colors.inverseMuted, marginTop: spacing.xs },
  readPanel: { minHeight: 112, borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, padding: spacing.md, gap: spacing.sm },
  readLoading: { flexDirection: "row", alignItems: "center", backgroundColor: colors.infoSoft, borderColor: colors.strongLine },
  readOffline: { backgroundColor: colors.infoSoft, borderColor: colors.info },
  readError: { backgroundColor: colors.roseSoft, borderColor: colors.rose },
  readCopy: { flex: 1, minWidth: 0 },
  readTitle: { ...typography.heading, color: colors.ink },
  readBody: { ...typography.small, color: colors.secondaryInk },
  readMeta: { ...typography.utility, color: colors.muted },
  readAction: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  readActionText: { ...typography.label, color: colors.inverse },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.72 },
});
