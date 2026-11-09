/** Short-lived cache of the AI service's read-mostly answers (2026-11-09).
 *
 * Every return to the studio built a new agent client and re-read the same unchanged answers (session, policies,
 * confirmations, sources, capabilities, purchase product): ~15-25 requests per tab switch, which tripped the server's
 * 180/min rate limit (43 refusals at 21:00) and blanked the studio. Answers listed here are reused for 30 s.
 *
 * Bounds: successful responses only; per account (the key carries the account or session scope); never task state,
 * progress, history, drafts or task lists; never images; cleared by any write through these clients (create, confirm,
 * cancel, delete, submit, purchase), so an action is always followed by fresh reads. Memory only. */
const TTL_MS = 30_000;
const LIMIT = 200;
const entries = new Map<string, { readonly at: number; readonly data: unknown }>();

// Only answers that do not change while the app is open. Confirmations, source lists and display profiles are not
// listed: a submission must see a revocation at once and a saved or removed work must show at once. Display-only
// confirmation readers opt in per call (`recent`).
const CACHEABLE = /^\/api\/ai\/(?:agent-tasks\/(?:session|policies)$|display-vehicles(?:\/|$)|vehicle-product\/capability$|wearable\/capability$|system-models(?:\?|$))/u;

export function agentReadCacheable(path: string): boolean { return CACHEABLE.test(path); }

export function cachedAgentRead(key: string): { readonly data: unknown } | null {
  const entry = entries.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) { entries.delete(key); return null; }
  return { data: entry.data };
}

export function rememberAgentRead(key: string, data: unknown) {
  entries.delete(key);
  entries.set(key, { at: Date.now(), data });
  while (entries.size > LIMIT) entries.delete(entries.keys().next().value!);
}

/** Any write may change what these answers say. */
export function clearAgentReads() { entries.clear(); }
