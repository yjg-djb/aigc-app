import { useEffect, useSyncExternalStore } from "react";
import type { OperationsConnection } from "./useOperationsConnection";
import type { RefundInventoryOutcome, RefundInventoryRemediationFilter } from "./types";

export function useAfterSalesOperations(
  role: "merchant" | "platform",
  connection: OperationsConnection,
  options?: { canReadAfterSales?: boolean; canReadInventory?: boolean },
) {
  const canReadAfterSales = options?.canReadAfterSales ?? true;
  const canReadInventory = options?.canReadInventory ?? true;
  const controller = connection.controller, queue = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const inventoryController = connection.inventory, inventory = useSyncExternalStore(inventoryController.subscribe, inventoryController.getSnapshot);
  useEffect(() => { if (role === "merchant" || canReadAfterSales) void controller.refresh(); }, [canReadAfterSales, controller, role]);
  useEffect(() => { if (role === "platform" && canReadInventory) void inventoryController.refresh(); }, [canReadInventory, inventoryController, role]);
  const inventoryLocked = Boolean(inventory.busy || inventory.intent);
  return {
    queue, controller, queueLocked: queue.busy || Boolean(queue.intent) || inventoryLocked,
    inventoryController, inventoryLocked, compensationIntent: inventory.intent, compensationNotice: inventory.notice,
    inventoryCanManage: inventory.access?.canManage ?? false, inventoryActorId: connection.actorId,
    summary: inventory.summary, effects: inventory.items, effectCursor: inventory.nextCursor, effectPage: inventory.history.length + 1,
    canLoadPreviousEffects: inventory.history.length > 0, outcome: inventory.filter.outcome, remediation: inventory.filter.remediation,
    pendingSlaMinutes: inventory.filter.pendingSlaMinutes, inventoryLoading: inventory.loading, inventoryError: inventory.error,
    inventoryPageBusy: inventory.pageBusy, inventoryPageError: inventory.pageError,
    refreshInventory: () => inventoryController.refresh(),
    selectOutcome: (outcome: RefundInventoryOutcome) => inventoryController.refresh({ ...inventory.filter, outcome, remediation: outcome === "restored" || outcome === "no_action" ? "all" : inventory.filter.remediation }),
    selectRemediation: (remediation: RefundInventoryRemediationFilter) => inventoryController.refresh({ ...inventory.filter, remediation, outcome: remediation === "all" ? inventory.filter.outcome : "reconciliation" }),
    selectPendingSlaMinutes: (pendingSlaMinutes: number) => inventoryController.refresh({ ...inventory.filter, pendingSlaMinutes }),
    loadMoreEffects: inventoryController.next, loadPreviousEffects: inventoryController.previous,
    detail: inventory.detail, detailBusy: inventory.detailBusy, detailError: inventory.detailError,
    openDetail: inventoryController.open, closeDetail: inventoryController.close,
    compensationBusy: inventory.busy, compensationError: inventory.actionError,
    createCompensation: inventoryController.create, reviewCompensation: inventoryController.review,
  };
}
