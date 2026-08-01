import { ChevronLeft, ImageOff, RefreshCw } from "lucide-react";

import type { CreationDetailReadStatus } from "../hooks/useCreationDetailReadModel";

type CreationRouteGateProps = {
  onBack: () => void;
  onRetry: () => Promise<void>;
  status: Exclude<CreationDetailReadStatus, "idle" | "ready">;
};

export function CreationRouteGate({ onBack, onRetry, status }: CreationRouteGateProps) {
  const loading = status === "loading";
  const unavailable = status === "unavailable";
  const title = loading
    ? "正在读取作品"
    : unavailable ? "作品暂时无法读取" : "作品不存在或无权访问";
  const description = loading
    ? "正在按当前登录账号安全恢复作品与设计信息。"
    : unavailable
      ? "请检查网络后重试；系统不会使用其他账号或旧缓存中的作品替代。"
      : "请确认登录账号和作品链接是否正确，或返回我的作品查看。";

  return (
    <div className="flex h-full flex-col bg-[#F7F8FB] px-5 pb-8 pt-11" aria-live="polite">
      <button
        type="button"
        onClick={onBack}
        className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200"
        aria-label="返回我的作品"
      >
        <ChevronLeft size={20} />
      </button>
      <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-[22px] bg-white text-slate-700 shadow-sm ring-1 ring-slate-200">
          {loading
            ? <RefreshCw size={26} className="animate-spin text-blue-600" />
            : <ImageOff size={27} />}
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
            重新读取作品
          </button>
        )}
      </div>
    </div>
  );
}
