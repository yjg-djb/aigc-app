import { useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import type {
  MobileAccountCenter,
  MobileAccountPreferencesUpdate,
  MobileAccountProfileUpdate,
  VerifiedMobileAccountMutation,
} from "../../shared/account/accountSessionRepository.ts";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { accountEditingRestriction } from "../../shared/account/accountEditingPolicy.ts";
import {
  useAccountWriteController,
  type AccountPreferenceField,
  type AccountWriteFeedback,
} from "./useAccountWriteController.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";
import { AvatarField } from "./AvatarField.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";

type AccountWriteSectionsProps = {
  readonly account: MobileAccountCenter;
  readonly sessionBinding: string | null;
  readonly disabled: boolean;
  updateProfile(input: MobileAccountProfileUpdate): Promise<VerifiedMobileAccountMutation>;
  updatePreferences(input: MobileAccountPreferencesUpdate): Promise<VerifiedMobileAccountMutation>;
};

export function AccountWriteSections(props: AccountWriteSectionsProps) {
  const controller = useAccountWriteController(props);
  const restriction = accountEditingRestriction(props.account.profile.accountStatus);
  const profileSubmitting = controller.profileFeedback.status === "submitting";
  const preferencesSubmitting = controller.preferencesFeedback.status === "submitting";
  const busy = controller.disabled || profileSubmitting || preferencesSubmitting;
  const profileDisabled = busy || controller.editingLocked;
  const changeAvatar = (url: string) => controller.changeProfile("avatarUrl", url);
  const preferencesDisabled = busy || controller.editingLocked;
  const displayNameRef = useRef<TextInput>(null);
  const bioRef = useRef<TextInput>(null);
  const [profileExpanded, setProfileExpanded] = useState(false);
  const [lastSavedProfileReq, setLastSavedProfileReq] = useState<string | null>(null);
  if (controller.profileFeedback.status === "success" && controller.profileFeedback.mutationRequestId !== lastSavedProfileReq) {
    setLastSavedProfileReq(controller.profileFeedback.mutationRequestId);
    setProfileExpanded(false);
  }

  const submitProfile = async () => {
    const invalidField = await controller.submitProfile();
    if (invalidField === "displayName") displayNameRef.current?.focus();
    if (invalidField === "bio") bioRef.current?.focus();
  };

  return (
    <>
      {restriction ? <View accessibilityLiveRegion="polite" style={styles.feedback}><Text style={styles.feedbackTitle}>{restriction}</Text></View> : null}
      {controller.editingLocked ? <View accessibilityLiveRegion="polite" style={[styles.feedback, styles.pendingFeedback]}><Text style={styles.feedbackTitle}>{zhCN.accountWrites.pending}</Text><Text style={styles.feedbackMeta}>{zhCN.accountWrites.localOnly}</Text></View> : null}
      <WriteSection
        collapsed
        expanded={profileExpanded}
        onToggle={() => setProfileExpanded(value => !value)}
        title="公开资料"
        summary={<ProfileSummary name={props.account.profile.displayName} bio={props.account.profile.bio} avatarUrl={props.account.profile.avatarUrl} saved={controller.profileFeedback.status === "success"} />}
      >
        <WriteFeedbackView feedback={controller.profileFeedback} />
        {controller.profileConflict && controller.pendingKind !== "profile" ? <Text accessibilityRole="alert" style={styles.feedbackTitle}>{zhCN.accountWrites.conflict}</Text> : null}
        <WriteField
          error={controller.profileErrors.displayName}
          inputRef={displayNameRef}
          label="昵称（必填）"
          maxLength={40}
          editable={!profileDisabled}
          value={controller.profile.displayName}
          onBlur={() => controller.blurProfile("displayName")}
          onChangeText={(value) => controller.changeProfile("displayName", value)}
        />
        <WriteField
          error={controller.profileErrors.bio}
          inputRef={bioRef}
          label="个人简介"
          maxLength={160}
          multiline
          editable={!profileDisabled}
          value={controller.profile.bio}
          onBlur={() => controller.blurProfile("bio")}
          onChangeText={(value) => controller.changeProfile("bio", value)}
        />
        <AvatarField value={controller.profile.avatarUrl} disabled={profileDisabled} error={controller.profileErrors.avatarUrl}
          onChange={changeAvatar} />
        {controller.profileDirty || controller.pendingKind === "profile" || controller.profileFeedback.status === "failure" ? <ActionButtons
          dirty={controller.profileDirty || controller.pendingKind === "profile"}
          disabled={busy || controller.pendingKind === "preferences"}
          locked={controller.editingLocked}
          conflict={controller.profileConflict && controller.pendingKind !== "profile"}
          feedback={controller.profileFeedback}
          onRestore={controller.restoreProfile}
          onSubmit={() => void submitProfile()}
          submitLabel="保存公开资料"
        /> : null}
      </WriteSection>

      <WriteSection
        title="隐私与创作"
        summary={<Text style={styles.sectionSubtitle}>{zhCN.accountWrites.autoSavedSwitches}</Text>}
      >
        <PreferencesFeedback feedback={controller.preferencesFeedback} />
        <PreferenceToggle field="autoSaveCreations" label="自动保存创作" description={zhCN.accountWrites.autoSave} controller={controller} disabled={preferencesDisabled} />
        <PreferenceToggle field="publishPublicByDefault" label="作品默认公开" description="发布时默认允许社区浏览" controller={controller} disabled={preferencesDisabled} />
        <PreferenceToggle field="discoverableProfile" label="允许搜索我的主页" description="其他用户可以通过搜索找到你" controller={controller} disabled={preferencesDisabled} />
        <PreferenceToggle field="personalizedRecommendations" label="个性化推荐" description="根据浏览和收藏调整推荐内容" controller={controller} disabled={preferencesDisabled} />
        <PreferenceToggle field="analyticsConsent" label="匿名统计" description="只发送不含个人信息的使用数据，默认关闭" controller={controller} disabled={preferencesDisabled} />
        {controller.pendingKind === "preferences" ? <ActionButtons
          dirty
          disabled={busy}
          locked={controller.editingLocked}
          conflict={false}
          feedback={controller.preferencesFeedback}
          onRestore={controller.restorePreferences}
          onSubmit={() => void controller.submitPreferences()}
          submitLabel="重试保存"
        /> : null}
      </WriteSection>
    </>
  );
}

type Controller = ReturnType<typeof useAccountWriteController>;

function WriteSection({ title, summary, children, collapsed = false, expanded: controlledExpanded, onToggle }: { title: string; summary: ReactNode; children: ReactNode; collapsed?: boolean; expanded?: boolean; onToggle?: () => void }) {
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(!collapsed);
  const expanded = controlledExpanded ?? uncontrolledExpanded;
  const toggle = onToggle ?? (() => setUncontrolledExpanded(value => !value));
  return (
    <View style={styles.section}>
      <Pressable accessibilityLabel={`${title}，${expanded ? "收起" : "展开编辑"}`} accessibilityRole="button" accessibilityState={{ expanded }} onPress={toggle} style={styles.sectionHeader}>
        <View style={styles.rowCopy}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
          {summary}
        </View>
        {collapsed && !expanded ? <Text style={styles.editHint}>编辑</Text> : null}
        <AppIcon color={colors.muted} name={expanded ? "chevron-up" : collapsed ? "chevron-right" : "chevron-down"} size={18} />
      </Pressable>
      {expanded ? <View style={styles.sectionBody}>{children}</View> : null}
    </View>
  );
}

function ProfileSummary({ name, bio, avatarUrl, saved = false }: { readonly name: string; readonly bio: string | null; readonly avatarUrl: string | null; readonly saved?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={styles.profileSummary}>
      {avatarUrl && !failed
        ? <Image accessibilityLabel="头像" source={{ uri: avatarUrl }} onError={() => setFailed(true)} style={styles.summaryAvatar} />
        : <View accessibilityLabel="默认头像" accessibilityRole="image" style={styles.summaryAvatar}><View style={styles.avatarHead} /><View style={styles.avatarShoulders} /></View>}
      <View style={styles.rowCopy}>
        <View style={styles.profileNameRow}>
          <Text numberOfLines={1} style={styles.rowTitle}>{name}</Text>
          {saved ? <View style={styles.savedPill}><Text style={styles.savedPillText}>已保存</Text></View> : null}
        </View>
        <Text numberOfLines={1} style={styles.rowDescription}>{bio || "暂无简介"}</Text>
      </View>
    </View>
  );
}

function PreferencesFeedback({ feedback }: { readonly feedback: AccountWriteFeedback }) {
  if (feedback.status === "idle") return null;
  if (feedback.status === "submitting") return <Text accessibilityLiveRegion="polite" style={styles.rowDescription}>正在保存…</Text>;
  if (feedback.status === "success") return <Text accessibilityLiveRegion="polite" style={styles.rowDescription}>已保存</Text>;
  return <WriteFeedbackView feedback={feedback.retryPolicy === "same-key" ? feedback : { ...feedback, message: `${feedback.message}${zhCN.accountWrites.switchReverted}` }} />;
}

function WriteField({ label, error, inputRef, multiline = false, ...props }: ComponentProps<typeof TextInput> & {
  readonly label: string;
  readonly error?: string;
  readonly inputRef?: Ref<TextInput>;
  readonly multiline?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...props}
        ref={inputRef}
        accessibilityHint={error ?? props.accessibilityHint}
        accessibilityLabel={props.accessibilityLabel ?? label}
        multiline={multiline}
        placeholderTextColor={colors.quiet}
        style={[styles.input, multiline && styles.textarea, error && styles.inputError]}
      />
      {error ? <Text accessibilityLiveRegion="polite" style={styles.fieldError}>{error}</Text> : null}
    </View>
  );
}

