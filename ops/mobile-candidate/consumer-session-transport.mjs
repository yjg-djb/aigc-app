/** Use inside the bound private Keycloak container network namespace only.
 * Fixed literal loopback endpoint, no redirects/retries or caller-supplied host.
 * Host remains responsible for ownership, deployment lease and private topology.
 */
const target = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
const tokenPath = "/realms/master/protocol/openid-connect/token";
const allowedRead = new RegExp(`^/admin/realms/(${target}|master|ido-store|ido-platform)(/clients(\\?first=[0-9]{1,4}&max=100|/[A-Za-z0-9_-]{1,128}))?$`, "u");
const ensure = value => { if (value !== true) throw Error("SESSION_TRANSPORT_REFUSED"); };
const limit = 1024 * 1024;

export function createConsumerSessionTransport(fetcher = fetch) {
  ensure(typeof fetcher === "function");
  return async (path, method = "GET", data, token, form = false) => {
    let reader, response;
    try {
      const auth = path === tokenPath && method === "POST" && form === true;
      const lookup = typeof path === "string" && /^\/admin\/realms\/master\/clients\?clientId=session-maintenance-[a-f0-9]{24}$/u.test(path);
      const remove = typeof path === "string" && /^\/admin\/realms\/master\/clients\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(path);
      const update = path === `/admin/realms/${target}` && data !== null && typeof data === "object"
        && Object.keys(data).sort().join(",") === "ssoSessionIdleTimeout,ssoSessionMaxLifespan"
        && data.ssoSessionIdleTimeout === 2592000 && data.ssoSessionMaxLifespan === 7776000;
      ensure(typeof path === "string" && (auth || !form && (method === "GET" && (allowedRead.test(path) || lookup)
        && data === undefined || method === "DELETE" && remove && data === undefined || method === "PUT" && update)));
      const headers = {};
      if (auth) {
        ensure(token == null && data !== null && typeof data === "object"
          && Object.keys(data).sort().join(",") === "client_id,client_secret,grant_type"
          && data.grant_type === "client_credentials" && /^session-maintenance-[a-f0-9]{24}$/u.test(data.client_id)
          && /^[a-f0-9]{64}$/u.test(data.client_secret));
      } else {
        ensure(typeof token === "string" && /^[A-Za-z0-9._~+/-]{1,65535}=*$/u.test(token));
        headers.Authorization = `Bearer ${token}`;
      }
      if (data !== undefined) headers["Content-Type"] = auth ? "application/x-www-form-urlencoded" : "application/json";
      response = await fetcher(`http://127.0.0.1:8080${path}`, { method, headers,
        redirect: "error", signal: AbortSignal.timeout(8000),
        ...(data === undefined ? {} : { body: auth ? new URLSearchParams(data).toString() : JSON.stringify(data) }) });
      ensure(Number.isInteger(response.status) && response.status >= 200 && response.status <= 599
        && !(response.status >= 300 && response.status < 400) && !response.redirected);
      if (response.status === 204) { await response.body?.cancel(); return { status: 204 }; }
      if (response.status !== 200 && !(auth && [400, 401].includes(response.status))) {
        await response.body?.cancel(); return { status: response.status };
      }
      ensure(/^application\/json(?:\s*;|$)/iu.test(response.headers.get("content-type") ?? ""));
      const declared = response.headers.get("content-length");
      ensure(declared === null || /^\d+$/u.test(declared) && Number(declared) <= limit);
      const chunks = []; let size = 0;
      if (response.body) {
        reader = response.body.getReader();
        while (true) {
          const result = await reader.read(); if (result.done) break;
          size += result.value.byteLength; ensure(size <= limit); chunks.push(result.value);
        }
      }
      const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
      if (response.status !== 200) return { status: response.status,
        ...(value?.error === "invalid_client" ? { value: { error: "invalid_client" } } : {}) };
      return { status: 200, value };
    } catch { throw Error("SESSION_TRANSPORT_REFUSED"); }
    finally {
      if (reader) { try { await reader.cancel(); } catch { /* Only cleanup; never report success from it. */ } reader.releaseLock(); }
      else if (response?.body) { try { await response.body.cancel(); } catch { /* The request result remains unchanged. */ } }
    }
  };
}
