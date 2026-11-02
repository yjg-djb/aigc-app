import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";
import { decodeAccountRights } from "./accountRights.ts";
import type { VerifiedMobileAccount } from "./accountSessionRepository.ts";

export type AccountExportInput = { readonly idempotencyKey: string };
export type AccountDeletionRequestInput = AccountExportInput;
export type AccountDeletionCancelInput = AccountExportInput & { readonly requestId: string; readonly expectedVersion: number };
export type VerifiedAccountRights = VerifiedMobileAccount & { readonly mutationRequestId: string; readonly mutationTraceId: string | null; readonly idempotencyKey: string };
export type AccountExportPreview = VerifiedMobileAccount & { readonly filename: string; readonly text: string };
type Command = {readonly kind:"delete";readonly input:AccountDeletionRequestInput} | { readonly kind: "export"; readonly input: AccountExportInput } | { readonly kind: "cancel"; readonly input: AccountDeletionCancelInput };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function fail(code: string, message: string): never { throw new MobileApiError({ kind: "protocol", code, message }); }
function identifier(value: string) { if (!uuid.test(value)) fail("ACCOUNT_RIGHTS_INPUT_INVALID", "申请编号无效，请更新记录。"); return value; }

/** Uses the account write scope's credential fence; never persists exported personal data. */
export function createAccountRightsRepository(client: MobileApiClient, verify: () => Promise<VerifiedMobileAccount>, signal: AbortSignal) {
  let flight = false;
  let acknowledged: { readonly command: string; readonly requestId: string; readonly traceId: string | null; readonly matches: (account: VerifiedMobileAccount["account"]) => boolean } | null = null;
  const active = () => { if (signal.aborted) throw new MobileApiError({ kind: "authentication", code: "ACCOUNT_SESSION_CHANGED", message: "会话已结束，请重新验证账号。" }); };
  signal.addEventListener("abort", () => { acknowledged = null; }, { once: true });
  async function mutate(command: Command): Promise<VerifiedAccountRights> {
    active();
    if (flight) fail("ACCOUNT_MUTATION_IN_PROGRESS", "上一项操作仍在确认中。");
    const key = identifier(command.input.idempotencyKey), fingerprint = JSON.stringify(command);
    if (command.kind === "cancel" && (!Number.isSafeInteger(command.input.expectedVersion) || command.input.expectedVersion < 1)) fail("ACCOUNT_RIGHTS_INPUT_INVALID", "注销记录版本无效，请更新记录。");
    if (acknowledged && acknowledged.command !== fingerprint) fail("ACCOUNT_RIGHTS_PENDING_RECHECK", "请先确认上一项申请结果，再发起新的操作。");
    flight = true;
    try {
      if (!acknowledged) {
        const response = await client.requestWithMetadata<unknown>(command.kind === "export" ? "/api/account/exports" : command.kind === "delete"?"/api/account/deletion":`/api/account/deletion/${identifier(command.input.requestId)}`, {
          method: command.kind === "cancel" ? "DELETE" : "POST", auth: "required", replayPolicy: "never", signal, idempotencyKey: key,
          body: command.kind === "cancel" ? { idempotency_key: key, expected_version: command.input.expectedVersion } : { idempotency_key: key },
        });
        active();
        if (!response.requestId || response.status !== (command.kind === "cancel" ? 200 : 202)) fail("ACCOUNT_RIGHTS_RECEIPT_INVALID", "未收到可核对的申请回执，请沿原申请重试。");
        let matches: (account: VerifiedMobileAccount["account"]) => boolean;
        if (command.kind === "export") {
          const item = decodeAccountRights([response.data], null).exports[0]!;
          matches = account => account.exports.some(value => value.id === item.id && value.requestedAt === item.requestedAt);
        } else if(command.kind === "delete") {
          const item=decodeAccountRights([],response.data).deletion!;
          if(item.status!=="scheduled"||item.cancelledAt!==null||Date.parse(item.scheduledFor)-Date.parse(item.requestedAt)!==7*86400000)fail("ACCOUNT_RIGHTS_RECEIPT_INVALID","注销回执不完整，请更新记录核对原申请。");
          matches=account=>account.deletion?.id===item.id&&account.deletion.version>=item.version&&((account.deletion.status==="scheduled"&&account.profile.accountStatus==="deletion_scheduled")||(account.deletion.status==="executing"&&account.profile.accountStatus==="deletion_executing"));
        } else {
          const item = decodeAccountRights([], response.data).deletion!;
          if (item.id !== command.input.requestId || item.status !== "cancelled" || item.version !== command.input.expectedVersion + 1 || !item.cancelledAt) fail("ACCOUNT_RIGHTS_RECEIPT_INVALID", "撤销回执与当前申请不符，请更新记录。");
          matches = account => account.deletion?.id === item.id && account.deletion.status === "cancelled" && account.deletion.version >= item.version && account.profile.accountStatus === "active";
        }
        acknowledged = { command: fingerprint, requestId: response.requestId, traceId: response.traceId, matches };
      }
      const receipt = acknowledged;
      let result: VerifiedMobileAccount;
      try { result = await verify(); }
      catch (cause) {
        if (isMobileApiError(cause) && (cause.kind === "authentication" || cause.status === 401)) throw cause;
        throw new MobileApiError({ kind: "protocol", code: "ACCOUNT_RIGHTS_AUTHORITY_UNCONFIRMED", message: "申请已有回执，但尚未确认最新记录。请重试核对原申请。", retryable: true, cause });
      }
      active();
      if (!receipt.matches(result.account)) fail("ACCOUNT_RIGHTS_AUTHORITY_UNCONFIRMED", "申请结果与最新记录尚未一致，请更新记录后核对原申请。");
      acknowledged = null;
      return { ...result, mutationRequestId: receipt.requestId, mutationTraceId: receipt.traceId, idempotencyKey: key };
    } finally { flight = false; }
  }
  return {
    requestDeletion:(input:AccountDeletionRequestInput)=>mutate({kind:"delete",input:{...input}}),
    requestExport: (input: AccountExportInput) => mutate({ kind: "export", input: { ...input } }),
    cancelDeletion: (input: AccountDeletionCancelInput) => mutate({ kind: "cancel", input: { ...input } }),
    async previewExport(exportId: string): Promise<AccountExportPreview> {
      active();
      if (flight || acknowledged) fail("ACCOUNT_RIGHTS_PENDING_RECHECK", "请先确认正在处理的申请。");
      flight = true;
      try {
        const response = await client.requestWithMetadata<unknown>(`/api/account/exports/${identifier(exportId)}/download`, { method: "POST", auth: "required", replayPolicy: "never", signal });
        active();
        const value = response.data;
        if (response.status !== 200 || !response.requestId || !value || typeof value !== "object" || !("filename" in value) || value.filename !== `ido-account-${exportId}.json` || !("inline_data" in value)) fail("ACCOUNT_EXPORT_RESPONSE_INVALID", "副本响应无效，未显示内容。");
        const payload = value.inline_data;
        if (!payload || typeof payload !== "object" || !("schema" in payload) || payload.schema !== "ido-account-export/v1") fail("ACCOUNT_EXPORT_RESPONSE_INVALID", "副本格式无法识别。");
        const text = JSON.stringify(payload, null, 2);
        if (text.length > 65_536) fail("ACCOUNT_EXPORT_PREVIEW_TOO_LARGE", "副本内容较多，手机预览暂不支持，请通过客服邮箱申请领取。");
        const result = await verify();
        active();
        if (!result.account.exports.some(item => item.id === exportId && item.status === "ready")) fail("ACCOUNT_EXPORT_NOT_READY", "副本已不可用，请更新记录。");
        return { ...result, filename: value.filename, text };
      } finally { flight = false; }
    },
  };
}
