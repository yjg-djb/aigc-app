import pathlib
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
relative = pathlib.Path('server/storage/postgres/agent-safety-review-repository.ts')
source = (actual / relative).read_text(encoding='utf-8')
old = '''      await finish(input, token, "completed", result);'''
new = '''      // The update and any exceptional acknowledgement read belong to the
      // same captured command, even if its caller mutates an object while waiting.
      await finish(Object.freeze({ ...input }), token, "completed", Object.freeze({ ...result }));'''
assert source.count(old) == 1
source = source.replace(old, new)
old = '''    const updated = await database.query(`update ai_agent_safety_reviews set state=$4,decision=$5,review_id=$6
      where data_id=$1 and dispatch_token=$2::uuid and input_sha256=$3 and state='started'`, [input.dataId, token, input.inputSha256, state, result?.decision ?? null, result?.reviewId ?? null]);
    if (updated.rowCount !== 1) throw safetyError("AI_SAFETY_RECEIPT_CONFLICT");'''
new = '''    let updated;
    try {
      updated = await database.query(`update ai_agent_safety_reviews set state=$4,decision=$5,review_id=$6
        where data_id=$1 and dispatch_token=$2::uuid and input_sha256=$3 and state='started'`, [input.dataId, token, input.inputSha256, state, result?.decision ?? null, result?.reviewId ?? null]);
    } catch (cause) {
      // Only a failed database acknowledgement can be reconciled here. This is
      // not another write, provider retry, or permission to reopen uncertain work.
      if (state === "completed" && result) {
        try {
          const proof = await database.query(`select 1 from ai_agent_safety_reviews
            where data_id=$1 and scope_hash=$2 and input_sha256=$3 and sha256=$4
              and purpose=$5 and policy_version=$6 and dispatch_token=$7::uuid
              and state='completed' and decision=$8 and review_id=$9
              and completed_at is not null and completed_at>=created_at and completed_at<=clock_timestamp()`,
          [input.dataId, input.scopeHash, input.inputSha256, input.sha256, input.purpose, input.policyVersion, token, result.decision, result.reviewId]);
          if (proof.rows.length === 1) return;
        } catch {
          // An unavailable proof does not replace the original UPDATE failure.
          throw cause;
        }
      }
      throw cause;
    }
    // A normal zero-row response remains a conflict, including an exact replay.
    if (updated.rowCount !== 1) throw safetyError("AI_SAFETY_RECEIPT_CONFLICT");'''
assert source.count(old) == 1
source = source.replace(old, new)
target = stage / relative
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(source, encoding='utf-8', newline='\n')
print(target)
