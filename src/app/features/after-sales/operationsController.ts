import { ApiRequestError } from "../../services/httpClient";
import type { OperationsClient } from "./operationsClient";
import { assertOperationAuthority, assertOperationProof, normalizeOperationCommand, operationActions, operationFingerprint, type OperationAction, type OperationCommand, type OperationInput } from "./operationsContract";
import type { AfterSaleRequest } from "./types";

interface Intent { readonly original: AfterSaleRequest; readonly command: OperationCommand; readonly key: string; readonly fingerprint: string; readonly receipt: AfterSaleRequest | null; }
interface State {
  readonly items: readonly AfterSaleRequest[]; readonly nextCursor: string | null; readonly cursor: string | null; readonly history: readonly (string | null)[];
  readonly loading: boolean; readonly pageBusy: boolean; readonly error: string; readonly pageError: string;
  readonly selected: AfterSaleRequest | null; readonly action: OperationAction | null; readonly detailBusy: boolean; readonly detailError: string;
  readonly busy: boolean; readonly intent: Intent | null; readonly notice: string; readonly revision: number;
  // The reason category the queue is narrowed to; null shows every reason.
  readonly reasonCode: string | null;
  // The store must enter its password again before this money action (the server answered STORE_RECENT_AUTH_REQUIRED).
  readonly reauthRequired: boolean;
}
const initial: State = { items: [], nextCursor: null, cursor: null, history: [], loading: false, pageBusy: false, error: "", pageError: "", selected: null, action: null, detailBusy: false, detailError: "", busy: false, intent: null, notice: "", revision: 0, reasonCode: null, reauthRequired: false };
function errorMessage(error: unknown) { return error instanceof TypeError ? "网络连接失败，请检查连接后重试。" : error instanceof Error ? error.message : "售后操作失败，请重新读取。"; }
function sameTarget(a: AfterSaleRequest, b: AfterSaleRequest) { return a.id === b.id && a.order_id === b.order_id && a.fulfillment_id === b.fulfillment_id && a.request_type === b.request_type && a.request_no === b.request_no && a.reason === b.reason && a.created_at === b.created_at && a.requested_amount === b.requested_amount; }
/** Page-local queue and immutable pending intent. No automatic writes or persisted credentials. */
export function createOperationsController(api: OperationsClient, isCurrent: () => boolean, createKey: () => string = () => crypto.randomUUID()) {
  let state = initial, pageOwner = 0, detailOwner = 0;
  const listeners = new Set<() => void>(), verified = new Map<string, AfterSaleRequest>();
  const patch = (change: Partial<State>) => { if (!isCurrent()) return; state = { ...state, ...change }; listeners.forEach(listener => listener()); };
  const locked = () => state.busy || Boolean(state.intent);
  function keepVerified(row: AfterSaleRequest) { const prior = verified.get(row.id); if (!prior) return row; if (!sameTarget(prior, row)) throw new Error("售后记录归属发生变化，请重新进入。"); if (row.version === prior.version && (row.status !== prior.status || row.approved_amount !== prior.approved_amount || row.updated_at !== prior.updated_at)) throw new Error("售后同一版本返回不一致，请重新读取。"); return row.version < prior.version ? prior : row; }
  async function page(direction: "refresh" | "next" | "previous") {
    if (!isCurrent() || locked() || state.loading || state.pageBusy) return;
    if (direction === "next" && !state.nextCursor || direction === "previous" && !state.history.length) return;
    const owner = ++pageOwner, cursor = direction === "refresh" ? null : direction === "next" ? state.nextCursor : state.history.at(-1) ?? null;
    const history = direction === "refresh" ? [] : direction === "next" ? [...state.history, state.cursor] : state.history.slice(0, -1);
    patch({ loading: direction === "refresh", pageBusy: direction !== "refresh", error: "", pageError: "" });
    try { const result = await api.list(cursor, state.reasonCode); if (isCurrent() && owner === pageOwner) patch({ items: result.items.map(keepVerified), nextCursor: result.next_cursor, cursor, history }); }
    catch (error) { if (owner === pageOwner) patch(direction === "refresh" ? { error: errorMessage(error) } : { pageError: errorMessage(error) }); }
    finally { if (owner === pageOwner) patch({ loading: false, pageBusy: false }); }
  }
  async function review(item: AfterSaleRequest, action: OperationAction | null) {
    if (!isCurrent() || locked()) return;
    const owner = ++detailOwner;
    patch({ selected: null, action: null, detailBusy: true, detailError: "", notice: "", revision: state.revision + 1 });
    try {
      const row = await api.read(item.id); if (!isCurrent() || owner !== detailOwner) return;
      if (!sameTarget(item, row) || row.version < item.version || row.version < (verified.get(row.id)?.version ?? 0)) throw new Error("售后详情尚未同步，请重新读取后再处理。");
      keepVerified(row); verified.set(row.id, row);
      const allowed = action === null || operationActions(api.role, row).includes(action);
      patch({ selected: row, action: allowed ? action : null, items: state.items.map(entry => entry.id === row.id ? row : entry), detailError: allowed ? "" : "售后状态已变化，请按最新状态重新选择操作。" });
    } catch (error) { if (owner === detailOwner) patch({ detailError: errorMessage(error) }); }
    finally { if (owner === detailOwner) patch({ detailBusy: false }); }
  }
  async function execute(originalIntent: Intent, retry: boolean) {
    let intent = originalIntent;
    patch({ busy: true, intent, detailError: "", notice: "", reauthRequired: false });
    try {
      if (!intent.receipt) { const receipt = await api.write(intent.original, intent.command, intent.key); if (!isCurrent()) return; intent = { ...intent, receipt }; patch({ intent }); }
      const proof = await api.proof(intent.original.id, intent.key); if (!isCurrent()) return;
      assertOperationProof(proof, intent.original.id, intent.key, intent.fingerprint, intent.command);
      const authority = await api.read(intent.original.id); if (!isCurrent()) return;
      assertOperationAuthority(intent.original, intent.receipt!, proof, authority);
      verified.set(authority.id, authority);
      patch({ selected: authority, action: null, items: state.items.map(item => item.id === authority.id ? authority : item), intent: null, revision: state.revision + 1,
        notice: intent.command.action === "prepare_refund" || intent.command.action === "retry_refund" ? "已核对本次退款任务记录并回读当前售后状态；退款是否到账以支付渠道结果为准。" : "已核对本次操作记录并回读当前售后状态。" });
    } catch (error) {
      const rejected = !retry && !intent.receipt && error instanceof ApiRequestError && [400, 401, 403, 404, 409, 422].includes(error.status);
      const reauthCodes = new Set(["STORE_RECENT_AUTH_REQUIRED", "AAL2_REQUIRED", "MFA_REQUIRED", "ADMIN_MFA_REQUIRED", "PLATFORM_MFA_REQUIRED"]);
      const reauth = rejected && error instanceof ApiRequestError && Boolean(error.code && reauthCodes.has(error.code));
      patch({ intent: rejected ? null : intent, reauthRequired: reauth, detailError: reauth ? errorMessage(error) : `${errorMessage(error)}${rejected ? " 请重读详情后再操作。" : intent.receipt ? " 已收到回执，请仅重读核对；不会重复提交。" : " 结果未确认，原内容和操作编号已保留。"}` });
    } finally { patch({ busy: false }); }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh: () => page("refresh"), next: () => page("next"), previous: () => page("previous"), review,
    /** Narrows the queue to one reason category and reads its first page. */
    filterReason(reasonCode: string | null) { if (!isCurrent() || locked() || state.loading || state.pageBusy || reasonCode === state.reasonCode) return Promise.resolve(); patch({ reasonCode, selected: null, action: null, detailError: "", notice: "" }); return page("refresh"); },
    close() { if (!isCurrent() || locked()) return; detailOwner++; patch({ selected: null, action: null, detailBusy: false, detailError: "", notice: "" }); },
    async submit(input: OperationInput) {
      if (!isCurrent() || locked() || !state.selected || !state.action || state.detailBusy || state.loading || state.pageBusy) return;
      const original = state.selected; patch({ busy: true, detailError: "", notice: "" }); ++pageOwner; ++detailOwner;
      try {
        if (input.action !== state.action) throw new Error("请重新选择要执行的售后操作。");
        const command = normalizeOperationCommand(api.role, original, input), fresh = await api.read(original.id); if (!isCurrent()) return;
        if (!sameTarget(original, fresh) || fresh.version !== original.version || fresh.status !== original.status || fresh.approved_amount !== original.approved_amount) { patch({ selected: sameTarget(original, fresh) ? fresh : null, action: null, revision: state.revision + 1 }); throw new Error("售后状态已变化，本次未提交；请重读并重新确认。"); }
        const key = createKey(), fingerprint = await operationFingerprint(api.role, original.id, command, key); if (!isCurrent()) return;
        await execute({ original, command, key, fingerprint, receipt: null }, false);
      } catch (error) { patch({ detailError: errorMessage(error) }); }
      finally { patch({ busy: false }); }
    },
    retry() { if (!isCurrent() || state.busy || !state.intent) return Promise.resolve(); return execute(state.intent, true); },
  };
}
export type OperationsController = ReturnType<typeof createOperationsController>;
