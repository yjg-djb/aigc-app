import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { privateResultKey, privateResultPath, type PrivateResultDescriptor } from "../../server/context/ai-private-result.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { aiPrivateResultCandidateMigration as candidate } from "../../server/storage/postgres/ai-private-result-candidate.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPrivateResultService } from "../../server/orchestration/ai-private-result-service.ts";
import { syntheticPrivateS3 } from "./private-result-s3.ts";

export function registerAiPrivateResultContracts() {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  (databaseUrl ? describe : describe.skip).sequential("private AI result candidate contracts", () => {
    let database: Database;
    beforeAll(async () => { database = createPostgresDatabase({ connectionString: databaseUrl! }); await applyPostgresMigrations(database, [...postgresSchemaMigrations, candidate]); });
    afterAll(async () => { await database?.close(); });
    async function setup() {
      const userId = randomUUID(), generationId = randomUUID(), bytes = Buffer.from("synthetic private result"); let elapsed = 0;
      const value: PrivateResultDescriptor = { userId, generationId, byteLength: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), contentType: "image/png", expiresAt: new Date(Date.now() + 60000).toISOString() };
      await database.query("insert into profiles(id,display_name) values($1::uuid,'Synthetic private owner')", [userId]);
      // Completed-result authority is the synthetic boundary; no provider or main worker is invoked.
      await database.query(`insert into ai_generation_jobs(id,user_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,
        provider_invoked,attempt_count,max_attempts,image_url,storage_path,retryable,started_at,completed_at)
        values($1::uuid,$2::uuid,'product','completed','contract','synthetic','live','synthetic','{}'::jsonb,repeat('a',64),'synthetic-private',1,true,1,3,$3,$4,false,now(),now())`, [generationId, userId, privateResultPath(generationId), privateResultKey(value)]);
      // Test-only clock advance for expiry; production reads always use database clock_timestamp().
      const timed: Database = {
        query: ((sql: string, params?: readonly unknown[]) => database.query(sql.replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${elapsed} seconds')`), params)) as Database["query"],
        run: operation => database.run(operation), health: () => database.health(), close: () => database.close(),
      };
      const repository = createPostgresPrivateResultRepository(timed), service = createPrivateResultService(repository, { read: async () => bytes });
      return { value, bytes, repository, service, advance: () => { elapsed = 120; } };
    }
    it("installs only the explicit candidate and preserves the 93-entry runtime manifest", async () => {
      expect(postgresSchemaMigrations).toHaveLength(93); expect(postgresSchemaMigrations.at(-1)!.id).toBe("0093_ai_generation_job_state_authority");
      expect((await applyPostgresMigrations(database, [...postgresSchemaMigrations, candidate])).applied).toEqual([]);
    });
    it("registers idempotently and reads verified owner content across a fresh repository", async () => {
      const s = await setup(); await s.repository.register(s.value); await s.repository.register(s.value);
      const fresh = createPrivateResultService(createPostgresPrivateResultRepository(database), { read: async key => { expect(key).toBe(privateResultKey(s.value)); return s.bytes; } });
      expect((await fresh.read(s.value.userId, s.value.generationId)).bytes).toEqual(s.bytes);
      expect((await database.query("select count(*)::text as count from ai_private_results where generation_id=$1::uuid", [s.value.generationId])).rows[0]!.count).toBe("1");
    });
    it("does not disclose a foreign result or permit another account to revoke it", async () => {
      const s = await setup(); await s.repository.register(s.value); const other = randomUUID();
      await expect(s.service.read(other, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
      await expect(s.service.revoke(other, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
      expect((await s.service.read(s.value.userId, s.value.generationId)).bytes).toEqual(s.bytes);
    });
    it("expires from the database clock without a cleanup worker", async () => {
      const s = await setup(); await s.repository.register(s.value); s.advance();
      await expect(s.service.read(s.value.userId, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
      await s.repository.register(s.value); await expect(s.service.read(s.value.userId, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
    });
    it("keeps one irreversible tombstone under concurrent deletion and rejects re-registration", async () => {
      const s = await setup(); await s.repository.register(s.value);
      await Promise.all([s.service.revoke(s.value.userId, s.value.generationId), s.service.revoke(s.value.userId, s.value.generationId)]);
      await expect(s.repository.register(s.value)).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_REGISTRATION_CONFLICT" });
      await expect(s.service.read(s.value.userId, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
      expect((await database.query("select state,revoked_at from ai_private_results where generation_id=$1::uuid", [s.value.generationId])).rows[0]).toMatchObject({ state: "revoked", revoked_at: expect.any(Date) });
    });
    it("revokes before registration so a delayed publisher cannot resurrect the result", async () => {
      const s = await setup(); await s.service.revoke(s.value.userId, s.value.generationId);
      await expect(s.repository.register(s.value)).rejects.toMatchObject({ statusCode: 409 });
    });
    it("rejects a public legacy URL instead of silently treating it as private", async () => {
      const s = await setup(); await database.query("update ai_generation_jobs set image_url='https://public.test/legacy.png' where id=$1::uuid", [s.value.generationId]);
      await expect(s.repository.register(s.value)).rejects.toThrow(/AI_PRIVATE_RESULT_BINDING_INVALID/u);
    });
    it.each(["expires_at=expires_at+interval '1 day'", "user_id=gen_random_uuid()", "object_key='public/escape.png'", "sha256=repeat('b',64)"])("database guards reject metadata rewrite: %s", async change => {
      const s = await setup(); await s.repository.register(s.value);
      await expect(database.query(`update ai_private_results set ${change} where generation_id=$1::uuid`, [s.value.generationId])).rejects.toThrow(/AI_PRIVATE_RESULT_IMMUTABLE/u);
    });
    it("rejects SQL removal or resurrection of a revocation tombstone", async () => {
      const s = await setup(); await s.repository.register(s.value); await s.service.revoke(s.value.userId, s.value.generationId);
      await expect(database.query("delete from ai_private_results where generation_id=$1::uuid", [s.value.generationId])).rejects.toThrow(/TOMBSTONE_REQUIRED/u);
      await expect(database.query("update ai_private_results set state='active',revoked_at=null where generation_id=$1::uuid", [s.value.generationId])).rejects.toThrow(/IMMUTABLE/u);
    });
    it.each(["revoke", "expire", "account"] as const)("withholds in-flight bytes after %s changes during object IO", async action => {
      const s = await setup(); await s.repository.register(s.value);
      const reader = { read: async () => {
        if (action === "revoke") await createPostgresPrivateResultRepository(database).revoke(s.value.userId, s.value.generationId);
        if (action === "expire") s.advance();
        if (action === "account") await database.query("update profiles set account_status='deletion_scheduled' where id=$1::uuid", [s.value.userId]);
        return s.bytes;
      } };
      await expect(createPrivateResultService(s.repository, reader).read(s.value.userId, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
    });
    it("binds registration to the actual generation owner", async () => {
      const s = await setup(); await expect(s.repository.register({ ...s.value, userId: randomUUID() })).rejects.toMatchObject({ statusCode: 404 });
      expect((await database.query("select generation_id from ai_private_results where generation_id=$1::uuid", [s.value.generationId])).rows).toEqual([]);
    });
    it("does not turn a private object write receipt into database authorization", async () => {
      const s = await setup(), object = syntheticPrivateS3(5000);
      try {
        await object.storage.write(s.value, s.bytes, { signal: new AbortController().signal });
        await expect(createPrivateResultService(s.repository, object.storage).read(s.value.userId, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
        expect(object.calls.filter(c => c.operation === "get")).toHaveLength(1);
      } finally { object.storage.close(); }
    });
    it("reads a stored result through SDK, registration, fresh repository and final database authority", async () => {
      const s = await setup(), object = syntheticPrivateS3(5000);
      try {
        const receipt = await object.storage.write(s.value, s.bytes, { signal: new AbortController().signal }); await s.repository.register(receipt);
        const fresh = createPrivateResultService(createPostgresPrivateResultRepository(database), object.storage);
        expect((await fresh.read(s.value.userId, s.value.generationId)).bytes).toEqual(s.bytes);
      } finally { object.storage.close(); }
    });
    it("recovers the same conditional object after a publisher restarts before registration", async () => {
      const s = await setup(), object = syntheticPrivateS3(5000);
      try {
        await object.storage.write(s.value, s.bytes, { signal: new AbortController().signal });
        const receipt = await object.storage.write(s.value, s.bytes, { signal: new AbortController().signal });
        await createPostgresPrivateResultRepository(database).register(receipt); await s.repository.register(receipt);
        expect(object.objects.size).toBe(1); expect((await s.repository.authorize(s.value.userId, s.value.generationId)).objectKey).toBe(receipt.objectKey);
      } finally { object.storage.close(); }
    });
    it("keeps a pre-publication tombstone authoritative even if object IO finishes later", async () => {
      const s = await setup(), object = syntheticPrivateS3(5000);
      try {
        object.controls.before = async op => { if (op === "put") await s.repository.revoke(s.value.userId, s.value.generationId); };
        const receipt = await object.storage.write(s.value, s.bytes, { signal: new AbortController().signal });
        await expect(s.repository.register(receipt)).rejects.toMatchObject({ statusCode: 409 });
        await expect(s.repository.authorize(s.value.userId, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
        expect(object.objects.size).toBe(1); // Private orphan retained for the later cleanup workflow; never resurrect by deleting a tombstone.
      } finally { object.storage.close(); }
    });
    it("rechecks database revocation after the actual SDK response is downloaded", async () => {
      const s = await setup(), object = syntheticPrivateS3(5000);
      try {
        const receipt = await object.storage.write(s.value, s.bytes, { signal: new AbortController().signal }); await s.repository.register(receipt);
        object.controls.before = async op => { if (op === "get") await s.repository.revoke(s.value.userId, s.value.generationId); };
        await expect(createPrivateResultService(s.repository, object.storage).read(s.value.userId, s.value.generationId)).rejects.toMatchObject({ statusCode: 404 });
      } finally { object.storage.close(); }
    });
    it("does not register a result after storage privacy verification fails", async () => {
      const s = await setup(), object = syntheticPrivateS3(5000);
      try {
        object.controls.public = true;
        await expect((async () => { const receipt = await object.storage.write(s.value, s.bytes, { signal: new AbortController().signal }); await s.repository.register(receipt); })()).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID" });
        expect((await database.query("select generation_id from ai_private_results where generation_id=$1::uuid", [s.value.generationId])).rows).toEqual([]);
        expect(object.objects.size).toBe(0);
      } finally { object.storage.close(); }
    });
  });
}
