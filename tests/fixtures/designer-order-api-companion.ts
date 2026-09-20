import { agentApiFixtureEnvironment } from "./agent-app-api.ts";
import { designerOrderHostProfileEnvironment } from "./designer-order-host-profile.ts";

/** Only synthetic fixture input; both API components intentionally share DB and consumer identity. */
export function designerOrderApiCompanionEnvironment(resources: Record<string, string>): NodeJS.ProcessEnv {
  return { ...agentApiFixtureEnvironment(resources.DATABASE_URL!, resources.OIDC_ISSUER_URL!), ...resources, ...designerOrderHostProfileEnvironment(),
    CANDIDATE_DESIGNER_ORDER_API_ENABLED: "local-acceptance-only",
    DESIGNER_ORDERS_DATABASE_URL: resources.DATABASE_URL, DESIGNER_ORDERS_IDENTITY_DOMAIN: "consumer",
    DESIGNER_ORDERS_OIDC_ISSUER_URL: resources.OIDC_ISSUER_URL, DESIGNER_ORDERS_OIDC_AUDIENCE: resources.OIDC_AUDIENCE, DESIGNER_ORDERS_OIDC_JWKS_URL: resources.OIDC_JWKS_URL,
    DESIGNER_ORDERS_STORAGE_PROVIDER: "s3",
    ...Object.fromEntries(Object.entries(resources).filter(([key]) => key.startsWith("AGENT_APP_S3_")).map(([key, value]) => [key.replace("AGENT_APP_", "DESIGNER_ORDERS_"), value])),
  };
}
