const EXPIRING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function getStoreQualificationState(store, now = Date.now()) {
  const expiresAt = Date.parse(String(store?.qualification_expires_at || ""));
  if (!Number.isFinite(expiresAt)) return "missing";
  if (expiresAt <= now) return "expired";
  if (expiresAt <= now + EXPIRING_WINDOW_MS) return "expiring";
  return "current";
}

export function isStoreQualificationCurrent(store, now = Date.now()) {
  return store?.status === "active" && ["current", "expiring"].includes(getStoreQualificationState(store, now));
}
