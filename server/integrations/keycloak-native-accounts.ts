import { randomUUID } from "node:crypto";
import type { NativeAccountRegistrar } from "../auth/mobileNativeGateway.ts";
import { registrationJson } from "./registration-http.ts";

/** The public HTTPS identity URL, or the runtime's internal identity service (plain HTTP to a single-label container name on the
 * private backend network): the public edge only routes realm endpoints, never the admin API. */
function accountsBaseAllowed(base: URL) {
  if (base.username || base.password || base.search || base.hash) return false;
  return base.protocol === "https:" || (base.protocol === "http:" && /^[a-z][a-z0-9-]{0,62}$/u.test(base.hostname));
}

type User = { id?: string; username?: string; enabled?: boolean; attributes?: Record<string, unknown> };

/** Consumer accounts for the native SMS sign-in, through a private service client (manage-users in the consumer realm
 * only). Accounts are created with username = verified phone, exactly as the SMS registration form creates them, so a
 * phone can never gain a second account here; an existing account is never reset unless it is bound to this phone. */
export function createKeycloakNativeAccounts(options: { baseUrl: string; realm: string; clientId: string; clientSecret: string; transport?: typeof fetch }): NativeAccountRegistrar {
  const base = new URL(options.baseUrl);
  if (!accountsBaseAllowed(base)) throw Error("NATIVE_ACCOUNTS_URL_INVALID");
  if (!/^[A-Za-z0-9_-]+$/u.test(options.realm) || ["master", "ido-store", "ido-platform"].includes(options.realm)
    || !options.clientId || options.clientSecret.length < 16) throw Error("NATIVE_ACCOUNTS_CONFIGURATION_INVALID");
  const transport = options.transport ?? fetch, root = base.href.replace(/\/+$/u, "");
  const users = `${root}/admin/realms/${options.realm}/users`;

  async function session() {
    const signal = AbortSignal.timeout(20_000);
    const token = await registrationJson(await transport(`${root}/realms/${options.realm}/protocol/openid-connect/token`, { method: "POST", redirect: "error", credentials: "omit", signal,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: options.clientId, client_secret: options.clientSecret }) })) as { access_token?: unknown };
    if (typeof token.access_token !== "string" || !token.access_token || token.access_token.length > 16_384) throw Error("NATIVE_ACCOUNTS_TOKEN_INVALID");
    const headers = { authorization: `Bearer ${token.access_token}`, "content-type": "application/json" };
    const lookup = async (phone: string) => {
      const found = await registrationJson(await transport(`${users}?${new URLSearchParams({ username: phone, exact: "true", max: "2" })}`, { headers, signal, redirect: "error", credentials: "omit" }));
      if (!Array.isArray(found) || found.length > 1) throw Error("NATIVE_ACCOUNTS_AMBIGUOUS");
      return found[0] as User | undefined;
    };
    return { headers, signal, lookup };
  }
  const attribute = (user: User | undefined, name: string, value: string) => Array.isArray(user?.attributes?.[name]) && JSON.stringify(user?.attributes?.[name]) === JSON.stringify([value]);
  const bound = (user: User | undefined, phone: string) => !!user?.id && user.username === phone && user.enabled === true
    && attribute(user, "phone_number", phone) && attribute(user, "phone_number_verified", "true");
  /** Accounts from the 2026-09 phone-as-username form predate SMS and never had their phone verified. Called only after
   * the gateway verified this phone by SMS: an enabled account named exactly after it, with no other phone and no other
   * account holding the phone, is bound to its verified owner instead of being refused forever. Idempotent. */
  async function bindLegacy(user: User | undefined, phone: string, headers: Record<string, string>, signal: AbortSignal) {
    if (!user?.id || user.username !== phone || user.enabled !== true || bound(user, phone)) return;
    const own = user.attributes?.phone_number;
    if (own !== undefined && !attribute(user, "phone_number", phone)) return;
    const holders = await registrationJson(await transport(`${users}?${new URLSearchParams({ q: `phone_number:${phone}`, exact: "true", max: "3" })}`,
      { headers, signal, redirect: "error", credentials: "omit" }));
    if (!Array.isArray(holders) || holders.some(holder => (holder as User).id !== user.id)) return;
    const updated = await transport(`${users}/${encodeURIComponent(user.id)}`, { method: "PUT", headers, signal, redirect: "error", credentials: "omit",
      body: JSON.stringify({ ...user, attributes: { ...(user.attributes ?? {}), phone_number: [phone], phone_number_verified: ["true"],
        ido_phone_verified_at: [new Date().toISOString()] } }) });
    await updated.body?.cancel();
    if (updated.status !== 204) throw Error("NATIVE_ACCOUNTS_BIND_UNCONFIRMED");
  }

  return {
    async registerVerifiedPhone({ phone, policyVersion }) {
      if (!/^\+861[3-9]\d{9}$/u.test(phone) || !/^[A-Za-z0-9._-]{1,64}$/u.test(policyVersion)) throw Error("NATIVE_ACCOUNTS_INPUT_INVALID");
      const { headers, signal, lookup } = await session();
      const existing = await lookup(phone);
      if (existing) await bindLegacy(existing, phone, headers, signal);
      else {
        const created = await transport(users, { method: "POST", headers, signal, redirect: "error", credentials: "omit", body: JSON.stringify({
          username: phone, enabled: true, requiredActions: [],
          attributes: { phone_number: [phone], phone_number_verified: ["true"], ido_registration_id: [randomUUID()],
            ido_terms_version: [policyVersion], ido_terms_accepted_at: [new Date().toISOString()] },
        }) });
        await created.body?.cancel();
        // 409: a concurrent first sign-in for the same phone created it; the check below accepts only a bound account.
        if (created.status !== 201 && created.status !== 409) throw Error("NATIVE_ACCOUNTS_CREATE_UNCONFIRMED");
      }
      if (!bound(await lookup(phone), phone)) throw Error("NATIVE_ACCOUNTS_CONFLICT");
    },
    async resetPassword({ phone, password }) {
      if (!/^\+861[3-9]\d{9}$/u.test(phone) || password.length < 1 || password.length > 128) throw Error("NATIVE_ACCOUNTS_INPUT_INVALID");
      const { headers, signal, lookup } = await session();
      let user = await lookup(phone);
      if (!user) return "unregistered";
      if (!bound(user, phone)) { await bindLegacy(user, phone, headers, signal); user = await lookup(phone); }
      if (!user || !bound(user, phone)) throw Error("NATIVE_ACCOUNTS_CONFLICT");
      // Even an already-bound username must be the only holder. Do not change its password if a second
      // account claims this phone: the native authorization endpoint would (correctly) refuse that ambiguity.
      const holders = await registrationJson(await transport(`${users}?${new URLSearchParams({ q: `phone_number:${phone}`, exact: "true", max: "3" })}`,
        { headers, signal, redirect: "error", credentials: "omit" }));
      if (!Array.isArray(holders) || holders.length !== 1 || (holders[0] as User).id !== user.id || !bound(holders[0] as User, phone))
        throw Error("NATIVE_ACCOUNTS_CONFLICT");
      const account = `${users}/${encodeURIComponent(user.id!)}`;
      let reset: Response;
      try {
        reset = await transport(`${account}/reset-password`, { method: "PUT", headers, signal, redirect: "error", credentials: "omit",
          body: JSON.stringify({ type: "password", value: password, temporary: false }) });
        await reset.body?.cancel();
      } catch {
        // A dropped response cannot tell us whether Keycloak committed the credential. Never call this a
        // definite rejection (or retry automatically) and never issue a login code with an unknown outcome.
        return "outcome_unknown";
      }
      // The realm's password policy is authoritative; Keycloak answers 400 when the password does not meet it.
      if (reset.status === 400) return "policy";
      if (reset.status !== 204) return "outcome_unknown";
      try {
        // Updating a credential does not revoke Keycloak sessions. Revoke this exact user's sessions before
        // the gateway starts a fresh password/PKCE login, including when SMS first-login created no password.
        const logout = await transport(`${account}/logout`, { method: "POST", headers, signal, redirect: "error", credentials: "omit" });
        await logout.body?.cancel();
        if (logout.status !== 204) return "confirmation_required";
      } catch { return "confirmation_required"; }
      return "reset";
    },
  };
}

