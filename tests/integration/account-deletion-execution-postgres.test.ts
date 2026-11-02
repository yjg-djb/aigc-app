// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { ACCOUNT_DELETION_TABLES, accountDeletionBlockers, claimDueAccountDeletion, deferAccountDeletion, eraseAccountData } from "../../server/storage/postgres/account-deletion-execution.ts";
import { createAccountDeletionWorker, type AccountDeletionEvent } from "../../server/orchestration/account-deletion-worker.ts";

// A database with the full live schema (the 215-table synthetic fixture, never production).
const url = process.env.ACCOUNT_DELETION_TEST_DATABASE_URL;
if (url !== undefined && !/^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/ido_mobile_candidate_[0-9a-f]{32}$/u.test(url)) throw Error("ISOLATED_DELETION_DATABASE_REQUIRED");
const ISSUER = "https://auth.synthetic.invalid/realms/consumer";

describe.skipIf(!url).sequential("account deletion after the cooling-off period", () => {
  let database: Database;
  beforeAll(() => { database = createPostgresDatabase({ connectionString: url! }); });
  afterAll(async () => { await database.close(); });

  async function user(status = "active") {
    const id = randomUUID(), subject = randomUUID();
    await database.query(`insert into profiles(id,display_name,bio,avatar_url,identity_issuer,identity_subject,email,account_status)
      values($1,'Real Name','bio text','https://cdn.synthetic.invalid/a.png',$2,$3,$4,$5)`, [id, ISSUER, subject, `${id}@synthetic.invalid`, status]);
    return { id, subject };
  }
  async function personalData(id: string, other: string) {
    await database.query("insert into addresses(user_id,recipient,phone,province,city,district,detail) values($1,'收件人','13800000000','广东','深圳','南山','某路 1 号')", [id]);
    await database.query("insert into account_preferences(user_id) values($1)", [id]);
    await database.query("insert into notification_preferences(user_id) values($1)", [id]);
    await database.query("insert into notifications(user_id,type,title) values($1,'system','hello')", [id]);
    await database.query("insert into account_data_export_jobs(user_id) values($1)", [id]);
    await database.query("insert into content_follows(follower_id,creator_id) values($1,$2)", [id, other]);
    await database.query("insert into creative_user_profiles(user_id,profile,updated_at) values($1,'{\"style\":\"x\"}',now())", [id]);
    const project = (await database.query<{ id: string }>("insert into creation_projects(user_id,title,publication_status,visibility,published_at) values($1,'作品','published','public',now()) returning id", [id])).rows[0]!.id;
    await database.query("insert into viewing_history(user_id,resource_type,resource_id) values($1,'content',$2)", [id, project]);
    return project;
  }
  /** A completed private result and a ready material. Seeding only bypasses triggers (replica role, this transaction);
   * the executor later runs against every guard, which is what this test proves. */
  async function privateFiles(id: string) {
    const generation = randomUUID(), sha = "c".repeat(64), material = randomUUID();
    await database.run(async tx => {
      await tx.query("set local session_replication_role=replica");
      await tx.query(`insert into ai_generation_jobs(id,user_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,status,image_url,storage_path,retryable,completed_at,attempt_count)
        values($1,$2,'product','synthetic','synthetic','live','p','{}',repeat('d',64),'v1',1,'completed',$4,$3,false,now(),1)`,
        [generation, id, `ai-private-results/${id}/${generation}/${sha}.png`, `/api/ai/private-results/${generation}/content`]);
      await tx.query(`insert into ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,storage_identity)
        values($1,$2,'active',$3,$4,100,'image/png','9999-12-31T23:59:59Z',$5)`, [generation, id, `ai-private-results/${id}/${generation}/${sha}.png`, sha, `oss-v1:${"e".repeat(64)}`]);
      await tx.query(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,public_url,idempotency_key,fingerprint,state,sha256)
        values($1,$2,'m.png','image/png',100,repeat('f',32),$3,$4,gen_random_uuid(),repeat('a',64),'ready',repeat('b',64))`,
        [material, id, `materials/${material}`, `https://media.synthetic.invalid/${material}`]);
    });
    return { generation, material };
  }
  async function due(id: string, minutes = -1) {
    return (await database.query<{ id: string }>("insert into account_deletion_requests(user_id,subject_hash,scheduled_for) values($1::uuid,$2,now()+make_interval(mins=>$3::int)) returning id",
      [id, createHash("sha256").update(id).digest("hex"), minutes])).rows[0]!.id;
  }
  async function rows(id: string) {
    const out: Record<string, number> = {};
    for (const { table, owner } of ACCOUNT_DELETION_TABLES) out[table] = Number((await database.query<{ n: string }>(`select count(*) n from ${table} where ${owner.map(c => `${c}=$1::uuid`).join(" or ")}`, [id])).rows[0]!.n);
    return out;
  }
  function worker(removeIdentity = async (_subject: string) => "removed" as const, events: AccountDeletionEvent[] = []) {
    return { events, run: async () => {
      const w = createAccountDeletionWorker({ claim: () => claimDueAccountDeletion(database), erase: (r, u) => eraseAccountData(database, r, u),
        defer: r => deferAccountDeletion(database, r), removeIdentity, issuer: ISSUER, report: e => events.push(e), intervalMs: 3_600_000 });
      w.start(); await w.stop();
    } };
  }

  it("deletes only ordinary tables without delete guards (catalog check)", async () => {
    const guarded = (await database.query<{ t: string; g: string }>(`select c.oid::regclass::text t,tg.tgname g from pg_trigger tg join pg_class c on c.oid=tg.tgrelid
      where not tg.tgisinternal and (tg.tgtype & 8)<>0 and c.oid::regclass::text = any($1::text[])`,
      [ACCOUNT_DELETION_TABLES.map(t => t.table.replace(/^public\./u, ""))])).rows;
    // The only delete trigger on the list rotates the cart version (it does not reject).
    expect(guarded).toEqual([{ t: "cart_items", g: "cart_items_rotate_cart_version" }]);
  });

  it("erases a due account, keeps legally retained records, and leaves other users untouched", async () => {
    const a = await user("deletion_scheduled"), b = await user();
    await personalData(a.id, b.id); const bProject = await personalData(b.id, a.id);
    await database.query("insert into content_comments(creation_id,user_id,body,source_event_key) values($1,$2,'nice',$3)", [bProject, a.id, `k-${a.id}`]);
    const order = (await database.query<{ id: string }>(`insert into orders(order_no,user_id,subtotal,total,idempotency_key,checkout_request_fingerprint,status,payment_status,address_snapshot)
      values($2,$1,10,10,gen_random_uuid(),repeat('a',64),'completed','paid','{"recipient":"收件人"}') returning id`, [a.id, `T${a.id.slice(0, 16)}`])).rows[0]!.id;
    const orderBefore = (await database.query("select to_jsonb(o) j from orders o where id=$1", [order])).rows[0];
    const aFiles = await privateFiles(a.id), bFiles = await privateFiles(b.id);
    const bBefore = await rows(b.id);
    const request = await due(a.id);
    const removed: string[] = [];
    const { run, events } = worker(async subject => { removed.push(subject); return "removed"; });
    await run();
    expect(events.find(e => "requestId" in e && e.requestId === request)?.code).toBe("ACCOUNT_DELETION_COMPLETED");
    expect(removed).toEqual([a.subject]);
    const profile = (await database.query("select display_name,bio,avatar_url,email,identity_issuer,identity_subject,account_status from profiles where id=$1", [a.id])).rows[0];
    expect(profile).toEqual({ display_name: "已注销用户", bio: null, avatar_url: null, email: null, identity_issuer: null, identity_subject: null, account_status: "deleted" });
    expect(Object.values(await rows(a.id)).every(n => n === 0)).toBe(true);
    expect((await database.query("select publication_status,visibility,published_at from creation_projects where user_id=$1", [a.id])).rows)
      .toEqual([{ publication_status: "deleted", visibility: "private", published_at: null }]);
    expect((await database.query("select to_jsonb(o) j from orders o where id=$1", [order])).rows[0]).toEqual(orderBefore);
    // Private results go through the owner-revocation transition, so the existing cleanup removes the files.
    expect((await database.query("select state,revoked_at is not null revoked from ai_private_results where generation_id=$1", [aFiles.generation])).rows[0]).toEqual({ state: "revoked", revoked: true });
    expect((await database.query("select state from creative_materials where id=$1", [aFiles.material])).rows[0]?.state).toBe("revoked");
    expect((await database.query("select state from ai_private_results where generation_id=$1", [bFiles.generation])).rows[0]?.state).toBe("active");
    expect((await database.query("select state from creative_materials where id=$1", [bFiles.material])).rows[0]?.state).toBe("ready");
    expect((await database.query("select status from account_deletion_requests where id=$1", [request])).rows[0]?.status).toBe("completed");
    expect((await database.query("select count(*)::int n from account_security_events where user_id=$1 and event_type='deletion.completed'", [a.id])).rows[0]?.n).toBe(1);
    // B keeps everything except rows that pointed at A (A's follow of B, B's follow of A).
    const bAfter = await rows(b.id);
    expect({ ...bAfter, "public.content_follows": 0 }).toEqual({ ...bBefore, "public.content_follows": 0 });
    expect((await database.query("select account_status,display_name from profiles where id=$1", [b.id])).rows[0]).toEqual({ account_status: "active", display_name: "Real Name" });
    expect((await database.query("select publication_status from creation_projects where user_id=$1", [b.id])).rows[0]?.publication_status).toBe("published");
  });

  it("cancels a due request when an order is still open, and tells the user why", async () => {
    const c = await user("deletion_scheduled");
    await database.query(`insert into orders(order_no,user_id,subtotal,total,idempotency_key,checkout_request_fingerprint,status,payment_status)
      values($2,$1,10,10,gen_random_uuid(),repeat('b',64),'paid','paid')`, [c.id, `O${c.id.slice(0, 16)}`]);
    expect(await database.run(tx => accountDeletionBlockers(tx, c.id))).toEqual(["open_order"]);
    const request = await due(c.id);
    const { run, events } = worker(async () => { throw Error("MUST_NOT_REMOVE"); });
    await run();
    expect(events.find(e => "requestId" in e && e.requestId === request)?.code).toBe("ACCOUNT_DELETION_BLOCKED");
    expect((await database.query("select status from account_deletion_requests where id=$1", [request])).rows[0]?.status).toBe("cancelled");
    expect((await database.query("select account_status,identity_subject is not null linked from profiles where id=$1", [c.id])).rows[0]).toEqual({ account_status: "active", linked: true });
    expect((await database.query("select title from notifications where user_id=$1 and type='account_deletion'", [c.id])).rows).toEqual([{ title: "账号注销未完成" }]);
  });

  it("does nothing before the cooling-off period ends", async () => {
    const d = await user("deletion_scheduled"); const request = await due(d.id, 60);
    const { run } = worker(async () => { throw Error("MUST_NOT_REMOVE"); }); await run();
    expect((await database.query("select status from account_deletion_requests where id=$1", [request])).rows[0]?.status).toBe("scheduled");
  });

  it("resumes from executing after a failed identity removal, and refuses a foreign issuer", async () => {
    const e = await user("deletion_scheduled"); await personalData(e.id, (await user()).id); const request = await due(e.id);
    let attempts = 0;
    const flaky = worker(async () => { attempts += 1; if (attempts === 1) throw Error("NATIVE_ACCOUNTS_REMOVE_UNCONFIRMED"); return "absent"; });
    await flaky.run();
    expect(flaky.events.find(x => "requestId" in x && x.requestId === request)).toMatchObject({ code: "ACCOUNT_DELETION_FAILED", reason: "NATIVE_ACCOUNTS_REMOVE_UNCONFIRMED" });
    expect((await database.query("select r.status,p.account_status from account_deletion_requests r join profiles p on p.id=r.user_id where r.id=$1", [request])).rows[0])
      .toEqual({ status: "executing", account_status: "deletion_executing" });
    await flaky.run();
    expect((await database.query("select status from account_deletion_requests where id=$1", [request])).rows[0]?.status).toBe("completed");
    const f = await user("deletion_scheduled"); await database.query("update profiles set identity_issuer='https://other.invalid/realms/x' where id=$1", [f.id]);
    const foreign = await due(f.id); const other = worker(async () => "removed"); await other.run();
    expect(other.events.find(x => "requestId" in x && x.requestId === foreign)).toMatchObject({ code: "ACCOUNT_DELETION_FAILED", reason: "ACCOUNT_DELETION_IDENTITY_ISSUER_MISMATCH" });
    expect((await database.query("select account_status from profiles where id=$1", [f.id])).rows[0]?.account_status).toBe("deletion_executing");
    await database.query("update account_deletion_requests set status='cancelled',cancelled_at=now() where id=$1", [foreign]);
    await database.query("update profiles set account_status='active' where id=$1", [f.id]);
  });
});
