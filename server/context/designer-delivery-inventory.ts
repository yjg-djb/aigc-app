import type { DesignerDeliveryCopy } from "./designer-delivery-copy.ts";

export interface DesignerDeliveryInventoryEntry {
  readonly copy: DesignerDeliveryCopy;
  readonly state: "copying" | "staged" | "failed" | "uncertain";
  readonly attempt: number; readonly token: string;
  readonly revision: string; readonly activeLease: boolean;
}
/** Internal, explicitly owner-scoped maintenance port. Never a merchant read grant. */
export interface DesignerDeliveryInventory {
  page(after: string | undefined, limit: number): Promise<{
    readonly items: readonly DesignerDeliveryInventoryEntry[]; readonly nextCursor: string | null;
  }>;
  current(designVersionId: string): Promise<DesignerDeliveryInventoryEntry | null>;
}
