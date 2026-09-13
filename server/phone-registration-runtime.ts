import type { IncomingMessage, ServerResponse } from "node:http";
import type { Database } from "./core/database.ts";
import { createPhoneRegistrationService, type RegistrationPolicy } from "./auth/phone-registration.ts";
import { createPostgresPhoneRegistrationStore } from "./storage/postgres/phone-registration-store.ts";
import { createAliyunRegistrationSms } from "./integrations/aliyun-registration-sms.ts";
import { createKeycloakPhoneRegistrar, type RegistrationRealm } from "./integrations/keycloak-phone-registration.ts";
import { createPhoneRegistrationRoutes } from "./api/routes/phone-registration-routes.ts";

/** Explicit composition for the reviewed deployment. Not enabled by env flags in bootstrap.
 * Call only after the SMS template, Keycloak profile/roles and schema acceptance in the runbook.
 * Credentials are server-only injected values, not public config or a frontend feature flag.
 */
export async function createPreparedPhoneRegistrationRoutes(options: {
  database: Database; pepper: Uint8Array; policy: RegistrationPolicy;
  identity: { baseUrl: string; realms: { consumer: RegistrationRealm; store: RegistrationRealm } };
  sms: { keyId: string; secret: string; securityToken?: string; signName: string; templateCode: string };
  origins: readonly string[];
  /** Must derive from socket or an explicitly authenticated reverse proxy; never arbitrary X-Forwarded-For. */
  networkIdentity: (request: IncomingMessage) => string;
  send: (response: ServerResponse, status: number, payload: unknown) => void;
}) {
  if (!options.origins.length || options.origins.some(origin => { const url = new URL(origin); return url.protocol !== "https:" || url.origin !== origin; })) throw Error("REGISTRATION_ORIGINS_INVALID");
  // Fail closed if deployment forgot the reviewed migration. Never auto-migrate from a request.
  await options.database.query("SELECT id,domain,phone,digest,fingerprint,policy_version,consent_at,lease,lease_until,subject FROM phone_registration.requests LIMIT 0");
  await options.database.query("SELECT domain,phone,request_id,subject FROM phone_registration.bindings LIMIT 0");
  await options.database.query("SELECT key,sent_at FROM phone_registration.quotas LIMIT 0");
  const service = createPhoneRegistrationService({ store: createPostgresPhoneRegistrationStore(options.database), pepper: options.pepper, policy: options.policy,
    delivery: createAliyunRegistrationSms(options.sms), registrar: createKeycloakPhoneRegistrar(options.identity) });
  return createPhoneRegistrationRoutes({service,origins:options.origins,networkIdentity:options.networkIdentity,send:options.send});
}
