import { useEffect, useRef, useState, type MutableRefObject } from "react";

import { classifyMobileAccountMutationFailure, type MobileAccountMutationFailure } from "../../platform/auth/accountMutationState.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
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

type PendingOperation = {
  readonly fingerprint: string;
  readonly idempotencyKey: string;
};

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

function operationKey(
  pending: MutableRefObject<PendingOperation | null>,
  fingerprint: string,
  sessionBinding: string | null,
  operation: "account-profile" | "account-preferences",
): string {
  if (pending.current?.fingerprint === fingerprint) return pending.current.idempotencyKey;
  const idempotencyKey = createSessionBoundIdempotencyKey(sessionBinding, operation);
  pending.current = { fingerprint, idempotencyKey };
  return idempotencyKey;
}

function failedFeedback(error: unknown): AccountWriteFeedback {
  return { status: "failure", ...classifyMobileAccountMutationFailure(error) };
}

export function useAccountWriteController(input: UseAccountWriteControllerInput) {
  const [profile, setProfile] = useState<AccountProfileDraft>(() => profileDraft(input.account));
  const [preferences, setPreferences] = useState<AccountPreferencesDraft>(() => preferencesDraft(input.account));
  const [profileDirty, setProfileDirty] = useState(false);
  const [preferencesDirty, setPreferencesDirty] = useState(false);
  const [profileErrors, setProfileErrors] = useState<AccountProfileErrors>({});
  const [profileFeedback, setProfileFeedback] = useState<AccountWriteFeedback>({ status: "idle" });
  const [preferencesFeedback, setPreferencesFeedback] = useState<AccountWriteFeedback>({ status: "idle" });
  const pendingProfile = useRef<PendingOperation | null>(null);
  const pendingPreferences = useRef<PendingOperation | null>(null);

  useEffect(() => {
    if (!profileDirty) setProfile(profileDraft(input.account));
  }, [input.account, profileDirty]);

  useEffect(() => {
    if (!preferencesDirty) setPreferences(preferencesDraft(input.account));
  }, [input.account, preferencesDirty]);

  const changeProfile = (field: AccountProfileField, value: string) => {
    const next = { ...profile, [field]: value };
    setProfile(next);
    setProfileDirty(!sameProfile(next, profileDraft(input.account)));
    setProfileErrors((current) => ({ ...current, [field]: undefined }));
    setProfileFeedback({ status: "idle" });
  };

  const blurProfile = (field: AccountProfileField) => {
    setProfileErrors((current) => ({ ...current, [field]: validateProfileField(field, profile[field]) }));
  };

  const restoreProfile = () => {
    setProfile(profileDraft(input.account));
    setProfileDirty(false);
    setProfileErrors({});
    setProfileFeedback({ status: "idle" });
    pendingProfile.current = null;
  };

  const togglePreference = (field: AccountPreferenceField) => {
    const next = { ...preferences, [field]: !preferences[field] };
    setPreferences(next);
    setPreferencesDirty(!samePreferences(next, preferencesDraft(input.account)));
    setPreferencesFeedback({ status: "idle" });
  };

  const restorePreferences = () => {
    setPreferences(preferencesDraft(input.account));
    setPreferencesDirty(false);
    setPreferencesFeedback({ status: "idle" });
    pendingPreferences.current = null;
  };

  const submitProfile = async () => {
    const errors = validateProfile(profile);
    setProfileErrors(errors);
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
    const expectedVersion = input.account.profile.version;
    const fingerprint = JSON.stringify({ expectedVersion, ...profile });
    try {
      const idempotencyKey = operationKey(pendingProfile, fingerprint, input.sessionBinding, "account-profile");
      setProfileFeedback({ status: "submitting" });
      const result = await input.updateProfile({ ...profile, expectedVersion, idempotencyKey });
      setProfile(profileDraft(result.account));
      setProfileDirty(false);
      setProfileErrors({});
      pendingProfile.current = null;
      setProfileFeedback({
        status: "success",
        message: "公开资料已保存，并已从服务端重新读取。",
        mutationRequestId: result.mutationRequestId,
        accountRequestId: result.requestId,
      });
      return null;
    } catch (error) {
      const feedback = failedFeedback(error);
      if (feedback.status === "failure" && feedback.retryPolicy !== "same-key") pendingProfile.current = null;
      setProfileFeedback(feedback);
      return null;
    }
  };

  const submitPreferences = async () => {
    const expectedVersion = input.account.preferences.version;
    const fingerprint = JSON.stringify({ expectedVersion, ...preferences });
    try {
      const idempotencyKey = operationKey(pendingPreferences, fingerprint, input.sessionBinding, "account-preferences");
      setPreferencesFeedback({ status: "submitting" });
      const result = await input.updatePreferences({ ...preferences, expectedVersion, idempotencyKey });
      setPreferences(preferencesDraft(result.account));
      setPreferencesDirty(false);
      pendingPreferences.current = null;
      setPreferencesFeedback({
        status: "success",
        message: "隐私与创作偏好已保存，并已从服务端重新读取。",
        mutationRequestId: result.mutationRequestId,
        accountRequestId: result.requestId,
      });
    } catch (error) {
      const feedback = failedFeedback(error);
      if (feedback.status === "failure" && feedback.retryPolicy !== "same-key") pendingPreferences.current = null;
      setPreferencesFeedback(feedback);
    }
  };

  return {
    profile,
    preferences,
    profileDirty,
    preferencesDirty,
    profileErrors,
    profileFeedback,
    preferencesFeedback,
    disabled: input.disabled,
    changeProfile,
    blurProfile,
    restoreProfile,
    togglePreference,
    restorePreferences,
    submitProfile,
    submitPreferences,
  };
}
