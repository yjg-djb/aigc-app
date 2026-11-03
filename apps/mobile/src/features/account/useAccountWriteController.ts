import { useLayoutEffect, useState } from "react";

import { classifyMobileAccountMutationFailure, type MobileAccountMutationFailure } from "../../platform/auth/accountMutationState.ts";
import { createAccountEditSession } from "../../shared/account/accountEditSession.ts";
import { canEditAccount } from "../../shared/account/accountEditingPolicy.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import type {
  MobileAccountCenter,
  MobileAccountPreferencesUpdate,
  MobileAccountProfileUpdate,
  VerifiedMobileAccountMutation,
} from "../../shared/account/accountSessionRepository.ts";

export type AccountProfileDraft = {
  readonly displayName: string;
  readonly bio: string;
  readonly avatarUrl: string;
};

export type AccountPreferencesDraft = {
  readonly autoSaveCreations: boolean;
  readonly publishPublicByDefault: boolean;
  readonly personalizedRecommendations: boolean;
  readonly analyticsConsent: boolean;
  readonly discoverableProfile: boolean;
};

export type AccountProfileField = keyof AccountProfileDraft;
export type AccountPreferenceField = keyof AccountPreferencesDraft;
export type AccountProfileErrors = Readonly<Partial<Record<AccountProfileField, string>>>;

export type AccountWriteFeedback =
  | { readonly status: "idle" }
  | { readonly status: "submitting" }
  | {
      readonly status: "success";
      readonly message: string;
      readonly mutationRequestId: string;
      readonly accountRequestId: string;
    }
  | ({ readonly status: "failure" } & MobileAccountMutationFailure);

type SourcedDraft<T> = {
  readonly sessionBinding: string | null;
  readonly sourceVersion: number;
  readonly value: T;
  readonly dirty: boolean;
};
type SourcedErrors = { readonly sessionBinding: string | null; readonly sourceVersion: number; readonly value: AccountProfileErrors };
type BoundFeedback = { readonly sessionBinding: string | null; readonly value: AccountWriteFeedback };

type UseAccountWriteControllerInput = {
  readonly account: MobileAccountCenter;
  readonly sessionBinding: string | null;
  readonly disabled: boolean;
  updateProfile(input: MobileAccountProfileUpdate): Promise<VerifiedMobileAccountMutation>;
  updatePreferences(input: MobileAccountPreferencesUpdate): Promise<VerifiedMobileAccountMutation>;
};

function profileDraft(account: MobileAccountCenter): AccountProfileDraft {
  return {
    displayName: account.profile.displayName,
    bio: account.profile.bio ?? "",
    avatarUrl: account.profile.avatarUrl ?? "",
  };
}

function preferencesDraft(account: MobileAccountCenter): AccountPreferencesDraft {
  return {
    autoSaveCreations: account.preferences.autoSaveCreations,
    publishPublicByDefault: account.preferences.publishPublicByDefault,
    personalizedRecommendations: account.preferences.personalizedRecommendations,
    analyticsConsent: account.preferences.analyticsConsent,
    discoverableProfile: account.preferences.discoverableProfile,
  };
}

function sameProfile(left: AccountProfileDraft, right: AccountProfileDraft): boolean {
  return left.displayName.trim() === right.displayName.trim()
    && left.bio.trim() === right.bio.trim()
    && left.avatarUrl.trim() === right.avatarUrl.trim();
}

function samePreferences(left: AccountPreferencesDraft, right: AccountPreferencesDraft): boolean {
  return left.autoSaveCreations === right.autoSaveCreations
    && left.publishPublicByDefault === right.publishPublicByDefault
    && left.personalizedRecommendations === right.personalizedRecommendations
    && left.analyticsConsent === right.analyticsConsent
    && left.discoverableProfile === right.discoverableProfile;
}