function PreferenceToggle({ field, label, description, controller, disabled }: {
  readonly field: AccountPreferenceField;
  readonly label: string;
  readonly description: string;
  readonly controller: Controller;
  readonly disabled: boolean;
}) {
  const enabled = controller.preferences[field];
  return (
    <Pressable
      accessibilityHint={description}
      accessibilityLabel={label}
      accessibilityRole="switch"
      accessibilityState={{ checked: enabled, disabled }}
      disabled={disabled}
      onPress={() => void controller.togglePreferenceAndSave(field)}
      style={({ pressed }) => [styles.toggleRow, disabled && styles.controlDisabled, pressed && !disabled && styles.controlPressed]}
    >
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{label}</Text>
        <Text style={styles.rowDescription}>{description}</Text>
      </View>
      <View style={[styles.switchTrack, enabled && styles.switchTrackActive]}>
        <View style={[styles.switchThumb, enabled && styles.switchThumbActive]} />
      </View>
    </Pressable>
  );
}

function ActionButtons({ dirty, disabled, locked, conflict, feedback, submitLabel, onSubmit, onRestore }: {
  readonly dirty: boolean;
  readonly disabled: boolean;
  readonly locked: boolean;
  readonly conflict: boolean;
  readonly feedback: AccountWriteFeedback;
  readonly submitLabel: string;
  readonly onSubmit: () => void;
  readonly onRestore: () => void;
}) {
  const submitDisabled = disabled || !dirty || conflict;
  const restoreDisabled = disabled || locked;
  const retryingSameRequest = feedback.status === "failure" && feedback.retryPolicy === "same-key";
  const label = retryingSameRequest ? "使用同一请求重试" : feedback.status === "failure" && feedback.retryPolicy === "new-key"
    ? "确认后重新保存"
    : submitLabel;
  return (
    <View style={styles.actionButtons}>
      <Pressable
        accessibilityHint={retryingSameRequest ? "确认上次保存结果，避免重复提交" : "保存并更新账号资料"}
        accessibilityRole="button"
        accessibilityState={{ busy: feedback.status === "submitting", disabled: submitDisabled }}
        disabled={submitDisabled}
        onPress={onSubmit}
        style={({ pressed }) => [styles.primaryButton, submitDisabled && styles.controlDisabled, pressed && !submitDisabled && styles.controlPressed]}
      >
        {feedback.status === "submitting" ? <ActivityIndicator accessibilityLabel="正在保存账号设置" color={colors.inverse} /> : null}
        <Text style={styles.primaryButtonText}>{feedback.status === "submitting" ? "正在保存…" : label}</Text>
      </Pressable>
      {dirty ? (
        <Pressable
          accessibilityHint="放弃未提交的修改，恢复已保存的内容"
          accessibilityRole="button"
          accessibilityState={{ disabled: restoreDisabled }}
          disabled={restoreDisabled}
          onPress={onRestore}
          style={({ pressed }) => [styles.restoreButton, restoreDisabled && styles.controlDisabled, pressed && !restoreDisabled && styles.controlPressed]}
        >
          <Text style={styles.restoreButtonText}>载入最新内容</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function WriteFeedbackView({ feedback }: { readonly feedback: AccountWriteFeedback }) {
  if (feedback.status === "idle" || feedback.status === "submitting") return null;
  if (feedback.status === "success") {
    return (
      <View accessibilityLiveRegion="polite" style={[styles.feedback, styles.feedbackSuccess]}>
        <Text style={styles.feedbackTitle}>{feedback.message}</Text>
        <></>
        <></>
      </View>
    );
  }
  const recovery = feedback.retryPolicy === "same-key"
    ? zhCN.accountWrites.pending
    : feedback.kind === "conflict"
      ? zhCN.accountWrites.versionConflict
      : feedback.kind === "authentication-required"
        ? "请重新登录并完成账号验证。"
        : "请修正问题后再试。";
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.feedback, feedback.kind === "offline" ? styles.feedbackOffline : styles.feedbackError]}>
      <Text style={styles.feedbackTitle}>{feedback.message}</Text>
      <Text style={styles.feedbackBody}>{recovery}</Text>
      <ProblemReference code={feedback.code} traceId={feedback.traceId} style={styles.feedbackMeta} />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: 15, ...shadows.card },
  sectionHeader: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sectionTitle: { ...typography.heading, color: colors.ink },
  sectionSubtitle: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  editHint: { ...typography.small, color: colors.muted },
  profileSummary: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm },
  profileNameRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  savedPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.pill, backgroundColor: colors.successSoft },
  savedPillText: { ...typography.utility, color: colors.teal, fontWeight: "700" },
  summaryAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", gap: 2, overflow: "hidden" },
  avatarHead: { width: 9, height: 9, borderRadius: 4.5, backgroundColor: colors.muted },
  avatarShoulders: { width: 20, height: 10, borderTopLeftRadius: 10, borderTopRightRadius: 10, backgroundColor: colors.muted },
  sectionBody: { marginTop: 13, gap: spacing.sm },
  field: { gap: spacing.xs },
  fieldLabel: { ...typography.label, color: colors.secondaryInk },
  fieldError: { ...typography.utility, color: colors.rose, fontWeight: "700" },
  input: { minHeight: 48, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.softFill, paddingHorizontal: 13, ...typography.body, color: colors.ink },
  inputError: { borderWidth: 1, borderColor: colors.rose, backgroundColor: colors.roseSoft },
  textarea: { minHeight: 88, paddingTop: 12, textAlignVertical: "top" },
  toggleRow: { minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  rowDescription: { ...typography.utility, color: colors.muted, marginTop: 2 },
  switchTrack: { width: 42, height: 24, borderRadius: 12, backgroundColor: colors.subduedFill, padding: 3 },
  switchTrackActive: { backgroundColor: colors.ink },
  switchThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.surface },
  switchThumbActive: { transform: [{ translateX: 18 }] },
  actionButtons: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  primaryButton: { minHeight: 48, flexGrow: 1, minWidth: 190, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900", textAlign: "center" },
  restoreButton: { minHeight: 48, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  restoreButtonText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  feedback: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.sm },
  pendingFeedback: { borderColor: colors.strongLine, backgroundColor: colors.infoSoft },
  feedbackSuccess: { borderColor: colors.teal, backgroundColor: colors.infoSoft },
  feedbackOffline: { borderColor: colors.strongLine, backgroundColor: colors.infoSoft },
  feedbackError: { borderColor: colors.rose, backgroundColor: colors.roseSoft },
  feedbackTitle: { ...typography.small, color: colors.ink, fontWeight: "800" },
  feedbackBody: { ...typography.utility, color: colors.secondaryInk, marginTop: spacing.xxs },
  feedbackMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  controlPressed: { opacity: 0.7 },
  controlDisabled: { opacity: 0.4 },
});
