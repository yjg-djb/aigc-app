import { createHash } from "node:crypto";
import type { Database } from "../../core/database.ts";
import { privateResultError, privateResultId } from "../../context/ai-private-result.ts";
import { captureDesignerDeliveryCopy } from "../../context/designer-delivery-copy.ts";
import type { DesignerDeliveryInventory, DesignerDeliveryInventoryEntry } from "../../context/designer-delivery-inventory.ts";

type Row = { design_version_id: string; user_id: string; copy_json: string; state: DesignerDeliveryInventoryEntry["state"];
  attempt: number; token: string; lease_text: string; updated_text: string; active_lease: boolean };
const columns = `design_version_id,user_id,copy_json,state,attempt,token,lease_until::text lease_text,updated_at::text updated_text,
  (state='copying' and lease_until>clock_timestamp()) active_lease`;
/** Read-only maintenance candidate; no schema installation, no account bypass.
 * UUID keyset pages are bounded, not a transactionally frozen full inventory.
 */
export function createDesignerDeliveryInventory(database: Database, owner: string): DesignerDeliveryInventory {
  const userId = privateResultId(owner);
  function capture(row: Row): DesignerDeliveryInventoryEntry {
    const parsed = JSON.parse(row.copy_json) as Parameters<typeof captureDesignerDeliveryCopy>[0] & { objectKey: string };
    const copy = captureDesignerDeliveryCopy(parsed);
    if (row.user_id !== userId || copy.userId !== userId || copy.designVersionId !== row.design_version_id || copy.objectKey !== parsed.objectKey ||
      !["copying", "staged", "failed", "uncertain"].includes(row.state) || !Number.isSafeInteger(row.attempt) || row.attempt < 1 || typeof row.active_lease !== "boolean") {
      throw privateResultError("DESIGNER_DELIVERY_INVENTORY_INVALID", 500);
    }
    const revision = createHash("sha256").update(JSON.stringify([row.copy_json,row.state,row.attempt,row.token,row.lease_text,row.updated_text])).digest("hex");
    return Object.freeze({ copy, state: row.state, attempt: row.attempt, token: privateResultId(row.token), revision, activeLease: row.active_lease });
  }
  return {
    page(after, limit) {
      const cursor = after === undefined ? null : privateResultId(after);
      if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw privateResultError("DESIGNER_DELIVERY_INVENTORY_LIMIT_INVALID", 400);
      return database.run(async tx => {
        await tx.query("select set_config('app.account_id',$1,true)", [userId]);
        const rows = (await tx.query<Row>(`select ${columns} from designer_delivery_jobs where user_id=$1
          and ($2::uuid is null or design_version_id>$2::uuid) order by design_version_id limit $3`, [userId,cursor,limit+1])).rows;
        const items = Object.freeze(rows.slice(0, limit).map(capture));
        return Object.freeze({ items, nextCursor: rows.length > limit ? items.at(-1)!.copy.designVersionId : null });
      });
    },
    current(version) {
      const id = privateResultId(version);
      return database.run(async tx => {
        await tx.query("select set_config('app.account_id',$1,true)", [userId]);
        const row = (await tx.query<Row>(`select ${columns} from designer_delivery_jobs where user_id=$1 and design_version_id=$2`, [userId,id])).rows[0];
        return row ? capture(row) : null;
      });
    },
  };
}
