import type { createMobileOidcAdapter } from "../../../src/platform/auth/mobileOidcAdapter.ts";
import type { MobileApiClient, MobileApiRequestOptions } from "../../../src/platform/network/apiClient.ts";
import { MobileApiError } from "../../../src/platform/network/apiError.ts";
import { createAccountSessionRepository } from "../../../src/shared/account/accountSessionRepository.ts";
import { createCommerceRepository } from "../../../src/shared/commerce/commerceRepository.ts";
import type { CommerceOrder, CommerceOrderSummary } from "../../../src/shared/commerce/commerceTypes.ts";
import { createPaymentRecoveryOwner } from "../../../src/shared/payments/paymentRecoveryOwner.ts";

type Auth = Pick<ReturnType<typeof createMobileOidcAdapter>, "readSummary" | "signIn" | "signOut" | "clearLocalSession">;
export type SpikeWorkspaceState = {
  readonly binding: string | null;
  readonly accountName: string | null;
  readonly operation: "restore" | "login" | "logout" | "clear" | "orders" | "order" | null;
  readonly orders: readonly CommerceOrderSummary[];
  readonly nextCursor: string | null;
  readonly order: CommerceOrder | null;
  readonly error: string | null;
  readonly consent: boolean;
};
const empty: SpikeWorkspaceState = { binding: null, accountName: null, operation: null, orders: [], nextCursor: null, order: null, error: null, consent: false };

/** The test app reuses authenticated repositories; it has no demo orders or payment mutations. */
export function createSpikeWorkspace(auth: Auth, client: MobileApiClient) {
  let state = empty, epoch = 0, disposed = false;
  let request = new AbortController();
  let recoveryOwner = createPaymentRecoveryOwner(null);
  const listeners = new Set<() => void>();
  const publish = (next: SpikeWorkspaceState) => {
    if (disposed) return;
    if (next.binding !== state.binding) { recoveryOwner.dispose(); recoveryOwner = createPaymentRecoveryOwner(next.binding); }
    state = next; for (const listener of listeners) listener();
  };
  const current = (ticket: number) => !disposed && ticket === epoch;
  function boundClient(binding: string, ticket: number): MobileApiClient {
    const signal = request.signal;
    function scoped(options?: MobileApiRequestOptions): MobileApiRequestOptions {
      return { ...options, expectedSessionBinding: binding, signal, assertSessionBinding() {
        if (!current(ticket)) throw new MobileApiError({ kind: "authentication", code: "SPIKE_SESSION_CHANGED", message: "账号状态已变化，请重新读取。" });
        options?.assertSessionBinding?.();
      } };
    }
    return { request: (path, options) => client.request(path, scoped(options)), requestWithMetadata: (path, options) => client.requestWithMetadata(path, scoped(options)) };
  }
  async function identify(operation: "restore" | "login" | "logout" | "clear") {
    if (disposed || ["restore", "login", "logout", "clear"].includes(state.operation ?? "")) return;
    request.abort(); request = new AbortController(); const ticket = ++epoch;
    publish({ ...empty, operation });
    try {
      if (operation === "login") await auth.signIn();
      if (operation === "logout") await auth.signOut();
      if (operation === "clear") await auth.clearLocalSession();
      if (!current(ticket)) return;
      const summary = await auth.readSummary();
      if (!current(ticket)) return;
      if (!summary.present || !summary.sessionBinding) { publish(empty); return; }
      const account = await createAccountSessionRepository(boundClient(summary.sessionBinding, ticket)).verify();
      if (!current(ticket)) return;
      const latest = await auth.readSummary();
      if (!current(ticket)) return;
      if (latest.sessionBinding !== summary.sessionBinding || !latest.present || account.account.profile.accountStatus !== "active") {
        throw new Error("Account is not active in the originating session");
      }
      publish({ ...empty, binding: summary.sessionBinding, accountName: account.account.profile.displayName });
      await loadOrders();
    } catch {
      if (current(ticket)) publish({ ...empty, error: "账号尚未通过验证。可重试验证，或取消后重新登录；网络异常时安全凭据会保留。" });
    }
  }
  async function read(operation: "orders" | "order", action: (repository: ReturnType<typeof createCommerceRepository>) => Promise<Partial<SpikeWorkspaceState>>) {
    if (disposed || state.operation || !state.binding) return;
    const binding = state.binding, ticket = epoch;
    publish({ ...state, operation, error: null });
    try {
      const result = await action(createCommerceRepository(boundClient(binding, ticket)));
      if (current(ticket)) publish({ ...state, ...result, operation: null });
    } catch (error) {
      if (!current(ticket)) return;
      if (error instanceof MobileApiError && error.kind === "authentication") {
        ++epoch; request.abort(); request = new AbortController();
        publish({ ...empty, error: "登录状态已变化，请重新验证账号后读取订单。" });
      } else publish({ ...state, operation: null, error: "订单读取失败。请检查网络或账号权限后重试；当前未发起付款。" });
    }
  }
  async function loadOrders(more = false) {
    const cursor = more ? state.nextCursor : null;
    if (more && !cursor) return;
    return read("orders", async repository => {
      const page = await repository.listOrderPage({ cursor, limit: 10 });
      const orders = more ? [...state.orders] : [];
      for (const item of page.items) { const at = orders.findIndex(order => order.id === item.id); if (at < 0) orders.push(item); else orders[at] = item; }
      return { orders, nextCursor: page.nextCursor };
    });
  }
  return {
    getState: () => state,
    getPaymentRecoveryOwner: () => recoveryOwner,
    currentBinding: () => disposed ? null : state.binding,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    restore: () => identify("restore"), signIn: () => identify("login"), signOut: () => identify("logout"), clearLocal: () => identify("clear"),
    loadOrders,
    openOrder(id: string) {
      if (!state.orders.some(order => order.id === id)) return Promise.resolve();
      return read("order", async repository => {
        const order = await repository.getOrder(id);
        if (order.id !== id) throw new MobileApiError({ kind: "protocol", code: "SPIKE_ORDER_MISMATCH", message: "订单响应与所选订单不一致。" });
        return { order };
      });
    },
    closeOrder() { if (!state.operation) publish({ ...state, order: null }); },
    setConsent(consent: boolean) { publish({ ...state, consent }); },
    dispose() { disposed = true; ++epoch; request.abort(); recoveryOwner.dispose(); listeners.clear(); state = empty; },
  };
}
