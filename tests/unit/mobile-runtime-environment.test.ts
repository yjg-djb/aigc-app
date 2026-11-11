// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isInternalTestBuild, resolveMobileApiConfiguration, resolveMobileBuildEnvironment,
} from "../../apps/mobile/src/shared/config/mobileRuntime.ts";
import { resolveMobileOidcConfiguration } from "../../apps/mobile/src/platform/auth/oidcContract.ts";

const oldApi = "https://staging.fcztcx.com/mobile-candidate/app-api";
const newApi = "https://api.fcztcx.com";
const oldIssuer = "https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("mobile build purpose is independent of its API host", () => {
  it.each(["development", "staging", "production"])("recognizes explicit %s without changing API configuration", value => {
    const purpose = resolveMobileBuildEnvironment(value);
    expect(purpose).toEqual({ status: "configured", environment: value });
    for (const apiBaseUrl of [oldApi, newApi, "http://127.0.0.1:8787"]) {
      const api = resolveMobileApiConfiguration({ apiBaseUrl });
      expect(api.status).toBe("configured");
      expect(isInternalTestBuild(api, purpose)).toBe(value !== "production");
    }
  });

  it("retains diagnostics for legacy packages with no explicit purpose at either endpoint", () => {
    const purpose = resolveMobileBuildEnvironment(undefined);
    expect(purpose).toEqual({ status: "unavailable", reason: "configuration-missing" });
    for (const apiBaseUrl of [oldApi, newApi, "http://127.0.0.1:8787"]) {
      expect(isInternalTestBuild(resolveMobileApiConfiguration({ apiBaseUrl }), purpose)).toBe(true);
    }
  });

  it.each(["", " ", "preview", "Production", "staging ", "false", "true"])("refuses unknown or malformed purpose %j and retains diagnostics", value => {
    const purpose = resolveMobileBuildEnvironment(value);
    expect(purpose).toEqual({ status: "unavailable", reason: "configuration-invalid" });
    expect(isInternalTestBuild(resolveMobileApiConfiguration({ apiBaseUrl: newApi }), purpose)).toBe(true);
  });

  it("does not hide configuration failures under an explicit production purpose", () => {
    const production = resolveMobileBuildEnvironment("production");
    expect(isInternalTestBuild(resolveMobileApiConfiguration({}), production)).toBe(true);
    expect(isInternalTestBuild(resolveMobileApiConfiguration({ apiBaseUrl: "http://public.example" }), production)).toBe(true);
  });

  it.each([undefined, "staging", "production", "preview"])("wires the compiled public purpose %j into the default diagnostic decision", async value => {
    vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", newApi);
    vi.stubEnv("EXPO_PUBLIC_MOBILE_ENV", value);
    vi.resetModules();
    const runtime = await import("../../apps/mobile/src/shared/config/mobileRuntime.ts");
    expect(runtime.mobileApiConfiguration).toMatchObject({ status: "configured", baseUrl: newApi });
    expect(runtime.isInternalTestBuild()).toBe(value !== "production");
  });

  it("keeps the existing API resolver value compatible", () => {
    expect(resolveMobileApiConfiguration({ apiBaseUrl: `${oldApi}/`, apiTimeoutMs: "9000" })).toEqual({
      status: "configured", baseUrl: oldApi, timeoutMs: 9000,
    });
  });

  it("accepts a new API with the existing issuer without claiming production admission", () => {
    const api = resolveMobileApiConfiguration({ apiBaseUrl: newApi });
    const oidc = resolveMobileOidcConfiguration({ issuer: oldIssuer });
    expect(api).toEqual({ status: "configured", baseUrl: newApi, timeoutMs: 12000 });
    expect(oidc).toMatchObject({ status: "configured", issuer: oldIssuer,
      discoveryUrl: `${oldIssuer}/.well-known/openid-configuration`, redirectUri: "fcztcx://oauth/callback", pkceMethod: "S256" });
    expect(isInternalTestBuild(api, resolveMobileBuildEnvironment("staging"))).toBe(true);
  });
});
