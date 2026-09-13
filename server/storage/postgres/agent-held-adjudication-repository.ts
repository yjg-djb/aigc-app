import type { Database } from "../../core/database.ts";
import { privateResultId } from "../../context/ai-private-result.ts";

export interface HeldAdjudicationCommand {
  readonly generationId: string;
  readonly actorId: string;
  readonly idempotencyKey: string;
  readonly failureSha256: string;
}

/** Administrative candidate; caller must hold a separately provisioned exact DB grant. */
export function createHeldAdjudicationRepository(database: Database) {
  return { async resolve(command: HeldAdjudicationCommand) {
    const values = [privateResultId(command.generationId), privateResultId(command.actorId),
      privateResultId(command.idempotencyKey), command.failureSha256];
    if (!/^[a-f0-9]{64}$/u.test(command.failureSha256)) throw Error("AI_HELD_HASH_INVALID");
    return database.run(async tx => {
      await tx.query("set local lock_timeout='3s'");
      await tx.query("set local statement_timeout='10s'");
      const result = await tx.query("select * from adjudicate_agent_held($1::uuid,$2::uuid,$3::uuid,$4)", values);
      if (result.rows.length !== 1) throw Error("AI_HELD_RECEIPT_MISSING");
      return result.rows[0]!;
    });
  } };
}
