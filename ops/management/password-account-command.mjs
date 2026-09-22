/** Only the maintenance host may launch this in the private Keycloak namespace.
 * No arbitrary paths/URLs/credentials in argv; secrets arrive once through stdin.
 */
import { pathToFileURL } from 'node:url';
import { readAccountFrame, privateAccountJournal, accountTransport } from './password-account-io.mjs';
import { provisionPrivateAccounts } from './private-password-accounts.mjs';

export async function run(stream, reconcileOnly=false) {
  let frame, journal;
  try {
    frame = await readAccountFrame(stream,reconcileOnly);
    journal = await privateAccountJournal('/account-maintenance', frame.input, frame.adminName,reconcileOnly);
    const result = await provisionPrivateAccounts({...frame, request:accountTransport(), claim:journal.claim,
      reconcileOnly,readClaim:journal.readClaim});
    await journal.receipt(result);
    return {status:result.status, accountsCreated:result.accounts.length,
      adminRevoked:result.adminRevoked, handoffRequired:result.handoffRequired,
      reconciliationOnly:reconcileOnly,reconciliationComplete:result.reconciliationComplete,
      hostAuditRequired:true,businessRolesGranted:false, authenticatedAcceptance:false};
  } finally {
    if (frame) { frame.secret = undefined; for (const key of Object.keys(frame.passwords??{})) frame.passwords[key] = undefined; }
    await journal?.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3 || !['--private-account-provision','--private-account-reconcile'].includes(process.argv[2])) throw Error('ACCOUNT_COMMAND_REFUSED');
    const result = await run(process.stdin,process.argv[2]==='--private-account-reconcile');
    process.stdout.write(JSON.stringify(result)+'\n');
    process.exitCode = result.handoffRequired ? 1 : 0;
  } catch {
    process.stdout.write('{"status":"private-account-command-stopped","handoffRequired":true}\n');
    process.exitCode = 1;
  }
}