/** Removes a consumer login for account deletion, through the same private service client (manage-users in the
 * consumer realm only). Idempotent: 204 removed, 404 already absent. All sessions end with the user. */
export function createKeycloakAccountRemoval(options: { baseUrl: string; realm: string; clientId: string; clientSecret: string; transport?: typeof fetch }) {
  const base = new URL(options.baseUrl);
  if (!accountsBaseAllowed(base)) throw Error("NATIVE_ACCOUNTS_URL_INVALID");
  if (!/^[A-Za-z0-9_-]+$/u.test(options.realm) || ["master", "ido-store", "ido-platform"].includes(options.realm)
    || !options.clientId || options.clientSecret.length < 16) throw Error("NATIVE_ACCOUNTS_CONFIGURATION_INVALID");
  const transport = options.transport ?? fetch, root = base.href.replace(/\/+$/u, "");
  return Object.freeze({
    async removeUser(subject: string): Promise<"removed" | "absent"> {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(subject)) throw Error("NATIVE_ACCOUNTS_INPUT_INVALID");
      const signal = AbortSignal.timeout(20_000);
      const token = await registrationJson(await transport(`${root}/realms/${options.realm}/protocol/openid-connect/token`, { method: "POST", redirect: "error", credentials: "omit", signal,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: options.clientId, client_secret: options.clientSecret }) })) as { access_token?: unknown };
      if (typeof token.access_token !== "string" || !token.access_token || token.access_token.length > 16_384) throw Error("NATIVE_ACCOUNTS_TOKEN_INVALID");
      const removed = await transport(`${root}/admin/realms/${options.realm}/users/${encodeURIComponent(subject)}`, { method: "DELETE", signal, redirect: "error", credentials: "omit",
        headers: { authorization: `Bearer ${token.access_token}` } });
      await removed.body?.cancel();
      if (removed.status === 204) return "removed";
      if (removed.status === 404) return "absent";
      throw Error("NATIVE_ACCOUNTS_REMOVE_UNCONFIRMED");
    },
  });
}
