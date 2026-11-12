const ACCESS_TOKEN_KEY = "ido.session.access-token.v1";
const REFRESH_TOKEN_KEY = "ido.session.refresh-token.v1";
const ID_TOKEN_KEY = "ido.session.id-token.v1";
const METADATA_KEY = "ido.session.metadata.v1";
const FORMAT_VERSION = 2;

type StoredSessionMetadata = {
  readonly format: typeof FORMAT_VERSION;
  readonly issuedAt: number;
  readonly expiresIn: number | null;
  readonly scope: string | null;
  readonly sessionBinding: string;
  readonly browserLogoutRequired?: boolean;
};

export type StoredMobileSession = {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly idToken: string | null;
  readonly issuedAt: number;
  readonly expiresIn: number | null;
  readonly scope: string | null;
  readonly sessionBinding: string;
  readonly browserLogoutRequired?: boolean;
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
    && (candidate.browserLogoutRequired === undefined || typeof candidate.browserLogoutRequired === "boolean")
    && isSessionBinding(candidate.sessionBinding);
}

export type StoredSessionMatch = Pick<StoredMobileSession, "sessionBinding" | "refreshToken">;
export type CredentialStorageBackend = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};
export class StoredSessionConflictError extends Error {
  readonly code = "STORED_SESSION_CHANGED";
  constructor() {
    super("The stored session no longer matches this operation.");
    this.name = "StoredSessionConflictError";
  }
}
export class StoredSessionInvalidError extends Error {
  readonly code = "STORED_SESSION_INVALID";
  constructor() {
    super("Stored session data is invalid or incomplete.");
    this.name = "StoredSessionInvalidError";
  }
}

