import {
  FirstPartyChallengeError,
  parseFirstPartyChallenge,
  type FirstPartyChallengeTransport,
} from "./firstPartyChallenge.ts";

/** Not enabled by discovery alone. Caller must supply a reviewed endpoint from
 * the pinned environment configuration after the provider spike is accepted.
 */
export function createFirstPartyChallengeTransport(configuration: {
  issuer: string;
  endpoint: string;
  clientId: string;
}, transport: { fetch?: typeof globalThis.fetch; timeoutMs?: number } = {}): FirstPartyChallengeTransport {
  let issuer: URL, endpoint: URL;
  try { issuer = new URL(configuration.issuer); endpoint = new URL(configuration.endpoint); }
  catch { throw new FirstPartyChallengeError("UNAVAILABLE"); }
  const issuerPath = issuer.pathname.replace(/\/+$/u, "");
  if (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash
    || endpoint.protocol !== "https:" || endpoint.origin !== issuer.origin
    || !endpoint.pathname.startsWith(`${issuerPath}/`) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
    || !/^[A-Za-z0-9._-]{1,128}$/u.test(configuration.clientId)) throw new FirstPartyChallengeError("UNAVAILABLE");
  const timeout = transport.timeoutMs ?? 10000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 15000) throw new FirstPartyChallengeError("UNAVAILABLE");
  const url = endpoint.href;
  return async (request, signal) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void = () => {};
    const interrupted = new Promise<never>((_resolve, reject) => {
      cancel = () => { controller.abort(); reject(new FirstPartyChallengeError("CANCELLED")); };
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => { controller.abort(); reject(new FirstPartyChallengeError("UNAVAILABLE")); }, timeout);
    });
    const perform = async () => {
      if (signal.aborted) throw new FirstPartyChallengeError("CANCELLED");
      const body = new URLSearchParams({ client_id: configuration.clientId, response_type: "code" });
      if (request.kind === "password") {
        body.set("login_hint", request.username);
        body.set("password", request.password);
        body.set("code_challenge", request.codeChallenge);
        body.set("code_challenge_method", "S256");
        body.set("scope", "openid profile email");
      } else {
        body.set("auth_session", request.authSession);
        body.set("otp", request.otp);
      }
      const response = await (transport.fetch ?? globalThis.fetch)(url, {
        method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: body.toString(),
      });
      if (response.redirected || response.url && response.url !== url) throw new FirstPartyChallengeError("PROTOCOL");
      if (!/^application\/json(?:\s*;|$)/iu.test(response.headers.get("content-type") ?? "")) throw new FirstPartyChallengeError("PROTOCOL");
      if (!/(?:^|,)\s*no-store\s*(?:,|$)/iu.test(response.headers.get("cache-control") ?? "")) throw new FirstPartyChallengeError("PROTOCOL");
      const length = response.headers.get("content-length");
      if (length && (!/^\d+$/u.test(length) || Number(length) > 16384)) throw new FirstPartyChallengeError("PROTOCOL");
      // Deadline covers both headers and body. Native transports must enforce the
      // reviewed edge response size limit too; text() cannot bound native buffering.
      const text = await response.text();
      if (text.length > 16384) throw new FirstPartyChallengeError("PROTOCOL");
      return parseFirstPartyChallenge(response.status, JSON.parse(text));
    };
    try { return await Promise.race([perform(), interrupted]); }
    catch (error) {
      if (error instanceof FirstPartyChallengeError) throw error;
      throw new FirstPartyChallengeError("UNAVAILABLE");
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      controller.abort();
    }
  };
}
