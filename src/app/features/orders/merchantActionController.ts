import { ApiRequestError } from "../../services/httpClient";
import type { MerchantOrderClient } from "./merchantOrderClient";
import { assertMerchantAuthority, normalizeMerchantCommand, type MerchantCommand, type MerchantDetail, type MerchantReceipt } from "./merchantOrderContract";
interface Intent { readonly original: MerchantReceipt; readonly command: MerchantCommand; readonly key: string; readonly receipt: MerchantReceipt | null; }
interface State { readonly busy: boolean; readonly intent: Intent | null; readonly notice: string; }
export function createMerchantActionController(api: MerchantOrderClient, isCurrent: () => boolean, createKey: () => string = () => crypto.randomUUID()) {
  let state: State = { busy: false, intent: null, notice: "" }; const listeners = new Set<() => void>();
  const patch = (change: Partial<State>) => { if (!isCurrent()) return; state = { ...state, ...change }; listeners.forEach(fn => fn()); };
  async function execute(intent: Intent, retry: boolean): Promise<MerchantDetail | null> {
    if (!isCurrent() || state.busy) return null;
    patch({ busy: true, notice: "", intent }); let current = intent;
    try {
      if (!current.receipt) { const receipt = await api.write(current.original, current.command, current.key); if (!isCurrent()) return null; current = { ...current, receipt }; patch({ intent: current }); }
      const detail = await api.read(current.original.id); if (!isCurrent()) return null;
      assertMerchantAuthority(current.receipt!, current.command, detail);
      patch({ intent: null, notice: "权威状态确认：已回读本次操作对应的最新店铺履约状态。" }); return detail;
    } catch (error) {
      const rejected = !retry && !current.receipt && error instanceof ApiRequestError && [400, 401, 403, 404, 409, 422].includes(error.status);
      patch({ intent: rejected ? null : current, notice: `${error instanceof Error ? error.message : "店铺订单操作失败"}${rejected ? " 请刷新详情后再操作。" : current.receipt ? " 已收到回执，请仅重读确认。" : " 结果尚未确认，原内容与操作编号已保留。"}` }); return null;
    } finally { patch({ busy: false }); }
  }
  return {
    getSnapshot: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    clearNotice() { if (!state.busy && !state.intent) patch({ notice: "" }); },
    async run(original: MerchantReceipt, input: MerchantCommand) {
      if (!isCurrent() || state.busy || state.intent) return null;
      try { const command = normalizeMerchantCommand(original, input); return await execute({ original, command, key: createKey(), receipt: null }, false); }
      catch (error) { patch({ notice: error instanceof Error ? error.message : "履约参数无效" }); return null; }
    },
    retry() { return state.intent ? execute(state.intent, true) : Promise.resolve(null); },
  };
}
export type MerchantActionController = ReturnType<typeof createMerchantActionController>;