/** One secure-store owner serializes whole records, validation and failure cleanup. */
export function createCredentialSessionStore(storage: CredentialStorageBackend) {
  let tail: Promise<void> = Promise.resolve();
  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation);
    // The caller receives the rejection; queue scheduling alone recovers for later cleanup.
    tail = result.then(() => undefined, () => undefined);
    return result;
  }
  async function match(expected: StoredSessionMatch | null | undefined): Promise<void> {
    if (expected === undefined) return;
    const current = await readSession();
    const changed = expected === null
      ? current !== null
      : !current || current.sessionBinding !== expected.sessionBinding || current.refreshToken !== expected.refreshToken;
    if (changed) throw new StoredSessionConflictError();
  }
  function snapshotMatch(expected: StoredSessionMatch | null | undefined) {
    return expected == null ? expected : { sessionBinding: expected.sessionBinding, refreshToken: expected.refreshToken };
  }

  async function clearSessionKeys(): Promise<void> {
    await storage.deleteItemAsync(METADATA_KEY);
    await storage.deleteItemAsync(ACCESS_TOKEN_KEY);
    await storage.deleteItemAsync(REFRESH_TOKEN_KEY);
    await storage.deleteItemAsync(ID_TOKEN_KEY);
  }

  async function writeSession(session: StoredMobileSession): Promise<StoredMobileSessionSummary> {
    if (!isOpaqueToken(session.accessToken) || !isOpaqueToken(session.refreshToken)) {
      throw new Error("OIDC session is missing required credentials.");
    }
    if (!isSessionBinding(session.sessionBinding) || (session.scope !== null && typeof session.scope !== "string")
      || (session.browserLogoutRequired !== undefined && typeof session.browserLogoutRequired !== "boolean")
      || !Number.isFinite(session.issuedAt) || session.issuedAt <= 0
      || (session.expiresIn !== null && (!Number.isFinite(session.expiresIn) || session.expiresIn < 0))) {
      throw new Error("OIDC session metadata is invalid.");
    }
    const metadata: StoredSessionMetadata = {
      format: FORMAT_VERSION,
      issuedAt: session.issuedAt,
      expiresIn: session.expiresIn,
      scope: session.scope,
      sessionBinding: session.sessionBinding,
      ...(session.browserLogoutRequired === undefined ? {} : { browserLogoutRequired: session.browserLogoutRequired }),
    };

    const summary = summaryFromMetadata(metadata);
    await storage.deleteItemAsync(METADATA_KEY);
    try {
      await storage.setItemAsync(ACCESS_TOKEN_KEY, session.accessToken);
      await storage.setItemAsync(REFRESH_TOKEN_KEY, session.refreshToken);
      if (session.idToken) {
        await storage.setItemAsync(ID_TOKEN_KEY, session.idToken);
      } else {
        await storage.deleteItemAsync(ID_TOKEN_KEY);
      }
      await storage.setItemAsync(METADATA_KEY, JSON.stringify(metadata));
      return summary;
    } catch (error) {
      await clearSessionKeys();
      throw error;
    }
  }

  async function readSession(): Promise<StoredMobileSession | null> {
    const serializedMetadata = await storage.getItemAsync(METADATA_KEY);
    if (!serializedMetadata) {
      await clearSessionKeys();
      return null;
    }
    let metadata: unknown;
    try { metadata = JSON.parse(serializedMetadata); } catch {
      await clearSessionKeys();
      throw new StoredSessionInvalidError();
    }
    if (!isMetadata(metadata)) {
      await clearSessionKeys();
      throw new StoredSessionInvalidError();
    }
    // A native read rejection is not evidence of corrupt credentials. For example,
    // Keychain may be temporarily inaccessible while the device is locked.
    const accessToken = await storage.getItemAsync(ACCESS_TOKEN_KEY);
    const refreshToken = await storage.getItemAsync(REFRESH_TOKEN_KEY);
    const idToken = await storage.getItemAsync(ID_TOKEN_KEY);
    if (!isOpaqueToken(accessToken) || !isOpaqueToken(refreshToken)) {
      await clearSessionKeys();
      throw new StoredSessionInvalidError();
    }
    return {
      accessToken,
      refreshToken,
      idToken: isOpaqueToken(idToken) ? idToken : null,
      issuedAt: metadata.issuedAt,
      expiresIn: metadata.expiresIn,
      scope: metadata.scope,
      sessionBinding: metadata.sessionBinding,
      ...(metadata.browserLogoutRequired === undefined ? {} : { browserLogoutRequired: metadata.browserLogoutRequired }),
    };
  }

  function summaryFromMetadata(metadata: StoredSessionMetadata): StoredMobileSessionSummary {
    const expiresAt = metadata.expiresIn === null
      ? null
      : new Date((metadata.issuedAt + metadata.expiresIn) * 1_000).toISOString();
    return { present: true, expiresAt, sessionBinding: metadata.sessionBinding };
  }

  async function readSummary(): Promise<StoredMobileSessionSummary> {
    const session = await readSession();
    if (!session) return { present: false, expiresAt: null, sessionBinding: null };
    return summaryFromMetadata({
      format: FORMAT_VERSION,
      issuedAt: session.issuedAt,
      expiresIn: session.expiresIn,
      scope: session.scope,
      sessionBinding: session.sessionBinding,
      ...(session.browserLogoutRequired === undefined ? {} : { browserLogoutRequired: session.browserLogoutRequired }),
    });
  }

  async function clearSession(): Promise<void> {
    await clearSessionKeys();
  }

  return {
    writeStoredMobileSession(session: StoredMobileSession, expected?: StoredSessionMatch | null): Promise<StoredMobileSessionSummary> {
      const captured = { ...session }, original = snapshotMatch(expected);
      return serial(async () => { await match(original); return writeSession(captured); });
    },
    readStoredMobileSession: () => serial(readSession),
    readStoredMobileSessionSummary: () => serial(readSummary),
    clearStoredMobileSession(expected?: StoredSessionMatch | null): Promise<void> {
      const original = snapshotMatch(expected);
      return serial(async () => { await match(original); await clearSession(); });
    },
  };
}
