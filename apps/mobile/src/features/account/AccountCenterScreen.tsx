import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { MobileAccountReadState } from "../../platform/auth/accountReadState.ts";
import { useMobileSession, type MobileSessionStatus } from "../../platform/auth/MobileSessionProvider.tsx";
import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";

type ToggleKey = "autoSave" | "publicByDefault" | "searchable" | "recommendations" | "analytics";

export function AccountCenterScreen({ onBack, pendingDestination }: { onBack: () => void; pendingDestination?: string }) {
  const session = useMobileSession();
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [toggles, setToggles] = useState<Record<ToggleKey, boolean>>({ autoSave: true, publicByDefault: false, searchable: true, recommendations: true, analytics: false });
  const [exportState, setExportState] = useState<"idle" | "preparing">("idle");
  const [deletePhrase, setDeletePhrase] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!session.account) return;
    setDisplayName(session.account.profile.displayName);
    setBio(session.account.profile.bio ?? "");
    setAvatarUrl(session.account.profile.avatarUrl ?? "");
    setToggles({
      autoSave: session.account.preferences.autoSaveCreations,
      publicByDefault: session.account.preferences.publishPublicByDefault,
      searchable: session.account.preferences.discoverableProfile,
      recommendations: session.account.preferences.personalizedRecommendations,
      analytics: session.account.preferences.analyticsConsent,
    });
  }, [session.account]);

  const flash = (message: string) => {
    setNotice(message);
    scheduleTimeout("notice", () => setNotice(""), 2200);
  };
  const dismissNotice = () => { cancelTimeout("notice"); setNotice(""); };
  const toggle = (key: ToggleKey) => setToggles((current) => ({ ...current, [key]: !current[key] }));
  const requestExport = () => {
    setExportState("preparing");
    flash("数据副本界面已就绪；真实任务需由账号服务创建");
  };

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的" title="账号与隐私" subtitle="公开资料、隐私偏好、安全与账号数据" onBack={onBack} />
      {notice ? <Pressable accessibilityHint="关闭提示" accessibilityLiveRegion="polite" accessibilityRole="button" onPress={dismissNotice} style={({ pressed }) => [styles.notice, pressed && styles.controlPressed]}><Text style={styles.noticeText}>{notice}</Text></Pressable> : null}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.demoBanner}><Text style={styles.demoEyebrow}>REAL SESSION · DEMO WRITES</Text><Text style={styles.demoTitle}>登录与账号校验已接真实 Staging</Text><Text style={styles.demoBody}>安全登录、刷新、退出和账号只读校验为真实链路；资料编辑、偏好、导出、MFA 与注销仍是本地界面演示，不会伪造服务端成功。</Text></View>

        <Section title={zhCN.accountSession.title} subtitle={zhCN.accountSession.subtitle}>
          {pendingDestination ? (
            <View accessibilityLiveRegion="polite" style={styles.pendingDestination}>
              <Text style={styles.pendingDestinationLabel}>{zhCN.accountSession.pendingDestination}</Text>
              <Text accessibilityRole="header" style={styles.pendingDestinationValue}>{pendingDestination}</Text>
            </View>
          ) : null}
          <View accessibilityLiveRegion="polite" style={styles.sessionPanel}>
            <SessionStatusRow label="会话状态" value={sessionStatusLabel(session.status)} positive={session.status === "authenticated"} />
            <SessionStatusRow label="真实账号" value={session.account?.profile.displayName ?? "尚未取得已验证账号"} positive={Boolean(session.account)} />
            <SessionStatusRow label="Request ID" value={session.requestId ?? "尚无"} positive={Boolean(session.requestId)} />
            <SessionStatusRow label="过期时间" value={session.expiresAt ?? "尚无"} positive={Boolean(session.expiresAt)} />
          </View>
          <AccountReadStatePanel
            busy={session.busy}
            onRetry={() => void session.verify()}
            onSignIn={() => void session.signIn()}
            sessionStatus={session.status}
            state={session.accountRead}
          />
          <View style={styles.sessionActions}>
            <SessionButton label="浏览器登录并验号" disabled={session.busy || session.status === "authenticated"} onPress={() => void session.signIn()} />
            <SessionButton label="重新验证账号" disabled={session.busy || (session.status !== "authenticated" && session.status !== "unverified")} onPress={() => void session.verify()} />
            <SessionButton label="刷新并验号" disabled={session.busy || (session.status !== "authenticated" && session.status !== "unverified")} onPress={() => void session.refresh()} />
            <SessionButton label="远端退出并清除" disabled={session.busy || session.status === "signed-out" || session.status === "error"} onPress={() => void session.signOut()} />
          </View>
          <Text style={styles.sessionMessage}>{session.message}</Text>
        </Section>

        {session.account ? (
          <>
            <Section title="公开资料" subtitle="已读取真实账号值；当前编辑与保存仍为本地演示">
              <Field label="昵称" value={displayName} onChangeText={setDisplayName} maxLength={32} />
              <Field label="个人简介" value={bio} onChangeText={setBio} maxLength={120} multiline />
              <Field label="头像地址" value={avatarUrl} onChangeText={setAvatarUrl} autoCapitalize="none" />
              <Pressable accessibilityRole="button" onPress={() => flash("资料保存界面已验证；当前未写入身份服务")} style={({ pressed }) => [styles.primaryButton, pressed && styles.controlPressed]}><Text style={styles.primaryButtonText}>保存公开资料</Text></Pressable>
            </Section>

            <Section title="隐私与创作偏好" subtitle="真实账号下应跨设备同步">
              <ToggleRow label="自动保存创作" description="编辑过程中持续保存草稿" enabled={toggles.autoSave} onPress={() => toggle("autoSave")} />
              <ToggleRow label="作品默认公开" description="发布时默认允许社区浏览" enabled={toggles.publicByDefault} onPress={() => toggle("publicByDefault")} />
              <ToggleRow label="允许搜索我的主页" description="其他用户可以通过搜索找到你" enabled={toggles.searchable} onPress={() => toggle("searchable")} />
              <ToggleRow label="个性化推荐" description="根据浏览和收藏调整推荐内容" enabled={toggles.recommendations} onPress={() => toggle("recommendations")} />
              <ToggleRow label="匿名统计" description="默认关闭；开启后只发送非敏感使用指标" enabled={toggles.analytics} onPress={() => toggle("analytics")} />
            </Section>

            <Section title="数据副本" subtitle="导出任务创建后 24 小时内可下载">
              <View style={styles.infoRow}><View><Text style={styles.infoLabel}>最新导出任务</Text><Text style={styles.infoBody}>{exportState === "preparing" ? "准备中 · 演示状态" : `服务端只读记录 ${session.account.exportCount} 项`}</Text></View><Text style={styles.infoFormat}>JSON</Text></View>
              <Pressable accessibilityRole="button" onPress={requestExport} style={({ pressed }) => [styles.secondaryButton, pressed && styles.controlPressed]}><Text style={styles.secondaryButtonText}>{exportState === "preparing" ? "刷新任务状态" : "申请账号数据副本"}</Text></Pressable>
            </Section>

            <Section title="密码与双重验证" subtitle="密码、TOTP 和恢复设置由身份中心管理">
              <ActionRow title="密码与登录设备" description="查看登录会话并修改密码" action="前往身份中心" onPress={() => flash("身份中心尚未接入当前开发构建")} />
              <ActionRow title="双重验证 MFA" description="管理验证器与恢复方式" action="管理" onPress={() => flash("MFA 必须由身份服务完成，App 不读取验证器密钥")} />
              <ActionRow title="登录会话" description="真实登录、刷新与退出统一由上方安全会话区域处理" action="查看上方" onPress={() => flash("请使用页面上方的真实安全会话操作")} />
            </Section>

            <Section danger title="注销账号" subtitle="真实申请进入 7 天冷静期，期间可以撤销">
              <Text style={styles.deleteHelp}>输入“注销账号”后才能继续。店主或管理员需要先完成权限移交。</Text>
              <TextInput accessibilityHint="输入页面提示的四个汉字后才会启用申请按钮" accessibilityLabel="注销确认文字" value={deletePhrase} onChangeText={setDeletePhrase} placeholder="请输入：注销账号" placeholderTextColor={colors.quiet} style={styles.input} />
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: deletePhrase !== "注销账号" }} disabled={deletePhrase !== "注销账号"} onPress={() => flash("注销确认界面已验证；当前未向服务端提交申请")} style={({ pressed }) => [styles.dangerButton, deletePhrase !== "注销账号" && styles.buttonDisabled, pressed && deletePhrase === "注销账号" && styles.controlPressed]}><Text style={styles.dangerButtonText}>申请注销账号</Text></Pressable>
            </Section>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Section({ title, subtitle, danger = false, children }: { title: string; subtitle: string; danger?: boolean; children: React.ReactNode }) {
  return <View style={[styles.section, danger && styles.dangerSection]}><Text style={[styles.sectionTitle, danger && styles.dangerTitle]}>{title}</Text><Text style={styles.sectionSubtitle}>{subtitle}</Text><View style={styles.sectionBody}>{children}</View></View>;
}

