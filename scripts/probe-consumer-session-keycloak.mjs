// Runs only in the disposable local rehearsal's shared Keycloak namespace.
import { createConsumerSessionTransport } from "../ops/mobile-candidate/consumer-session-transport.mjs";
import { createConsumerSessionAdmin } from "../ops/mobile-candidate/consumer-session-admin.mjs";
import { createConsumerSessionPolicyClient } from "../ops/mobile-candidate/consumer-session-policy-client.mjs";
import { prepareConsumerSessionPolicy, verifyConsumerSessionPolicyChange } from "../ops/mobile-candidate/consumer-session-policy-guard.mjs";

const target = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
let admin;
try {
  if (process.env.IDO_LOCAL_SYNTHETIC !== "yes") throw Error("LOCAL_ONLY");
  const mode = process.env.IDO_FIXTURE_POLICY_MODE ?? 'apply';
  if (!['apply', 'baseline-only', 'fail-after-apply'].includes(mode)) throw Error('MODE_INVALID');
  const secret = Buffer.from(process.env.IDO_FIXTURE_SECRET ?? "", "hex");
  const transport = createConsumerSessionTransport();
  admin = createConsumerSessionAdmin({ runId: process.env.IDO_FIXTURE_RUN, secret, transport,
    assertMaintenance: async () => true, assertOwnedAdministrator: async () => true,
    // The outer runner separately checks actual DB absence after this process.
    // Do not claim this fixture callback is the production database adapter.
    verifyAdministratorAbsent: async () => true });
  secret.fill(0); delete process.env.IDO_FIXTURE_SECRET;
  await admin.authenticate();
  const client = createConsumerSessionPolicyClient({ request: admin.request, assertMaintenance: async () => true });
  const before = await client.readPolicySnapshot();
  let plan;
  try { plan = prepareConsumerSessionPolicy(before); }
  catch {
    const consumer = before.find(v => v.realm.realm === target);
    const fields = ["clientSessionIdleTimeout", "clientSessionMaxLifespan"];
    const summarize = value => Object.fromEntries(fields.filter(k => Object.hasOwn(value, k)).map(k => [k, typeof value[k] === "number" ? value[k] : "non-numeric"]));
    console.log(JSON.stringify({ status: "real-keycloak-policy-incompatible", realmOverrides: summarize(consumer.realm),
      attributeOverrides: summarize(consumer.realm.attributes ?? {}), writes: 0 }));
    process.exitCode = 2;
  }
  if (plan && mode === 'baseline-only') {
    console.log(JSON.stringify({ status: 'real-keycloak-original-policy-verified', writes: 0 }));
  } else if (plan) {
    await client.applyPolicy(plan.request);
    const result = verifyConsumerSessionPolicyChange(before, await client.readPolicySnapshot());
    console.log(JSON.stringify({ status: "real-keycloak-policy-readback-matched", verified: result.status === "supplied_readback_matches", writes: 1 }));
    if (mode === 'fail-after-apply') {
      console.log(JSON.stringify({ status: 'real-keycloak-injected-post-apply-failure' }));
      process.exitCode = 3;
    }
  }
} catch {
  console.log(JSON.stringify({ status: "real-keycloak-probe-refused" })); process.exitCode = 1;
} finally {
  if (admin) {
    const report = await admin.revoke();
    console.log(JSON.stringify({ status: "real-keycloak-admin-revocation", ...report, databaseAbsenceCheckedHere: false }));
    if (!report.adminRevoked) process.exitCode = 1;
  }
}
