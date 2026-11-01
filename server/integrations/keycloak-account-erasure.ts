import { AccountErasureError, type AccountIdentityEraser } from "../context/account-erasure.ts";
import { registrationJson } from "./registration-http.ts";

interface Configuration {
  readonly baseUrl: string;
  readonly realm: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly transport?: typeof fetch;
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const error = (code: string) => new AccountErasureError(`ACCOUNT_ERASURE_IDENTITY_${code}`);

/** Dedicated consumer-realm service account. No lookup by phone, email or username, no redirects or retries. */
export function createKeycloakAccountEraser(config: Configuration): AccountIdentityEraser {
  const base = new URL(config.baseUrl);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash
    || !/^[a-zA-Z0-9_-]{1,80}$/u.test(config.realm) || ["master", "ido-store", "ido-platform"].includes(config.realm.toLowerCase())
    || !config.clientId || config.clientId.length > 256 || config.clientSecret.length < 16) throw error("CONFIGURATION_INVALID");
  const root = base.href.replace(/\/+$/u, "");
  const issuer = `${root}/realms/${config.realm}`;
  const transport = config.transport ?? fetch;
  async function erase(identity: { readonly issuer: string; readonly subject: string }, external: AbortSignal) {
    if (identity.issuer !== issuer || !uuid.test(identity.subject)) throw error("BINDING_INVALID");
    external.throwIfAborted();
    const signal = AbortSignal.any([external, AbortSignal.timeout(45_000)]);
    const common = { signal, redirect: "error" as const, credentials: "omit" as const };
    const response = await transport(`${issuer}/protocol/openid-connect/token`, { ...common, method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: config.clientId, client_secret: config.clientSecret }) });
    const token = await registrationJson(response);
    if (!token || typeof token !== "object" || !("access_token" in token) || typeof token.access_token !== "string"
      || !token.access_token || token.access_token.length > 16_384 || /[\r\n]/u.test(token.access_token)) throw error("TOKEN_INVALID");
    const headers = { authorization: `Bearer ${token.access_token}`, "content-type": "application/json" };
    const url = `${root}/admin/realms/${config.realm}/users/${encodeURIComponent(identity.subject)}`;
    async function lookup() {
      const result = await transport(url, { ...common, headers });
      if (result.status === 404) { await result.body?.cancel(); return null; }
      if (result.status !== 200) { await result.body?.cancel(); throw error("READ_UNCONFIRMED"); }
      const user = await registrationJson(result);
      if (!user || typeof user !== "object" || !("id" in user) || user.id !== identity.subject
        || !("enabled" in user) || typeof user.enabled !== "boolean") throw error("BINDING_INVALID");
      return user;
    }
    async function mutate(suffix: string, method: "PUT" | "POST" | "DELETE", body?: string) {
      signal.throwIfAborted();
      const result = await transport(`${url}${suffix}`, { ...common, method, headers, ...(body === undefined ? {} : { body }) });
      await result.body?.cancel();
      // Concurrent deletion is reconciled by exact-ID lookup, never by searching for a replacement account.
      if (result.status !== 204 && result.status !== 404) throw error("WRITE_UNCONFIRMED");
    }
    const before = await lookup();
    if (before) {
      await mutate("", "PUT", JSON.stringify({ enabled: false }));
      const disabled = await lookup();
      if (disabled?.enabled === true) throw error("DISABLE_UNCONFIRMED");
      if (disabled) {
        await mutate("/logout", "POST");
        await mutate("", "DELETE");
      }
      if (await lookup() !== null) throw error("STILL_PRESENT");
    }
    signal.throwIfAborted();
    return { outcome: "absence_observed" as const };
  }
  return {
    async erase(identity, signal) {
      try { return await erase(identity, signal); }
      catch (cause) {
        // Network/provider exceptions can contain tokens, PII and raw response bodies. Do not propagate them.
        if (cause instanceof AccountErasureError) throw cause;
        throw error(signal.aborted ? "ABORTED" : "UNCONFIRMED");
      }
    },
  };
}
