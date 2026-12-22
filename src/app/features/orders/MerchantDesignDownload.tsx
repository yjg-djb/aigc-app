import { useMerchantDesignDownload } from "./useMerchantDesignDownload";

export function MerchantDesignDownload({ itemId, productName, eligible }: { itemId: string; productName: string; eligible: boolean }) {
  const { busy, message, download } = useMerchantDesignDownload(itemId, eligible);
  return <div className="mt-2 min-w-0">
    <button type="button" disabled={!eligible || busy} aria-label={`下载${productName}的生产图`} onClick={() => void download()} className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "正在读取生产图…" : "下载定制生产图"}</button>
    {!eligible && <p className="mt-1 text-xs text-slate-500">付款完成且订单可履约时，才能读取生产图。</p>}
    {message && <p role="status" className="mt-1 break-words text-xs text-slate-600">{message}</p>}
  </div>;
}
