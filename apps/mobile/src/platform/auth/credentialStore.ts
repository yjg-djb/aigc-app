import * as SecureStore from "expo-secure-store";

const ACCESS_TOKEN_KEY = "ido.session.access-token.v1";
const REFRESH_TOKEN_KEY = "ido.session.refresh-token.v1";
const ID_TOKEN_KEY = "ido.session.id-token.v1";
const METADATA_KEY = "ido.session.metadata.v1";
const FORMAT_VERSION = 2;

const secureOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

type StoredSessionMetadata = {
  readonly format: typeof FORMAT_VERSION;
  readonly issuedAt: number;
  readonly expiresIn: number | null;
  readonly scope: string | null;
  readonly sessionBinding: string;
};

export type StoredMobileSession = {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly idToken: string | null;
  readonly issuedAt: number;
  readonly expiresIn: number | null;
  readonly scope: string | null;
  readonly sessionBinding: string;
};

export type StoredMobileSessionSummary = {
  readonly present: boolean;
  readonly expiresAt: string | null;
  readonly sessionBinding: string | null;
};

function isOpaqueToken(value: string | null): value is string {
  return typeof value === "string" && value.length >= 20;
}

function isSessionBinding(value: unknown): value is string {
  return typeof value === "string" && value.length >= 16 && value.length <= 512;
}

function isMetadata(value: unknown): value is StoredSessionMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<StoredSessionMetadata>;
  return candidate.format === FORMAT_VERSION
    && typeof candidate.issuedAt === "number"
    && Number.isFinite(candidate.issuedAt)
    && candidate.issuedAt > 0
    && (candidate.expiresIn === null
      || (typeof candidate.expiresIn === "number" && Number.isFinite(candidate.expiresIn) && candidate.expiresIn >= 0))
    && (candidate.scope === null || typeof candidate.scope === "string")
    && isSessionBinding(candidate.sessionBinding);
}

async function clearSessionKeys(): Promise<void> {
  await SecureStore.deleteItemAsync(METADATA_KEY, secureOptions);
  await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY, secureOptions);
  await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY, secureOptions);
  await SecureStore.deleteItemAsync(ID_TOKEN_KEY, secureOptions);
}

export async function isCredentialStoreAvailable(): Promise<boolean> {
  return SecureStore.isAvailableAsync();
}

export async function writeStoredMobileSession(session: StoredMobileSession): Promise<StoredMobileSessionSummary> {
  if (!isOpaqueToken(session.accessToken) || !isOpaqueToken(session.refreshToken)) {
    throw new Error("OIDC session is missing required credentials.");
  }
  if (!Number.isFinite(session.issuedAt) || session.issuedAt <= 0
    || (session.expiresIn !== null && (!Number.isFinite(session.expiresIn) || session.expiresIn < 0))) {
    throw new Error("OIDC session metadata is invalid.");
  }
  const metadata: StoredSessionMetadata = {
    format: FORMAT_VERSION,
    issuedAt: session.issuedAt,
    expiresIn: session.expiresIn,
    scope: session.scope,
    sessionBinding: session.sessionBinding,
  };

  await SecureStore.deleteItemAsync(METADATA_KEY, secureOptions);
  try {
    await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, session.accessToken, secureOptions);
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, session.refreshToken, secureOptions);
    if (session.idToken) {
      await SecureStore.setItemAsync(ID_TOKEN_KEY, session.idToken, secureOptions);
    } else {
      await SecureStore.deleteItemAsync(ID_TOKEN_KEY, secureOptions);
    }
    await SecureStore.setItemAsync(METADATA_KEY, JSON.stringify(metadata), secureOptions);
    return summaryFromMetadata(metadata);
  } catch (error) {
    await clearSessionKeys();
    throw error;
  }
}

export async function readStoredMobileSession(): Promise<StoredMobileSession | null> {
  const serializedMetadata = await SecureStore.getItemAsync(METADATA_KEY, secureOptions);
  if (!serializedMetadata) {
    await clearSessionKeys();
    return null;
  }
  try {
    const metadata: unknown = JSON.parse(serializedMetadata);
    if (!isMetadata(metadata)) throw new Error("Stored OIDC metadata is invalid.");
    const accessToken = await SecureStore.getItemAsync(ACCESS_TOKEN_KEY, secureOptions);
    const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY, secureOptions);
    const idToken = await SecureStore.getItemAsync(ID_TOKEN_KEY, secureOptions);
    if (!isOpaqueToken(accessToken) || !isOpaqueToken(refreshToken)) {
      throw new Error("Stored OIDC credentials are incomplete.");
    }
    return {
      accessToken,
      refreshToken,
      idToken: isOpaqueToken(idToken) ? idToken : null,
      issuedAt: metadata.issuedAt,
      expiresIn: metadata.expiresIn,
      scope: metadata.scope,
      sessionBinding: metadata.sessionBinding,
    };
  } catch (error) {
    await clearSessionKeys();
    throw error;
  }
}

function summaryFromMetadata(metadata: StoredSessionMetadata): StoredMobileSessionSummary {
  const expiresAt = metadata.expiresIn === null
    ? null
    : new Date((metadata.issuedAt + metadata.expiresIn) * 1_000).toISOString();
  return { present: true, expiresAt, sessionBinding: metadata.sessionBinding };
}

export async function readStoredMobileSessionSummary(): Promise<StoredMobileSessionSummary> {
  const session = await readStoredMobileSession();
  if (!session) return { present: false, expiresAt: null, sessionBinding: null };
  return summaryFromMetadata({
    format: FORMAT_VERSION,
    issuedAt: session.issuedAt,
    expiresIn: session.expiresIn,
    scope: session.scope,
    sessionBinding: session.sessionBinding,
  });
}

export async function clearStoredMobileSession(): Promise<void> {
  await clearSessionKeys();
}
