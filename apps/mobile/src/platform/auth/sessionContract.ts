export interface MobileApiSessionProvider {
  readAccessToken(): Promise<string | null>;
  recoverAccessToken(): Promise<string | null>;
}

export type MobileApiSessionRegistration = {
  readonly provider: MobileApiSessionProvider | null;
};
