import { ApiRequestError } from "../../services/httpClient";
import type { InventoryClient } from "./inventoryClient";
import { assertInventoryAuthority, assertInventoryCreateReceipt, assertInventoryReviewReceipt, assertInventoryProof, assertInventorySnapshot, inventoryFingerprint, normalizeInventoryCreate, normalizeInventoryReview, type InventoryAccess, type InventoryCreate, type InventoryFilter, type InventoryReview } from "./inventoryContract";
import type { RefundInventoryCompensation, RefundInventoryEffect, RefundInventoryEffectDetail, RefundInventorySummary } from "./types";

interface Intent { readonly original: RefundInventoryEffectDetail; readonly command: InventoryCreate | InventoryReview; readonly key: string; readonly fingerprint: string; readonly receipt: RefundInventoryCompensation | null; }
interface State {
  readonly filter: InventoryFilter; readonly summary: RefundInventorySummary | null; readonly items: readonly RefundInventoryEffect[]; readonly cursor: string | null; readonly nextCursor: string | null; readonly history: readonly (string | null)[];
  readonly loading: boolean; readonly pageBusy: boolean; readonly error: string; readonly pageError: string; readonly access: InventoryAccess | null;
  readonly detail: RefundInventoryEffectDetail | null; readonly detailBusy: boolean; readonly detailError: string;
  readonly busy: string; readonly intent: Intent | null; readonly actionError: string; readonly notice: string;
}
const initial: State = { filter: { outcome: "reconciliation", remediation: "all", pendingSlaMinutes: 60 }, summary: null, items: [], cursor: null, nextCursor: null, history: [], loading: false, pageBusy: false, error: "", pageError: "", access: null, detail: null, detailBusy: false, detailError: "", busy: "", intent: null, actionError: "", notice: "" };
const errorMessage = (error: unknown) => error instanceof TypeError ? "网络连接失败，请检查连接后重试。" : error instanceof Error ? error.message : "库存补偿操作失败，请重新读取。";
const creation = (command: InventoryCreate | InventoryReview): command is InventoryCreate => "orderItemIds" in command;
const historyStamp = (detail: RefundInventoryEffectDetail) => JSON.stringify(detail.inventoryCompensations.map(item => [item.id, item.status, item.updatedAt, item.reviewedBy, item.reviewNote]).sort(([a], [b]) => String(a).localeCompare(String(b))));
/** One platform view owns reads, credentials and the immutable pending compensation. */
export function createInventoryController(api: InventoryClient, isCurrent: () => boolean, createKey: () => string = () => crypto.randomUUID()) {
  let state = initial, pageOwner = 0, detailOwner = 0, accessOwner = 0;
  const listeners = new Set<() => void>(), verified = new Map<string, RefundInventoryEffectDetail>();
  const patch = (value: Partial<State>) => { if (!isCurrent()) return; state = { ...state, ...value }; listeners.forEach(listener => listener()); };
  const locked = () => Boolean(state.busy || state.intent);
  function protectEffect(item: RefundInventoryEffect): RefundInventoryEffect {
    const prior = verified.get(item.refundId); if (!prior) return item;
    if (item.compensationAttemptCount < prior.compensationAttemptCount || Date.parse(item.latestRemediationAt ?? "1970-01-01") < Date.parse(prior.latestRemediationAt ?? "1970-01-01")) return prior;
    if (item.compensationAttemptCount === prior.compensationAttemptCount) {
      if (item.latestCompensationId !== prior.latestCompensationId) throw new Error("库存补偿队列与已确认申请不一致，请重新读取。");
      if (["approved", "rejected"].includes(prior.latestCompensationStatus ?? "") && item.latestCompensationStatus !== prior.latestCompensationStatus) {
        if (item.latestCompensationStatus === "pending") return prior;
        throw new Error("库存补偿队列与已确认终态不一致，请重新读取。");
      }
    }
    if (item.compensationAttemptCount === prior.compensationAttemptCount && item.latestRemediationAt === prior.latestRemediationAt && (item.latestCompensationId !== prior.latestCompensationId || item.latestCompensationStatus !== prior.latestCompensationStatus)) throw new Error("库存补偿队列与已确认记录不一致，请重新读取。");
    return item;
  }
  async function access() { const owner = ++accessOwner, result = await api.access(); if (isCurrent() && owner === accessOwner) patch({ access: result }); return result; }
  async function refresh(filter: InventoryFilter = state.filter) {
    if (!isCurrent() || locked()) return;
    const owner = ++pageOwner; ++detailOwner;
    patch({ filter, loading: true, pageBusy: false, error: "", pageError: "", detail: null, detailBusy: false, detailError: "", actionError: "", notice: "", summary: null, items: [], cursor: null, nextCursor: null, history: [] });
    try { await access(); if (!isCurrent() || owner !== pageOwner) return; const [summary, result] = await Promise.all([api.summary(filter.pendingSlaMinutes), api.list(filter)]); if (owner === pageOwner) patch({ summary, items: result.items.map(protectEffect), nextCursor: result.next_cursor }); }
    catch (error) { if (owner === pageOwner) patch({ error: errorMessage(error) }); }
    finally { if (owner === pageOwner) patch({ loading: false }); }
  }
  async function page(direction: "next" | "previous") {
    if (!isCurrent() || locked() || state.loading || state.pageBusy || direction === "next" && !state.nextCursor || direction === "previous" && !state.history.length) return;
    const owner = ++pageOwner, filter = state.filter, cursor = direction === "next" ? state.nextCursor : state.history.at(-1) ?? null;
    const history = direction === "next" ? [...state.history, state.cursor] : state.history.slice(0, -1); ++detailOwner;
    patch({ pageBusy: true, pageError: "", detail: null, detailBusy: false, detailError: "", actionError: "", notice: "" });
    try { await access(); if (!isCurrent() || owner !== pageOwner) return; const result = await api.list(filter, cursor); if (owner === pageOwner) patch({ items: result.items.map(protectEffect), nextCursor: result.next_cursor, cursor, history }); }
    catch (error) { if (owner === pageOwner) patch({ pageError: errorMessage(error) }); }
    finally { if (owner === pageOwner) patch({ pageBusy: false }); }
  }
  async function open(refundId: string) {
    if (!isCurrent() || locked()) return; const owner = ++detailOwner;
    patch({ detail: null, detailBusy: true, detailError: "", actionError: "", notice: "" });
    try { await access(); if (!isCurrent() || owner !== detailOwner) return; const detail = await api.read(refundId); if (!isCurrent() || owner !== detailOwner) return; const prior = verified.get(refundId); if (prior) { assertInventorySnapshot(prior, detail); if (protectEffect(detail) !== detail) throw new Error("库存补偿详情尚未同步，请重新读取。"); } verified.set(refundId, detail); patch({ detail }); }
    catch (error) { if (owner === detailOwner) patch({ detailError: errorMessage(error) }); }
    finally { if (owner === detailOwner) patch({ detailBusy: false }); }
  }
  async function refreshOverview() {
    const owner = ++pageOwner, filter = state.filter;
    try { const [summary, result] = await Promise.all([api.summary(filter.pendingSlaMinutes), api.list(filter)]); if (owner === pageOwner) patch({ summary, items: result.items.map(protectEffect), cursor: null, nextCursor: result.next_cursor, history: [], error: "", pageError: "" }); }
    catch (error) { if (owner === pageOwner) patch({ error: `补偿结果已确认，队列汇总更新失败：${errorMessage(error)}` }); }
  }
  async function execute(originalIntent: Intent, retry: boolean) {
    let intent = originalIntent, sent = false;
    patch({ busy: creation(intent.command) ? "create" : `${intent.command.id}:${intent.command.action}`, intent, actionError: "", notice: "" });
    try {
      const grant = await access(); if (!isCurrent()) return;
      if (!retry && !intent.receipt && !grant.canManage) throw new Error("当前账号仅可读取，没有申请或复核权限。本次尚未提交，请重新读取详情。");
      if (!intent.receipt && grant.canManage) {
        sent = true;
        const receipt = creation(intent.command) ? await api.create(intent.original, intent.command, intent.key) : await api.review(intent.original, intent.command, intent.key); if (!isCurrent()) return;
        intent = { ...intent, receipt }; patch({ intent });
      }
      const proof = await api.proof(intent.original.refundId, intent.key); if (!isCurrent()) return;
      assertInventoryProof(proof, intent.original.refundId, intent.key, intent.fingerprint, creation(intent.command) ? "create" : intent.command.action);
      const detail = await api.read(intent.original.refundId); if (!isCurrent()) return;
      if (!intent.receipt) {
        const receipt = detail.inventoryCompensations.find(item => item.id === proof.compensationId);
        if (!receipt) throw new Error("尚未读取到原操作对应的补偿记录，请保留原编号继续查询。");
        if (creation(intent.command)) assertInventoryCreateReceipt(intent.original, intent.command, api.actorId, receipt);
        else assertInventoryReviewReceipt(intent.original, intent.command, api.actorId, receipt);
        intent = { ...intent, receipt }; patch({ intent });
      }
      assertInventoryAuthority(intent.original, intent.receipt!, proof, detail);
      verified.set(detail.refundId, detail);
      patch({ detail, items: state.items.map(item => item.refundId === detail.refundId ? detail : item), intent: null,
        notice: creation(intent.command) ? "已核对本次补偿申请和审计记录，复核状态请查看下方记录。" : "已核对本次补偿复核结果和服务端审计记录。" });
      void refreshOverview();
    } catch (error) {
      const rejected = !retry && !intent.receipt && error instanceof ApiRequestError && [400, 401, 403, 404, 409, 422].includes(error.status);
      const pending = Boolean(retry || intent.receipt || sent && !rejected);
      patch({ intent: pending ? intent : null, actionError: `${errorMessage(error)}${!pending ? " 请重新读取详情再操作。" : intent.receipt ? " 已收到回执，请仅重读核对；不会再次提交。" : " 原内容和操作编号已保留，请使用原操作核对。"}` });
    } finally { patch({ busy: "" }); }
  }
  async function submit(command: InventoryCreate | InventoryReview) {
    if (!isCurrent() || locked() || !state.detail || state.detailBusy || state.loading || state.pageBusy) return;
    const original = state.detail; patch({ busy: creation(command) ? "create" : `${command.id}:${command.action}`, actionError: "", notice: "" }); ++detailOwner;
    try {
      const grant = await access(); if (!isCurrent()) return; if (!grant.canManage) throw new Error("当前账号仅可查看库存补偿，没有申请或复核权限。");
      const fresh = await api.read(original.refundId); if (!isCurrent()) return; assertInventorySnapshot(original, fresh);
      verified.set(fresh.refundId, fresh);
      if (historyStamp(original) !== historyStamp(fresh)) { patch({ detail: fresh }); throw new Error("补偿记录已变化，本次未提交。请按最新详情重新核对。"); }
      const normalized = creation(command) ? normalizeInventoryCreate(fresh, command.orderItemIds, command.reason) : normalizeInventoryReview(fresh, api.actorId, command.id, command.action, command.note);
      const key = createKey(), fingerprint = await inventoryFingerprint(original.refundId, normalized, key); if (!isCurrent()) return;
      await execute({ original, command: normalized, key, fingerprint, receipt: null }, false);
    } catch (error) { patch({ actionError: errorMessage(error) }); }
    finally { patch({ busy: "" }); }
  }
  return {
    getSnapshot: () => state, subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }, refresh, open,
    next: () => page("next"), previous: () => page("previous"),
    close() { if (!isCurrent() || locked()) return; ++detailOwner; patch({ detail: null, detailBusy: false, detailError: "", actionError: "", notice: "" }); },
    create(orderItemIds: readonly string[], reason: string) { return submit({ orderItemIds: [...orderItemIds], reason }); },
    review(id: string, action: "approve" | "reject", note: string) { return submit({ id, action, note }); },
    retry() { return isCurrent() && !state.busy && state.intent ? execute(state.intent, true) : Promise.resolve(); },
  };
}
export type InventoryController = ReturnType<typeof createInventoryController>;
