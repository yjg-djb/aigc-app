import { useEffect, useState } from "react";
import * as httpClient from "../../services/httpClient";

export function PrivateTrustImage({
  path,
  label,
  className = "h-24 w-36 rounded-lg border border-slate-200 object-cover bg-slate-50",
}: {
  path: string;
  label: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ message: string; retryable: boolean } | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const loader = (() => {
      try {
        return typeof httpClient.apiBlobRequest === "function" ? httpClient.apiBlobRequest : null;
      } catch {
        return null;
      }
    })();
    setUrl(null);
    setZoomed(false);
    if (!loader) {
      setErrorState({ message: `${label}预览暂不可用`, retryable: false });
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setErrorState(null);
    void loader(path, controller.signal)
      .then(blob => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        const status = cause && typeof cause === "object" && "status" in cause ? Number((cause as { status?: unknown }).status) : 0;
        if (status === 401 || status === 403) {
          setErrorState({ message: "无权限查看原件", retryable: false });
        } else if (status === 404) {
          setErrorState({ message: "原件记录不存在", retryable: false });
        } else {
          setErrorState({ message: `${label}加载失败`, retryable: true });
        }
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attempt, label, path]);

  useEffect(() => {
    if (!zoomed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomed]);

  if (errorState) {
    return (
      <div className="flex h-24 w-36 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-2 text-center text-[11px] text-slate-500">
        <span>{errorState.message}</span>
        {errorState.retryable && (
          <button
            type="button"
            onClick={() => setAttempt(v => v + 1)}
            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
          >
            重试
          </button>
        )}
      </div>
    );
  }
  if (!url) {
    return (
      <div className="flex h-24 w-36 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-[11px] text-slate-400">
        加载{label}…
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className="group relative overflow-hidden rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
        title={`点击放大查看${label}`}
      >
        <img src={url} alt={label} className={className} />
        <span className="absolute inset-x-0 bottom-0 bg-slate-900/65 px-2 py-0.5 text-[10px] font-medium text-white opacity-90 group-hover:opacity-100">
          {label}（点击放大）
        </span>
      </button>
      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${label}大图预览`}
          onClick={() => setZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
        >
          <div className="max-h-[90vh] max-w-3xl space-y-2 rounded-xl bg-white p-3 shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-bold text-slate-900">{label}（私有加密通道读取）</p>
              <button
                type="button"
                onClick={() => setZoomed(false)}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                关闭
              </button>
            </div>
            <img src={url} alt={label} className="max-h-[78vh] w-auto rounded-lg object-contain" />
          </div>
        </div>
      )}
    </>
  );
}
