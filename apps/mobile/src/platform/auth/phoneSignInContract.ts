/** Implementations must complete server account verification before resolving
 * submit. The form cannot publish authenticated account state itself.
 */
export interface PhoneSignInAdapter {
  readonly passwordAvailable: boolean;
  readonly smsAvailable: boolean;
  requestSms(phone: string, signal: AbortSignal): Promise<{ challengeId: string; expiresInSeconds: number; resendAfterSeconds: number }>;
  submit(input:
    | { method: "password"; phone: string; password: string }
    | { method: "sms"; phone: string; code: string; challengeId: string }, signal: AbortSignal): Promise<void>;
}
