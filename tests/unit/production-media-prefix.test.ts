import { test, expect } from "vitest";
import { loadAgentAppMediaConfiguration } from "../../server/candidates/agent-app-media-configuration.ts";

test("production media uses the exact public origin and /app-api prefix", () => {
  const env = { AGENT_APP_MEDIA_ORIGIN: "https://api.fcztcx.com", AGENT_APP_MEDIA_MODE: "private-gateway",
    AGENT_APP_MEDIA_TTL_MS: "60000", AGENT_APP_MEDIA_PATH_PREFIX: "/app-api" };
  expect(loadAgentAppMediaConfiguration(env).pathPrefix).toBe("/app-api");
  for (const origin of ["https://api.fcztcx.com.invalid", "https://api.fcztcx.com:444", "https://staging.fcztcx.com"]) {
    expect(() => loadAgentAppMediaConfiguration({ ...env, AGENT_APP_MEDIA_ORIGIN: origin })).toThrow();
  }
  for (const prefix of ["/app-api/", "/app-api/../", "//app-api"]) {
    expect(() => loadAgentAppMediaConfiguration({ ...env, AGENT_APP_MEDIA_PATH_PREFIX: prefix })).toThrow();
  }
  for (const prefix of ["", "/mobile-candidate/app-api"]) {
    expect(loadAgentAppMediaConfiguration({ ...env, AGENT_APP_MEDIA_ORIGIN: "https://staging.fcztcx.com",
      AGENT_APP_MEDIA_PATH_PREFIX: prefix }).pathPrefix).toBe(prefix);
  }
});
