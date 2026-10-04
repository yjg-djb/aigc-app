import { useLayoutEffect, useRef, useState } from "react";
import type { AgentImagePreview } from "../../shared/ai/agentClient/index.ts";

/** View-owned bytes: renew before expiry without blanking a valid frame. Never cache across owners. */
export function usePrivatePreview(owner: object | null, key: string, read: (signal: AbortSignal) => Promise<AgentImagePreview>, errorText: string) {
  const reader = useRef(read);
  const [attempt, setAttempt] = useState(0);
  const [value, setValue] = useState<{ owner: object; key: string; preview?: AgentImagePreview; error?: string } | null>(null);
  const current = owner && value?.owner === owner && value.key === key ? value : null;
  const latest = useRef(current);
  if (value && !current) setValue(null);
  // Only committed renders may change a live renewal's reader or retained frame.
  // Keep this ahead of the lifecycle effect so retries use the committed snapshot.
  useLayoutEffect(() => { reader.current = read; latest.current = current; }, [read, current]);
  useLayoutEffect(() => {
    if (!owner || !key) return;
    const abort = new AbortController();
    let live = true, deadline = 0, transientRetries = 0, renew: ReturnType<typeof setTimeout> | undefined, expiry: ReturnType<typeof setTimeout> | undefined;
    // Manual refresh may start a new effect, but never grants a new lifetime to
    // the current pixels. Keep their original hard deadline while replacement loads.
    const retained = latest.current;
    if (retained?.owner === owner && retained.key === key && retained.preview) {
      deadline = Date.parse(retained.preview.expiresAt);
      const remaining = deadline - Date.now();
      if (remaining > 0) expiry = setTimeout(() => setValue({ owner, key, error: errorText }), remaining);
      else setValue({ owner, key, error: errorText });
    }
    async function load() {
      try {
        const preview = await reader.current(abort.signal);
        if (!live) return;
        const nextDeadline = Date.parse(preview.expiresAt);
        const remaining = nextDeadline - Date.now();
        if (!Number.isFinite(remaining) || remaining <= 0) throw Error("IMAGE_EXPIRED");
        clearTimeout(expiry);
        transientRetries = 0;
        setValue({ owner: owner!, key, preview });
        // Keep the hard authorization deadline even if renewal hangs or fails.
        expiry = setTimeout(() => setValue({ owner: owner!, key, error: errorText }), remaining);
        // A source with a fixed expiry cannot be renewed indefinitely; avoid a request burst.
        if (nextDeadline > deadline && remaining > 2_000) {
          renew = setTimeout(() => { void load(); }, remaining - Math.min(10_000, remaining / 5));
        }
        deadline = nextDeadline;
      } catch (error) {
        if (!live) return;
        const kind = error && typeof error === "object" && "kind" in error ? error.kind : null;
        if (["network", "timeout", "offline"].includes(String(kind)) && deadline > Date.now()) {
          // A brief connection loss may keep only the still-authorized frame, never past expiry.
          if (transientRetries++ === 0 && deadline - Date.now() > 2_000) renew = setTimeout(() => { void load(); }, 2_000);
          return;
        }
        // Rejected authorization or an invalid result invalidates private pixels immediately.
        clearTimeout(expiry); setValue({ owner: owner!, key, error: errorText });
      }
    }
    void load();
    return () => { live = false; abort.abort(); clearTimeout(renew); clearTimeout(expiry); };
  }, [owner, key, attempt, errorText]);
  return { preview: current?.preview, error: current?.error, loading: !!owner && !!key && !current,
    retry: () => {
      setValue(value => value?.owner === owner && value.key === key && value.preview && Date.parse(value.preview.expiresAt) > Date.now() ? value : null);
      setAttempt(value => value + 1);
    },
    onImageError: () => { if (owner && key) setValue({ owner, key, error: errorText }); } };
}
