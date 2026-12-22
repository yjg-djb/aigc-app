/** The minimal port lets lifecycle tests exercise real control logic with a controlled native boundary.
 * It is not a substitute for native playback, decoder, audio-focus or performance acceptance.
 */
export interface FeedPlayerPort {
  replaceAsync(source: { uri: string; useCaching: boolean }): Promise<void>;
  play(): void;
  pause(): void;
  addListener(name: "statusChange", callback: (event: { status: string }) => void): { remove(): void };
}
export function createFeedPlayback(player: FeedPlayerPort, uri: string, initiallyPlaying: boolean, onError: () => void, timeoutMs = 20_000) {
  let live = true;
  let failed = false;
  let ready = false;
  let desired = initiallyPlaying;
  let actual = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listener: { remove(): void } | undefined;
  const clearDeadline = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  const fail = () => {
    if (!live || failed) return;
    failed = true;
    ready = false;
    clearDeadline();
    try { player.pause(); } catch { onError(); return; }
    actual = false;
    onError();
  };
  const waiting = () => {
    if (!live || failed || !desired || ready || timer !== undefined) return;
    timer = setTimeout(fail, timeoutMs);
  };
  const apply = () => {
    if (!live || failed) return;
    const next = desired && ready;
    if (actual === next) return;
    try { if (next) player.play(); else player.pause(); actual = next; }
    catch { fail(); }
  };
  try {
    player.pause();
    listener = player.addListener("statusChange", event => {
      if (!live || failed) return;
      if (event.status === "error") { fail(); return; }
      if (event.status === "readyToPlay") {
        ready = true; clearDeadline(); apply();
      } else if (event.status === "loading") {
        ready = false; apply(); waiting();
      }
    });
    waiting();
    void player.replaceAsync({ uri, useCaching: true }).catch(fail);
    // A resolved replaceAsync is not first-frame/readiness evidence. Wait for readyToPlay.
  } catch { fail(); }
  return {
    setPlaying(value: boolean) {
      desired = value;
      if (desired) waiting();
      else clearDeadline();
      apply();
    },
    dispose(): boolean {
      if (!live) return true;
      live = false; clearDeadline();
      let clean = true;
      try { player.pause(); } catch { clean = false; }
      try { listener?.remove(); } catch { clean = false; }
      return clean; // Cleanup failures are observable to the caller, never treated as success.
    },
  };
}
