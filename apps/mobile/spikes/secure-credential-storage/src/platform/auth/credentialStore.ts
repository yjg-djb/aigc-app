import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const SESSION_KEY = "m2.secure-session.v1";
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
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session), secureOptions);
  return { present: true, verified: true, account, createdAt: session.createdAt };
}

export async function readCredentialSummary(): Promise<CredentialSummary> {
  const serialized = await SecureStore.getItemAsync(SESSION_KEY, secureOptions);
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
  await SecureStore.deleteItemAsync(SESSION_KEY, secureOptions);
  return readCredentialSummary();
}
