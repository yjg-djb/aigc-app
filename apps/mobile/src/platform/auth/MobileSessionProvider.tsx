import type { AccountExportInput, AccountDeletionCancelInput, AccountDeletionRequestInput, VerifiedAccountRights, AccountExportPreview } from "../../shared/account/accountRightsRepository.ts";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { MobileSessionContext } from "./mobileSessionContext.ts";

import {
  type MobileAccountCenter,
  type MobileAccountPreferencesUpdate,
  type MobileAccountProfileUpdate,
  type VerifiedMobileAccountMutation,
  type VerifiedMobileAccount,
} from "../../shared/account/accountSessionRepository.ts";
import {
  createMobileAccountWriteScope,
} from "../../shared/account/mobileAccountSessionRepository.ts";
import { registerMobileApiSessionProvider } from "../../shared/api/mobileApi.ts";
import { MobileApiError, isMobileApiError } from "../network/apiError.ts";
import {
  classifyMobileAccountReadFailure,
  mobileAccountAuthenticationRequired,
  mobileAccountReadLoading,
  mobileAccountReadReady,
  type MobileAccountReadState,
} from "./accountReadState.ts";
import {
  describeMobileSessionError,
  mobileOidcAdapter,
  type PasswordAccount,
} from "./mobileOidcAdapter.ts";
import {
  notifySessionDraftScopeChanged,
  resolveSessionDraftScope,
} from "./localPreferenceStore.ts";
import { createMobileSessionLifecycle } from "./mobileSessionLifecycle.ts";
import { nativeSignInErrors } from "../../shared/messages/nativeSignIn.ts";
import { assertAccountEditable, canEditAccount } from "../../shared/account/accountEditingPolicy.ts";

registerMobileApiSessionProvider(mobileOidcAdapter);

export type MobileSessionStatus = "booting" | "signed-out" | "unverified" | "authenticated" | "error";
export type MobileSessionOperation = "sign-in" | "verify" | "refresh" | "sign-out" | "change-password" | "update-profile" | "update-preferences" | "request-export" | "request-deletion" | "cancel-deletion" | "preview-export" | null;

type MobileSessionState = {
  readonly status: MobileSessionStatus;
  readonly operation: MobileSessionOperation;
  readonly account: MobileAccountCenter | null;
  readonly expiresAt: string | null;
  readonly sessionBinding: string | null;
  readonly requestId: string | null;
  readonly traceId: string | null;
  readonly accountRead: MobileAccountReadState;
  readonly message: string;
};

export type MobileSessionContextValue = MobileSessionState & {
  readonly busy: boolean;
  signIn(loginHint?: string): Promise<void>;
  signInWithNativeChallenge(authorize: (challenge: string, signal: AbortSignal) => Promise<string>, signal: AbortSignal): Promise<void>;
  verify(): Promise<void>;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
  changePassword(): Promise<void>;
  readPasswordAccount(expectedBinding: string): Promise<PasswordAccount>;
  changePasswordWithNativeChallenge(account: PasswordAccount, authorize: (challenge: string, signal: AbortSignal) => Promise<string>, signal: AbortSignal): Promise<void>;
  updateProfile(input: MobileAccountProfileUpdate): Promise<VerifiedMobileAccountMutation>;
  updatePreferences(input: MobileAccountPreferencesUpdate): Promise<VerifiedMobileAccountMutation>;
  requestAccountExport(input: AccountExportInput): Promise<VerifiedAccountRights>;
  requestAccountDeletion(input:AccountDeletionRequestInput):Promise<VerifiedAccountRights>;
  cancelAccountDeletion(input: AccountDeletionCancelInput): Promise<VerifiedAccountRights>;
  previewAccountExport(id: string): Promise<AccountExportPreview>;
};

type SessionSummary = {
  readonly present: boolean;
  readonly expiresAt: string | null;
  readonly sessionBinding: string | null;
};

