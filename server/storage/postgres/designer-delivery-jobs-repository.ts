import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { privateResultError, privateResultId } from "../../context/ai-private-result.ts";
import { captureDesignerDeliveryCopy, type DesignerDeliveryCopy } from "../../context/designer-delivery-copy.ts";
import { requirePrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";
import { createDesignerPurchaseVersionRepository } from "./designer-purchase-version-repository.ts";

export interface DesignerDeliveryAttempt {
  readonly userId: string; readonly designVersionId: string; readonly token: string;
  readonly attempt: number; readonly copy: DesignerDeliveryCopy;
}
type Row = { user_id: string; design_version_id: string; token: string; attempt: number; copy_json: string; state: string };
const conflict = () => privateResultError("DESIGNER_DELIVERY_ATTEMPT_CONFLICT", 409);

/** Task inventory only. No object deletion or authority to consume a staged copy. */
export function createDesignerDeliveryJobsRepository(database: Database, leaseSeconds = 60) {
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 300) throw conflict();
  const bound = (tx: QueryExecutor): Database => ({ query: (sql, params) => tx.query(sql, params), run: work => work(tx),
    health: () => database.health(), close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } });
  async function source(tx: QueryExecutor, userId: string, id: string) {
    const version = await createDesignerPurchaseVersionRepository(bound(tx)).resolve(userId, id), asset = version.source.asset;
    return captureDesignerDeliveryCopy({ userId, designVersionId: id, sourceSha256: version.sourceSha256,
      storageIdentity: requirePrivateStorageIdentity(asset.storageIdentity), sha256: asset.sha256, byteLength: asset.byteLength, contentType: asset.contentType });
  }
  function capture(input: DesignerDeliveryAttempt) {
    const userId = privateResultId(input.userId), designVersionId = privateResultId(input.designVersionId), token = privateResultId(input.token);
    const copy = captureDesignerDeliveryCopy(input.copy);
    if (!Number.isSafeInteger(input.attempt) || input.attempt < 1 || copy.userId !== userId || copy.designVersionId !== designVersionId || copy.objectKey !== input.copy.objectKey) throw conflict();
    return Object.freeze({ userId, designVersionId, token, attempt: input.attempt, copy });
  }
  return {
    begin(user: string, version: string): Promise<DesignerDeliveryAttempt> {
      const userId = privateResultId(user), designVersionId = privateResultId(version);
      return database.run(async tx => {
        // Source lock precedes task row lock in begin and complete, avoiding lock inversion.
        const copy = await source(tx, userId, designVersionId), json = JSON.stringify(copy);
        const row = (await tx.query<Row>(`insert into designer_delivery_jobs(design_version_id,user_id,copy_json,state,attempt,token,lease_until)
          values($1,$2,$3,'copying',1,$4,clock_timestamp()+$5*interval '1 second')
          on conflict(design_version_id) do update set state='copying',attempt=designer_delivery_jobs.attempt+1,
           token=excluded.token,lease_until=excluded.lease_until
          where designer_delivery_jobs.user_id=excluded.user_id and designer_delivery_jobs.copy_json=excluded.copy_json
           and (designer_delivery_jobs.state<>'copying' or designer_delivery_jobs.lease_until<=clock_timestamp()) returning *`,
        [designVersionId, userId, json, randomUUID(), leaseSeconds])).rows[0];
        if (!row) throw privateResultError("DESIGNER_DELIVERY_ATTEMPT_BUSY", 409);
        return capture({ userId, designVersionId, token: row.token, attempt: row.attempt, copy });
      });
    },
    complete(input: DesignerDeliveryAttempt, receipt: DesignerDeliveryCopy) {
      const attempt = capture(input), observed = captureDesignerDeliveryCopy(receipt);
      if (receipt.objectKey !== observed.objectKey || JSON.stringify(observed) !== JSON.stringify(attempt.copy)) throw conflict();
      return database.run(async tx => {
        const current = await source(tx, attempt.userId, attempt.designVersionId);
        if (JSON.stringify(current) !== JSON.stringify(attempt.copy)) throw conflict();
        const updated = await tx.query(`update designer_delivery_jobs set state='staged' where design_version_id=$1 and user_id=$2
          and token=$3 and attempt=$4 and copy_json=$5 and state='copying' and lease_until>clock_timestamp() returning design_version_id`,
        [attempt.designVersionId, attempt.userId, attempt.token, attempt.attempt, JSON.stringify(current)]);
        if (updated.rowCount !== 1) throw conflict();
        return Object.freeze({ ...current, state: "staged" as const, attempt: attempt.attempt });
      });
    },
    /** Failure bookkeeping remains possible after revocation; it never grants access.
     * False means a newer/finished attempt exists and must not be changed. */
    fail(input: DesignerDeliveryAttempt, outcome: "failed" | "uncertain") {
      const attempt = capture(input);
      if (outcome !== "failed" && outcome !== "uncertain") throw conflict();
      return database.run(async tx => {
        await tx.query("select set_config('app.account_id',$1,true)", [attempt.userId]);
        const result = await tx.query(`update designer_delivery_jobs set state=$6 where design_version_id=$1 and user_id=$2
          and token=$3 and attempt=$4 and copy_json=$5 and state='copying' returning design_version_id`,
        [attempt.designVersionId, attempt.userId, attempt.token, attempt.attempt, JSON.stringify(attempt.copy), outcome]);
        return result.rowCount === 1;
      });
    },
  };
}
