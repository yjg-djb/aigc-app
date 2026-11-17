/** Explicit installation/check entry. Never invoked by normal API startup.
 * Run using the verified API image, --network=none, --read-only, --user=1000:1000,
 * the exact runtime journal/key binds, and only after the host controller proves
 * admission closed, tasks idle and all original API/Agent writers stopped.
 * This helper cannot attest host quiescence or a post-coverage double backup.
 */
import { createHash } from 'node:crypto';
import { constants, closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadAccountDeletionRecovery } from '/app/server/candidates/account-deletion-recovery-runtime.ts';
import { createAccountDeletionJournal } from '/app/server/storage/account-deletion-journal.ts';

const deploymentId = '34bcd68236c945dcaa6c181b1d505867';
const expected = Object.freeze({
  ACCOUNT_DELETION_RECOVERY_REQUIRED: 'true',
  ACCOUNT_DELETION_JOURNAL_DIRECTORY: '/var/lib/ido-account-deletion/journal',
  ACCOUNT_DELETION_JOURNAL_KEY_PATH: '/run/ido-account-deletion/key',
  ACCOUNT_DELETION_JOURNAL_SCOPE: createHash('sha256').update('ido-account-deletion-recovery-v1:' + deploymentId).digest('hex'),
});
const noDatabase = new Proxy({}, { get() { throw Error('JOURNAL_CONTROL_DATABASE_ACCESS_FORBIDDEN'); } });

export async function controlJournal(mode, environment = process.env) {
  if (mode !== '--check' && mode !== '--initialize-baseline') throw Error('JOURNAL_CONTROL_EXPLICIT_MODE_REQUIRED');
  if (Object.entries(expected).some(([key, value]) => environment[key] !== value)
    || Object.keys(environment).some(key => key.startsWith('ACCOUNT_DELETION_JOURNAL_') && !(key in expected)))
    throw Error('JOURNAL_CONTROL_BINDING_MISMATCH');
  let recovery, initialized = false;
  try { recovery = loadAccountDeletionRecovery(environment, noDatabase); }
  catch (error) {
    // The real loader must have validated key, paths, uid/mode and scope first.
    if (mode !== '--initialize-baseline' || error.message !== 'DELETION_RECOVERY_BASELINE_REQUIRED') throw error;
    const fd = openSync(expected.ACCOUNT_DELETION_JOURNAL_KEY_PATH, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let key;
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o400 || info.size !== 44)
        throw Error('DELETION_RECOVERY_KEY_INVALID', { cause: error });
      const encoded = readFileSync(fd, 'ascii'); key = Buffer.from(encoded, 'base64');
      if (key.length !== 32 || key.toString('base64') !== encoded) throw Error('DELETION_RECOVERY_KEY_INVALID', { cause: error });
    } finally { closeSync(fd); }
    try {
      createAccountDeletionJournal({ directory: expected.ACCOUNT_DELETION_JOURNAL_DIRECTORY,
        key, scope: expected.ACCOUNT_DELETION_JOURNAL_SCOPE }).initializeCoverage();
      initialized = true;
    } finally { key.fill(0); }
    recovery = loadAccountDeletionRecovery(environment, noDatabase);
  }
  if (!recovery) throw Error('JOURNAL_CONTROL_RECOVERY_REQUIRED');
  const coverage = recovery.journal.coverage(), checkpoint = await recovery.journal.checkpoint();
  return Object.freeze({ status: initialized ? 'deletion-journal-coverage-initialized' : 'deletion-journal-verified',
    deploymentId, coverage, checkpoint, initialized, keyIncluded: false,
    writerQuiescenceVerified: false, baselineBackupVerified: false, deploymentReady: false });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error('JOURNAL_CONTROL_EXPLICIT_MODE_REQUIRED');
    console.log(JSON.stringify(await controlJournal(process.argv[2])));
  } catch (error) {
    // Do not echo keys, environment, paths, node stack, customer identities or underlying error payloads.
    const code = /^(?:DELETION_|JOURNAL_CONTROL_)[A-Z0-9_]+$/.test(error.message) ? error.message : 'JOURNAL_CONTROL_FAILED';
    console.error(JSON.stringify({ status: 'deletion-journal-refused', code, deploymentReady: false }));
    process.exitCode = 1;
  }
}
