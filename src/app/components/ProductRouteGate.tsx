import { ChevronLeft, PackageSearch, RefreshCw } from "lucide-react";

type ProductRouteGateProps = {
  loading: boolean;
  onBack: () => void;
  onRetry: () => Promise<void>;
  unavailable: boolean;
};

export function ProductRouteGate({
  loading,
  onBack,
  onRetry,
  unavailable,
}: ProductRouteGateProps) {
  const title = loading
    ? "正在查找商品"
    : unavailable ? "商品目录暂时无法读取" : "商品不存在或已下架";
  const description = loading
    ? "正在从当前商品目录恢复详情"
    : unavailable
      ? "请检查网络后重试，系统没有使用演示商品替代"
      : "该链接对应的商品可能已停止展示，请返回市场查看其他商品";

  return (
    <div className="flex h-full flex-col bg-[#F7F8FB] px-5 pb-8 pt-11" aria-live="polite">
      <button
        type="button"
        onClick={onBack}
        className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200"
        aria-label="返回上一页"
      >
        <ChevronLeft size={20} />
      </button>
      <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-[22px] bg-white text-slate-700 shadow-sm ring-1 ring-slate-200">
          {loading
            ? <RefreshCw size={26} className="animate-spin text-blue-600" />
            : <PackageSearch size={27} />}
        </div>
        <h1 className="text-[20px] font-extrabold text-slate-950">{title}</h1>
        <p className="mt-2 max-w-[280px] text-[13px] font-medium leading-6 text-slate-500">
          {description}
        </p>
        {!loading && unavailable && (
          <button
            type="button"
            onClick={() => void onRetry()}
            className="mt-6 min-h-11 rounded-full bg-slate-950 px-6 text-[13px] font-extrabold text-white active:scale-[0.98]"
          >
            重新读取商品
          </button>
        )}
      </div>
    </div>
  );
}
