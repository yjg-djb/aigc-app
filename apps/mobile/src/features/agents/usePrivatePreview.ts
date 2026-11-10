import { useLayoutEffect, useRef, useState } from "react";
import type { AgentImagePreview } from "../../shared/ai/agentClient/index.ts";

type PreviewValue = { owner: object; key: string; scope: PreviewScope; preview?: AgentImagePreview; error?: string };
type PreviewScope = {
  isCurrent(value: PreviewValue): boolean;
  consume(value: PreviewValue): boolean;
  publish(value: Omit<PreviewValue, "scope">): void;
  dispose(): void;
};

// One effect owns the mutable request lease. React snapshots remain immutable.
function createPreviewScope(notify: (value: PreviewValue) => void): PreviewScope {
  let active = true, current: PreviewValue | null = null;
  const scope: PreviewScope = {
    isCurrent: value => active && current === value,
    consume(value) { if (!scope.isCurrent(value)) return false; current = null; return true; },
    publish(value) {
      if (!active) return;
      // Fence queued events before React commits the replacement frame.
      current = { ...value, scope }; notify(current);
    },
    dispose() { active = false; current = null; },
  };
  return scope;
}

// One owner identity per account: a return to the studio connects a new client object for the same account, which
// used to drop the shown pixels and download them again (blank studio canvas, 2026-11-09). Different accounts never
// share an identity, so pixels still never cross accounts.
const accountOwners = new Map<string, object>();
function previewOwner(source: object | null): object | null {
  const accountId = source && "accountId" in source && typeof source.accountId === "string" ? source.accountId : null;
  if (!accountId) return source;
  let token = accountOwners.get(accountId);
  if (!token) { token = Object.freeze({ accountId }); accountOwners.set(accountId, token); }
  return token;
}

/** View-owned bytes: renew before expiry without blanking a valid frame. Never cache across owners (accounts). */
export function usePrivatePreview(source: object | null, key: string, read: (signal: AbortSignal) => Promise<AgentImagePreview>, errorText: string) {
  const owner = previewOwner(source);
  const reader = useRef(read);
  const [attempt, setAttempt] = useState(0);
  const [value, setValue] = useState<PreviewValue | null>(null);
  const current = owner && value?.owner === owner && value.key === key ? value : null;
  const latest = useRef(current);
  if (value && !current) setValue(null);
  // Only committed renders may change a live renewal's reader or retained frame.
  // Keep this ahead of the lifecycle effect so retries use the committed snapshot.
  useLayoutEffect(() => { reader.current = read; latest.current = current; }, [read, current]);
  useLayoutEffect(() => {
    if (!owner || !key) return;
    const abort = new AbortController();
    const scope = createPreviewScope(setValue), publish = scope.publish;
    let live = true, deadline = 0, transientRetries = 0, gateRetries = 0, renew: ReturnType<typeof setTimeout> | undefined, expiry: ReturnType<typeof setTimeout> | undefined;
    // Manual refresh may start a new effect, but never grants a new lifetime to
    // the current pixels. Keep their original hard deadline while replacement loads.
    const retained = latest.current;
    if (retained?.owner === owner && retained.key === key && retained.preview) {
      deadline = Date.parse(retained.preview.expiresAt);
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        // The retained pixels keep their deadline, but events belong to this effect.
        publish({ owner, key, preview: retained.preview });
        expiry = setTimeout(() => publish({ owner, key, error: errorText }), remaining);
      } else publish({ owner, key, error: errorText });
    }
    async function load() {
      try {
        const preview = await reader.current(abort.signal);
        if (!live) return;
        const nextDeadline = Date.parse(preview.expiresAt);
        const remaining = nextDeadline - Date.now();
        if (!Number.isFinite(remaining) || remaining <= 0) throw Error("IMAGE_EXPIRED");
        clearTimeout(expiry);
        transientRetries = 0; gateRetries = 0;
        publish({ owner: owner!, key, preview });
        // Keep the hard authorization deadline even if renewal hangs or fails.
        expiry = setTimeout(() => publish({ owner: owner!, key, error: errorText }), remaining);
        // A source with a fixed expiry cannot be renewed indefinitely; avoid a request burst.
        if (nextDeadline > deadline && remaining > 2_000) {
          renew = setTimeout(() => { void load(); }, remaining - Math.min(10_000, remaining / 5));
        }
        deadline = nextDeadline;
      } catch (error) {
        if (!live) return;
        const kind = error && typeof error === "object" && "kind" in error ? error.kind : null;
        const code = error && typeof error === "object" && "code" in error ? error.code : null;
        if (kind === "cancelled" && code === "SCREEN_NOT_ACTIVE" && gateRetries++ < 3) {
          // The screen's request gate was closed for a moment (it reopens in the parent's effect, after this one):
          // not a failed image. Keep any still-valid frame and read again shortly.
          renew = setTimeout(() => { void load(); }, 300);
          return;
        }
        if (["network", "timeout", "offline"].includes(String(kind)) && deadline > Date.now()) {
          // A brief connection loss may keep only the still-authorized frame, never past expiry.
          if (transientRetries++ === 0 && deadline - Date.now() > 2_000) renew = setTimeout(() => { void load(); }, 2_000);
          return;
        }
        // Rejected authorization or an invalid result invalidates private pixels immediately.
        clearTimeout(expiry); publish({ owner: owner!, key, error: errorText });
      }
    }
    // Start after the commit: a parent screen reopens its request gate in its own layout effect, which runs after
    // this child's (display cards showed "重新加载图片" on iOS 33, 2026-11-10).
    void Promise.resolve().then(() => { if (live) return load(); });
    return () => { live = false; scope.dispose(); abort.abort(); clearTimeout(renew); clearTimeout(expiry); };
  }, [owner, key, attempt, errorText]);
  return { preview: current?.preview, error: current?.error, loading: !!owner && !!key && !current,
    retry: () => {
      // A queued event must not borrow a later account, frame or retry attempt.
      if (!current || latest.current !== current || !current.scope.consume(current)) return;
      setValue(value => value?.owner === owner && value.key === key && value.preview && Date.parse(value.preview.expiresAt) > Date.now() ? value : null);
      setAttempt(value => value + 1);
    },
    onImageError: () => {
      if (current?.preview && latest.current === current && current.scope.isCurrent(current)) current.scope.publish({ owner: current.owner, key, error: errorText });
    } };
}
