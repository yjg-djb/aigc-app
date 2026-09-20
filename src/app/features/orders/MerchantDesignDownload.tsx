import { useEffect, useRef, useState } from "react";
import { getCurrentSession, onAuthStateChange } from "../../services/identity";
import { managementPathDomain } from "../../services/identityConfiguration";
import { readMerchantDesign, saveMerchantDesign } from "./merchantDesignDownloadApi";

export function MerchantDesignDownload({ itemId, productName, eligible }: { itemId: string; productName: string; eligible: boolean }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; pending.current?.abort(); }; }, []);
  useEffect(() => () => { pending.current?.abort(); }, [itemId, eligible]);
  const download = async () => {
    if (!eligible || pending.current) return;
    const stop = new AbortController(); pending.current = stop;
    setBusy(true); setMessage("");
    const unsubscribe = onAuthStateChange(() => stop.abort());
    const timeout = setTimeout(() => stop.abort(), 30_000);
    try {
      const session = await getCurrentSession();
      stop.signal.throwIfAborted();
      if (managementPathDomain(window.location.pathname) !== "store" || !session || session.user.app_metadata.role !== "merchant" || session.assuranceLevel !== "aal2") throw Error("下载需要店铺账号及双重验证，请重新登录。");
      const result = await readMerchantDesign(itemId, { accessToken: session.access_token, isCurrent: () => !stop.signal.aborted }, stop.signal);
      stop.signal.throwIfAborted();
      saveMerchantDesign(result); setMessage("已发起下载，请查看浏览器下载记录。");
    } catch (error) {
      if (mounted.current) setMessage(stop.signal.aborted ? "读取已取消或超时，请核对当前登录与订单后重试。" : error instanceof Error ? error.message : "下载失败，请重试。");
    } finally {
      clearTimeout(timeout); unsubscribe();
      if (pending.current === stop) { pending.current = null; if (mounted.current) setBusy(false); }
    }
  };
  return <div className="mt-2 min-w-0">
    <button type="button" disabled={!eligible || busy} aria-label={`下载${productName}的生产图`} onClick={() => void download()} className="min-h-11 rounded-lg bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "正在读取生产图…" : "下载定制生产图"}</button>
    {!eligible && <p className="mt-1 text-sm text-slate-600">付款完成且订单可履约时，才能读取生产图。</p>}
    {message && <p role="status" className="mt-1 break-words text-sm text-slate-700">{message}</p>}
  </div>;
}
