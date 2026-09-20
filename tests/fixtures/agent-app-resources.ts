import { generateKeyPairSync, sign } from "node:crypto";
import type { AgentAppResourceFactoryOptions } from "../../server/candidates/agent-app-resources.ts";
import { syntheticPrivateS3 } from "./private-result-s3.ts";

export function agentAppResourceFixture(databaseUrl: string, issuer = "https://identity.synthetic.invalid") {
  const object = syntheticPrivateS3(5000), { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const audience = "agent-app-synthetic";
  const environment: Record<string, string> = {
    DATABASE_URL: databaseUrl, OIDC_ISSUER_URL: issuer, OIDC_AUDIENCE: audience, OIDC_JWKS_URL: `${issuer}/jwks`,
    AGENT_APP_CREATIVE_BASE_URL: "https://agents.synthetic.invalid/api/v1", AGENT_APP_DISPLAY_BASE_URL: "https://agents.synthetic.invalid/api/v1",
    AGENT_APP_CREATIVE_SERVICE_TOKEN: "synthetic-service-token-32-characters", AGENT_APP_DISPLAY_SERVICE_TOKEN: "synthetic-service-token-32-characters",
    AGENT_APP_ARTIFACT_ORIGINS: '["https://assets.example"]', AGENT_APP_ARTIFACT_RETENTION_MS: "3600000", AGENT_APP_UPSTREAM_TIMEOUT_MS: "5000",
    AGENT_APP_S3_ENDPOINT: object.config.endpoint, AGENT_APP_S3_REGION: object.config.region, AGENT_APP_S3_BUCKET: object.config.bucket,
    AGENT_APP_S3_EXPECTED_OWNER: object.config.expectedBucketOwner, AGENT_APP_S3_TIMEOUT_MS: "5000",
    AGENT_APP_S3_ACCESS_KEY_ID: object.config.credentials.accessKeyId, AGENT_APP_S3_SECRET_ACCESS_KEY: object.config.credentials.secretAccessKey,
  };
  const identity: typeof fetch = async address => {
    if (String(address) !== environment.OIDC_JWKS_URL) throw Error("unexpected identity fixture URL");
    return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "synthetic-key", use: "sig", alg: "RS256" }] });
  };
  const token = (account: string, overrides: Record<string, unknown> = {}) => {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "synthetic-key" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ iss: issuer, aud: audience, sub: account, exp: Math.floor(Date.now() / 1000) + 300, ...overrides })).toString("base64url");
    const signature = sign("RSA-SHA256", Buffer.from(`${header}.${body}`), privateKey).toString("base64url");
    return `${header}.${body}.${signature}`;
  };
  const transports: NonNullable<AgentAppResourceFactoryOptions["transports"]> = { identity, storage: object.handler };
  return { environment, token, transports, object, close: () => object.storage.close() };
}
