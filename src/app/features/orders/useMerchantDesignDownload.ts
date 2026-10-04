import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { getCurrentSession, onAuthStateChange } from "../../services/identity";
import { managementPathDomain } from "../../services/identityConfiguration";
import { readMerchantDesign, saveMerchantDesign } from "./merchantDesignDownloadApi";

type DownloadOperation = { stop: AbortController; dispose: () => void };
const cancelledMessage = "读取已取消或超时，请核对当前登录与订单后重试。";

export function useMerchantDesignDownload(itemId: string, eligible: boolean) {
  const scope = useMemo(() => ({ itemId, eligible }), [itemId, eligible]);
  const activeScope = useRef<typeof scope | null>(null);
  const pending = useRef<DownloadOperation | null>(null);
  const [snapshot, setSnapshot] = useState({ scope, busy: false, message: "" });

  useLayoutEffect(() => {
    activeScope.current = scope;
    return () => {
      // Settle this scope before hiding it, so Suspense can later restore an idle view.
      // The scoped snapshot keeps its cancellation message out of any replacement item.
      pending.current?.stop.abort();
      activeScope.current = null;
    };
  }, [scope]);

  const download = async () => {
    if (!eligible || activeScope.current !== scope || pending.current) return;
    const stop = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => unknown) | undefined;
    let disposed = false;
    const operation: DownloadOperation = { stop, dispose: () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timeout);
      unsubscribe?.();
      stop.signal.removeEventListener("abort", aborted);
    } };
    const owns = () => activeScope.current === scope && pending.current === operation;
    const finish = (message: string) => {
      const current = owns();
      operation.dispose();
      if (pending.current === operation) pending.current = null;
      if (current) setSnapshot({ scope, busy: false, message });
    };
    const aborted = () => finish(cancelledMessage);
    const check = () => {
      if (!owns() || managementPathDomain(window.location.pathname) !== "store") stop.abort();
      stop.signal.throwIfAborted();
    };
    pending.current = operation;
    setSnapshot({ scope, busy: true, message: "" });
    stop.signal.addEventListener("abort", aborted, { once: true });
    try {
      unsubscribe = onAuthStateChange(() => stop.abort());
      // A synchronous identity notification may have cancelled during subscription.
      if (stop.signal.aborted) { unsubscribe(); return; }
      timeout = setTimeout(() => stop.abort(), 30_000);
      const session = await getCurrentSession();
      check();
      if (!session || session.user.app_metadata.role !== "merchant" || session.assuranceLevel !== "aal2") throw Error("下载需要店铺账号及双重验证，请重新登录。");
      const result = await readMerchantDesign(itemId, {
        accessToken: session.access_token,
        isCurrent: () => owns() && !stop.signal.aborted && managementPathDomain(window.location.pathname) === "store",
      }, stop.signal);
      check();
      saveMerchantDesign(result);
      finish("已发起下载，请查看浏览器下载记录。");
    } catch (error) {
      if (owns()) finish(stop.signal.aborted ? cancelledMessage : error instanceof Error ? error.message : "下载失败，请重试。");
    } finally {
      // A provider that ignores abort may settle late; it can clean up only its own resources.
      operation.dispose();
    }
  };

  const current = snapshot.scope === scope ? snapshot : { busy: false, message: "" };
  return { busy: current.busy, message: current.message, download };
}
