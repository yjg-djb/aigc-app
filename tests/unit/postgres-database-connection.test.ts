import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";

type Result = { rows: Record<string, unknown>[]; rowCount: number | null; command: string };
type ClientFixture = EventEmitter & {
  query: ReturnType<typeof vi.fn<(sql: string, values?: unknown[]) => Promise<Result>>>;
  release: ReturnType<typeof vi.fn<(error?: Error | boolean) => void>>;
  releaseError?: Error;
};
type PoolFixture = EventEmitter & {
  connect: ReturnType<typeof vi.fn<(callback: (error?: Error, client?: PoolClient) => void) => void>>;
  query: ReturnType<typeof vi.fn<(sql: string, values?: unknown[]) => Promise<Result>>>;
  end: ReturnType<typeof vi.fn<() => Promise<void>>>;
};
const driver = vi.hoisted(() => ({ clients: [] as ClientFixture[], pools: [] as PoolFixture[], connectError: null as Error | null,
  afterCheckout: null as ((client: ClientFixture) => void) | null }));

// A deliberate driver/event fixture. It never creates a network socket, PostgreSQL pool, container or subprocess.
vi.mock("pg", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  return { Pool: class extends Emitter {
    constructor() { super(); driver.pools.push(this as unknown as PoolFixture); }
    connect = vi.fn((callback: (error?: Error, client?: PoolClient) => void) => {
      if (driver.connectError) { callback(driver.connectError); return; }
      const client = driver.clients.shift();
      if (!client) { callback(); return; }
      // pg-pool's checked-out client no longer has its idle listener. release adds it back synchronously.
      client.release.mockImplementation(() => {
        if (client.releaseError) throw client.releaseError;
        client.on("error", error => { this.emit("error", error, client); });
      });
      callback(undefined, client as unknown as PoolClient);
      driver.afterCheckout?.(client);
    });
    query = vi.fn(async (): Promise<Result> => ({ rows: [{ database_name: "owned_database" }], rowCount: 1, command: "SELECT" }));
    end = vi.fn(async () => undefined);
  } };
});

