export type MobileSessionRecoveryFailureKind =
  | "authentication"
  | "cancelled"
  | "configuration"
  | "network"
  | "protocol"
  | "server";

export type MobileApiSessionRecoveryError = Error & {
  readonly code: string;
  readonly kind: MobileSessionRecoveryFailureKind;
  readonly retryable: boolean;
  readonly sessionInvalidated: boolean;
};

export type MobileApiAccessSession = {
  readonly accessToken: string;
  readonly sessionBinding: string;
};

export interface MobileApiSessionProvider {
  readAccessSession(): Promise<MobileApiAccessSession | null>;
  recoverAccessSession(expected: MobileApiAccessSession): Promise<MobileApiAccessSession | null>;
}

export type MobileApiSessionRegistration = {
  readonly provider: MobileApiSessionProvider | null;
};

export function isMobileApiSessionRecoveryError(error: unknown): error is MobileApiSessionRecoveryError {
  if (!(error instanceof Error) || !("code" in error) || !("kind" in error)
    || !("retryable" in error) || !("sessionInvalidated" in error)) return false;
  return typeof error.code === "string"
    && typeof error.kind === "string"
    && typeof error.retryable === "boolean"
    && typeof error.sessionInvalidated === "boolean";
}
