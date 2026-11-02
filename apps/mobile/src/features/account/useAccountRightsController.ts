import { useLayoutEffect, useState } from "react";
import { AppState } from "react-native";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { classifyMobileAccountMutationFailure } from "../../platform/auth/accountMutationState.ts";
import { canEditAccount } from "../../shared/account/accountEditingPolicy.ts";
import type { MobileAccountCenter } from "../../shared/account/accountSessionRepository.ts";
import type { AccountExportInput, AccountDeletionCancelInput, AccountDeletionRequestInput, VerifiedAccountRights, AccountExportPreview } from "../../shared/account/accountRightsRepository.ts";
import { accountRightsActions as copy } from "../../shared/messages/accountRightsActions.ts";

export type AccountRightsControllerInput = {
  readonly account: MobileAccountCenter; readonly sessionBinding: string | null; readonly disabled: boolean;
  requestExport(input: AccountExportInput): Promise<VerifiedAccountRights>;
  requestDeletion(input:AccountDeletionRequestInput):Promise<VerifiedAccountRights>;
  cancelDeletion(input: AccountDeletionCancelInput): Promise<VerifiedAccountRights>;
  previewExport(id: string): Promise<AccountExportPreview>;
};
type Pending = {readonly kind:"delete";readonly input:AccountDeletionRequestInput} | { readonly kind: "export"; readonly input: AccountExportInput } | { readonly kind: "cancel"; readonly input: AccountDeletionCancelInput };
type Scope = { active: boolean; flight: boolean; pending: Pending | null; ambiguous: boolean; previewEpoch: number };
type Feedback = { readonly message: string; readonly code?: string; readonly traceId?: string | null };

export function useAccountRightsController(input: AccountRightsControllerInput) {
  const [bound, setBound] = useState<{ binding: string | null; scope: Scope } | null>(null);
  const [feedback, setFeedback] = useState<{ binding: string | null; value: Feedback } | null>(null);
  const [preview, setPreview] = useState<{ binding: string; epoch: number; text: string } | null>(null);
  const [, render] = useState(0);
  useLayoutEffect(() => {
    const scope: Scope = { active: true, flight: false, pending: null, ambiguous: false, previewEpoch: 0 };
    setBound({ binding: input.sessionBinding, scope });
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") { scope.previewEpoch++; setPreview(null); }
    });
    return () => { scope.active = false; scope.pending = null; scope.previewEpoch++; subscription.remove(); };
  }, [input.sessionBinding]);
  const scope = bound?.binding === input.sessionBinding && bound.scope.active ? bound.scope : null;
  const disabled = input.disabled || !input.sessionBinding || !canEditAccount(input.account.profile.accountStatus) || !scope || scope.flight;
  const show = (value: Feedback) => setFeedback({ binding: input.sessionBinding, value });
  const submit = async (kind: Pending["kind"]) => {
    if (disabled || !scope?.active || scope.flight || !input.sessionBinding || scope.pending && scope.pending.kind !== kind) return;
    if (!scope.pending) {
      if (kind === "cancel") {
        const deletion = input.account.deletion;
        if (deletion?.status !== "scheduled") return;
        scope.pending = { kind, input: { requestId: deletion.id, expectedVersion: deletion.version, idempotencyKey: createSessionBoundIdempotencyKey(input.sessionBinding, "account-deletion-cancel") } };
      } else {
        if(kind==="delete"&&(input.account.deletionRequestAvailable!==true||input.account.profile.accountStatus!=="active"))return;
        scope.pending={kind,input:{idempotencyKey:createSessionBoundIdempotencyKey(input.sessionBinding,kind==="delete"?"account-deletion-request":"account-export")}};
      }
    }
    const command=scope.pending;if(!command)return;
    scope.flight = true; setPreview(null); show({ message: copy.submitting }); render(value => value + 1);
    try {
      if (command.kind === "export") await input.requestExport(command.input); else if(command.kind==="delete")await input.requestDeletion(command.input);else await input.cancelDeletion(command.input);
      if (!scope.active) return;
      scope.pending = null; scope.ambiguous = false;
      show({ message: kind === "export" ? copy.requested : kind==="delete"?copy.deletionRequested:copy.cancelled });
    } catch (error) {
      if (!scope.active) return;
      const failure = classifyMobileAccountMutationFailure(error);
      if (failure.retryPolicy === "same-key") scope.ambiguous = true;
      if (!scope.ambiguous) scope.pending = null;
      show({ message: failure.code === "ACCOUNT_RECENT_AUTH_REQUIRED" ? copy.recentAuth : scope.ambiguous ? copy.pending : failure.message, code: failure.code, traceId: failure.traceId });
    } finally { scope.flight = false; if (scope.active) render(value => value + 1); }
  };
  const readPreview = async (id: string) => {
    if (disabled || !scope?.active || scope.flight || scope.pending || !input.sessionBinding) return;
    const epoch = ++scope.previewEpoch;
    scope.flight = true; setPreview(null); show({ message: copy.submitting }); render(value => value + 1);
    try {
      const result = await input.previewExport(id);
      if (scope.active && scope.previewEpoch === epoch && AppState.currentState === "active") { setPreview({ binding: input.sessionBinding, epoch, text: result.text }); show({ message: "" }); }
    } catch (error) {
      if (scope.active && scope.previewEpoch === epoch) show({ message: isMobileApiError(error) && error.code === "ACCOUNT_RECENT_AUTH_REQUIRED" ? copy.recentAuth : isMobileApiError(error) ? error.message : copy.failed, code: isMobileApiError(error) ? error.code : "ACCOUNT_EXPORT_PREVIEW_FAILED", traceId: isMobileApiError(error) ? error.traceId : null });
    } finally { scope.flight = false; if (scope.active) render(value => value + 1); }
  };
  return {
    disabled, pendingKind: scope?.pending?.kind ?? null,
    canRequestDeletion:input.account.deletionRequestAvailable===true&&input.account.profile.accountStatus==="active",
    canCancel: input.account.deletion?.status === "scheduled",
    feedback: feedback?.binding === input.sessionBinding ? feedback.value : null,
    preview: preview?.binding === input.sessionBinding && scope?.previewEpoch === preview.epoch ? preview.text : null,
    requestDeletion:()=>submit("delete"), requestExport: () => submit("export"), cancelDeletion: () => submit("cancel"), readPreview,
    closePreview: () => { if (scope) scope.previewEpoch++; setPreview(null); },
  };
}
