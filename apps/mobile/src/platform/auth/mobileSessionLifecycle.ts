export type MobileIdentityOperation = "bootstrap" | "verify" | "sign-in" | "refresh" | "sign-out" | "change-password";
export type MobileIdentityLease = { readonly operation: MobileIdentityOperation };

/** Read observations may be superseded; operations that change credentials must finish serially. */
export function createMobileSessionLifecycle() {
  let mounted = false, latest: MobileIdentityLease | null = null;
  const records = new WeakMap<MobileIdentityLease, { pending: boolean; cleanups: Set<() => void> }>();
  const current = (lease: MobileIdentityLease) => mounted && latest === lease;
  function clean(lease: MobileIdentityLease | null) {
    const record = lease ? records.get(lease) : null;
    if (!record) return;
    record.pending = false; for (const cleanup of record.cleanups) cleanup(); record.cleanups.clear();
  }
  return {
    mount() { clean(latest); latest = null; mounted = true; },
    begin(operation: MobileIdentityOperation): MobileIdentityLease | null {
      if (!mounted || latest && records.get(latest)?.pending && !["bootstrap", "verify"].includes(latest.operation)) return null;
      clean(latest); const lease = Object.freeze({ operation }); latest = lease; records.set(lease, { pending: true, cleanups: new Set() }); return lease;
    },
    current,
    own(lease: MobileIdentityLease, cleanup: () => void) {
      const record = records.get(lease);
      if (!current(lease) || !record?.pending) cleanup(); else record.cleanups.add(cleanup);
    },
    finish(lease: MobileIdentityLease) { if (!current(lease)) return false; clean(lease); return true; },
    unmount() { mounted = false; clean(latest); latest = null; },
  };
}
