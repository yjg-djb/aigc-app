import { ApiRequestError } from "../../../services/httpClient";
import { allocationErrorMessage, type AllocationApi } from "./api";
import { allocationUuid, assertAllocationLines, assertCommandResult, type AllocationCommand, type AllocationLine, type AllocationProposal, type AllocationQuery, type AllocationSnapshot, type FinanceAccess } from "./contract";

interface Intent { readonly command: AllocationCommand; readonly receipt: AllocationProposal | null; }
export interface AllocationState {
  readonly query: AllocationQuery | null; readonly access: FinanceAccess | null; readonly snapshot: AllocationSnapshot | null; readonly proposal: AllocationProposal | null;
  readonly loading: boolean; readonly busy: boolean; readonly intent: Intent | null; readonly error: string; readonly notice: string; readonly revision: number;
}
const initial: AllocationState = { query: null, access: null, snapshot: null, proposal: null, loading: false, busy: false, intent: null, error: "", notice: "", revision: 0 };
const note = (value: string, max: number, label: string) => { const result = value.trim(); if (result.length < 8 || result.length > max) throw new Error(`${label}请填写 8 至 ${max} 字。`); return result; };
/** Page-local state. No auto writes, storage, credentials or cross-account recovery. */
export function createAllocationController(api: AllocationApi, isCurrent: () => boolean, createKey: () => string = () => crypto.randomUUID()) {
  let state = initial, generation = 0;
  const listeners = new Set<() => void>();
  const patch = (value: Partial<AllocationState>) => { if (!isCurrent()) return; state = { ...state, ...value }; listeners.forEach(listener => listener()); };
  const current = (version: number) => isCurrent() && generation === version;
  async function load(query: AllocationQuery) {
    if (!isCurrent() || state.busy || state.intent) return;
    const version = ++generation;
    patch({ ...initial, query, loading: true, revision: state.revision + 1 });
    try {
      if (!allocationUuid.test(query.id)) throw new Error("请输入有效的退款或方案编号（UUID）。");
      const access = await api.access(); if (!current(version)) return;
      const result = query.kind === "refund" ? { snapshot: await api.refund(query.id), proposal: null } : { snapshot: null, proposal: await api.proposal(query.id) };
      if (current(version)) patch({ ...result, access });
    } catch (error) { if (current(version)) patch({ error: allocationErrorMessage(error) }); }
    finally { if (current(version)) patch({ loading: false }); }
  }
  async function execute(command: AllocationCommand) {
    if (!isCurrent() || state.busy || state.loading) return;
    const prior = state.intent;
    // A pending command can only be retried verbatim via retry().
    if (prior && prior.command !== command) return;
    const version = ++generation; let intent: Intent = prior ?? { command, receipt: null }, sent = false;
    patch({ busy: true, error: "", notice: "" });
    try {
      const access = await api.access(); if (!current(version)) return;
      patch({ access });
      // Receipt recovery needs read permission; only another POST needs manage permission.
      if (!intent.receipt) {
        if (!access.canManage) throw new Error("当前账号仅可查看，不能提交或复核金额分配。");
        sent = true; patch({ intent });
        const receipt = await api.write(command); if (!current(version)) return;
        intent = { command, receipt }; patch({ intent });
      }
      const receipt = intent.receipt!;
      const row = await api.proposal(receipt.id); if (!current(version)) return;
      assertCommandResult(command, row, api.actorId);
      if (row.id !== receipt.id || row.createdAt !== receipt.createdAt || (receipt.status !== "pending" && (row.status !== receipt.status || row.reviewedAt !== receipt.reviewedAt))) throw new Error("回读记录与原操作不一致，请继续核对。");
      const snapshot = state.snapshot ? { ...state.snapshot, proposals: [...state.snapshot.proposals.filter(item => item.id !== row.id), row] } : null;
      patch({ snapshot, proposal: state.query?.kind === "proposal" ? row : null, intent: null, revision: state.revision + 1,
        notice: command.kind === "propose" ? "已回读到分配记录。复核状态请查看下方记录；待复核方案需由另一名财务人员处理。" : `已回读确认：方案${row.status === "approved" ? "通过" : "被拒绝"}。` });
    } catch (error) {
      if (current(version)) {
        const definitelyRejected = !prior && !intent.receipt && error instanceof ApiRequestError && [400, 401, 403, 404, 409, 422].includes(error.status);
        const pending = Boolean(prior || intent.receipt || sent && !definitelyRejected);
        patch({ intent: pending ? intent : null, error: `${allocationErrorMessage(error)}${pending ? (intent.receipt ? " 已收到回执，请重读确认；不会再次提交。" : " 结果尚未确认，已保留原内容与操作编号，请使用原操作重试。") : ""}` });
      }
    } finally { if (current(version)) patch({ busy: false }); }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load,
    refresh() { if (state.query) return load(state.query); },
    async propose(items: readonly AllocationLine[], reason: string, evidenceRef: string) {
      if (!isCurrent() || state.busy || state.loading || state.intent) return;
      try {
        if (!state.snapshot || !state.access?.canManage) throw new Error("请先查询退款并确认财务管理权限。");
        if (state.snapshot.proposals.some(item => item.status !== "rejected") || state.snapshot.proposals.length >= 20) throw new Error("已有待复核或已通过方案，或已达到尝试上限，请核对记录。");
        assertAllocationLines(state.snapshot.source, items);
        await execute({ kind: "propose", snapshot: state.snapshot, items: items.map(item => ({ ...item })).sort((a, b) => a.orderItemId.localeCompare(b.orderItemId)), reason: note(reason, 1000, "分配说明"), evidenceRef: note(evidenceRef, 200, "证据引用"), key: createKey() });
      } catch (error) { patch({ error: allocationErrorMessage(error) }); }
    },
    async review(proposalId: string, decision: "approve" | "reject", reviewNote: string) {
      if (!isCurrent() || state.busy || state.loading || state.intent) return;
      try {
        const row = state.proposal?.id === proposalId ? state.proposal : state.snapshot?.proposals.find(item => item.id === proposalId);
        if (!row || row.status !== "pending" || !state.access?.canManage) throw new Error("请查询待复核方案并确认财务管理权限。");
        if (row.requestedBy === api.actorId) throw new Error("提交人不能批准或拒绝自己的方案，请由另一名财务人员复核。");
        await execute({ kind: "review", proposal: row, decision, note: note(reviewNote, 1000, "复核说明"), key: createKey() });
      } catch (error) { patch({ error: allocationErrorMessage(error) }); }
    },
    retry() { if (state.intent) return execute(state.intent.command); },
  };
}
export type AllocationController = ReturnType<typeof createAllocationController>;
