import { createHash } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerMobileLocalCandidateContracts } from "../fixtures/mobile-local-candidate-contracts.ts";
import { registerMobileLocalIdentityContracts } from "../fixtures/mobile-local-identity-contracts.ts";

import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import {
  applyPostgresMigrations,
  type PostgresMigration,
} from "../../server/storage/postgres/migrations.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgresSuite = databaseUrl ? describe : describe.skip;
const migrationSql = `
  create table b1_transaction_probe (
    id bigserial primary key,
    value text not null
  )
`;
const migration: PostgresMigration = {
  id: "0001_b1_transaction_probe",
  checksum: createHash("sha256").update(migrationSql).digest("hex"),
  async up(transaction) {
    await transaction.query(migrationSql);
  },
};

postgresSuite.sequential("PostgreSQL runtime contract", () => {
  let database: Database;

  beforeAll(() => {
    database = createPostgresDatabase({
      connectionString: databaseUrl ?? "",
      applicationName: "aigc-app-contract-test",
      maxConnections: 4,
    });
  });

  afterAll(async () => {
    await database.close();
  });

  it("reports a reachable PostgreSQL database", async () => {
    await expect(database.health()).resolves.toMatchObject({
      configured: true,
      reachable: true,
      database: "aigc_app_test",
    });
  });

  it("creates the migration ledger and applies each migration once", async () => {
    await expect(applyPostgresMigrations(database, [migration])).resolves.toEqual({
      applied: [migration.id],
      current: [migration.id],
    });
    await expect(applyPostgresMigrations(database, [migration])).resolves.toEqual({
      applied: [],
      current: [migration.id],
    });
    const ledger = await database.query<{ count: string }>(
      "select count(*)::text as count from app_schema_migrations where id = $1",
      [migration.id],
    );
    expect(ledger.rows[0]?.count).toBe("1");
  });

  it("rolls back failed transactions", async () => {
    await expect(database.run(async transaction => {
      await transaction.query("insert into b1_transaction_probe (value) values ($1)", ["rollback-me"]);
      throw new Error("force rollback");
    })).rejects.toThrow("force rollback");

    const result = await database.query<{ count: string }>(
      "select count(*)::text as count from b1_transaction_probe where value = $1",
      ["rollback-me"],
    );
    expect(result.rows[0]?.count).toBe("0");
  });

  it("rejects checksum drift for an applied migration", async () => {
    const changedMigration: PostgresMigration = {
      ...migration,
      checksum: "f".repeat(64),
    };
    await expect(applyPostgresMigrations(database, [changedMigration]))
      .rejects.toThrow(`PostgreSQL migration checksum changed: ${migration.id}`);
  });
});

registerMobileLocalCandidateContracts();
registerMobileLocalIdentityContracts();