function Field({ label, multiline = false, ...props }: React.ComponentProps<typeof TextInput> & { label: string; multiline?: boolean }) {
  return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><TextInput {...props} accessibilityLabel={props.accessibilityLabel ?? label} multiline={multiline} placeholderTextColor={colors.quiet} style={[styles.input, multiline && styles.textarea]} /></View>;
}

function ToggleRow({ label, description, enabled, onPress }: { label: string; description: string; enabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityHint={description} accessibilityLabel={label} accessibilityRole="switch" accessibilityState={{ checked: enabled }} onPress={onPress} style={({ pressed }) => [styles.toggleRow, pressed && styles.rowPressed]}><View style={styles.rowCopy}><Text style={styles.rowTitle}>{label}</Text><Text style={styles.rowDescription}>{description}</Text></View><View style={[styles.switchTrack, enabled && styles.switchTrackActive]}><View style={[styles.switchThumb, enabled && styles.switchThumbActive]} /></View></Pressable>;
}

function ActionRow({ title, description, action, onPress }: { title: string; description: string; action: string; onPress: () => void }) {
  return <Pressable accessibilityHint={description} accessibilityLabel={`${title}，${action}`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.actionRow, pressed && styles.rowPressed]}><View style={styles.rowCopy}><Text style={styles.rowTitle}>{title}</Text><Text style={styles.rowDescription}>{description}</Text></View><Text style={styles.actionText}>{action}</Text></Pressable>;
}

