import { describe, expect, it } from "vitest";
import { createRehearsalAccess, REHEARSAL_DATABASES } from "../../scripts/postgres-rehearsal-access.ts";
import type { RehearsalBackup, RehearsalDatabase } from "../../scripts/postgres-rehearsal-access.ts";

// Injected command/ownership fixtures only: no Docker, database, process, or filesystem writes.
const source = "ido_rehearsal_positive", target = "ido_rehearsal_restore";
const checksum = "a".repeat(64), password = "b".repeat(64);
type Invocation = { args: readonly string[]; code: string };
type Options = {
  verify?: (number: number) => Promise<void>;
  command?: (invocation: Invocation) => Promise<string | undefined>;
};
function fixture(options: Options = {}) {
  const invocations: Invocation[] = [], events: string[] = [];
  let verificationCount = 0;
  const capability = createRehearsalAccess({
    async verify() {
      verificationCount += 1;
      events.push("verify");
      await options.verify?.(verificationCount);
    },
    async exec(args, code) {
      invocations.push({ args: [...args], code });
      events.push(`exec:${args[0]}`);
      const override = await options.command?.({ args, code });
      if (override !== undefined) return override;
      switch (args[0]) {
        case "createdb": case "pg_dump": case "pg_restore": return "";
        case "sha256sum": return `${checksum}  ${args[1]}`;
        case "stat": return "2048";
        case "psql": return "0";
        default: throw new Error("UNEXPECTED_FIXTURE_COMMAND");
      }
    },
  }, { password, port: 55499 });
  return { ...capability, invocations, events, verifications: () => verificationCount };
}
function deferred() {
  let release: () => void = () => { throw new Error("DEFERRED_NOT_INITIALIZED"); };
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
async function createdPair(options: Options = {}) {
  const result = fixture(options);
  await result.access.createDatabase(source);
  await result.access.createDatabase(target);
  return result;
}
const commandsNamed = (invocations: readonly Invocation[], name: string) => invocations.filter(item => item.args[0] === name);

describe("owned PostgreSQL rehearsal access", () => {
  it("offers only the six reviewed local synthetic targets and creates each from template0", async () => {
    expect(REHEARSAL_DATABASES).toEqual([source, "ido_rehearsal_side", "ido_rehearsal_back",
      "ido_rehearsal_concurrent", "ido_rehearsal_fresh", target]);
    const run = fixture();
    for (const name of REHEARSAL_DATABASES) {
      expect(await run.access.createDatabase(name)).toBe(`postgresql://postgres:${password}@127.0.0.1:55499/${name}`);
    }
    expect(run.invocations).toHaveLength(6);
    expect(run.invocations.map(item => item.args)).toEqual(REHEARSAL_DATABASES.map(name =>
      ["createdb", "-U", "postgres", "--template", "template0", name]));
    expect(JSON.stringify(run.invocations)).not.toContain(password);
  });

  it.each(["postgres", "aigc_app_test", "production", "ido_rehearsal_other", "../database", "--maintenance-db=production", ""])(
    "rejects a non-allowlisted database name %j before command execution", async name => {
      const run = fixture();
      await expect(run.access.createDatabase(name as RehearsalDatabase)).rejects.toThrow("REHEARSAL_DATABASE_INVALID");
      expect(run.invocations).toEqual([]);
    });

  it("rejects duplicate create without reusing an existing database", async () => {
    const run = fixture();
    await run.access.createDatabase(source);
    await expect(run.access.createDatabase(source)).rejects.toThrow("REHEARSAL_DATABASE_INVALID");
    expect(commandsNamed(run.invocations, "createdb")).toHaveLength(1);
  });

  it("reserves a concurrent create before the first command can complete", async () => {
    const started = deferred(), complete = deferred();
    const run = fixture({ command: async ({ args }) => {
      if (args[0] === "createdb") { started.release(); await complete.promise; }
      return undefined;
    } });
    const first = run.access.createDatabase(source);
    await started.promise;
    await expect(run.access.createDatabase(source)).rejects.toThrow("REHEARSAL_DATABASE_INVALID");
    complete.release();
    await first;
    expect(commandsNamed(run.invocations, "createdb")).toHaveLength(1);
  });

  it("never retries an uncertain failed create and does not grant backup ownership", async () => {
    const run = fixture({ command: async ({ args, code }) => {
      if (args[0] === "createdb") throw new Error(code);
      return undefined;
    } });
    await expect(run.access.createDatabase(source)).rejects.toThrow("REHEARSAL_DATABASE_CREATE_FAILED");
    await expect(run.access.createDatabase(source)).rejects.toThrow("REHEARSAL_DATABASE_INVALID");
    await expect(run.access.backupDatabase(source)).rejects.toThrow("REHEARSAL_DATABASE_NOT_OWNED");
    expect(commandsNamed(run.invocations, "createdb")).toHaveLength(1);
  });

  it("checks ownership immediately before every command including dump, hash, size, empty check and restore", async () => {
    const run = await createdPair();
    const backup = await run.access.backupDatabase(source);
    await run.access.restoreBackup(backup, target);
    for (const [index, event] of run.events.entries()) {
      if (event.startsWith("exec:")) expect(run.events[index - 1]).toBe("verify");
    }
    expect(run.invocations.map(item => item.args[0])).toEqual([
      "createdb", "createdb", "pg_dump", "sha256sum", "stat", "sha256sum", "stat", "psql", "pg_restore",
    ]);
  });

  it.each([1, 2])("does not create when ownership verification %i rejects", async failureAt => {
    const run = fixture({ verify: async number => {
      if (number === failureAt) throw new Error("CONTAINER_OWNERSHIP_UNVERIFIED");
    } });
    await expect(run.access.createDatabase(source)).rejects.toThrow("CONTAINER_OWNERSHIP_UNVERIFIED");
    expect(run.invocations).toEqual([]);
  });

  it.each(["pg_dump", "sha256sum", "stat", "psql", "pg_restore"])(
    "rejects lost ownership before %s rather than invoking that command", async command => {
      let ownershipLost = false;
      const run = await createdPair({ verify: async () => {
        if (ownershipLost) throw new Error("CONTAINER_OWNERSHIP_UNVERIFIED");
      }, command: async ({ args }) => {
        if ((command === "sha256sum" && args[0] === "pg_dump") || (command === "stat" && args[0] === "sha256sum")
          || (command === "pg_restore" && args[0] === "psql")) ownershipLost = true;
        return undefined;
      } });
      if (command === "pg_dump") ownershipLost = true;
      if (["pg_dump", "sha256sum", "stat"].includes(command)) {
        await expect(run.access.backupDatabase(source)).rejects.toThrow("CONTAINER_OWNERSHIP_UNVERIFIED");
      } else {
        const backup = await run.access.backupDatabase(source);
        if (command === "psql") ownershipLost = true;
        await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("CONTAINER_OWNERSHIP_UNVERIFIED");
      }
      expect(commandsNamed(run.invocations, command)).toHaveLength(0);
    });

  it("returns a frozen opaque backup receipt with no path, password or connection URL", async () => {
    const run = fixture();
    await run.access.createDatabase(source);
    const backup = await run.access.backupDatabase(source);
    expect(backup).toEqual({ sourceDatabase: source, sha256: checksum, sizeBytes: 2048 });
    expect(Object.isFrozen(backup)).toBe(true);
    expect(JSON.stringify(backup)).not.toMatch(/postgresql|password|\.dump|\/var\/lib/u);
    expect(commandsNamed(run.invocations, "pg_dump")[0]?.args).toEqual([
      "pg_dump", "-U", "postgres", "-d", source, "--format=custom", "--no-owner", "--no-acl", "--file",
      "/var/lib/postgresql/data/ido-rehearsal-1.dump",
    ]);
  });

  it.each(["", "A".repeat(64), "a".repeat(63), "a".repeat(65), "g".repeat(64)])(
    "rejects invalid backup SHA-256 %j", async invalid => {
      const run = fixture({ command: async ({ args }) => args[0] === "sha256sum" ? invalid : undefined });
      await run.access.createDatabase(source);
      await expect(run.access.backupDatabase(source)).rejects.toThrow("REHEARSAL_BACKUP_INVALID");
    });

  it.each(["0", "-1", "1.5", "NaN", "Infinity", "", " 1", "1\n", "9007199254740992", "67108865"])(
    "rejects invalid or unbounded backup size %j", async invalid => {
      const run = fixture({ command: async ({ args }) => args[0] === "stat" ? invalid : undefined });
      await run.access.createDatabase(source);
      await expect(run.access.backupDatabase(source)).rejects.toThrow("REHEARSAL_BACKUP_INVALID");
    });

  it.each(["1", "67108864"])("accepts backup size boundary %s bytes", async size => {
    const run = fixture({ command: async ({ args }) => args[0] === "stat" ? size : undefined });
    await run.access.createDatabase(source);
    expect((await run.access.backupDatabase(source)).sizeBytes).toBe(Number(size));
  });

  it("limits dump attempts to two distinct internal tmpfs paths", async () => {
    const run = fixture();
    await run.access.createDatabase(source);
    await run.access.backupDatabase(source);
    await run.access.backupDatabase(source);
    await expect(run.access.backupDatabase(source)).rejects.toThrow("REHEARSAL_BACKUP_LIMIT");
    expect(commandsNamed(run.invocations, "pg_dump").map(item => item.args.at(-1))).toEqual([
      "/var/lib/postgresql/data/ido-rehearsal-1.dump", "/var/lib/postgresql/data/ido-rehearsal-2.dump",
    ]);
  });

  it.each(["pg_dump", "sha256sum", "stat"])("propagates %s failures without granting a backup token", async failing => {
    const run = fixture({ command: async ({ args, code }) => {
      if (args[0] === failing) throw new Error(code);
      return undefined;
    } });
    await run.access.createDatabase(source);
    await expect(run.access.backupDatabase(source)).rejects.toThrow(/REHEARSAL_BACKUP/u);
    await expect(run.access.backupDatabase(source)).rejects.toThrow(/REHEARSAL_BACKUP/u);
    await expect(run.access.backupDatabase(source)).rejects.toThrow("REHEARSAL_BACKUP_LIMIT");
    expect(commandsNamed(run.invocations, "pg_restore")).toHaveLength(0);
  });

  it("rejects an unknown source before running dump commands", async () => {
    const run = fixture();
    await expect(run.access.backupDatabase(source)).rejects.toThrow("REHEARSAL_DATABASE_NOT_OWNED");
    expect(run.invocations).toEqual([]);
  });

  it("rejects same-source restore and unknown targets before any restore or emptiness query", async () => {
    const run = fixture();
    await run.access.createDatabase(source);
    const backup = await run.access.backupDatabase(source);
    await expect(run.access.restoreBackup(backup, source)).rejects.toThrow("REHEARSAL_RESTORE_TARGET_INVALID");
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("REHEARSAL_DATABASE_NOT_OWNED");
    await expect(run.access.restoreBackup(backup, "postgres" as RehearsalDatabase)).rejects.toThrow("REHEARSAL_DATABASE_NOT_OWNED");
    expect(commandsNamed(run.invocations, "psql")).toHaveLength(0);
    expect(commandsNamed(run.invocations, "pg_restore")).toHaveLength(0);
  });

  it("rejects a cloned, forged or another capability's backup token even when metadata matches", async () => {
    const run = await createdPair(), other = fixture();
    await other.access.createDatabase(source);
    const backup = await run.access.backupDatabase(source);
    const otherBackup = await other.access.backupDatabase(source);
    const tokens: RehearsalBackup[] = [{ ...backup }, Object.freeze({ sourceDatabase: source, sha256: checksum, sizeBytes: 2048 }), otherBackup];
    for (const token of tokens) {
      await expect(run.access.restoreBackup(token, target)).rejects.toThrow("REHEARSAL_RESTORE_TARGET_INVALID");
    }
    expect(commandsNamed(run.invocations, "psql")).toHaveLength(0);
  });

  it.each(["sha256sum", "stat"])("rechecks %s before restore and refuses changed archive metadata", async changed => {
    let checkingRestore = false;
    const run = await createdPair({ command: async ({ args }) => {
      if (!checkingRestore || args[0] !== changed) return undefined;
      return changed === "sha256sum" ? `${"f".repeat(64)}  ${args[1]}` : "2049";
    } });
    const backup = await run.access.backupDatabase(source);
    checkingRestore = true;
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("REHEARSAL_BACKUP_CHANGED");
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("REHEARSAL_RESTORE_TARGET_INVALID");
    expect(commandsNamed(run.invocations, "psql")).toHaveLength(0);
    expect(commandsNamed(run.invocations, "pg_restore")).toHaveLength(0);
  });

  it("reserves concurrent restore targets before any ownership check or archive command completes", async () => {
    const started = deferred(), proceed = deferred();
    let checkingRestore = false;
    const run = await createdPair({ command: async ({ args }) => {
      if (checkingRestore && args[0] === "sha256sum") { started.release(); await proceed.promise; }
      return undefined;
    } });
    const backup = await run.access.backupDatabase(source);
    checkingRestore = true;
    const first = run.access.restoreBackup(backup, target);
    await started.promise;
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("REHEARSAL_RESTORE_TARGET_INVALID");
    proceed.release(); await first;
    expect(commandsNamed(run.invocations, "pg_restore")).toHaveLength(1);
  });

  it.each(["1", "10", "", "00", "0\n", "unexpected"])("refuses nonempty or ambiguous empty-target result %j", async result => {
    const run = await createdPair({ command: async ({ args }) => args[0] === "psql" ? result : undefined });
    const backup = await run.access.backupDatabase(source);
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("REHEARSAL_RESTORE_TARGET_NOT_EMPTY");
    expect(commandsNamed(run.invocations, "pg_restore")).toHaveLength(0);
  });

  it("restores only into the owned empty target using fail-fast single-transaction commands without destructive flags", async () => {
    const run = await createdPair();
    const backup = await run.access.backupDatabase(source);
    await run.access.restoreBackup(backup, target);
    expect(commandsNamed(run.invocations, "psql")[0]?.args).toEqual(expect.arrayContaining(["-X", "-v", "ON_ERROR_STOP=1", "-d", target]));
    const emptyQuery = commandsNamed(run.invocations, "psql")[0]?.args.at(-1);
    for (const catalog of ["pg_namespace", "pg_class", "pg_proc", "pg_type"]) expect(emptyQuery).toContain(catalog);
    expect(commandsNamed(run.invocations, "pg_restore")[0]?.args).toEqual([
      "pg_restore", "-U", "postgres", "-d", target, "--exit-on-error", "--single-transaction", "--no-owner", "--no-acl",
      "/var/lib/postgresql/data/ido-rehearsal-1.dump",
    ]);
    expect(run.invocations.flatMap(item => item.args)).not.toEqual(expect.arrayContaining(["--clean"]));
    expect(run.invocations.flatMap(item => item.args)).not.toEqual(expect.arrayContaining(["--create"]));
    expect(run.invocations.some(item => ["dropdb", "rm", "prune"].includes(item.args[0] ?? ""))).toBe(false);
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("REHEARSAL_RESTORE_TARGET_INVALID");
  });

  it.each(["psql", "pg_restore"])("propagates %s failure without fallback or an overwrite retry", async failing => {
    const run = await createdPair({ command: async ({ args, code }) => {
      if (args[0] === failing) throw new Error(code);
      return undefined;
    } });
    const backup = await run.access.backupDatabase(source);
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow(
      failing === "psql" ? "REHEARSAL_RESTORE_EMPTY_CHECK_FAILED" : "REHEARSAL_RESTORE_FAILED");
    expect(commandsNamed(run.invocations, "pg_restore")).toHaveLength(failing === "psql" ? 0 : 1);
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("REHEARSAL_RESTORE_TARGET_INVALID");
  });

  it.each(["sha256sum", "stat"])("propagates restore-time %s errors without running a target query", async failing => {
    let checkingRestore = false;
    const run = await createdPair({ command: async ({ args, code }) => {
      if (checkingRestore && args[0] === failing) throw new Error(code);
      return undefined;
    } });
    const backup = await run.access.backupDatabase(source);
    checkingRestore = true;
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow(
      failing === "sha256sum" ? "REHEARSAL_BACKUP_HASH_FAILED" : "REHEARSAL_BACKUP_SIZE_FAILED");
    expect(commandsNamed(run.invocations, "psql")).toHaveLength(0);
    expect(commandsNamed(run.invocations, "pg_restore")).toHaveLength(0);
  });

  it("closes all granted create, backup and restore methods without further IO", async () => {
    const run = await createdPair();
    const backup = await run.access.backupDatabase(source);
    const before = run.invocations.length, checksBefore = run.verifications();
    run.close(); run.close();
    await expect(run.access.createDatabase("ido_rehearsal_fresh")).rejects.toThrow("REHEARSAL_ACCESS_CLOSED");
    await expect(run.access.backupDatabase(source)).rejects.toThrow("REHEARSAL_ACCESS_CLOSED");
    await expect(run.access.restoreBackup(backup, target)).rejects.toThrow("REHEARSAL_ACCESS_CLOSED");
    expect(run.invocations).toHaveLength(before);
    expect(run.verifications()).toBe(checksBefore);
  });

  it("rechecks active state after an in-flight ownership verification resolves", async () => {
    const checking = deferred(), proceed = deferred();
    const run = fixture({ verify: async () => { checking.release(); await proceed.promise; } });
    const pending = run.access.createDatabase(source);
    await checking.promise;
    run.close(); proceed.release();
    await expect(pending).rejects.toThrow("REHEARSAL_ACCESS_CLOSED");
    expect(run.invocations).toEqual([]);
  });
});
