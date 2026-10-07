import { useContext, useLayoutEffect, useRef, useState } from "react";
import { ScreenFocusContext } from "../navigation/ScreenFocus.tsx";
import { useConsumerMedia } from "../media/consumerMediaRuntime.tsx";
import { SharePreparationError, type ShareChannel, type ShareTarget } from "./sharingContract.ts";
import { mediaCopy } from "../../shared/messages/media.zh-CN.ts";

export function useShareAction(visible: boolean, target?: ShareTarget) {
  const { sharing } = useConsumerMedia();
  const active = useContext(ScreenFocusContext);
  const identity = JSON.stringify(target ?? null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState({ visible, active, identity, sharing });
  if (scope.visible !== visible || scope.active !== active || scope.identity !== identity || scope.sharing !== sharing) {
    setScope({ visible, active, identity, sharing }); setBusy(false); setNotice("");
  }
  const owner = useRef<AbortController | null>(null);
  const enabled = useRef(false);
  useLayoutEffect(() => {
    enabled.current = visible && active;
    return () => { enabled.current = false; const prior = owner.current; owner.current = null; prior?.abort(); };
  }, [visible, active, identity, sharing]);
  const run = async (channel: ShareChannel) => {
    if (!enabled.current || owner.current) return;
    if (!target) { setNotice(mediaCopy.share.configuration); return; }
    if (target.kind === "private") { setNotice(mediaCopy.share.private); return; }
    if (!sharing) { setNotice(mediaCopy.share.unavailable); return; }
    const attempt = new AbortController(); owner.current = attempt;
    setBusy(true); setNotice(mediaCopy.share.busy);
    try {
      const payload = await sharing.prepare(target);
      if (owner.current !== attempt || !enabled.current || attempt.signal.aborted) return;
      const result = await sharing.perform(channel, payload, attempt.signal);
      if (owner.current !== attempt || !enabled.current || attempt.signal.aborted) return;
      setNotice(result.status === "cancelled" ? "" : result.status === "failed" ? mediaCopy.share[result.code]
        : result.status === "handed-off" ? mediaCopy.share.handedOff : mediaCopy.share[result.status]);
    } catch (error) {
      if (owner.current === attempt && enabled.current && !attempt.signal.aborted) setNotice(error instanceof SharePreparationError ? mediaCopy.share[error.code] : mediaCopy.share.failed);
    } finally {
      if (owner.current === attempt) { owner.current = null; setBusy(false); }
    }
  };
  return { notice, busy, run };
}
