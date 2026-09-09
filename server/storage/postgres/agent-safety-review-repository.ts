import { randomUUID } from "node:crypto";
import type { Database } from "../../core/database.ts";
import { safetyError, type SafetyDecision, type SafetyReviewInput, type SafetyReviewJournal } from "../../context/agent-safety-review.ts";

export function createPostgresSafetyReviewJournal(database: Database): SafetyReviewJournal {
  return {
    async claim(input, maxCalls) {
      return database.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`agent-safety:${input.scopeHash}`]);
        await tx.query("insert into ai_agent_safety_budgets(scope_hash,max_calls) values($1,$2) on conflict do nothing", [input.scopeHash, maxCalls]);
        const budget = (await tx.query("select max_calls from ai_agent_safety_budgets where scope_hash=$1", [input.scopeHash])).rows[0];
        if (budget?.max_calls !== maxCalls) throw safetyError("AI_SAFETY_BUDGET_CONFLICT");
        const prior = (await tx.query("select * from ai_agent_safety_reviews where data_id=$1", [input.dataId])).rows[0];
        if (prior) {
          if (prior.scope_hash !== input.scopeHash || prior.input_sha256 !== input.inputSha256 || prior.sha256 !== input.sha256 || prior.purpose !== input.purpose || prior.policy_version !== input.policyVersion) throw safetyError("AI_SAFETY_BINDING_CONFLICT");
          const result: SafetyDecision | null = prior.state === "completed" ? { decision: prior.decision as SafetyDecision["decision"], sha256: input.sha256, reviewId: String(prior.review_id), policyVersion: input.policyVersion } : null;
          return { acquired: false, token: String(prior.dispatch_token), result };
        }
        const count = (await tx.query<{ total: number }>("select count(*)::int total from ai_agent_safety_reviews where scope_hash=$1", [input.scopeHash])).rows[0]!.total;
        if (count >= maxCalls) throw safetyError("AI_SAFETY_BUDGET_EXHAUSTED");
        const token = randomUUID();
        await tx.query(`insert into ai_agent_safety_reviews(data_id,scope_hash,input_sha256,sha256,purpose,policy_version,dispatch_token,state)
          values($1,$2,$3,$4,$5,$6,$7::uuid,'started')`, [input.dataId, input.scopeHash, input.inputSha256, input.sha256, input.purpose, input.policyVersion, token]);
        return { acquired: true, token, result: null };
      });
    },
    async complete(input, token, result) {
      if (result.sha256 !== input.sha256 || result.policyVersion !== input.policyVersion) throw safetyError("AI_SAFETY_BINDING_CONFLICT");
      await finish(input, token, "completed", result);
    },
    async uncertain(input, token) { await finish(input, token, "uncertain"); },
    async assertAcceptance(dataId, scopeHash) {
      const rows = await database.query(`select 1 from ai_agent_safety_reviews where data_id=$1 and scope_hash=$2 and purpose='probe'
        and state='completed' and decision='allow' and completed_at>clock_timestamp()-interval '24 hours' and completed_at<=clock_timestamp()`, [dataId, scopeHash]);
      if (!rows.rows.length) throw safetyError("AI_SAFETY_ACCEPTANCE_REQUIRED");
    },
  };
  async function finish(input: SafetyReviewInput, token: string, state: "completed" | "uncertain", result?: SafetyDecision) {
    const updated = await database.query(`update ai_agent_safety_reviews set state=$4,decision=$5,review_id=$6
      where data_id=$1 and dispatch_token=$2::uuid and input_sha256=$3 and state='started'`, [input.dataId, token, input.inputSha256, state, result?.decision ?? null, result?.reviewId ?? null]);
    if (updated.rowCount !== 1) throw safetyError("AI_SAFETY_RECEIPT_CONFLICT");
  }
}
