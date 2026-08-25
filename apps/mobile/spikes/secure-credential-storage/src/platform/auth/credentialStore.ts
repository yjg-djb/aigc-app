import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const FIXTURE_SESSION_KEY = "m2.fixture-session.v1";
const OIDC_ACCESS_TOKEN_KEY = "m2.oidc-access-token.v1";
const OIDC_REFRESH_TOKEN_KEY = "m2.oidc-refresh-token.v1";
const OIDC_ID_TOKEN_KEY = "m2.oidc-id-token.v1";
const OIDC_METADATA_KEY = "m2.oidc-metadata.v1";
const FORMAT_VERSION = 1;
const secureOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
};

type FixtureAccount = "A" | "B";

type StoredSession = {
  format: typeof FORMAT_VERSION;
  account: FixtureAccount;
  accessCredential: string;
  refreshCredential: string;
  createdAt: string;
};

type StoredOidcMetadata = {
  format: typeof FORMAT_VERSION;
  issuedAt: number;
  expiresIn: number | null;
  scope: string | null;
};

export type OidcSessionMaterial = {
  accessToken: string;
  refreshToken: string;
  idToken: string | null;
  issuedAt: number;
  expiresIn: number | null;
  scope: string | null;
};

export type IdentityCredentialSummary = {
  present: boolean;
  expiresAt: string | null;
};

export type CredentialSummary = {
  present: boolean;
  verified: boolean;
  account: FixtureAccount | null;
  createdAt: string | null;
};

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function randomFixture(): Promise<string> {
  return bytesToHex(await Crypto.getRandomBytesAsync(32));
}

function isStoredSession(value: unknown): value is StoredSession {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<StoredSession>;
  return candidate.format === FORMAT_VERSION
    && (candidate.account === "A" || candidate.account === "B")
    && typeof candidate.accessCredential === "string"
    && candidate.accessCredential.length === 64
    && typeof candidate.refreshCredential === "string"
    && candidate.refreshCredential.length === 64
    && typeof candidate.createdAt === "string";
}

function isStoredOidcMetadata(value: unknown): value is StoredOidcMetadata {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<StoredOidcMetadata>;
  return candidate.format === FORMAT_VERSION
    && typeof candidate.issuedAt === "number"
    && Number.isFinite(candidate.issuedAt)
    && (candidate.expiresIn === null || (typeof candidate.expiresIn === "number" && Number.isFinite(candidate.expiresIn)))
    && (candidate.scope === null || typeof candidate.scope === "string");
}

function isOpaqueToken(value: string | null): value is string {
  return typeof value === "string" && value.length >= 20;
}

async function clearOidcKeys(): Promise<void> {
  await SecureStore.deleteItemAsync(OIDC_METADATA_KEY, secureOptions);
  await SecureStore.deleteItemAsync(OIDC_ACCESS_TOKEN_KEY, secureOptions);
  await SecureStore.deleteItemAsync(OIDC_REFRESH_TOKEN_KEY, secureOptions);
  await SecureStore.deleteItemAsync(OIDC_ID_TOKEN_KEY, secureOptions);
}

export async function isSecureCredentialStorageAvailable(): Promise<boolean> {
  return SecureStore.isAvailableAsync();
}

export async function writeOpaqueFixture(account: FixtureAccount): Promise<CredentialSummary> {
  const session: StoredSession = {
    format: FORMAT_VERSION,
    account,
    accessCredential: await randomFixture(),
    refreshCredential: await randomFixture(),
    createdAt: new Date().toISOString()
  };
  await SecureStore.setItemAsync(FIXTURE_SESSION_KEY, JSON.stringify(session), secureOptions);
  return { present: true, verified: true, account, createdAt: session.createdAt };
}

