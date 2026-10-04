import { useMerchantDesignDownload } from "./useMerchantDesignDownload";

export function MerchantDesignDownload({ itemId, productName, eligible }: { itemId: string; productName: string; eligible: boolean }) {
  const { busy, message, download } = useMerchantDesignDownload(itemId, eligible);
  return <div className="mt-2 min-w-0">
    <button type="button" disabled={!eligible || busy} aria-label={`下载${productName}的生产图`} onClick={() => void download()} className="min-h-11 rounded-lg bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "正在读取生产图…" : "下载定制生产图"}</button>
    {!eligible && <p className="mt-1 text-sm text-slate-600">付款完成且订单可履约时，才能读取生产图。</p>}
    {message && <p role="status" className="mt-1 break-words text-sm text-slate-700">{message}</p>}
  </div>;
}
