import { createConsumerSessionAdmin } from './consumer-session-admin.mjs';
import { createConsumerSessionPolicyClient } from './consumer-session-policy-client.mjs';
import { createConsumerSessionTransport } from './consumer-session-transport.mjs';
import { sealAndVerifySessionBaseline } from './consumer-session-baseline.mjs';
import { executeConsumerSessionMaintenance } from './consumer-session-maintenance-flow.mjs';

const hostMethods = ['assertMaintenanceAuthorization', 'assertLeaseAndBinding', 'inspectEntry', 'verifyReady',
  'verifyIdle', 'verifyRestartPrerequisites', 'journalIntent', 'closeAdmission', 'openAdmission',
  'stopCurrentRuntime', 'verifyAllStopped', 'startIdentityDatabase', 'backupAndVerifyRestore',
  'startTemporaryAdmin', 'assertOwnedAdministrator', 'verifyAdministratorAbsent', 'verifyOriginalIdentityPreserved',
  'stopOfflineResources', 'verifyNoOfflineWriters', 'restoreCurrentRuntimeClosed', 'closeOwnedAdmissionOnFailure'];
const ensure = value => { if (value !== true) throw Error('SESSION_CONTROLLER_REFUSED'); };

/** Composition only, not an authorized deployment entrypoint.
 * Host owns locks, durable journal/key custody, database backup, private process
 * binding and runtime recovery. startTemporaryAdmin(name, secret) must persist
 * ownership before creating the account. It must not retain the supplied Buffer.
 * store must provide exclusive durable writeNew and independent read.
 */
export async function runConsumerSessionMaintenance({ host, binding, runId, secret, key, store,
  transport = createConsumerSessionTransport() }) {
  ensure(hostMethods.every(name => typeof host?.[name] === 'function'));
  ensure(typeof store?.writeNew === 'function' && typeof store?.read === 'function');
  ensure(typeof runId === 'string' && /^[a-f0-9]{24}$/u.test(runId));
  ensure(Buffer.isBuffer(secret) && secret.length === 32 && Buffer.isBuffer(key) && key.length === 32);
  const bound = Object.freeze(structuredClone(binding));
  const ownedSecret = Buffer.from(secret), ownedKey = Buffer.from(key);
  let admin, client, receipt, started = false;
  const guard = async () => {
    ensure(await host.assertMaintenanceAuthorization(bound));
    ensure(await host.assertLeaseAndBinding(bound));
    return true;
  };
  const ops = Object.fromEntries(hostMethods.map(name => [name, host[name].bind(host)]));
  Object.assign(ops, {
    async startTemporaryAdmin() {
      ensure(!started); started = true;
      await guard();
      admin = createConsumerSessionAdmin({ runId, secret: ownedSecret, transport, assertMaintenance: guard,
        assertOwnedAdministrator: name => host.assertOwnedAdministrator(name),
        verifyAdministratorAbsent: (name, id) => host.verifyAdministratorAbsent(name, id) });
      try { await host.startTemporaryAdmin(`session-maintenance-${runId}`, ownedSecret); }
      finally { ownedSecret.fill(0); }
      await guard();
      ensure(await admin.authenticate());
      client = createConsumerSessionPolicyClient({ request: admin.request, assertMaintenance: guard });
    },
    async readPolicySnapshot() { ensure(Boolean(client)); return client.readPolicySnapshot(); },
    async sealBaseline(snapshot, expectedSha256) {
      return sealAndVerifySessionBaseline({ snapshot, expectedSha256, key: ownedKey,
        context: { ...bound, runId }, store: { assertLease: guard,
          writeNew: bytes => store.writeNew(bytes), read: () => store.read() } });
    },
    async applyPolicy(request) { ensure(Boolean(client)); return client.applyPolicy(request); },
    async revokeTemporaryAdmin() {
      ensure(Boolean(admin)); receipt = await admin.revoke(); ensure(receipt.adminRevoked);
    },
    async verifyTemporaryAdminRevoked() { return receipt?.adminRevoked === true && receipt?.handoffRequired === false; },
  });
  try { return await executeConsumerSessionMaintenance(ops, bound); }
  finally { ownedSecret.fill(0); ownedKey.fill(0); }
}
