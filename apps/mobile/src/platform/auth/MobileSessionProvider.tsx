import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { verifyMobileAccount, type MobileAccountCenter } from "../../shared/account/accountSessionRepository.ts";
import { registerMobileApiSessionProvider } from "../../shared/api/mobileApi.ts";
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
} from "./mobileOidcAdapter.ts";

registerMobileApiSessionProvider(mobileOidcAdapter);

export type MobileSessionStatus = "booting" | "signed-out" | "unverified" | "authenticated" | "error";
export type MobileSessionOperation = "sign-in" | "verify" | "refresh" | "sign-out" | null;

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

type MobileSessionContextValue = MobileSessionState & {
  readonly busy: boolean;
  signIn(): Promise<void>;
  verify(): Promise<void>;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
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

const MobileSessionContext = createContext<MobileSessionContextValue | null>(null);

async function verifiedState(summary: SessionSummary, operation: MobileSessionOperation): Promise<MobileSessionState> {
  const verified = await verifyMobileAccount();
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

export function MobileSessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<MobileSessionState>(initialState);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const summary = await mobileOidcAdapter.readSummary();
        if (!summary.present) {
          if (active) setState({
            ...initialState,
            status: "signed-out",
            accountRead: mobileAccountAuthenticationRequired(),
            message: "当前未登录。",
          });
          return;
        }
        try {
          const verified = await verifiedState(summary, null);
          if (active) setState(verified);
        } catch (error) {
          if (active) {
            const retained = await mobileOidcAdapter.readSummary().catch((): SessionSummary => ({ present: false, expiresAt: null, sessionBinding: null }));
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
        if (active) {
          const message = describeMobileSessionError(error);
          setState({
            ...initialState,
            status: "error",
            accountRead: classifyMobileAccountReadFailure(error, message),
            message,
          });
        }
      }
    })();
    return () => { active = false; };
  }, []);

  const runVerifiedOperation = useCallback(async (
    operation: Exclude<MobileSessionOperation, "sign-out" | null>,
    prepare: () => Promise<SessionSummary>,
  ) => {
    setState((current) => ({
      ...current,
      operation,
      accountRead: mobileAccountReadLoading,
      message: "正在完成安全身份校验…",
    }));
    let summary: SessionSummary | null = null;
    try {
      summary = await prepare();
      setState(await verifiedState(summary, null));
    } catch (error) {
      const currentSummary = await mobileOidcAdapter.readSummary().catch(
        (): SessionSummary => summary ?? { present: false, expiresAt: null, sessionBinding: null },
      );
      const message = describeMobileSessionError(error);
      setState({
        ...initialState,
        status: currentSummary.present ? "unverified" : "signed-out",
        expiresAt: currentSummary.expiresAt,
        sessionBinding: currentSummary.sessionBinding,
        accountRead: classifyMobileAccountReadFailure(error, message),
        message,
      });
    }
  }, []);

  const signIn = useCallback(async () => {
    await runVerifiedOperation("sign-in", () => mobileOidcAdapter.signIn());
  }, [runVerifiedOperation]);

  const verify = useCallback(async () => {
    await runVerifiedOperation("verify", () => mobileOidcAdapter.readSummary());
  }, [runVerifiedOperation]);

  const refresh = useCallback(async () => {
    await runVerifiedOperation("refresh", () => mobileOidcAdapter.refresh());
  }, [runVerifiedOperation]);

  const signOut = useCallback(async () => {
    setState((current) => ({ ...current, operation: "sign-out", message: "正在结束远端会话并撤销凭据…" }));
    try {
      const result = await mobileOidcAdapter.signOut();
      setState({
        ...initialState,
        status: "signed-out",
        accountRead: mobileAccountAuthenticationRequired(),
        message: result.refreshTokenRevoked
          ? "远端 Refresh Token 已撤销，本机安全会话已清除。"
          : "本机没有需要结束的登录会话。",
      });
    } catch (error) {
      const summary = await mobileOidcAdapter.readSummary().catch((): SessionSummary => ({ present: false, expiresAt: null, sessionBinding: null }));
      const message = describeMobileSessionError(error);
      setState((current) => ({
        ...current,
        status: summary.present ? (current.account ? "authenticated" : "unverified") : "error",
        operation: null,
        expiresAt: summary.expiresAt,
        sessionBinding: summary.sessionBinding,
        accountRead: current.account ? current.accountRead : classifyMobileAccountReadFailure(error, message),
        message,
      }));
    }
  }, []);

  const value = useMemo<MobileSessionContextValue>(() => ({
    ...state,
    busy: state.status === "booting" || state.operation !== null,
    signIn,
    verify,
    refresh,
    signOut,
  }), [refresh, signIn, signOut, state, verify]);

  return <MobileSessionContext.Provider value={value}>{children}</MobileSessionContext.Provider>;
}

export function useMobileSession(): MobileSessionContextValue {
  const value = useContext(MobileSessionContext);
  if (!value) throw new Error("useMobileSession must be used inside MobileSessionProvider.");
  return value;
}