const initialState: MobileSessionState = {
  status: "booting",
  operation: null,
  account: null,
  expiresAt: null,
  sessionBinding: null,
  requestId: null,
  traceId: null,
  accountRead: mobileAccountReadLoading,
  message: "正在检查本机安全会话…",
};

async function verifiedState(summary: SessionSummary, operation: MobileSessionOperation, own: (cleanup: () => void) => void): Promise<MobileSessionState> {
  if (!summary.present || !summary.sessionBinding || summary.sessionBinding.length < 16) throw new MobileApiError({ kind: "authentication", code: "AUTHENTICATION_REQUIRED", message: "请先完成安全登录后再验证账号。" });
  const scope = createMobileAccountWriteScope(summary.sessionBinding, () => mobileOidcAdapter.readSummary());
  own(() => scope.dispose());
  const verified = await scope.repository.verify();
  return {
    status: "authenticated",
    operation,
    account: verified.account,
    expiresAt: summary.expiresAt,
    sessionBinding: summary.sessionBinding,
    requestId: verified.requestId,
    traceId: verified.traceId,
    accountRead: mobileAccountReadReady,
    message: "安全会话与真实账号接口均已验证。",
  };
}

function isAccountVersionConflict(error: unknown): boolean {
  return isMobileApiError(error) && (
    error.code === "ACCOUNT_PROFILE_VERSION_CONFLICT"
    || error.code === "ACCOUNT_PREFERENCES_VERSION_CONFLICT"
  );
}