export async function readCredentialSummary(): Promise<CredentialSummary> {
  const serialized = await SecureStore.getItemAsync(FIXTURE_SESSION_KEY, secureOptions);
  if (!serialized) return { present: false, verified: true, account: null, createdAt: null };
  try {
    const session: unknown = JSON.parse(serialized);
    if (!isStoredSession(session)) return { present: true, verified: false, account: null, createdAt: null };
    return { present: true, verified: true, account: session.account, createdAt: session.createdAt };
  } catch {
    return { present: true, verified: false, account: null, createdAt: null };
  }
}

export async function clearCredentialFixture(): Promise<CredentialSummary> {
  await SecureStore.deleteItemAsync(FIXTURE_SESSION_KEY, secureOptions);
  return readCredentialSummary();
}

export async function writeOidcSession(session: OidcSessionMaterial): Promise<IdentityCredentialSummary> {
  if (!isOpaqueToken(session.accessToken) || !isOpaqueToken(session.refreshToken)) {
    throw new Error("OIDC session is missing required opaque credentials.");
  }
  const metadata: StoredOidcMetadata = {
    format: FORMAT_VERSION,
    issuedAt: session.issuedAt,
    expiresIn: session.expiresIn,
    scope: session.scope
  };

  await SecureStore.deleteItemAsync(OIDC_METADATA_KEY, secureOptions);
  try {
    await SecureStore.setItemAsync(OIDC_ACCESS_TOKEN_KEY, session.accessToken, secureOptions);
    await SecureStore.setItemAsync(OIDC_REFRESH_TOKEN_KEY, session.refreshToken, secureOptions);
    if (session.idToken) {
      await SecureStore.setItemAsync(OIDC_ID_TOKEN_KEY, session.idToken, secureOptions);
    } else {
      await SecureStore.deleteItemAsync(OIDC_ID_TOKEN_KEY, secureOptions);
    }
    await SecureStore.setItemAsync(OIDC_METADATA_KEY, JSON.stringify(metadata), secureOptions);
    return identitySummaryFromMetadata(metadata);
  } catch (error) {
    await clearOidcKeys();
    throw error;
  }
}

export async function readOidcSession(): Promise<OidcSessionMaterial | null> {
  const serializedMetadata = await SecureStore.getItemAsync(OIDC_METADATA_KEY, secureOptions);
  if (!serializedMetadata) return null;

  try {
    const metadata: unknown = JSON.parse(serializedMetadata);
    if (!isStoredOidcMetadata(metadata)) throw new Error("OIDC metadata is invalid.");
    const accessToken = await SecureStore.getItemAsync(OIDC_ACCESS_TOKEN_KEY, secureOptions);
    const refreshToken = await SecureStore.getItemAsync(OIDC_REFRESH_TOKEN_KEY, secureOptions);
    const idToken = await SecureStore.getItemAsync(OIDC_ID_TOKEN_KEY, secureOptions);
    if (!isOpaqueToken(accessToken) || !isOpaqueToken(refreshToken)) {
      throw new Error("OIDC credentials are incomplete.");
    }
    return {
      accessToken,
      refreshToken,
      idToken: isOpaqueToken(idToken) ? idToken : null,
      issuedAt: metadata.issuedAt,
      expiresIn: metadata.expiresIn,
      scope: metadata.scope
    };
  } catch (error) {
    await clearOidcKeys();
    throw error;
  }
}

function identitySummaryFromMetadata(metadata: StoredOidcMetadata): IdentityCredentialSummary {
  const expiresAt = metadata.expiresIn === null
    ? null
    : new Date((metadata.issuedAt + metadata.expiresIn) * 1_000).toISOString();
  return { present: true, expiresAt };
}

export async function readIdentityCredentialSummary(): Promise<IdentityCredentialSummary> {
  const session = await readOidcSession();
  if (!session) return { present: false, expiresAt: null };
  return identitySummaryFromMetadata({
    format: FORMAT_VERSION,
    issuedAt: session.issuedAt,
    expiresIn: session.expiresIn,
    scope: session.scope
  });
}

export async function clearOidcSession(): Promise<IdentityCredentialSummary> {
  await clearOidcKeys();
  return { present: false, expiresAt: null };
}
