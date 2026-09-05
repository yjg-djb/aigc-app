/** Internal capability: targets exist only in the runner's verified disposable container. */
export const REHEARSAL_DATABASES = ["ido_rehearsal_positive", "ido_rehearsal_side", "ido_rehearsal_back",
  "ido_rehearsal_concurrent", "ido_rehearsal_fresh", "ido_rehearsal_restore"] as const;
export type RehearsalDatabase = typeof REHEARSAL_DATABASES[number];
export type RehearsalBackup = Readonly<{ sourceDatabase: RehearsalDatabase; sha256: string; sizeBytes: number }>;
export type RehearsalAccess = {
  createDatabase(name: RehearsalDatabase): Promise<string>;
  backupDatabase(name: RehearsalDatabase): Promise<RehearsalBackup>;
  restoreBackup(backup: RehearsalBackup, target: RehearsalDatabase): Promise<void>;
};
type AccessIO = { verify(): Promise<void>; exec(args: readonly string[], code: string): Promise<string> };

export function createRehearsalAccess(io: AccessIO, connection: { password: string; port: number }) {
  const created = new Set<RehearsalDatabase>(), reserved = new Set<RehearsalDatabase>();
  const backups = new Map<RehearsalBackup, string>();
  const restoreReserved = new Set<RehearsalDatabase>();
  let active = true, backupNumber = 0;
  const verify = async () => {
    if (!active) throw new Error("REHEARSAL_ACCESS_CLOSED");
    await io.verify();
    if (!active) throw new Error("REHEARSAL_ACCESS_CLOSED");
  };
  const known = (name: RehearsalDatabase) => {
    if (!REHEARSAL_DATABASES.includes(name) || !created.has(name)) throw new Error("REHEARSAL_DATABASE_NOT_OWNED");
  };
  const exec = async (args: readonly string[], code: string) => { await verify(); return io.exec(args, code); };
  const access: RehearsalAccess = {
    async createDatabase(name) {
      await verify();
      if (!REHEARSAL_DATABASES.includes(name) || reserved.has(name)) throw new Error("REHEARSAL_DATABASE_INVALID");
      reserved.add(name); // Failed or concurrent create cannot be retried against an uncertain existing DB.
      await exec(["createdb", "-U", "postgres", "--template", "template0", name], "REHEARSAL_DATABASE_CREATE_FAILED");
      created.add(name);
      return `postgresql://postgres:${connection.password}@127.0.0.1:${connection.port}/${name}`;
    },
    async backupDatabase(name) {
      known(name);
      if (++backupNumber > 2) throw new Error("REHEARSAL_BACKUP_LIMIT");
      const path = `/var/lib/postgresql/data/ido-rehearsal-${backupNumber}.dump`;
      await exec(["pg_dump", "-U", "postgres", "-d", name, "--format=custom", "--no-owner", "--no-acl", "--file", path], "REHEARSAL_BACKUP_FAILED");
      const checksum = await exec(["sha256sum", path], "REHEARSAL_BACKUP_HASH_FAILED");
      const bytes = await exec(["stat", "--format=%s", path], "REHEARSAL_BACKUP_SIZE_FAILED");
      const sha256 = checksum.split(/\s+/u)[0] ?? "", sizeBytes = Number(bytes);
      if (!/^[a-f0-9]{64}$/u.test(sha256) || !/^\d+$/u.test(bytes) || !Number.isSafeInteger(sizeBytes)
        || sizeBytes < 1 || sizeBytes > 64 * 1024 * 1024) throw new Error("REHEARSAL_BACKUP_INVALID");
      const backup = Object.freeze({ sourceDatabase: name, sha256, sizeBytes });
      backups.set(backup, path);
      return backup;
    },
    async restoreBackup(backup, target) {
      known(target);
      const path = backups.get(backup);
      if (!path || target === backup.sourceDatabase || restoreReserved.has(target)) throw new Error("REHEARSAL_RESTORE_TARGET_INVALID");
      restoreReserved.add(target);
      const checksum = await exec(["sha256sum", path], "REHEARSAL_BACKUP_HASH_FAILED");
      const bytes = await exec(["stat", "--format=%s", path], "REHEARSAL_BACKUP_SIZE_FAILED");
      if (checksum.split(/\s+/u)[0] !== backup.sha256 || bytes !== String(backup.sizeBytes)) throw new Error("REHEARSAL_BACKUP_CHANGED");
      // Never --clean: refuse any application schema, relation or routine in the fresh target.
      const empty = await exec(["psql", "-X", "-U", "postgres", "-d", target, "-At", "-v", "ON_ERROR_STOP=1", "-c",
        `select (select count(*) from pg_namespace where nspname !~ '^pg_' and nspname not in ('public','information_schema'))
          + (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public')
          + (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public')
          + (select count(*) from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public')`], "REHEARSAL_RESTORE_EMPTY_CHECK_FAILED");
      if (empty !== "0") throw new Error("REHEARSAL_RESTORE_TARGET_NOT_EMPTY");
      await exec(["pg_restore", "-U", "postgres", "-d", target, "--exit-on-error", "--single-transaction", "--no-owner", "--no-acl", path], "REHEARSAL_RESTORE_FAILED");
    },
  };
  return { access, close: () => { active = false; } };
}