export function MobileSessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<MobileSessionState>(initialState);
  const identityLifecycle = useRef(createMobileSessionLifecycle());
  const mutationInFlight = useRef<object | null>(null);
  const [writeRevision, setWriteRevision] = useState(0);
  const [writeScope, setWriteScope] = useState<ReturnType<typeof createMobileAccountWriteScope> | null>(null);
  const writeScopeRef = useRef<ReturnType<typeof createMobileAccountWriteScope> | null>(null);
  const writeBinding = state.status === "authenticated" && state.accountRead.status === "ready"
    && canEditAccount(state.account?.profile.accountStatus)
    && (state.operation === null || state.operation === "update-profile" || state.operation === "update-preferences" || state.operation === "request-export" || state.operation === "request-deletion" || state.operation === "cancel-deletion" || state.operation === "preview-export") ? state.sessionBinding : null;
  useLayoutEffect(() => {
    const scope = writeBinding ? createMobileAccountWriteScope(writeBinding, () => mobileOidcAdapter.readSummary()) : null;
    writeScopeRef.current = scope; setWriteScope(scope);
    return () => { scope?.dispose(); if (writeScopeRef.current === scope) { writeScopeRef.current = null; mutationInFlight.current = null; } };
  }, [writeBinding, writeRevision]);

  useEffect(() => {
    const lifecycle = identityLifecycle.current; lifecycle.mount();
    const lease = lifecycle.begin("bootstrap")!;
    const active = () => lifecycle.current(lease);
    void (async () => {
      try {
        const summary = await mobileOidcAdapter.readSummary();
        if (!active()) return;
        if (!summary.present) {
          await notifySessionDraftScopeChanged(null);
          if (active()) setState({
            ...initialState,
            status: "signed-out",
            accountRead: mobileAccountAuthenticationRequired(),
            message: "当前未登录。",
          });
          return;
        }
        try {
          const verified = await verifiedState(summary, null, cleanup => lifecycle.own(lease, cleanup));
          await notifySessionDraftScopeChanged(resolveSessionDraftScope(verified));
          if (active()) setState(verified);
        } catch (error) {
          if (active()) {
            const retained = await mobileOidcAdapter.readSummary().catch((): SessionSummary => ({ present: false, expiresAt: null, sessionBinding: null }));
            if (!retained.present) await notifySessionDraftScopeChanged(null);
            if (!active()) return;
            const message = describeMobileSessionError(error);
            setState({
              ...initialState,
              status: retained.present ? "unverified" : "signed-out",
              expiresAt: retained.expiresAt,
              sessionBinding: retained.sessionBinding,
              accountRead: classifyMobileAccountReadFailure(error, message),
              message: retained.present
                ? `本机保留安全会话，但账号尚未重新验证：${message}`
                : message,
            });
          }
        }
      } catch (error) {
        if (active()) {
          const message = describeMobileSessionError(error);
          setState({
            ...initialState,
            status: "error",
            accountRead: classifyMobileAccountReadFailure(error, message),
            message,
          });
        }
      } finally { lifecycle.finish(lease); }
    })();
    return () => lifecycle.unmount();
  }, []);

  const runVerifiedOperation = useCallback(async (
    operation: "sign-in" | "verify" | "refresh",
    prepare: () => Promise<SessionSummary>,
    propagateFailure = false,
    signal?: AbortSignal,
  ) => {
    const lifecycle = identityLifecycle.current, lease = lifecycle.begin(operation);
    if (!lease) {
      if (propagateFailure) throw new Error("登录操作正在进行，请稍后再试。");
      return;
    }
    const active = () => lifecycle.current(lease);
    writeScopeRef.current?.dispose();
    writeScopeRef.current = null; mutationInFlight.current = null;
    setWriteRevision(value => value + 1);
    setState((current) => ({
      ...current,
      operation,
      accountRead: mobileAccountReadLoading,
      message: "正在完成安全身份校验…",
    }));
    let summary: SessionSummary | null = null;
    try {
      summary = await prepare();
      if (!active()) { if (propagateFailure) throw new Error("登录操作已结束。"); return; }
      if (signal?.aborted) throw new Error("登录已取消。");
      const verified = await verifiedState(summary, null, cleanup => lifecycle.own(lease, cleanup));
      if (signal?.aborted) throw new Error("登录已取消。");
      if (!active() && propagateFailure) throw new Error("登录操作已结束。");
      await notifySessionDraftScopeChanged(resolveSessionDraftScope(verified));
      if (active()) setState(verified);
    } catch (error) {
      if (!active()) { if (propagateFailure) throw error; return; }
      const currentSummary = await mobileOidcAdapter.readSummary().catch(
        (): SessionSummary => summary ?? { present: false, expiresAt: null, sessionBinding: null },
      );
      if (!currentSummary.present) await notifySessionDraftScopeChanged(null);
      if (!active()) { if (propagateFailure) throw error; return; }
      const message = describeMobileSessionError(error);
      setState({
        ...initialState,
        status: currentSummary.present ? "unverified" : "signed-out",
        expiresAt: currentSummary.expiresAt,
        sessionBinding: currentSummary.sessionBinding,
        accountRead: classifyMobileAccountReadFailure(error, message),
        message,
      });
      if (propagateFailure) throw error;
    } finally { lifecycle.finish(lease); }
  }, []);

  const signIn = useCallback(async (loginHint?: string) => {
    await runVerifiedOperation("sign-in", () => mobileOidcAdapter.signIn(loginHint));
  }, [runVerifiedOperation]);

  const signInWithNativeChallenge = useCallback(async (authorize: (challenge: string, signal: AbortSignal) => Promise<string>, signal: AbortSignal) => {
    await runVerifiedOperation("sign-in", () => mobileOidcAdapter.signInWithNativeChallenge(authorize, signal), true, signal);
  }, [runVerifiedOperation]);

  const verify = useCallback(async () => {
    await runVerifiedOperation("verify", () => mobileOidcAdapter.readSummary());
  }, [runVerifiedOperation]);

  useEffect(() => {
    let previous = AppState.currentState;
    const listener = AppState.addEventListener("change", next => {
      const resumed = previous !== "active" && next === "active";
      previous = next;
      // A transient network/locked-Keychain read is not a reason to start login.
      // Retry the existing account session after unlock/foreground, never the browser.
      if (resumed && state.operation === null && (state.status === "unverified" || state.status === "error")) void verify();
    });
    return () => listener.remove();
  }, [state.status, state.operation, verify]);

  const refresh = useCallback(async () => {
    await runVerifiedOperation("refresh", () => mobileOidcAdapter.refresh());
  }, [runVerifiedOperation]);

  const signOut = useCallback(async () => {
    const lifecycle = identityLifecycle.current, lease = lifecycle.begin("sign-out");
    if (!lease) return;
    const active = () => lifecycle.current(lease);
    writeScopeRef.current?.dispose();
    writeScopeRef.current = null; mutationInFlight.current = null;
    setWriteRevision(value => value + 1);
    setState((current) => ({ ...current, operation: "sign-out", message: "正在结束远端会话并撤销凭据…" }));
    try {
      const result = await mobileOidcAdapter.signOut();
      await notifySessionDraftScopeChanged(null);
      if (!active()) return;
      setState({
        ...initialState,
        status: "signed-out",
        accountRead: mobileAccountAuthenticationRequired(),
        message: result.refreshTokenRevoked
          ? "远端 Refresh Token 已撤销，本机安全会话已清除。"
          : "本机没有需要结束的登录会话。",
      });
    } catch (error) {
      if (!active()) return;
      const summary = await mobileOidcAdapter.readSummary().catch((): SessionSummary => ({ present: false, expiresAt: null, sessionBinding: null }));
      if (!active()) return;
      const message = describeMobileSessionError(error);
      setState((current) => {
        const retainedAccount = summary.present && current.sessionBinding === summary.sessionBinding ? current.account : null;
        return { ...current,
        status: summary.present ? (retainedAccount ? "authenticated" : "unverified") : "error",
        operation: null,
        account: retainedAccount,
        requestId: retainedAccount ? current.requestId : null,
        traceId: retainedAccount ? current.traceId : null,
        expiresAt: summary.expiresAt,
        sessionBinding: summary.sessionBinding,
        accountRead: retainedAccount && current.accountRead.status === "ready" ? current.accountRead : classifyMobileAccountReadFailure(error, message),
        message,
      }; });
    } finally { lifecycle.finish(lease); }
  }, []);

  const runPasswordChange = useCallback(async (prepare: (binding: string) => Promise<SessionSummary>) => {
    if (state.status !== "authenticated" || !state.account || !state.sessionBinding || state.accountRead.status !== "ready") {
      throw new MobileApiError({ kind: "authentication", code: "AUTHENTICATION_REQUIRED", message: "请先验证当前账号后再修改密码。" });
    }
    assertAccountEditable(state.account.profile.accountStatus);
    if (mutationInFlight.current) throw new Error("账号资料正在保存，请完成后再修改密码。");
    const lifecycle = identityLifecycle.current, lease = lifecycle.begin("change-password");
    if (!lease) throw new Error("另一项身份操作正在进行，请完成后重试。");
    const snapshot = state, active = () => lifecycle.current(lease);
    writeScopeRef.current?.dispose(); writeScopeRef.current = null;
    setWriteRevision(value => value + 1);
    setState(current => ({ ...current, operation: "change-password", message: "正在验证身份并修改密码…" }));
    let completed = false;
    try {
      const summary = await prepare(snapshot.sessionBinding!);
      completed = true;
      if (!active()) throw new Error("账号操作已结束，请重新验证。");
      const verified = await verifiedState(summary, null, cleanup => lifecycle.own(lease, cleanup));
      if (!active()) throw new Error("账号操作已结束，请重新验证。");
      setState({ ...verified, message: "密码已修改，当前账号已重新验证。" });
    } catch (error) {
      if (active()) {
        const summary = await mobileOidcAdapter.readSummary().catch((): SessionSummary => ({ present: false, expiresAt: null, sessionBinding: null }));
        if (!summary.present) await notifySessionDraftScopeChanged(null);
        if (active()) {
          const code = error instanceof Error && "code" in error ? error.code : null;
          const passwordUnconfirmed = code === "PASSWORD_CHANGED_CONFIRMATION_REQUIRED" || code === "PASSWORD_RESULT_UNCONFIRMED" || code === "PASSWORD_SESSION_CLEANUP_FAILED" || code === "PASSWORD_ACCOUNT_MISMATCH";
          const message = code === "PASSWORD_CHANGED_CONFIRMATION_REQUIRED" || code === "PASSWORD_RESULT_UNCONFIRMED" || code === "PASSWORD_SESSION_CLEANUP_FAILED"
            ? nativeSignInErrors[code] : describeMobileSessionError(error);
          // Cancelling the browser never signs out or switches the verified account.
          if (!completed && !passwordUnconfirmed && summary.present && summary.sessionBinding === snapshot.sessionBinding) {
            setState({ ...snapshot, operation: null, expiresAt: summary.expiresAt, message });
          } else {
            setState({ ...initialState, status: summary.present ? "unverified" : "signed-out", sessionBinding: summary.sessionBinding,
              expiresAt: summary.expiresAt, accountRead: classifyMobileAccountReadFailure(error, message), message });
          }
        }
      }
      throw error;
    } finally { lifecycle.finish(lease); }
  }, [state]);

  const changePassword = useCallback(() => runPasswordChange(binding => mobileOidcAdapter.changePassword(binding)), [runPasswordChange]);
  const readPasswordAccount = useCallback((binding: string) => mobileOidcAdapter.readPasswordAccount(binding), []);
  const changePasswordWithNativeChallenge = useCallback((account: PasswordAccount, authorize: (challenge: string, signal: AbortSignal) => Promise<string>, signal: AbortSignal) =>
    runPasswordChange(binding => {
      if (binding !== account.sessionBinding) throw new Error("当前账号已变化，请重新打开修改密码页面。");
      return mobileOidcAdapter.signInWithNativeChallenge(authorize, signal, account);
    }), [runPasswordChange]);

  const runAccountMutation = useCallback(async <T extends VerifiedMobileAccount,>(
    operation: "update-profile" | "update-preferences" | "request-export" | "request-deletion" | "cancel-deletion" | "preview-export",
    expectedSessionBinding: string,
    scope: ReturnType<typeof createMobileAccountWriteScope> | null,
    mutate: () => Promise<T>,
  ): Promise<T> => {
    if (!scope?.isActive() || writeScopeRef.current !== scope) throw new MobileApiError({ kind: "authentication", code: "ACCOUNT_SESSION_CHANGED", message: "账号保存所属的会话已结束，请重新验证。" });
    if (mutationInFlight.current) {
      throw new MobileApiError({
        kind: "configuration",
        code: "ACCOUNT_MUTATION_IN_PROGRESS",
        message: "另一个账号保存操作仍在进行，请等待其完成。",
      });
    }
    const ticket = {}; mutationInFlight.current = ticket;
    const current = () => scope.isActive() && writeScopeRef.current === scope && mutationInFlight.current === ticket;
    setState((current) => ({
      ...current,
      operation,
      message: operation === "update-profile" ? "正在保存资料并重读服务端…" : operation === "update-preferences" ? "正在保存偏好并重读服务端…" : "正在办理并核对账号记录…",
    }));
    try {
      await scope.assertSession();
      const result = await mutate();
      const currentSummary = await mobileOidcAdapter.readSummary().catch((cause): never => {
        throw new MobileApiError({
          kind: "authentication",
          code: "ACCOUNT_SESSION_RECHECK_FAILED",
          message: "写入后无法复核本机安全会话；已丢弃迟到结果，请重新登录确认账号状态。",
          cause,
        });
      });
      if (!currentSummary.present || currentSummary.sessionBinding !== expectedSessionBinding) {
        scope.dispose();
        throw new MobileApiError({
          kind: "authentication",
          code: "ACCOUNT_SESSION_CHANGED",
          message: "保存期间安全会话已经结束或切换；已丢弃迟到的账号结果，请重新验证。",
        });
      }
      if (!current()) throw new MobileApiError({ kind: "authentication", code: "ACCOUNT_SESSION_CHANGED", message: "已丢弃旧会话的账号保存结果。" });
      setState((current) => ({
        ...current,
        status: "authenticated",
        operation: null,
        account: result.account,
        requestId: result.requestId,
        traceId: result.traceId,
        accountRead: mobileAccountReadReady,
        message: operation === "update-profile"
          ? "资料已写入，并已重新读取服务端权威状态。"
          : operation === "update-preferences" ? "偏好已写入，并已重新读取服务端权威状态。" : "账号申请结果已从服务端重新核对。",
      }));
      return result;
    } catch (error) {
      if (!current()) {
        // A local credential mismatch closes this scope. It cannot clear a replacement identity operation.
        if (writeScopeRef.current === scope && mutationInFlight.current === ticket) setState(previous => previous.sessionBinding === expectedSessionBinding
          ? { ...initialState, status: "unverified", accountRead: mobileAccountAuthenticationRequired(), message: "安全会话已变化，账号保存尚未确认，请重新验证。" } : previous);
        throw error;
      }
      if (isAccountVersionConflict(error)) {
        try {
          const verified = await scope.repository.verify();
          if (!current()) throw error;
          setState((current) => ({
            ...current,
            status: "authenticated",
            operation: null,
            account: verified.account,
            requestId: verified.requestId,
            traceId: verified.traceId,
            accountRead: mobileAccountReadReady,
            message: "检测到其他设备的更新，已重读服务端；当前输入尚未提交。",
          }));
        } catch (reconcileError) {
          if (!current()) throw reconcileError;
          const message = describeMobileSessionError(reconcileError);
          setState((current) => ({
            ...current,
            operation: null,
            accountRead: classifyMobileAccountReadFailure(reconcileError, message),
            message: `检测到版本冲突，但重新读取账号失败：${message}`,
          }));
          throw new MobileApiError({
            kind: isMobileApiError(reconcileError) ? reconcileError.kind : "server",
            code: "ACCOUNT_CONFLICT_RECONCILE_FAILED",
            message: "账号已在其他设备更新，但当前无法重读权威状态；请恢复网络后先重新验证账号。",
            status: 409,
            traceId: isMobileApiError(reconcileError) ? reconcileError.traceId : null,
            retryable: true,
            cause: reconcileError,
          });
        }
      } else if (isMobileApiError(error) && (error.kind === "authentication" || error.status === 401)) {
        const summary = await mobileOidcAdapter.readSummary().catch(
          (): SessionSummary => ({ present: false, expiresAt: null, sessionBinding: null }),
        );
        if (!summary.present) await notifySessionDraftScopeChanged(null);
        if (!current()) throw error;
        setState({
          ...initialState,
          status: summary.present ? "unverified" : "signed-out",
          expiresAt: summary.expiresAt,
          sessionBinding: summary.sessionBinding,
          accountRead: mobileAccountAuthenticationRequired(error.message),
          message: error.message,
        });
      } else {
        const message = describeMobileSessionError(error);
        setState((current) => ({
          ...current,
          operation: null,
          message: `账号保存尚未确认：${message}`,
        }));
      }
      throw error;
    } finally {
      if (mutationInFlight.current === ticket) mutationInFlight.current = null;
    }
  }, []);

  const updateProfile = useCallback(async (input: MobileAccountProfileUpdate) => {
    if (state.status !== "authenticated" || !state.account || !state.sessionBinding) {
      throw new MobileApiError({
        kind: "authentication",
        code: "AUTHENTICATION_REQUIRED",
        message: "请先验证真实账号后再保存资料。",
      });
    }
    assertAccountEditable(state.account.profile.accountStatus);
    const command = { ...input };
    return runAccountMutation("update-profile", state.sessionBinding, writeScope, () => writeScope!.repository.updateProfile(command));
  }, [runAccountMutation, state.account, state.sessionBinding, state.status, writeScope]);

  const updatePreferences = useCallback(async (input: MobileAccountPreferencesUpdate) => {
    if (state.status !== "authenticated" || !state.account || !state.sessionBinding) {
      throw new MobileApiError({
        kind: "authentication",
        code: "AUTHENTICATION_REQUIRED",
        message: "请先验证真实账号后再保存偏好。",
      });
    }
    assertAccountEditable(state.account.profile.accountStatus);
    const command = { ...input };
    return runAccountMutation("update-preferences", state.sessionBinding, writeScope, () => writeScope!.repository.updatePreferences(command));
  }, [runAccountMutation, state.account, state.sessionBinding, state.status, writeScope]);

  const rightsScope = useCallback(() => {
    if (state.status !== "authenticated" || !state.account || !state.sessionBinding) throw new MobileApiError({ kind: "authentication", code: "AUTHENTICATION_REQUIRED", message: "请先验证账号。" });
    assertAccountEditable(state.account.profile.accountStatus);
    return { binding: state.sessionBinding, scope: writeScope };
  }, [state.status, state.account, state.sessionBinding, writeScope]);
  const requestAccountExport = useCallback((input: AccountExportInput) => {
    const { binding, scope } = rightsScope();
    return runAccountMutation("request-export", binding, scope, () => scope!.rights.requestExport(input));
  }, [rightsScope, runAccountMutation]);
  const requestAccountDeletion=useCallback((input:AccountDeletionRequestInput)=>{
    const {binding,scope}=rightsScope();
    if(state.account?.deletionRequestAvailable!==true)throw new MobileApiError({kind:"configuration",code:"ACCOUNT_DELETION_UNAVAILABLE",message:"注销服务暂不可用，请刷新记录或联系人工处理。"});
    return runAccountMutation("request-deletion",binding,scope,()=>scope!.rights.requestDeletion(input));
  },[rightsScope,runAccountMutation,state.account?.deletionRequestAvailable]);
  const cancelAccountDeletion = useCallback((input: AccountDeletionCancelInput) => {
    const { binding, scope } = rightsScope();
    return runAccountMutation("cancel-deletion", binding, scope, () => scope!.rights.cancelDeletion(input));
  }, [rightsScope, runAccountMutation]);
  const previewAccountExport = useCallback((id: string) => {
    const { binding, scope } = rightsScope();
    return runAccountMutation("preview-export", binding, scope, () => scope!.rights.previewExport(id));
  }, [rightsScope, runAccountMutation]);

  const value = useMemo<MobileSessionContextValue>(() => ({
    ...state,
    busy: state.status === "booting" || state.operation !== null,
    signIn,
    signInWithNativeChallenge,
    verify,
    refresh,
    signOut,
    changePassword, readPasswordAccount, changePasswordWithNativeChallenge,
    updateProfile,
    updatePreferences,
    requestAccountExport, requestAccountDeletion, cancelAccountDeletion, previewAccountExport,
  }), [readPasswordAccount, changePasswordWithNativeChallenge, changePassword, requestAccountExport, requestAccountDeletion, cancelAccountDeletion, previewAccountExport, refresh, signIn, signInWithNativeChallenge, signOut, state, updatePreferences, updateProfile, verify]);

  return <MobileSessionContext.Provider value={value}>{children}</MobileSessionContext.Provider>;
}

export function useMobileSession(): MobileSessionContextValue {
  const value = useContext(MobileSessionContext);
  if (!value) throw new Error("useMobileSession must be used inside MobileSessionProvider.");
  return value;
}
