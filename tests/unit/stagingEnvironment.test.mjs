import { describe, expect, it } from "vitest";

import { positionalArgs } from "../../scripts/lib/cli-args.mjs";
import {
  parseEnvSource,
  validateStagingEnvironment,
} from "../../scripts/verify-staging-environment.mjs";

const migrationVersion = "20260727165134";
const productionProjectRef = "a".repeat(20);
const stagingProjectRef = "b".repeat(20);

function validStagingEnv() {
  return new Map([
    ["APP_ENV", "staging"],
    ["AI_WORKER_DEPLOYMENT_SCOPE", "staging"],
    ["NODE_ENV", "production"],
    ["APP_ORIGIN", "https://staging.ido.example"],
    ["ENABLE_PRESENTATION_DEMO", "false"],
    ["APP_SCHEMA_VERSION", migrationVersion],
    ["API_HOST", "0.0.0.0"],
    ["API_PORT", "8787"],
    ["SUPABASE_PROJECT_REF", stagingProjectRef],
    ["SUPABASE_URL", `https://${stagingProjectRef}.supabase.co`],
    ["VITE_SUPABASE_URL", `https://${stagingProjectRef}.supabase.co`],
    ["SUPABASE_SECRET_KEY", "sb_secret_server-only"],
    ["VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_browser-only"],
    ["AI_ASSET_BUCKET", "ai-private"],
  ]);
}

describe("staging environment gate", () => {
  it("accepts pnpm's optional argument separator", () => {
    expect(positionalArgs(["--", ".env.staging.local", ".env.local"])).toEqual([
      ".env.staging.local",
      ".env.local",
    ]);
  });

  it("parses quoted values without treating comments as configuration", () => {
    expect(parseEnvSource(`
      # ignored
      APP_ENV=staging
      APP_ORIGIN="https://staging.ido.example"
    `)).toEqual(new Map([
      ["APP_ENV", "staging"],
      ["APP_ORIGIN", "https://staging.ido.example"],
    ]));
  });

  it("accepts an isolated production-mode staging contract", () => {
    expect(validateStagingEnvironment(validStagingEnv(), {
      productionProjectRef,
      migrationVersion,
    })).toMatchObject({ ok: true, errors: [] });
  });

  it("blocks production reuse, public secret exposure and schema drift", () => {
    const env = validStagingEnv();
    env.set("SUPABASE_PROJECT_REF", productionProjectRef);
    env.set("SUPABASE_URL", `https://${productionProjectRef}.supabase.co`);
    env.set("VITE_SUPABASE_URL", `https://${productionProjectRef}.supabase.co`);
    env.set("VITE_SUPABASE_PUBLISHABLE_KEY", env.get("SUPABASE_SECRET_KEY"));
    env.set("APP_SCHEMA_VERSION", "20260726000000");
    env.set("ENABLE_PRESENTATION_DEMO", "true");
    env.set("API_HOST", "127.0.0.1");
    env.set("API_PORT", "0");
    env.set("AI_WORKER_DEPLOYMENT_SCOPE", "preview");

    const result = validateStagingEnvironment(env, {
      productionProjectRef,
      migrationVersion,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "STAGING_REUSES_PRODUCTION",
      "INVALID_PUBLISHABLE_KEY",
      "PUBLIC_SECRET_EXPOSURE",
      "PRESENTATION_DEMO_NOT_DISABLED",
      "SCHEMA_VERSION_MISMATCH",
      "INVALID_API_HOST",
      "INVALID_API_PORT",
      "INVALID_WORKER_DEPLOYMENT_SCOPE",
    ]));
  });
});
