import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "../core/database.ts";
import type { AccountDeletionRecovery, DeletionIntent } from "../context/account-deletion-recovery.ts";
import { createAccountDeletionJournal } from "../storage/account-deletion-journal.ts";
import { inspectAccountDeletionCompletion } from "../storage/postgres/account-deletion-recovery.ts";

const root = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));
const inside = (base: string, file: string) => { const path = relative(base, file); return path === "" || (path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path)); };
/** Host assembly mounts a persistent 0700 journal directory and a separate 0400 base64 key credential.
 * No key in env/JSON, no creation/fallback, and partial configuration refuses startup.
 */
export function loadAccountDeletionRecovery(environment: Readonly<Record<string, string | undefined>>, database: Database | AccountDeletionRecovery["inspectCompletion"]): AccountDeletionRecovery | undefined {
  const directory = environment.ACCOUNT_DELETION_JOURNAL_DIRECTORY, keyPath = environment.ACCOUNT_DELETION_JOURNAL_KEY_PATH,
    scope = environment.ACCOUNT_DELETION_JOURNAL_SCOPE, required = environment.ACCOUNT_DELETION_RECOVERY_REQUIRED;
  if (required !== undefined && required !== "true" && required !== "false") throw Error("DELETION_RECOVERY_CONFIGURATION_INVALID");
  if (directory === undefined && keyPath === undefined && scope === undefined && required !== "true") return undefined;
  if (!directory || !keyPath || !scope || !isAbsolute(directory) || !isAbsolute(keyPath)
    || realpathSync(directory) !== directory || realpathSync(keyPath) !== keyPath || inside(root, directory) || inside(root, keyPath)
    || inside(directory, keyPath)) throw Error("DELETION_RECOVERY_CONFIGURATION_INVALID");
  for (const path of [directory, dirname(keyPath)]) {
    let parent = path;
    for (;;) {
      const info = lstatSync(parent);
      if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o022) !== 0) throw Error("DELETION_RECOVERY_DIRECTORY_UNSAFE");
      try { realpathSync(`${parent}${sep}.git`); throw Error("DELETION_RECOVERY_REPOSITORY_FORBIDDEN"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error; }
      const next = dirname(parent); if (next === parent) break; parent = next;
    }
  }
  const fd = openSync(keyPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let key: Buffer;
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o400 || info.size !== 44)
      throw Error("DELETION_RECOVERY_KEY_INVALID");
    const text = readFileSync(fd, "ascii"); key = Buffer.from(text, "base64");
    if (key.length !== 32 || key.toString("base64") !== text) throw Error("DELETION_RECOVERY_KEY_INVALID");
  } finally { closeSync(fd); }
  try {
    const journal = createAccountDeletionJournal({ directory, key, scope });
    journal.coverage(); // Installing a key is not enough: a deliberate restore floor is mandatory.
    return Object.freeze({ journal, inspectCompletion: typeof database === "function" ? database : (intent: DeletionIntent) => inspectAccountDeletionCompletion(database, intent) });
  }
  finally { key.fill(0); }
}
