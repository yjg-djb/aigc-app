import {
  createClient,
  isAuthRetryableFetchError,
  type AuthChangeEvent,
  type Session,
  type User,
} from "@supabase/supabase-js";
import type { Database } from "../types/database";
import {
  setApiAccessTokenProvider,
  setApiSessionRecoveryProvider,
} from "./api";

export type AuthSession = Session;
export type AuthUser = User;
export type TotpEnrollment = {
  factorId: string;
  qrCode: string;
  secret: string;
};

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
const LOCAL_AUTH_INVALIDATION_KEY = "ido.auth.local-session-invalidated";
let localAuthSessionInvalidated = false;

export function isLocalAuthSessionInvalidated() {
  if (localAuthSessionInvalidated) return true;
  try {
    return typeof window !== "undefined"
      && window.sessionStorage.getItem(LOCAL_AUTH_INVALIDATION_KEY) === "1";
  } catch {
    return false;
  }
}

export function clearLocalAuthSessionInvalidation() {
  localAuthSessionInvalidated = false;
  try {
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(LOCAL_AUTH_INVALIDATION_KEY);
    }
  } catch {
    // The in-memory flag is still cleared when storage is unavailable.
  }
}

export function quarantineLocalAuthSession() {
  localAuthSessionInvalidated = true;
  try {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(LOCAL_AUTH_INVALIDATION_KEY, "1");
    }
  } catch {
    // The in-memory flag still protects the current runtime.
  }
}

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);

export const supabase = isSupabaseConfigured
  ? createClient<Database>(supabaseUrl!, supabasePublishableKey!, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        persistSession: true,
      },
    })
  : null;

export function isTransientAuthRecoveryError(error: unknown) {
  return error instanceof TypeError || isAuthRetryableFetchError(error);
}

function requireSupabase() {
  if (!supabase) {
    throw new Error("Supabase 尚未配置，请先填写公开项目地址和 Publishable Key");
  }
  return supabase;
}

export function initializeSupabaseAuth() {
  setApiAccessTokenProvider(async () => {
    if (!supabase || isLocalAuthSessionInvalidated()) return null;
    const { data, error } = await supabase.auth.getSession();
    if (error) return null;
    return data.session?.access_token ?? null;
  });
  setApiSessionRecoveryProvider(supabase ? async () => {
    if (isLocalAuthSessionInvalidated()) return null;
    const { data, error } = await supabase.auth.refreshSession();
    if (error) {
      if (isTransientAuthRecoveryError(error)) throw error;
      return null;
    }
    return data.session?.access_token ?? null;
  } : null);
}

export async function getCurrentSession(): Promise<Session | null> {
  if (isLocalAuthSessionInvalidated()) return null;
  const client = requireSupabase();
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function getCurrentUser(): Promise<User | null> {
  const client = requireSupabase();
  const { data, error } = await client.auth.getUser();
  if (error) throw error;
  return data.user;
}

export async function signInWithPassword(email: string, password: string) {
  const client = requireSupabase();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (data.session) clearLocalAuthSessionInvalidation();
  return data;
}

export async function signUpWithPassword(email: string, password: string, displayName?: string) {
  const client = requireSupabase();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: displayName ? { data: { display_name: displayName } } : undefined,
  });
  if (error) throw error;
  if (data.session) clearLocalAuthSessionInvalidation();
  return data;
}

export async function signOut() {
  const client = requireSupabase();
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) throw error;
}

export async function invalidateCurrentAuthSession() {
  quarantineLocalAuthSession();
  try {
    await signOut();
  } catch {
    // The API has already rejected this identity. Keep the tab quarantined even
    // when the remote logout endpoint is temporarily unreachable.
  }
}

export async function sendPasswordResetEmail(email: string) {
  const client = requireSupabase();
  const { error } = await client.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin,
  });
  if (error) throw error;
}

export async function updatePassword(password: string) {
  const client = requireSupabase();
  const { data, error } = await client.auth.updateUser({ password });
  if (error) throw error;
  return data.user;
}

const PROFILE_AVATAR_TYPES=new Map([
  ["image/jpeg","jpg"],
  ["image/png","png"],
  ["image/webp","webp"],
]);

export async function uploadProfileAvatar(file:File) {
  const client=requireSupabase();
  const extension=PROFILE_AVATAR_TYPES.get(file.type);
  if (!extension) throw new Error("头像仅支持 JPG、PNG 或 WebP");
  if (file.size<=0 || file.size>2*1024*1024) throw new Error("头像文件需小于 2 MB");
  const user=await getCurrentUser();
  if (!user) throw new Error("请先登录后再上传头像");
  const objectPath=`${user.id}/${crypto.randomUUID()}.${extension}`;
  const { error }=await client.storage.from("profile-avatars").upload(objectPath,file,{
    cacheControl:"3600",contentType:file.type,upsert:false,
  });
  if (error) throw error;
  const { data }=client.storage.from("profile-avatars").getPublicUrl(objectPath);
  return { objectPath,publicUrl:data.publicUrl };
}

export async function deleteProfileAvatar(objectPath:string) {
  const client=requireSupabase();
  const { error }=await client.storage.from("profile-avatars").remove([objectPath]);
  if (error) throw error;
}

export async function getMfaSecuritySnapshot() {
  const client = requireSupabase();
  const [factorsResult, assuranceResult] = await Promise.all([
    client.auth.mfa.listFactors(),
    client.auth.mfa.getAuthenticatorAssuranceLevel(),
  ]);
  if (factorsResult.error) throw factorsResult.error;
  if (assuranceResult.error) throw assuranceResult.error;

  return {
    allFactors: factorsResult.data.all,
    verifiedTotpFactors: factorsResult.data.totp,
    currentLevel: assuranceResult.data.currentLevel,
    nextLevel: assuranceResult.data.nextLevel,
  };
}

export async function beginTotpEnrollment(
  friendlyName = "IDO 管理员",
): Promise<TotpEnrollment> {
  const client = requireSupabase();
  const factors = await client.auth.mfa.listFactors();
  if (factors.error) throw factors.error;

  const unfinishedTotpFactors = factors.data.all.filter(
    factor => factor.factor_type === "totp" && factor.status === "unverified",
  );
  for (const factor of unfinishedTotpFactors) {
    const { error } = await client.auth.mfa.unenroll({ factorId: factor.id });
    if (error) throw error;
  }

  const { data, error } = await client.auth.mfa.enroll({
    factorType: "totp",
    issuer: "IDO",
    friendlyName: friendlyName.trim().slice(0, 64) || "IDO 管理员",
  });
  if (error) throw error;

  return {
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
  };
}

export async function verifyTotpFactor(factorId: string, code: string) {
  const client = requireSupabase();
  const { data, error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) throw error;
  return data;
}

export async function unenrollTotpFactor(factorId: string) {
  const client = requireSupabase();
  const { error } = await client.auth.mfa.unenroll({ factorId });
  if (error) throw error;
}

export function onAuthStateChange(
  callback: (event: AuthChangeEvent, session: Session | null) => void,
) {
  const client = requireSupabase();
  const { data } = client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      clearLocalAuthSessionInvalidation();
      callback(event, null);
      return;
    }
    callback(event, isLocalAuthSessionInvalidated() ? null : session);
  });
  return () => data.subscription.unsubscribe();
}
