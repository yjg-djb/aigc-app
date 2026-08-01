import {
  Component,
  createRef,
  Suspense,
  type ReactNode,
} from "react";

import { AsyncPageFallback } from "./AsyncPageFallback";
import { recordClientError } from "../services/telemetry";

type AsyncPageErrorBoundaryProps = {
  children: ReactNode;
  onRecover?: () => void;
  onReload: () => void;
  recoverLabel: string;
};

type AsyncPageErrorBoundaryState = {
  error: Error | null;
};

const CHUNK_ERROR_PATTERNS = [
  /ChunkLoadError/i,
  /Loading chunk [\d-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
];

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function isStalePageResourceError(error: unknown) {
  const normalized = normalizeError(error);
  return CHUNK_ERROR_PATTERNS.some(pattern => pattern.test(`${normalized.name} ${normalized.message}`));
}

export function reloadCurrentPage() {
  if (typeof window !== "undefined") window.location.reload();
}

class AsyncPageErrorBoundary extends Component<
  AsyncPageErrorBoundaryProps,
  AsyncPageErrorBoundaryState
> {
  state: AsyncPageErrorBoundaryState = { error: null };
  private readonly titleRef = createRef<HTMLHeadingElement>();

  static getDerivedStateFromError(error: unknown): AsyncPageErrorBoundaryState {
    return { error: normalizeError(error) };
  }

  componentDidCatch() {
    recordClientError("frontend_error");
    window.requestAnimationFrame(() => this.titleRef.current?.focus());
  }

  render() {
    if (!this.state.error) return this.props.children;

    const staleResource = isStalePageResourceError(this.state.error);
    const title = staleResource ? "应用已更新，需要重新载入" : "页面暂时无法载入";
    const description = staleResource
      ? "当前页面仍在使用旧版本资源。重新载入会保留当前地址，并获取最新的应用文件。"
      : "网络可能暂时不可用。可以重新载入当前页面，或先返回安全页面稍后再试。";

    return (
      <div className="flex h-full items-center justify-center bg-[#F7F8FB] px-6" role="alert" aria-labelledby="async-page-error-title">
        <div className="w-full max-w-sm rounded-[24px] bg-white p-6 text-center shadow-sm ring-1 ring-slate-100">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-amber-50 text-lg font-black text-amber-600">
            !
          </div>
          <h2
            ref={this.titleRef}
            id="async-page-error-title"
            tabIndex={-1}
            className="mt-4 text-[16px] font-black text-slate-950 outline-none"
          >
            {title}
          </h2>
          <p className="mt-2 text-[12px] font-medium leading-5 text-slate-500">
            {description}
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={this.props.onReload}
              className="min-h-11 rounded-full bg-slate-950 px-4 text-[12px] font-extrabold text-white transition active:scale-[0.98]"
            >
              {staleResource ? "更新并恢复当前页面" : "重新载入当前页面"}
            </button>
            {this.props.onRecover && (
              <button
                type="button"
                onClick={this.props.onRecover}
                className="min-h-11 rounded-full bg-slate-100 px-4 text-[12px] font-extrabold text-slate-600 transition active:scale-[0.98]"
              >
                {this.props.recoverLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}

export function AsyncPageBoundary({
  children,
  loadingLabel = "正在载入页面",
  onRecover,
  onReload = reloadCurrentPage,
  recoverLabel = "返回上一页",
  resetKey,
}: {
  children: ReactNode;
  loadingLabel?: string;
  onRecover?: () => void;
  onReload?: () => void;
  recoverLabel?: string;
  resetKey: string;
}) {
  return (
    <AsyncPageErrorBoundary
      key={resetKey}
      onRecover={onRecover}
      onReload={onReload}
      recoverLabel={recoverLabel}
    >
      <Suspense fallback={<AsyncPageFallback label={loadingLabel} />}>
        {children}
      </Suspense>
    </AsyncPageErrorBoundary>
  );
}
