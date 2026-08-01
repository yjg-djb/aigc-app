import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiRequestError,
  listProducts,
  onApiAuthRequired,
  setApiAccessTokenProvider,
  setApiSessionRecoveryProvider,
} from "../../src/app/services/api";
import { apiRequestTimeoutMs } from "../../src/app/services/api/client";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.useRealTimers();
  setApiAccessTokenProvider(null);
  setApiSessionRecoveryProvider(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("API auth recovery", () => {
  it("refreshes a rejected session once and retries with the new token", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(401, { message: "请先登录" }))
      .mockResolvedValueOnce(jsonResponse(200, { items: [] }));
    const refreshSession = vi.fn().mockResolvedValue("fresh-token");
    const authRequired = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    setApiAccessTokenProvider(() => "stale-token");
    setApiSessionRecoveryProvider(refreshSession);
    const unsubscribe = onApiAuthRequired(authRequired);

    await expect(listProducts()).resolves.toEqual([]);

    expect(refreshSession).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization"))
      .toBe("Bearer stale-token");
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("Authorization"))
      .toBe("Bearer fresh-token");
    expect(authRequired).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("requests re-authentication only after the refreshed token is also rejected", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(
      jsonResponse(401, { message: "登录状态已失效", code: "AUTH_REQUIRED" }),
    ));
    const authRequired = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    setApiAccessTokenProvider(() => "stale-token");
    setApiSessionRecoveryProvider(() => "fresh-token");
    const unsubscribe = onApiAuthRequired(authRequired);

    await expect(listProducts()).rejects.toMatchObject({
      statusCode: 401,
      code: "AUTH_REQUIRED",
      kind: "authentication",
      recoveryAction: "sign_in",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(authRequired).toHaveBeenCalledOnce();
    expect(authRequired.mock.calls[0]?.[0]).toBeInstanceOf(ApiRequestError);
    unsubscribe();
  });

  it("does not sign out for permission errors or transient refresh failures", async () => {
    const authRequired = vi.fn();
    const unsubscribe = onApiAuthRequired(authRequired);
    setApiAccessTokenProvider(() => "active-token");
    const refreshSession = vi.fn();
    setApiSessionRecoveryProvider(refreshSession);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      jsonResponse(403, { message: "当前账号没有权限", code: "FORBIDDEN" }),
    ));

    await expect(listProducts()).rejects.toMatchObject({ statusCode: 403 });
    expect(refreshSession).not.toHaveBeenCalled();
    expect(authRequired).not.toHaveBeenCalled();

    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      jsonResponse(401, { message: "请先登录" }),
    ));
    refreshSession.mockRejectedValueOnce(new TypeError("network unavailable"));
    await expect(listProducts()).rejects.toMatchObject({
      statusCode: 0,
      code: "SESSION_REFRESH_FAILED",
      retryable: true,
      kind: "session",
      recoveryAction: "retry",
    });
    expect(authRequired).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("normalizes an API outage without treating it as an auth failure", async () => {
    const authRequired = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    setApiAccessTokenProvider(() => "active-token");
    setApiSessionRecoveryProvider(() => "fresh-token");
    const unsubscribe = onApiAuthRequired(authRequired);

    await expect(listProducts()).rejects.toMatchObject({
      statusCode: 0,
      code: "NETWORK_ERROR",
      retryable: true,
      kind: "network",
      recoveryAction: "retry",
    });
    expect(authRequired).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("aborts a stalled response body and reports an explicit retryable timeout", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => (
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        }, { once:true });
      })
    ));
    vi.stubGlobal("fetch", fetchMock);

    const request = expect(listProducts()).rejects.toMatchObject({
      statusCode:0,
      code:"REQUEST_TIMEOUT",
      retryable:true,
      kind:"timeout",
      recoveryAction:"retry",
    });
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(apiRequestTimeoutMs);
    await request;
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("requests re-authentication when refresh reports no recoverable session", async () => {
    const authRequired = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      jsonResponse(401, { message: "登录状态已失效", code: "AUTH_REQUIRED" }),
    ));
    setApiAccessTokenProvider(() => "stale-token");
    setApiSessionRecoveryProvider(() => null);
    const unsubscribe = onApiAuthRequired(authRequired);

    await expect(listProducts()).rejects.toMatchObject({
      kind: "authentication",
      recoveryAction: "sign_in",
    });
    expect(authRequired).toHaveBeenCalledOnce();
    unsubscribe();
  });
});