function sessionStatusLabel(status: MobileSessionStatus): string {
  if (status === "booting") return "启动检查中";
  if (status === "signed-out") return "未登录";
  if (status === "unverified") return "本机会话待验证";
  if (status === "authenticated") return "真实账号已验证";
  return "安全能力不可用";
}

function AccountReadStatePanel({ state, sessionStatus, busy, onSignIn, onRetry }: {
  state: MobileAccountReadState;
  sessionStatus: MobileSessionStatus;
  busy: boolean;
  onSignIn: () => void;
  onRetry: () => void;
}) {
  if (state.status === "ready") return null;
  if (state.status === "loading") {
    return (
      <View accessibilityLiveRegion="polite" style={[styles.readState, styles.readStateLoading]}>
        <ActivityIndicator accessibilityLabel={zhCN.accountSession.loadingTitle} color={colors.info} />
        <View style={styles.readStateCopy}>
          <Text accessibilityRole="header" style={styles.readStateTitle}>{zhCN.accountSession.loadingTitle}</Text>
          <Text style={styles.readStateBody}>{zhCN.accountSession.loadingBody}</Text>
        </View>
      </View>
    );
  }

  const authenticationRequired = state.status === "authentication-required" || sessionStatus === "signed-out";
  const title = state.status === "authentication-required"
    ? zhCN.accountSession.authenticationTitle
    : state.status === "offline"
      ? zhCN.accountSession.offlineTitle
      : zhCN.accountSession.errorTitle;
  const context = state.status === "authentication-required"
    ? zhCN.accountSession.authenticationBody
    : state.status === "offline"
      ? zhCN.accountSession.offlineBody
      : zhCN.accountSession.errorBody;

  return (
    <View style={[styles.readState, state.status === "offline" ? styles.readStateOffline : styles.readStateError]}>
      <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.readStateCopy}>
        <Text accessibilityRole="header" style={styles.readStateTitle}>{title}</Text>
        <Text style={styles.readStateBody}>{context} {state.message}</Text>
        <Text selectable style={styles.readStateMeta}>错误代码：{state.code}{state.traceId ? ` · Trace ID：${state.traceId}` : ""}</Text>
      </View>
      <Pressable
        accessibilityHint={authenticationRequired ? "使用系统浏览器完成安全登录" : "重新向账号服务读取权威状态"}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={authenticationRequired ? onSignIn : onRetry}
        style={({ pressed }) => [styles.readStateAction, busy && styles.buttonDisabled, pressed && !busy && styles.readStateActionPressed]}
      >
        <Text style={styles.readStateActionText}>{authenticationRequired ? zhCN.accountSession.signInAction : zhCN.accountSession.retryAction}</Text>
      </Pressable>
    </View>
  );
}

function SessionStatusRow({ label, value, positive }: { label: string; value: string; positive: boolean }) {
  return <View accessible accessibilityLabel={`${label}：${value}`} style={styles.sessionRow}><Text accessible={false} style={styles.sessionLabel}>{label}</Text><Text accessible={false} selectable style={[styles.sessionValue, positive && styles.sessionValuePositive]}>{value}</Text></View>;
}

