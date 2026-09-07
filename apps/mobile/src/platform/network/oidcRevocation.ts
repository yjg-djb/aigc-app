import { MobileApiError } from "./apiError.ts";

type RevocationInput = { readonly endpoint: string; readonly clientId: string; readonly token: string; readonly tokenTypeHint: "refresh_token" };
type RevocationTransport = { readonly fetch?: (url: string, options: RequestInit) => Promise<Response>; readonly timeoutMs?: number };

/** The public-client revocation endpoint has no application API auth/retry semantics. */
export async function revokeMobileRefreshToken(input: RevocationInput, transport: RevocationTransport = {}): Promise<true> {
  let endpoint: URL;
  try { endpoint = new URL(input.endpoint); } catch { throw new MobileApiError({ kind: "configuration", code: "OIDC_REVOCATION_CONFIGURATION_INVALID", message: "身份撤销地址无效。" }); }
  const timeoutMs = transport.timeoutMs ?? 8000;
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.hash || !input.clientId
    || input.token.length < 20 || input.token.length > 16384 || input.tokenTypeHint !== "refresh_token" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 8000) {
    throw new MobileApiError({ kind: "configuration", code: "OIDC_REVOCATION_CONFIGURATION_INVALID", message: "身份撤销请求配置无效。" });
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new MobileApiError({ kind: "network", code: "OIDC_REVOCATION_UNAVAILABLE", message: "身份撤销请求超时，请稍后重试。", retryable: true }));
    }, timeoutMs);
  });
  try {
    const response = await Promise.race([(transport.fetch ?? globalThis.fetch)(endpoint.href, { method: "POST", redirect: "error", signal: controller.signal,
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ client_id: input.clientId, token: input.token, token_type_hint: input.tokenTypeHint }).toString() }), deadline]);
    if (response.status !== 200) {
      controller.abort();
      throw new MobileApiError({ kind: "server", code: "OIDC_REVOCATION_REJECTED", message: "身份服务未确认令牌撤销。", status: response.status, retryable: response.status >= 500 });
    }
    // RFC 7009 section 2.2: the status is authoritative; the response body MUST be ignored.
    // Abort body transfer rather than buffering it or depending on native stream support.
    if (response.redirected || response.url && response.url !== endpoint.href) throw new MobileApiError({ kind: "protocol", code: "OIDC_REVOCATION_REDIRECTED", message: "身份撤销响应地址与请求不一致。" });
    controller.abort();
    return true;
  } catch (cause) {
    controller.abort();
    if (cause instanceof MobileApiError) throw cause;
    throw new MobileApiError({ kind: "network", code: "OIDC_REVOCATION_UNAVAILABLE", message: "身份撤销请求未完成，请稍后重试。", retryable: true });
  } finally { clearTimeout(timer); }
}
