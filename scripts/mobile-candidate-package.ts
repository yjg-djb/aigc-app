export const CANDIDATE_IMAGES = {
  postgres: "postgres@sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94",
  keycloak: "quay.io/keycloak/keycloak@sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a",
} as const;
export const CANDIDATE_OWNER_LABEL = "io.ido.mobile-candidate";
export const CANDIDATE_SERVICE_IMAGES = { "app-db": CANDIDATE_IMAGES.postgres, "identity-db": CANDIDATE_IMAGES.postgres, identity: CANDIDATE_IMAGES.keycloak };

export function candidateNames(id: string) {
  if (!/^[a-f0-9]{32}$/u.test(id)) throw Error("CANDIDATE_ID_INVALID");
  return { project: `ido-candidate-${id}`, realm: `ido-candidate-${id}`, database: `ido_mobile_candidate_${id}` };
}

/** Local-only runnable package. Secrets are environment placeholders, never values in generated files. */
export function createMobileCandidatePackage(id: string) {
  const names = candidateNames(id);
  const common = { labels: { [CANDIDATE_OWNER_LABEL]: id }, restart: "no", pull_policy: "never", networks: ["candidate"] };
  const database = (user: string, name: string, passwordVariable: string) => ({
    ...common, image: CANDIDATE_IMAGES.postgres, mem_limit: "256m",
    environment: { POSTGRES_USER: user, POSTGRES_DB: name, POSTGRES_PASSWORD: `\${${passwordVariable}:?required}` },
    tmpfs: ["/var/lib/postgresql/data:rw,noexec,nosuid,size=268435456"],
    healthcheck: { test: ["CMD-SHELL", `pg_isready -U ${user} -d ${name}`], interval: "1s", timeout: "3s", retries: 60 },
  });
  const compose = {
    name: names.project,
    services: {
      "app-db": { ...database("postgres", names.database, "CANDIDATE_APP_DB_PASSWORD"), ports: [{ target: 5432, published: "0", host_ip: "127.0.0.1" }] },
      "identity-db": database("keycloak", "keycloak", "CANDIDATE_IDENTITY_DB_PASSWORD"),
      identity: { ...common, image: CANDIDATE_IMAGES.keycloak, mem_limit: "1g",
        command: ["start-dev", "--import-realm", "--db=postgres"],
        environment: { KC_DB_URL: "jdbc:postgresql://identity-db:5432/keycloak", KC_DB_USERNAME: "keycloak",
          KC_DB_PASSWORD: "${CANDIDATE_IDENTITY_DB_PASSWORD:?required}", KC_HOSTNAME_STRICT: "false",
          CANDIDATE_A_PASSWORD: "${CANDIDATE_A_PASSWORD:?required}", CANDIDATE_B_PASSWORD: "${CANDIDATE_B_PASSWORD:?required}" },
        ports: [{ target: 8080, published: "0", host_ip: "127.0.0.1" }],
        volumes: [{ type: "bind", source: `./${names.realm}-realm.json`, target: `/opt/keycloak/data/import/${names.realm}-realm.json`, read_only: true }],
        depends_on: { "identity-db": { condition: "service_healthy" } },
      },
    },
    // Dedicated bridge; Docker Desktop internal networks do not publish the required host-loopback ports.
    // This isolates service membership, not outbound traffic. Only explicit 127.0.0.1 ports are published.
    networks: { candidate: { driver: "bridge", name: names.project, labels: { [CANDIDATE_OWNER_LABEL]: id } } },
  };
  const realm = {
    realm: names.realm, enabled: true, sslRequired: "none", registrationAllowed: false, resetPasswordAllowed: false,
    verifyEmail: false, loginWithEmailAllowed: false, accessTokenLifespan: 60, ssoSessionIdleTimeout: 300,
    ssoSessionMaxLifespan: 600, revokeRefreshToken: true, refreshTokenMaxReuse: 0,
    roles: { realm: [{ name: "consumer" }] },
    clients: [{ clientId: "ido-mobile", protocol: "openid-connect", publicClient: true, enabled: true,
      standardFlowEnabled: true, implicitFlowEnabled: false, directAccessGrantsEnabled: false, serviceAccountsEnabled: false,
      redirectUris: ["fcztcx://oauth/callback"], webOrigins: [],
      attributes: { "pkce.code.challenge.method": "S256", "post.logout.redirect.uris": "fcztcx://oauth/callback" },
      protocolMappers: [{ name: "app-api-audience", protocol: "openid-connect", protocolMapper: "oidc-audience-mapper",
        consentRequired: false, config: { "included.custom.audience": "ido-app-api", "access.token.claim": "true", "id.token.claim": "false" } }],
    }],
    users: ["a", "b"].map(letter => ({ username: `candidate-${letter}`, enabled: true, emailVerified: true,
      email: `candidate-${letter}@candidate.invalid`, firstName: "Synthetic", lastName: letter.toUpperCase(),
      realmRoles: ["consumer"], requiredActions: [],
      credentials: [{ type: "password", temporary: false, value: `\${CANDIDATE_${letter.toUpperCase()}_PASSWORD}` }],
    })),
  };
  return { names, compose, realm, deploymentReady: false, scope: "owned-local-keycloak-package" };
}

export function assertCandidateContainer(value: unknown, id: string, service: keyof typeof CANDIDATE_SERVICE_IMAGES) {
  const names = candidateNames(id);
  const item = value as { Id?: string; Image?: string; Config?: { Labels?: Record<string, string> }; NetworkSettings?: { Networks?: Record<string, unknown> } };
  if (!item || !/^[a-f0-9]{64}$/u.test(item.Id ?? "") || item.Image !== CANDIDATE_SERVICE_IMAGES[service].split("@")[1]
    || item.Config?.Labels?.[CANDIDATE_OWNER_LABEL] !== id || item.Config?.Labels?.["com.docker.compose.project"] !== names.project
    || item.Config?.Labels?.["com.docker.compose.service"] !== service
    || Object.keys(item.NetworkSettings?.Networks ?? {}).some(name => name !== names.project)) throw Error("CANDIDATE_CONTAINER_OWNERSHIP_UNVERIFIED");
  return item.Id!;
}
