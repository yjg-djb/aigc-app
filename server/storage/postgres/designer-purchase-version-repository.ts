import { createHash, randomUUID } from "node:crypto";
import type { Database } from "../../core/database.ts";
import { designerError } from "../../context/designer-session.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { savedWorkReadTable, savedWorkRetentionChecksum } from "./saved-work-retention-schema.ts";
import { resolveDesignerPurchaseSource, type DesignerPurchaseSelection, type DesignerPurchaseSource } from "./designer-purchase-source.ts";

type VersionRow = { id: string; user_id: string; confirmation_id: string; generation_id: string;
  source_json: string; source_sha256: string; created_at: Date };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const conflict = () => designerError("PURCHASE_VERSION_CONFLICT");
function receipt(row: VersionRow) {
  return Object.freeze({ designVersionId: row.id, confirmationId: row.confirmation_id, generationId: row.generation_id,
    sourceSha256: row.source_sha256, createdAt: row.created_at.toISOString() });
}
function matches(row: VersionRow, source: DesignerPurchaseSource): boolean {
  return row.user_id === source.userId && row.confirmation_id === source.confirmationId && row.generation_id === source.generationId
    && digest(row.source_json) === row.source_sha256 && digest(JSON.stringify(source)) === row.source_sha256;
}

/** Internal candidate. One immutable version per owner/confirmation is the natural
 * replay key; a later confirmation is a separate record, never an overwrite.
 * Source validity is checked on every capture, replay and read. This is not the
 * permanent order delivery copy and it cannot revive revoked/expired artwork.
 */
export function createDesignerPurchaseVersionRepository(database: Database) {
  return {
    capture(user: string, selection: DesignerPurchaseSelection) {
      const userId = privateResultId(user), choice = Object.freeze({ ...selection });
      return database.run(async tx => {
        await tx.query("select set_config('app.account_id',$1,true)", [userId]);
        const source = await resolveDesignerPurchaseSource(tx, userId, choice);
        const prior = (await tx.query<VersionRow>((process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? "select * from ido_designer_web.purchase_version(null,$2) where user_id=$1::uuid" : "select * from designer_purchase_versions where user_id=$1::uuid and confirmation_id=$2::uuid"), [userId, source.confirmationId])).rows[0];
        if (prior) {
          if (!matches(prior, source)) throw conflict();
          return Object.freeze({ ...receipt(prior), replayed: true });
        }
        const sourceJson = JSON.stringify(source);
        const row = (await tx.query<VersionRow>((process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? "select * from ido_designer_web.capture_purchase_version($1,$3,$4,$5,$6) where user_id=$2::uuid" : `insert into designer_purchase_versions(id,user_id,confirmation_id,generation_id,source_json,source_sha256)
          values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6) returning *`),
        [randomUUID(), userId, source.confirmationId, source.generationId, sourceJson, digest(sourceJson)])).rows[0];
        if (!row) throw conflict();
        return Object.freeze({ ...receipt(row), replayed: false });
      });
    },
    resolve(user: string, version: string, observeSnapshot?: (snapshot: unknown) => void) {
      const userId = privateResultId(user), id = privateResultId(version);
      return database.run(async tx => {
        await tx.query("select set_config('app.account_id',$1,true)", [userId]);
        const row = (await tx.query<VersionRow>((process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? "select * from ido_designer_web.purchase_version($1,null) where user_id=$2::uuid" : "select * from designer_purchase_versions where id=$1::uuid and user_id=$2::uuid"), [id, userId])).rows[0];
        if (!row) throw designerError("PURCHASE_VERSION_UNAVAILABLE", 404);
        const saved = JSON.parse(row.source_json) as DesignerPurchaseSelection;
        let snapshot: unknown;
        const source = await resolveDesignerPurchaseSource(tx, userId, saved, value => { snapshot = value; });
        if (!matches(row, source)) throw conflict();
        // Keep the immutable source fingerprint unchanged when private retention is enabled.
        // Authorization lifetime is a fresh observation, never part of the stored snapshot.
        const authorized = (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? (await tx.query<{expires_at: Date}>("select (asset->>'expires_at')::timestamptz expires_at from ido_designer_web.private_asset($1,$2) asset where asset is not null",[source.generationId,savedWorkRetentionChecksum])).rows[0] : (await tx.query<{ expires_at: Date }>(`select expires_at from ${await savedWorkReadTable(tx)} where generation_id=$1 and user_id=$2 and state='active' and expires_at>clock_timestamp()`, [source.generationId, userId])).rows[0]);
        if (!authorized) throw designerError("PURCHASE_SOURCE_UNAVAILABLE", 404);
        observeSnapshot?.(snapshot);
        return Object.freeze({ ...receipt(row), source, authorizedUntil: authorized.expires_at.toISOString() });
      });
    },
  };
}
