import { lazy, Suspense, useState } from "react";
import { useInRouterContext, useLocation } from "react-router";
import { ArrowLeft, ClipboardList, Coins, PackageSearch } from "lucide-react";
import { requestMfa } from "../../services/identity";
import { AfterSalesQueueSection, type RefundChannel } from "./AfterSalesQueueSection";
// The inventory and allocation views are opened on demand; keep them out of the queue chunk.
const RefundInventoryOperationsSection = lazy(() => import("./AfterSalesOperationsSections").then(m => ({ default: m.RefundInventoryOperationsSection })));
const RefundAllocationPanel = lazy(() => import("../admin/refund-allocation/RefundAllocationPanel").then(m => ({ default: m.RefundAllocationPanel })));
const viewFallback = <p role="status" aria-live="polite" className="mt-4 text-sm text-slate-500">正在加载…</p>;
import { useAfterSalesOperations } from "./useAfterSalesOperations";
import type { AfterSaleRequest } from "./types";

import { useOperationsConnection, type OperationsConnection } from "./useOperationsConnection";

type View = "queue" | "inventory" | "allocation";

interface AfterSalesOperationsPageProps {
  role: "merchant" | "platform";
  onBack: () => void;
  onSignIn?: () => void;
  onRequestMfa?: () => void;
  onOpenInbox?: (orderId: string) => void;
  storeReturnAddress?: Readonly<Record<string, unknown>> | null;
  canManage?: boolean;
  canFinanceManage?: boolean;
  canReadAfterSales?: boolean;
  canReadFinance?: boolean;
  canReadInventory?: boolean;
  permissions?: readonly string[] | null;
  onOpenRefundChannel?: (channel: RefundChannel, item: AfterSaleRequest) => void;
  onOpenAlipayRefunds?: () => void;
  layout?: "panel" | "console";
}

function AfterSalesOperationsWithRouter(props: AfterSalesOperationsPageProps) {
  const { search } = useLocation();
  return <AfterSalesOperationsInner {...props} locationSearch={search} />;
}

/** onSignIn is given inside the management console: there, back returns to the dashboard and a failed identity check offers signing in again. */
export function AfterSalesOperationsPage(props: AfterSalesOperationsPageProps) {
  const inRouter = useInRouterContext();
  if (inRouter) return <AfterSalesOperationsWithRouter {...props} />;
  const fallbackSearch = typeof window !== "undefined" ? window.location.search : "";
  return <AfterSalesOperationsInner {...props} locationSearch={fallbackSearch} />;
}

function AfterSalesOperationsInner({
  role,
  onBack,
  onSignIn,
  onRequestMfa,
  onOpenInbox,
  storeReturnAddress,
  canManage = true,
  canFinanceManage = true,
  canReadAfterSales = true,
  canReadFinance = true,
  canReadInventory = true,
  permissions,
  onOpenRefundChannel,
  onOpenAlipayRefunds,
  layout = "panel",
  locationSearch,
}: AfterSalesOperationsPageProps & { locationSearch: string }) {
  const identity = useOperationsConnection(role, permissions);
  if (!identity.connection) {
    return (
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <p role="status" className="text-sm text-slate-700">{identity.message}</p>
        <div className="flex flex-wrap gap-3">
          {role === "platform" && (
            <button
              type="button"
              onClick={() => void (onRequestMfa ? onRequestMfa() : requestMfa())}
              className="min-h-10 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white"
            >
              完成二次验证
            </button>
          )}
          <button
            type="button"
            onClick={onSignIn ?? identity.retry}
            className={role === "platform"
              ? "min-h-10 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800"
              : "min-h-10 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white"}
          >
            {onSignIn ? "重新登录" : "重新核验身份"}
          </button>
          <button type="button" onClick={onBack} className="min-h-10 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700">
            {onSignIn ? "返回看板" : "返回订单"}
          </button>
        </div>
      </section>
    );
  }
  return (
    <AfterSalesOperationsWorkspace
      key={`${role}:${identity.revision}:${identity.connection.id}`}
      role={role}
      onBack={onBack}
      backLabel={onSignIn ? "返回看板" : undefined}
      onOpenInbox={onOpenInbox}
      storeReturnAddress={storeReturnAddress}
      canManage={canManage}
      canFinanceManage={canFinanceManage}
      canReadAfterSales={canReadAfterSales}
      canReadFinance={canReadFinance}
      canReadInventory={canReadInventory}
      permissions={permissions}
      onOpenRefundChannel={onOpenRefundChannel}
      onOpenAlipayRefunds={onOpenAlipayRefunds}
      layout={layout}
      locationSearch={locationSearch}
      connection={identity.connection}
    />
  );
}

