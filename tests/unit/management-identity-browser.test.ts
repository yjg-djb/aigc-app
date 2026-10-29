import { afterEach, expect, it, vi } from "vitest";

const oidc = vi.hoisted(() => ({ init: vi.fn(async () => false), login: vi.fn(), register: vi.fn(), logout: vi.fn() }));
vi.mock("keycloak-js", () => ({ default: class { constructor(config: unknown) { Object.assign(this, oidc, { config }); } } }));
vi.mock("../../src/app/services/httpClient", () => ({ setApiAccessTokenProvider: vi.fn(), setApiSessionRecoveryProvider: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); vi.clearAllMocks(); window.history.replaceState({}, "", "/"); });

it("keeps logout in management and prevents self registration", async () => {
  window.history.replaceState({}, "", "/manage/platform/users");
  vi.stubEnv("VITE_PLATFORM_OIDC_URL", "https://login.example.test");
  vi.stubEnv("VITE_PLATFORM_OIDC_REALM", "ido");
  vi.stubEnv("VITE_PLATFORM_OIDC_CLIENT_ID", "ido-management");
  const identity = await import("../../src/app/services/identity");
  await identity.signIn();
  expect(oidc.init).toHaveBeenCalledWith(expect.objectContaining({ pkceMethod: "S256" }));
  expect(oidc.login).toHaveBeenCalledWith({ redirectUri: window.location.href, acr: { essential: true, values: ["2"] } });
  await expect(identity.signUp()).rejects.toThrow("不开放自助注册");
  expect(oidc.register).not.toHaveBeenCalled();
  await identity.signOut();
  expect(oidc.logout).toHaveBeenCalledWith({ redirectUri: `${window.location.origin}/manage/platform?signed-out=1` });
  expect(oidc.init).toHaveBeenCalledWith(expect.not.objectContaining({ onLoad: "check-sso" }));
});

it("marks authenticated management requests for the dedicated verifier", async () => {
  window.history.replaceState({}, "", "/manage/store/profile");
  const fetcher = vi.fn<typeof fetch>(async () => new Response("{}")); vi.stubGlobal("fetch", fetcher);
  const { sendApiRequest } = await import("../../src/app/services/httpTransport");
  await sendApiRequest("/api/merchant/store", undefined, "management-token");
  expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: expect.objectContaining({
    Authorization: "Bearer management-token", "X-IDO-Identity-Scope": "store",
  }) }));
  window.history.replaceState({}, "", "/");
  await sendApiRequest("/api/merchant/store", undefined, "app-token");
  expect(fetcher.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({ headers: expect.not.objectContaining({ "X-IDO-Identity-Scope": "store" }) }));
});
it("does not mark public catalog reads as a management-domain request", async () => {
  window.history.replaceState({}, "", "/manage/store/products");
  const fetcher = vi.fn<typeof fetch>(async () => new Response("{}")); vi.stubGlobal("fetch", fetcher);
  const { sendApiRequest } = await import("../../src/app/services/httpTransport");
  await sendApiRequest("/api/product-categories?limit=20", undefined, "management-token");
  expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: expect.not.objectContaining({ "X-IDO-Identity-Scope": "store" }) }));
  await sendApiRequest("/api/products", { method: "POST" }, "management-token");
  expect(fetcher).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ headers: expect.objectContaining({ "X-IDO-Identity-Scope": "store" }) }));
});
it("prefills the registered E.164 identity from a normal 11-digit store phone", async () => {
  window.history.replaceState({}, "", "/manage/store");
  vi.stubEnv("VITE_STORE_OIDC_URL", "https://login.example.test");
  vi.stubEnv("VITE_STORE_OIDC_REALM", "ido-store");
  vi.stubEnv("VITE_STORE_OIDC_CLIENT_ID", "ido-store-web");
  const identity = await import("../../src/app/services/identity");
  await identity.signIn("13800138000");
  // Store accounts sign in with phone and password only; the one-time code stays on the platform console.
  expect(oidc.login).toHaveBeenCalledWith(expect.objectContaining({ loginHint: "+8613800138000" }));
  expect(oidc.login.mock.calls.at(-1)?.[0]).not.toHaveProperty("acr");
});

it("treats store-realm and platform-realm sessions as the API does", async () => {
  const { roleForDomain } = await import("../../src/app/services/identity");
  // The store realm's own role is store_manager; the realm itself is the authority (API: accountDomain store -> merchant).
  expect(roleForDomain({ realm_access: { roles: ["store_manager"] } }, "store")).toBe("merchant");
  expect(roleForDomain({}, "platform")).toBe("admin");
  expect(roleForDomain({ realm_access: { roles: ["store_manager"] } }, null)).toBe("consumer");
  expect(roleForDomain({ realm_access: { roles: ["merchant"] } }, null)).toBe("merchant");
  expect(roleForDomain({ realm_access: { roles: ["admin", "merchant"] } }, null)).toBe("admin");
});
it("asks a store account for its password again (no one-time code) before a money action", async () => {
  window.history.replaceState({}, "", "/manage/store/after-sales");
  vi.stubEnv("VITE_STORE_OIDC_URL", "https://login.example.test");
  vi.stubEnv("VITE_STORE_OIDC_REALM", "ido-store");
  vi.stubEnv("VITE_STORE_OIDC_CLIENT_ID", "ido-store-web");
  const identity = await import("../../src/app/services/identity");
  await identity.reauthenticate();
  expect(oidc.login).toHaveBeenCalledWith({ prompt: "login", redirectUri: window.location.href });
});