function SessionButton({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.sessionButton, disabled && styles.sessionButtonDisabled, pressed && !disabled && styles.sessionButtonPressed]}><Text style={[styles.sessionButtonText, disabled && styles.sessionButtonTextDisabled]}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: 13 },
  notice: { position: "absolute", top: 78, left: spacing.lg, right: spacing.lg, zIndex: 20, minHeight: 42, borderRadius: radii.pill, backgroundColor: colors.darkGlass, paddingHorizontal: 15, alignItems: "center", justifyContent: "center" },
  noticeText: { ...typography.small, color: colors.inverse, fontWeight: "800", textAlign: "center" },
  demoBanner: { borderRadius: radii.lg, backgroundColor: colors.ink, padding: 16 },
  demoEyebrow: { ...typography.utility, color: colors.inverseQuiet },
  demoTitle: { ...typography.heading, color: colors.inverse, marginTop: 4 },
  demoBody: { ...typography.small, color: colors.inverseMuted, marginTop: 5 },
  pendingDestination: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.infoSoft, padding: spacing.sm },
  pendingDestinationLabel: { ...typography.utility, color: colors.muted },
  pendingDestinationValue: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  sessionPanel: { borderRadius: radii.md, backgroundColor: colors.softFill, padding: 12, gap: 8 },
  sessionRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  sessionLabel: { ...typography.utility, color: colors.muted, flex: 1 },
  sessionValue: { ...typography.utility, color: colors.rose, flex: 1.7, fontWeight: "800", textAlign: "right" },
  sessionValuePositive: { color: colors.teal },
  sessionActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  sessionButton: { width: "48.5%", minHeight: 46, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, paddingVertical: 9 },
  sessionButtonDisabled: { backgroundColor: colors.subduedFill },
  sessionButtonPressed: { opacity: 0.76 },
  sessionButtonText: { ...typography.utility, color: colors.inverse, fontWeight: "900", textAlign: "center" },
  sessionButtonTextDisabled: { color: colors.quiet },
  sessionMessage: { ...typography.utility, color: colors.muted },
  readState: { minHeight: 96, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.sm, gap: spacing.sm },
  readStateLoading: { flexDirection: "row", alignItems: "center", borderColor: colors.strongLine, backgroundColor: colors.infoSoft },
  readStateOffline: { borderColor: colors.strongLine, backgroundColor: colors.infoSoft },
  readStateError: { borderColor: colors.rose, backgroundColor: colors.roseSoft },
  readStateCopy: { flex: 1, minWidth: 0 },
  readStateTitle: { ...typography.heading, color: colors.ink },
  readStateBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  readStateMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  readStateAction: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  readStateActionPressed: { opacity: 0.7 },
  readStateActionText: { ...typography.label, color: colors.inverse },
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: 15, ...shadows.card },
  dangerSection: { borderWidth: 1, borderColor: "rgba(225,29,72,0.18)" },
  sectionTitle: { ...typography.heading, color: colors.ink },
  dangerTitle: { color: colors.rose },
  sectionSubtitle: { ...typography.small, color: colors.muted, marginTop: 3 },
  sectionBody: { marginTop: 13, gap: 10 },
  field: { gap: 5 },
  fieldLabel: { ...typography.label, color: colors.secondaryInk },
  input: { minHeight: 46, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: 13, ...typography.body, color: colors.ink },
  textarea: { minHeight: 84, paddingTop: 12, textAlignVertical: "top" },
  primaryButton: { minHeight: 46, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  secondaryButton: { minHeight: 44, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  secondaryButtonText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  toggleRow: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  rowDescription: { ...typography.utility, color: colors.muted, marginTop: 2 },
  switchTrack: { width: 42, height: 24, borderRadius: 12, backgroundColor: colors.subduedFill, padding: 3 },
  switchTrackActive: { backgroundColor: colors.teal },
  switchThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.surface },
  switchThumbActive: { transform: [{ translateX: 18 }] },
  infoRow: { minHeight: 54, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  infoLabel: { ...typography.small, color: colors.ink, fontWeight: "900" },
  infoBody: { ...typography.utility, color: colors.muted, marginTop: 2 },
  infoFormat: { ...typography.label, color: colors.info, borderRadius: radii.pill, backgroundColor: colors.infoSoft, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs },
  actionRow: { minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", gap: 10 },
  actionText: { ...typography.label, color: colors.info, maxWidth: 100, textAlign: "right" },
  deleteHelp: { ...typography.small, color: colors.muted },
  dangerButton: { minHeight: 46, borderRadius: radii.md, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center" },
  dangerButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  controlPressed: { opacity: 0.7 },
  rowPressed: { backgroundColor: colors.raisedSurface },
  buttonDisabled: { opacity: 0.35 },
});