function AfterSalesOperationsWorkspace({
  role,
  onBack,
  backLabel,
  onOpenInbox,
  storeReturnAddress,
  canManage,
  canFinanceManage,
  canReadAfterSales,
  canReadFinance,
  canReadInventory,
  permissions,
  onOpenRefundChannel,
  onOpenAlipayRefunds,
  layout,
  locationSearch,
  connection,
}: {
  role: "merchant" | "platform";
  onBack: () => void;
  backLabel?: string;
  onOpenInbox?: (orderId: string) => void;
  storeReturnAddress?: Readonly<Record<string, unknown>> | null;
  canManage: boolean;
  canFinanceManage: boolean;
  canReadAfterSales: boolean;
  canReadFinance: boolean;
  canReadInventory: boolean;
  permissions?: readonly string[] | null;
  onOpenRefundChannel?: (channel: RefundChannel, item: AfterSaleRequest) => void;
  onOpenAlipayRefunds?: () => void;
  layout: "panel" | "console";
  locationSearch: string;
  connection: OperationsConnection;
}) {
  const state = useAfterSalesOperations(role, connection, { canReadAfterSales, canReadInventory });
  const [view, setView] = useState<View>(() => (role === "platform" && !canReadAfterSales && canReadFinance ? "allocation" : "queue"));
  const [allocationRefundId, setAllocationRefundId] = useState("");
  const [syncedSearch, setSyncedSearch] = useState(locationSearch);
  const isConsole = layout === "console";

  if (locationSearch !== syncedSearch) {
    setSyncedSearch(locationSearch);
    if (canReadAfterSales && locationSearch) {
      const params = new URLSearchParams(locationSearch);
      if (params.has("bucket") || params.has("order") || params.has("afterSale")) {
        setView("queue");
      }
    }
  }

  return (
    <div data-console-layout={isConsole ? "flush" : undefined} className={isConsole ? "space-y-4" : "h-full overflow-y-auto bg-slate-50 p-5"}>
      {!isConsole && (
        <header className="flex items-center gap-3">
          <button
            type="button"
            aria-label={backLabel ?? (role === "merchant" ? "返回商家订单" : "返回平台订单")}
            disabled={state.queueLocked}
            onClick={onBack}
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white ring-1 ring-slate-200 transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
          >
            <ArrowLeft size={17} aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <p className="text-xs font-bold text-indigo-700">{role === "merchant" ? "商家工作台 / 履约" : "平台运营 / 资金与履约"}</p>
            <h1 className="break-words text-xl font-extrabold text-slate-950">{role === "merchant" ? "店铺售后" : "平台售后"}</h1>
            <p className="mt-1 text-xs leading-5 text-slate-500">权威状态、资金和库存效果全程留痕</p>
          </div>
        </header>
      )}

      {role === "platform" && (
        <nav
          aria-label="平台售后运营视图"
          className={isConsole ? "inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1" : "mt-5 grid grid-cols-3 gap-2"}
        >
          {canReadAfterSales && (
            <button
              type="button"
              disabled={state.queueLocked}
              aria-current={view === "queue" ? "page" : undefined}
              onClick={() => setView("queue")}
              className={`inline-flex items-center justify-center gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
                isConsole ? "h-9 rounded-lg px-4 text-[13px] font-semibold" : "min-h-11 rounded-xl px-3 text-xs font-extrabold"
              } ${view === "queue" ? "bg-slate-900 text-white shadow-sm" : isConsole ? "text-slate-600 hover:bg-slate-100 hover:text-slate-900" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}
            >
              <ClipboardList size={14} aria-hidden="true" />
              售后队列
            </button>
          )}
          {canReadInventory && (
            <button
              type="button"
              disabled={state.queueLocked}
              aria-current={view === "inventory" ? "page" : undefined}
              onClick={() => setView("inventory")}
              className={`inline-flex items-center justify-center gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
                isConsole ? "h-9 rounded-lg px-4 text-[13px] font-semibold" : "min-h-11 rounded-xl px-3 text-xs font-extrabold"
              } ${view === "inventory" ? "bg-slate-900 text-white shadow-sm" : isConsole ? "text-slate-600 hover:bg-slate-100 hover:text-slate-900" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}
            >
              <PackageSearch size={14} aria-hidden="true" />
              库存对账
              {state.summary && state.summary.reconciliationEffects > 0 ? (
                <span className="rounded-md bg-amber-300 px-2 py-0.5 text-[11px] font-bold text-amber-950" aria-label={`${state.summary.reconciliationEffects} 条库存技术异常`}>
                  {state.summary.reconciliationEffects}
                </span>
              ) : null}
            </button>
          )}
          {canReadFinance && (
            <button
              type="button"
              disabled={state.queueLocked}
              aria-current={view === "allocation" ? "page" : undefined}
              onClick={() => {
                setAllocationRefundId("");
                setView("allocation");
              }}
              className={`inline-flex items-center justify-center gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
                isConsole ? "h-9 rounded-lg px-4 text-[13px] font-semibold" : "min-h-11 rounded-xl px-3 text-xs font-extrabold"
              } ${view === "allocation" ? "bg-slate-900 text-white shadow-sm" : isConsole ? "text-slate-600 hover:bg-slate-100 hover:text-slate-900" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}
            >
              <Coins size={14} aria-hidden="true" />
              金额分配
            </button>
          )}
        </nav>
      )}

      {view === "allocation" && role === "platform" && canReadFinance ? (
        <Suspense fallback={viewFallback}>
          <RefundAllocationPanel initialRefundId={allocationRefundId} permissions={permissions} />
        </Suspense>
      ) : view === "inventory" && role === "platform" && canReadInventory ? (
        <Suspense fallback={viewFallback}>
          <RefundInventoryOperationsSection
            state={state}
            onAllocate={canReadFinance ? refundId => {
              setAllocationRefundId(refundId);
              setView("allocation");
            } : undefined}
          />
        </Suspense>
      ) : role === "platform" && !canReadAfterSales ? (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          当前角色无售后队列读取权限，请切换上方可用视图。
        </p>
      ) : (
        <AfterSalesQueueSection
          role={role}
          state={state}
          scope={connection.scope}
          onOpenInbox={onOpenInbox}
          storeReturnAddress={storeReturnAddress}
          canManage={canManage}
          canFinanceManage={canFinanceManage}
          onOpenRefundChannel={onOpenRefundChannel}
          onOpenAlipayRefunds={onOpenAlipayRefunds}
          locationSearch={locationSearch}
        />
      )}
    </div>
  );
}