function validateProfileField(field: AccountProfileField, value: string): string | undefined {
  const normalized = value.trim();
  if (field === "displayName" && (!normalized || normalized.length > 40)) {
    return "昵称不能为空且不能超过 40 个字符。";
  }
  if (field === "bio" && normalized.length > 160) {
    return "个人简介不能超过 160 个字符。";
  }
  if (field === "avatarUrl" && normalized.length > 2_048) {
    return "头像地址不能超过 2048 个字符。";
  }
  if (field === "avatarUrl" && normalized) {
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("unsafe avatar URL");
    } catch {
      return "头像必须使用安全的 HTTPS 地址。";
    }
  }
  return undefined;
}

function validateProfile(draft: AccountProfileDraft): AccountProfileErrors {
  const errors: Partial<Record<AccountProfileField, string>> = {};
  for (const field of ["displayName", "bio", "avatarUrl"] as const) {
    const error = validateProfileField(field, draft[field]);
    if (error) errors[field] = error;
  }
  return errors;
}

export function useAccountWriteController(input: UseAccountWriteControllerInput) {
  const editingAllowed = canEditAccount(input.account.profile.accountStatus);
  const disabled = input.disabled || !editingAllowed;
  const [storedProfile, setStoredProfile] = useState<SourcedDraft<AccountProfileDraft>>(() => ({ sessionBinding: input.sessionBinding, sourceVersion: input.account.profile.version, value: profileDraft(input.account), dirty: false }));
  const [storedPreferences, setStoredPreferences] = useState<SourcedDraft<AccountPreferencesDraft>>(() => ({ sessionBinding: input.sessionBinding, sourceVersion: input.account.preferences.version, value: preferencesDraft(input.account), dirty: false }));
  const [profileFeedbackState, setProfileFeedbackState] = useState<BoundFeedback>(() => ({ sessionBinding: input.sessionBinding, value: { status: "idle" } }));
  const [preferencesFeedbackState, setPreferencesFeedbackState] = useState<BoundFeedback>(() => ({ sessionBinding: input.sessionBinding, value: { status: "idle" } }));
  const [storedProfileErrors, setStoredProfileErrors] = useState<SourcedErrors>(() => ({ sessionBinding: input.sessionBinding, sourceVersion: input.account.profile.version, value: {} }));
  const [scope, setScope] = useState<{ binding: string | null; session: ReturnType<typeof createAccountEditSession> } | null>(null);
  const [stateBinding, setStateBinding] = useState(input.sessionBinding);
  const [stateEditingAllowed, setStateEditingAllowed] = useState(editingAllowed);
  if (stateBinding !== input.sessionBinding || stateEditingAllowed !== editingAllowed) {
    setStateBinding(input.sessionBinding);
    setStateEditingAllowed(editingAllowed);
    setStoredProfile({ sessionBinding: input.sessionBinding, sourceVersion: input.account.profile.version, value: profileDraft(input.account), dirty: false });
    setStoredPreferences({ sessionBinding: input.sessionBinding, sourceVersion: input.account.preferences.version, value: preferencesDraft(input.account), dirty: false });
    setStoredProfileErrors({ sessionBinding: input.sessionBinding, sourceVersion: input.account.profile.version, value: {} });
    setProfileFeedbackState({ sessionBinding: input.sessionBinding, value: { status: "idle" } });
    setPreferencesFeedbackState({ sessionBinding: input.sessionBinding, value: { status: "idle" } });
  }
  useLayoutEffect(() => {
    const session = createAccountEditSession(input.sessionBinding ?? "");
    setScope({ binding: input.sessionBinding, session });
    return () => session.dispose();
  }, [input.sessionBinding, editingAllowed]);
  useLayoutEffect(() => { scope?.session.setEnabled(!disabled); }, [scope, disabled]);
  const session = scope?.binding === input.sessionBinding && scope.session.isActive() ? scope.session : null;
  const profileState = storedProfile.sessionBinding !== input.sessionBinding || (!storedProfile.dirty && storedProfile.sourceVersion !== input.account.profile.version)
    ? { sessionBinding: input.sessionBinding, sourceVersion: input.account.profile.version, value: profileDraft(input.account), dirty: false }
    : storedProfile;
  const preferencesState = storedPreferences.sessionBinding !== input.sessionBinding || (!storedPreferences.dirty && storedPreferences.sourceVersion !== input.account.preferences.version)
    ? { sessionBinding: input.sessionBinding, sourceVersion: input.account.preferences.version, value: preferencesDraft(input.account), dirty: false }
    : storedPreferences;
  const profile = profileState.value;
  const preferences = preferencesState.value;
  const profileDirty = profileState.dirty;
  const preferencesDirty = preferencesState.dirty;
  const profileErrors = storedProfileErrors.sessionBinding === input.sessionBinding && (storedProfileErrors.sourceVersion === input.account.profile.version || profileDirty) ? storedProfileErrors.value : {};
  const profileFeedback = profileFeedbackState.sessionBinding === input.sessionBinding ? profileFeedbackState.value : { status: "idle" } as const;
  const preferencesFeedback = preferencesFeedbackState.sessionBinding === input.sessionBinding ? preferencesFeedbackState.value : { status: "idle" } as const;
  const setProfileFeedback = (value: AccountWriteFeedback) => setProfileFeedbackState({ sessionBinding: input.sessionBinding, value });
  const setPreferencesFeedback = (value: AccountWriteFeedback) => setPreferencesFeedbackState({ sessionBinding: input.sessionBinding, value });
  const pendingKind = session?.pendingKind() ?? null;
  const profileConflict = profileDirty && profileState.sourceVersion !== input.account.profile.version;
  const preferencesConflict = preferencesDirty && preferencesState.sourceVersion !== input.account.preferences.version;

  const changeProfile = (field: AccountProfileField, value: string) => {
    if (!session?.canEdit()) return;
    const next = { ...profile, [field]: value };
    setStoredProfile({ sessionBinding: input.sessionBinding, sourceVersion: profileState.sourceVersion, value: next, dirty: !sameProfile(next, profileDraft(input.account)) });
    setStoredProfileErrors({ sessionBinding: input.sessionBinding, sourceVersion: profileState.sourceVersion, value: { ...profileErrors, [field]: undefined } });
    setProfileFeedback({ status: "idle" });
  };

  const blurProfile = (field: AccountProfileField) => {
    if (!session?.canEdit()) return;
    setStoredProfileErrors({ sessionBinding: input.sessionBinding, sourceVersion: profileState.sourceVersion, value: { ...profileErrors, [field]: validateProfileField(field, profile[field]) } });
  };

  const restoreProfile = () => {
    if (!session?.canEdit()) return;
    setStoredProfile({ sessionBinding: input.sessionBinding, sourceVersion: input.account.profile.version, value: profileDraft(input.account), dirty: false });
    setStoredProfileErrors({ sessionBinding: input.sessionBinding, sourceVersion: input.account.profile.version, value: {} });
    setProfileFeedback({ status: "idle" });
  };

  const togglePreference = (field: AccountPreferenceField) => {
    if (!session?.canEdit()) return;
    const next = { ...preferences, [field]: !preferences[field] };
    setStoredPreferences({ sessionBinding: input.sessionBinding, sourceVersion: preferencesState.sourceVersion, value: next, dirty: !samePreferences(next, preferencesDraft(input.account)) });
    setPreferencesFeedback({ status: "idle" });
  };

  const restorePreferences = () => {
    if (!session?.canEdit()) return;
    setStoredPreferences({ sessionBinding: input.sessionBinding, sourceVersion: input.account.preferences.version, value: preferencesDraft(input.account), dirty: false });
    setPreferencesFeedback({ status: "idle" });
  };

  const submitProfile = async () => {
    if (!session?.canSubmit("profile") || !profileDirty && !pendingKind || profileConflict && pendingKind !== "profile") return null;
    const errors = validateProfile(profile);
    setStoredProfileErrors({ sessionBinding: input.sessionBinding, sourceVersion: profileState.sourceVersion, value: errors });
    const firstInvalidField = (["displayName", "bio", "avatarUrl"] as const).find((field) => Boolean(errors[field]));
    if (firstInvalidField) {
      setProfileFeedback({
        status: "failure",
        kind: "error",
        code: "ACCOUNT_PROFILE_INVALID",
        message: "请先修正公开资料中的错误。",
        retryPolicy: "none",
        traceId: null,
      });
      return firstInvalidField;
    }
    const attempt = session.begin("profile", { ...profile, expectedVersion: profileState.sourceVersion });
    if (!attempt || attempt.command.kind !== "profile") return null;
    try {
      setProfileFeedback({ status: "submitting" });
      const result = await input.updateProfile(attempt.command.input);
      if (!session.settle(attempt, "verified")) return null;
      setStoredProfile({ sessionBinding: input.sessionBinding, sourceVersion: result.account.profile.version, value: profileDraft(result.account), dirty: false });
      setStoredProfileErrors({ sessionBinding: input.sessionBinding, sourceVersion: result.account.profile.version, value: {} });
      setProfileFeedback({
        status: "success",
        message: "公开资料已保存，并已从服务端重新读取。",
        mutationRequestId: result.mutationRequestId,
        accountRequestId: result.requestId,
      });
      return null;
    } catch (error) {
      const failure = classifyMobileAccountMutationFailure(error);
      if (!session.settle(attempt, failure.retryPolicy === "same-key" ? "unconfirmed" : "rejected")) return null;
      setProfileFeedback({ status: "failure", ...failure, ...(session.pendingKind() ? { retryPolicy: "same-key", message: zhCN.accountWrites.unconfirmed } as const : {}) });
      return null;
    }
  };

  /** `draft` lets a switch save the value it just set; `revertOnReject` puts the switch back when the server refuses it. */
  const submitPreferences = async (draft: AccountPreferencesDraft = preferences, revertOnReject = false) => {
    const dirty = draft === preferences ? preferencesDirty : !samePreferences(draft, preferencesDraft(input.account));
    if (!session?.canSubmit("preferences") || !dirty && !pendingKind || preferencesConflict && pendingKind !== "preferences") return;
    const attempt = session.begin("preferences", { ...draft, expectedVersion: preferencesState.sourceVersion });
    if (!attempt || attempt.command.kind !== "preferences") return;
    try {
      setPreferencesFeedback({ status: "submitting" });
      const result = await input.updatePreferences(attempt.command.input);
      if (!session.settle(attempt, "verified")) return;
      setStoredPreferences({ sessionBinding: input.sessionBinding, sourceVersion: result.account.preferences.version, value: preferencesDraft(result.account), dirty: false });
      setPreferencesFeedback({
        status: "success",
        message: "隐私与创作偏好已保存，并已从服务端重新读取。",
        mutationRequestId: result.mutationRequestId,
        accountRequestId: result.requestId,
      });
    } catch (error) {
      const failure = classifyMobileAccountMutationFailure(error);
      if (!session.settle(attempt, failure.retryPolicy === "same-key" ? "unconfirmed" : "rejected")) return;
      // A refused save must not leave a switch showing a value the server never stored; an unconfirmed one stays for retry.
      if (revertOnReject && !session.pendingKind()) {
        setStoredPreferences({ sessionBinding: input.sessionBinding, sourceVersion: input.account.preferences.version, value: preferencesDraft(input.account), dirty: false });
      }
      setPreferencesFeedback({ status: "failure", ...failure, ...(session.pendingKind() ? { retryPolicy: "same-key", message: zhCN.accountWrites.unconfirmed } as const : {}) });
    }
  };

  const togglePreferenceAndSave = async (field: AccountPreferenceField) => {
    if (!session?.canEdit() || !session.canSubmit("preferences")) return;
    const next = { ...preferences, [field]: !preferences[field] };
    setStoredPreferences({ sessionBinding: input.sessionBinding, sourceVersion: preferencesState.sourceVersion, value: next, dirty: !samePreferences(next, preferencesDraft(input.account)) });
    await submitPreferences(next, true);
  };

  return {
    profile,
    preferences,
    profileDirty,
    preferencesDirty,
    profileErrors,
    profileFeedback,
    preferencesFeedback,
    disabled: disabled || session === null,
    editingLocked: pendingKind !== null,
    pendingKind,
    profileConflict,
    preferencesConflict,
    changeProfile,
    blurProfile,
    restoreProfile,
    togglePreference,
    togglePreferenceAndSave,
    restorePreferences,
    submitProfile,
    submitPreferences,
  };
}