function result(command: string, rows: Record<string, unknown>[] = []): Result { return { rows, rowCount: rows.length, command }; }
function clientFixture(): ClientFixture {
  return Object.assign(new EventEmitter(), { query: vi.fn(async (sql: string) => result(sql === "COMMIT" ? "COMMIT" : sql === "BEGIN" ? "BEGIN" : "ROLLBACK")),
    release: vi.fn<(error?: Error | boolean) => void>() });
}
function fixture(clients: ClientFixture[] = [clientFixture()]) {
  driver.clients.push(...clients);
  const database = createPostgresDatabase({ connectionString: "postgresql://synthetic:private-secret@127.0.0.1:5432/owned_database" });
  return { database, client: clients[0]!, pool: driver.pools.at(-1)! };
}
beforeEach(() => {
  driver.clients = []; driver.pools = []; driver.connectError = null; driver.afterCheckout = null;
  vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

describe("PostgreSQL transaction connection lifetime", () => {
  it("keeps the checked-out listener until release hands off to the idle listener and returns only acknowledged commit", async () => {
    const run = fixture();
    run.client.query.mockImplementation(async sql => {
      expect(run.client.listenerCount("error")).toBe(1);
      return result(sql === "select value" ? "SELECT" : sql, sql === "select value" ? [{ value: 7 }] : []);
    });
    await expect(run.database.run(tx => tx.query<{ value: number }>("select value", [7]))).resolves.toEqual({ rows: [{ value: 7 }], rowCount: 1 });
    expect(run.client.query.mock.calls.map(call => call[0])).toEqual(["BEGIN", "select value", "COMMIT"]);
    expect(run.client.release).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(run.client.listenerCount("error")).toBe(1); expect(process.emitWarning).not.toHaveBeenCalled();
  });
  it("attaches synchronously during checkout, before the awaiting transaction starts", async () => {
    const failure = new Error("private socket failed before await"); driver.afterCheckout = client => { client.emit("error", failure); };
    const run = fixture();
    await expect(run.database.run(async () => "never accepted")).rejects.toBe(failure);
    expect(run.client.query.mock.calls.map(call => call[0])).toEqual(["ROLLBACK"]);
    expect(run.client.release).toHaveBeenCalledExactlyOnceWith(failure);
  });
  it("preserves the original statement failure when socket end and rollback both fail", async () => {
    const run = fixture(), original = Object.assign(new Error("private SQL and parameters"), { code: "57P01" });
    const socket = new Error("Connection terminated unexpectedly"), rollback = new Error("Client is not queryable");
    run.client.query.mockImplementation(async sql => {
      if (sql === "interrupted") { run.client.emit("error", socket); throw original; }
      if (sql === "ROLLBACK") throw rollback;
      return result(sql);
    });
    await expect(run.database.run(tx => tx.query("interrupted"))).rejects.toBe(original);
    expect(run.client.release).toHaveBeenCalledExactlyOnceWith(socket);
    expect(run.client.query.mock.calls.some(call => call[0] === "COMMIT")).toBe(false);
    expect(process.emitWarning).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(process.emitWarning).mock.calls)).not.toMatch(/private SQL|parameters|not queryable|unexpectedly/u);
  });
  it("destroys a connection when rollback fails without a separate client event", async () => {
    const run = fixture(), original = new Error("business failure"), rollback = Object.assign(new Error("private rollback detail"), { code: "08006" });
    run.client.query.mockImplementation(async sql => { if (sql === "ROLLBACK") throw rollback; return result(sql); });
    await expect(run.database.run(async () => { throw original; })).rejects.toBe(original);
    expect(run.client.release).toHaveBeenCalledExactlyOnceWith(rollback);
    expect(process.emitWarning).toHaveBeenCalledWith(JSON.stringify({ code: "POSTGRES_ROLLBACK_FAILED", sqlState: "08006" }),
      { code: "POSTGRES_ROLLBACK_FAILED", type: "PostgresConnectionWarning" });
  });
  it("rolls back an ordinary business failure while keeping a healthy connection reusable", async () => {
    const run = fixture(), original = new Error("business failure");
    await expect(run.database.run(async () => { throw original; })).rejects.toBe(original);
    expect(run.client.query.mock.calls.map(call => call[0])).toEqual(["BEGIN", "ROLLBACK"]);
    expect(run.client.release).toHaveBeenCalledExactlyOnceWith(undefined); expect(process.emitWarning).not.toHaveBeenCalled();
  });
  it("preserves even falsy thrown values and does not replace them with rollback failure", async () => {
    const run = fixture(), rollback = new Error("rollback failure");
    run.client.query.mockImplementation(async sql => { if (sql === "ROLLBACK") throw rollback; return result(sql); });
    let resolved = false, caught = false;
    await run.database.run(async () => { throw undefined; }).then(() => { resolved = true; }, cause => { caught = true; expect(cause).toBeUndefined(); });
    expect(resolved).toBe(false); expect(caught).toBe(true); expect(run.client.release).toHaveBeenCalledWith(rollback);
  });
  it("does not commit a connection lost while the caller is between SQL statements", async () => {
    const run = fixture(), failure = new Error("private idle-in-transaction failure");
    await expect(run.database.run(async () => { run.client.emit("error", failure); return "not authoritative"; })).rejects.toBe(failure);
    expect(run.client.query.mock.calls.map(call => call[0])).toEqual(["BEGIN", "ROLLBACK"]);
    expect(run.client.release).toHaveBeenCalledWith(failure);
  });
  it("denies further transaction statements after a caller catches a connection error", async () => {
    const run = fixture(), failure = new Error("lost connection");
    await expect(run.database.run(async tx => {
      run.client.emit("error", failure);
      await expect(tx.query("must not dispatch")).rejects.toBe(failure);
      return "not success";
    })).rejects.toBe(failure);
    expect(run.client.query.mock.calls.some(call => call[0] === "must not dispatch")).toBe(false);
  });
  it("refuses a resolved query result when a concurrent connection event invalidated its lease", async () => {
    const run = fixture(), failure = new Error("lost at query response");
    run.client.query.mockImplementation(async sql => { if (sql === "select fact") run.client.emit("error", failure); return result(sql); });
    await expect(run.database.run(tx => tx.query("select fact"))).rejects.toBe(failure);
    expect(run.client.query.mock.calls.some(call => call[0] === "COMMIT")).toBe(false);
  });
  it("refuses a COMMIT response if the connection failed before its await continuation", async () => {
    const run = fixture(), failure = new Error("commit acknowledgement lost");
    run.client.query.mockImplementation(async sql => { if (sql === "COMMIT") run.client.emit("error", failure); return result(sql); });
    await expect(run.database.run(async () => 7)).rejects.toBe(failure);
    expect(run.client.release).toHaveBeenCalledWith(failure);
  });
  it("rejects an aborted transaction whose COMMIT resolves with a ROLLBACK command tag", async () => {
    const run = fixture(), original = Object.assign(new Error("private unique violation"), { code: "23505" });
    run.client.query.mockImplementation(async sql => { if (sql === "conflict") throw original; return result(sql === "COMMIT" ? "ROLLBACK" : sql); });
    await expect(run.database.run(async tx => { await expect(tx.query("conflict")).rejects.toBe(original); return "not committed"; })).rejects.toBe(original);
    expect(run.client.release).toHaveBeenCalledWith(undefined);
  });
  it("rejects a non-COMMIT tag even without a recorded statement error", async () => {
    const run = fixture(); run.client.query.mockImplementation(async sql => result(sql === "COMMIT" ? "ROLLBACK" : sql));
    await expect(run.database.run(async () => "no fact")).rejects.toThrow("POSTGRES_TRANSACTION_NOT_COMMITTED");
  });
  it("does not prohibit a genuinely recovered savepoint transaction whose COMMIT succeeds", async () => {
    const run = fixture(), expected = new Error("statement rejected within savepoint");
    run.client.query.mockImplementation(async sql => { if (sql === "conflict") throw expected; return result(sql === "COMMIT" ? "COMMIT" : "OK"); });
    await expect(run.database.run(async tx => {
      await tx.query("SAVEPOINT recoverable"); await expect(tx.query("conflict")).rejects.toBe(expected);
      await tx.query("ROLLBACK TO SAVEPOINT recoverable"); await tx.query("insert after recovery"); return "committed after recovery";
    })).resolves.toBe("committed after recovery");
  });
  it("does not retry an unknown commit outcome and returns its original error", async () => {
    const run = fixture(), original = Object.assign(new Error("commit transport detail"), { code: "08006" });
    run.client.query.mockImplementation(async sql => { if (sql === "COMMIT") throw original; if (sql === "ROLLBACK") throw new Error("socket closed"); return result(sql); });
    const operation = vi.fn(async () => "candidate receipt");
    await expect(run.database.run(operation)).rejects.toBe(original);
    expect(operation).toHaveBeenCalledTimes(1); expect(run.pool.connect).toHaveBeenCalledTimes(1);
  });
  it("preserves BEGIN failure and still releases its client", async () => {
    const run = fixture(), failure = new Error("begin failed");
    run.client.query.mockImplementation(async sql => { if (sql === "BEGIN") throw failure; return result(sql); });
    const operation = vi.fn(async () => 1);
    await expect(run.database.run(operation)).rejects.toBe(failure);
    expect(operation).not.toHaveBeenCalled(); expect(run.client.release).toHaveBeenCalledTimes(1);
  });
  it("rejects checkout failure without inventing a client or success", async () => {
    const run = fixture(), failure = new Error("private authentication failure"); driver.connectError = failure;
    await expect(run.database.run(async () => 1)).rejects.toBe(failure); expect(run.client.query).not.toHaveBeenCalled();
    expect(run.client.release).not.toHaveBeenCalled();
  });
  it("rejects an invalid successful checkout response with no client", async () => {
    const run = fixture([]); await expect(run.database.run(async () => 1)).rejects.toThrow("POSTGRES_CLIENT_NOT_ACQUIRED");
  });
  it("observes idle pool errors without logging driver messages, SQL, parameters, client objects or credentials", async () => {
    const run = fixture(), error = Object.assign(new Error("private SQL/password/address"), { code: "08006", client: { password: "private-secret" } });
    expect(() => run.pool.emit("error", error, run.client)).not.toThrow();
    expect(process.emitWarning).toHaveBeenCalledWith(JSON.stringify({ code: "POSTGRES_IDLE_CONNECTION_FAILED", sqlState: "08006" }),
      { code: "POSTGRES_IDLE_CONNECTION_FAILED", type: "PostgresConnectionWarning" });
    expect(JSON.stringify(vi.mocked(process.emitWarning).mock.calls)).not.toMatch(/private|SQL\/|password|address|client|postgresql/u);
    await expect(run.database.health()).resolves.toMatchObject({ reachable: true, database: "owned_database" });
  });
  it("does not preserve arbitrary driver code strings in idle diagnostics", () => {
    const run = fixture(); run.pool.emit("error", Object.assign(new Error("private"), { code: "postgresql://private" }), run.client);
    expect(vi.mocked(process.emitWarning).mock.calls[0]?.[0]).toBe(JSON.stringify({ code: "POSTGRES_IDLE_CONNECTION_FAILED", sqlState: null }));
  });
  it("leaves idle failure handling active after a successful transaction handoff", async () => {
    const run = fixture(); await run.database.run(async () => 1);
    expect(() => run.client.emit("error", new Error("later idle disconnection"))).not.toThrow();
    expect(vi.mocked(process.emitWarning).mock.calls[0]?.[1]).toMatchObject({ code: "POSTGRES_IDLE_CONNECTION_FAILED" });
  });
  it("reports release failure but never masks the original transaction error", async () => {
    const run = fixture(), original = new Error("operation rejected"); run.client.releaseError = new Error("release failed");
    await expect(run.database.run(async () => { throw original; })).rejects.toBe(original);
    expect(run.client.listenerCount("error")).toBe(1);
    expect(() => run.client.emit("error", new Error("follow-up error"))).not.toThrow();
  });
  it("rejects release failure following an acknowledged commit, leaving callers to re-read authority", async () => {
    const run = fixture(); run.client.releaseError = new Error("release failure");
    await expect(run.database.run(async () => 1)).rejects.toBe(run.client.releaseError);
  });
  it("can use a new client on a subsequent explicit transaction after disposing of a failed one", async () => {
    const first = clientFixture(), second = clientFixture(), run = fixture([first, second]), failure = new Error("lost connection");
    await expect(run.database.run(async () => { first.emit("error", failure); return "not success"; })).rejects.toBe(failure);
    await expect(run.database.run(async () => "new explicit transaction")).resolves.toBe("new explicit transaction");
    expect(first.release).toHaveBeenCalledWith(failure); expect(second.release).toHaveBeenCalledWith(undefined);
    expect(run.pool.connect).toHaveBeenCalledTimes(2);
  });
  it("still exposes database unavailability in health and propagates close errors", async () => {
    const run = fixture(); run.pool.query.mockRejectedValue(new Error("private offline detail"));
    await expect(run.database.health()).resolves.toMatchObject({ reachable: false, database: null });
    const failure = new Error("close failed"); run.pool.end.mockRejectedValue(failure);
    await expect(run.database.close()).rejects.toBe(failure);
  });
});
