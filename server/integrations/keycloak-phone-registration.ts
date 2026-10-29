import type { PhoneIdentityRegistrar, RegistrationDomain } from "../context/phone-registration.ts";
import { registrationDomain } from "../context/phone-registration.ts";
import { registrationJson } from "./registration-http.ts";

export interface RegistrationRealm { realm: string; clientId: string; clientSecret: string }
/** Private service credentials only. Generic Keycloak public registration must remain disabled. */
export function createKeycloakPhoneRegistrar(options: { baseUrl: string; realms: Record<RegistrationDomain, RegistrationRealm>; transport?: typeof fetch }): PhoneIdentityRegistrar {
  const base = new URL(options.baseUrl);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) throw Error("REGISTRATION_IDENTITY_URL_INVALID");
  if (Object.keys(options.realms).sort().join() !== "consumer,store" || options.realms.store.realm !== "ido-store"
    || ["master", "ido-store", "ido-platform"].includes(options.realms.consumer.realm)
    || options.realms.store.clientId === options.realms.consumer.clientId) throw Error("REGISTRATION_REALMS_INVALID");
  for (const config of Object.values(options.realms)) if (!/^[A-Za-z0-9_-]+$/u.test(config.realm) || !config.clientId || !config.clientSecret) throw Error("REGISTRATION_REALM_INVALID");
  const transport = options.transport ?? fetch, root = base.href.replace(/\/+$/u, "");
  return { async ensure(input) {
    const config = options.realms[registrationDomain(input.domain)];
    const signal = AbortSignal.timeout(25_000);
    try {
      const tokenResponse = await transport(`${root}/realms/${config.realm}/protocol/openid-connect/token`, { method: "POST", redirect: "error", credentials: "omit", signal,
        headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "client_credentials", client_id: config.clientId, client_secret: config.clientSecret }) });
      const token = await registrationJson(tokenResponse) as { access_token?: unknown };
      if (typeof token.access_token !== "string" || !token.access_token || token.access_token.length > 16_384) throw Error("TOKEN_INVALID");
      const usersUrl = `${root}/admin/realms/${config.realm}/users`;
      const headers = { authorization: `Bearer ${token.access_token}`, "content-type": "application/json" };
      const lookup = async () => {
        const result = await registrationJson(await transport(`${usersUrl}?${new URLSearchParams({ username: input.phone, exact: "true", max: "2" })}`, { headers, signal, redirect: "error", credentials: "omit" }));
        if (!Array.isArray(result) || result.length > 1) throw Error("IDENTITY_AMBIGUOUS");
        return result[0] as { id?: string; username?: string; enabled?: boolean; attributes?: Record<string, unknown> } | undefined;
      };
      let user = await lookup();
      if (!user) {
        const response = await transport(usersUrl, { method: "POST", headers, signal, redirect: "error", credentials: "omit", body: JSON.stringify({
          username: input.phone, enabled: true,
          attributes: { phone_number: [input.phone], phone_number_verified: ["true"], ido_registration_id: [input.registrationId] },
          credentials: [{ type: "password", value: input.password, temporary: false }],
          // Store accounts sign in with phone and password; no one-time-code app is bound at registration.
          requiredActions: [],
        }) });
        await response.body?.cancel();
        if (response.status !== 201 && response.status !== 409) throw Error("CREATE_UNCONFIRMED");
        user = await lookup();
      }
      const attr = (name: string, value: string) => Array.isArray(user?.attributes?.[name]) && JSON.stringify(user?.attributes?.[name]) === JSON.stringify([value]);
      // A retry may reconcile only the account created by this exact verified request.
      // Never reset a pre-existing account, including accounts sharing the same phone.
      if (!user?.id || user.username !== input.phone || !user.enabled || !attr("ido_registration_id", input.registrationId)
        || !attr("phone_number", input.phone) || !attr("phone_number_verified", "true")) throw Error("IDENTITY_CONFLICT");
      return { subject: user.id };
    } catch { throw Error("REGISTRATION_IDENTITY_CONFIRMATION_REQUIRED"); }
  } };
}
