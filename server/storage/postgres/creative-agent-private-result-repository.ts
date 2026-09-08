import type { Database, QueryExecutor } from "../../core/database.ts";
import { captureAgentPrivateReceipt, type AgentPrivateReceiptRepository } from "../../context/creative-agent-private-result.ts";
import { privatePublicationFence } from "../../context/ai-private-publication.ts";
import { privateResultError, privateResultId } from "../../context/ai-private-result.ts";
import { createPostgresPrivatePublicationRepository } from "./ai-private-publication-repository.ts";

const conflict = () => privateResultError("AI_AGENT_PRIVATE_RECEIPT_CONFLICT", 409);
export function createPostgresAgentPrivateReceiptRepository(database: Database): AgentPrivateReceiptRepository {
  async function find(tx: QueryExecutor, userId: string, id: string) {
    const row = (await tx.query<{ receipt: unknown }>("select receipt from ai_agent_private_receipts where generation_id=$1::uuid and user_id=$2::uuid", [id, userId])).rows[0];
    return row ? captureAgentPrivateReceipt(row.receipt) : null;
  }
  return {
    find: (user, id) => find(database, privateResultId(user), privateResultId(id)),
    async prepare(value, input, storageIdentity) {
      const fence = privatePublicationFence(value), receipt = captureAgentPrivateReceipt(input);
      if (receipt.userId !== fence.userId || receipt.generationId !== fence.generationId) throw conflict();
      return database.run(async tx => {
        const scoped: Database = { query: (sql, params) => tx.query(sql, params), run: operation => operation(tx), health: () => database.health(), close: () => database.close() };
        // Reuse publication's account/revocation/job locks and authoritative lease checks on this same transaction.
        await createPostgresPrivatePublicationRepository(scoped).prepare(fence, { ...receipt, storageIdentity });
        const prior = await find(tx, fence.userId, fence.generationId);
        if (prior) {
          if (JSON.stringify(prior) !== JSON.stringify(receipt)) throw conflict();
          return prior;
        }
        await tx.query("insert into ai_agent_private_receipts(generation_id,user_id,attempt_count,receipt) values($1::uuid,$2::uuid,$3,$4::jsonb)",
          [fence.generationId, fence.userId, fence.attemptCount, JSON.stringify(receipt)]);
        return receipt;
      });
    },
  };
}
