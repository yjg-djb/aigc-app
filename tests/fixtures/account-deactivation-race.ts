import { expect } from "vitest";
import type { Database } from "../../server/core/database.ts";

/** A real row lock makes the race deterministic: admission must wait, then observe deactivation. */
export async function expectOperationWaitsForDeactivation(database: Database, userId: string, operation: () => Promise<unknown>, errorCode: string) {
  let unlock!: () => void, locked!: () => void;
  const released = new Promise<void>(resolve => { unlock = resolve; });
  const acquired = new Promise<void>(resolve => { locked = resolve; });
  const deactivation = database.run(async tx => {
    await tx.query("update profiles set account_status='deletion_scheduled' where id=$1::uuid", [userId]);
    locked(); await released;
  });
  await acquired;
  const result = operation().then(() => ({ error: null }), error => ({ error }));
  try {
    let waiting = false;
    for (let i = 0; i < 40 && !waiting; i++) {
      const rows = (await database.query(`select 1 from pg_stat_activity where datname=current_database()
        and wait_event_type='Lock' and query like '%account_status=''active'' for share%'`)).rows;
      waiting = rows.length > 0;
      if (!waiting) await new Promise(resolve => setTimeout(resolve, 50));
    }
    expect(waiting).toBe(true);
  } finally { unlock(); await deactivation; }
  expect((await result).error).toMatchObject({ code: errorCode });
}

export async function expectAdmissionWaitsForDeactivation(database: Database, userId: string, generationId: string, admit: () => Promise<unknown>) {
  await expectOperationWaitsForDeactivation(database, userId, admit, "AI_AGENT_APP_UNAVAILABLE");
  expect((await database.query("select count(*)::int n from ai_generation_jobs where id=$1::uuid", [generationId])).rows[0]).toEqual({ n: 0 });
  expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1::uuid", [generationId])).rows[0]).toEqual({ n: 0 });
}
