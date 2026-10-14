import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

type Notice = { readonly kind: "status" | "error"; readonly message: string } | null;

/** Console master-detail layout: queue on the left, the open item pinned on the right (stacked and scrolled into view on narrow screens). */
export function ManagementSplitView({ list, detail, detailKey, detailTitle, onCloseDetail, notice }: {
  list: ReactNode; detail: ReactNode | null; detailKey: string | null; detailTitle: string; onCloseDetail: () => void; notice: Notice;
}) {
  const detailRef = useRef<HTMLElement>(null);
  useEffect(() => { if (detailKey && !(typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1280px)").matches)) detailRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }); }, [detailKey]);
  return <div className={`grid gap-5 ${detail ? "xl:grid-cols-[minmax(0,1fr)_480px]" : ""}`}>
    <div className="min-w-0 space-y-4">{list}</div>
    {detail && <aside ref={detailRef} aria-label={detailTitle} className="min-w-0 space-y-4 xl:sticky xl:top-[96px] xl:max-h-[calc(100vh-112px)] xl:self-start xl:overflow-y-auto">
      <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3">
        <h2 className="text-[15px] font-semibold text-slate-900">{detailTitle}</h2>
        <button type="button" onClick={onCloseDetail} aria-label={`关闭${detailTitle}`} className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"><X size={16} aria-hidden="true" /></button>
      </div>
      {detail}
    </aside>}
    {notice && <p role={notice.kind === "error" ? "alert" : "status"} aria-live={notice.kind === "status" ? "polite" : undefined}
      className={`fixed bottom-6 right-6 z-40 max-w-sm rounded-lg px-4 py-3 text-[14px] shadow-lg ${notice.kind === "error" ? "bg-rose-50 text-rose-800 ring-1 ring-rose-200" : "bg-slate-900 text-white"}`}>{notice.message}</p>}
  </div>;
}
