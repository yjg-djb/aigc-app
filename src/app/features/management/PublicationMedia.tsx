import { useEffect, useState } from "react";
import { ExternalLink, X, ZoomIn } from "lucide-react";

function resolveMediaSource(reference?: string | null): string | null {
  if (!reference) return null;
  const trimmed = reference.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !/[\s"'<>\\]/u.test(trimmed)) {
    return typeof window !== "undefined" && window.location?.origin ? `${window.location.origin}${trimmed}` : trimmed;
  }
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function PublicationMedia({
  reference,
  kind,
  poster,
}: {
  reference: string;
  kind: "image" | "video";
  poster?: string | null;
}) {
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const url = resolveMediaSource(reference);
  const posterUrl = kind === "video" ? resolveMediaSource(poster) : null;

  useEffect(() => {
    if (!zoomed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomed]);

  if (!url || failed) {
    return (
      <div role="status" className="my-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <p>
          {kind === "image"
            ? "封面尚无法预览。请先核查素材访问权限，勿仅凭文字通过审核。"
            : "当前浏览器无法直接解码此视频（例如 iOS 拍摄的 .mov / HEVC 格式）。请先核验原始视频，勿仅凭文字通过审核。"}
        </p>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-950 underline underline-offset-2 hover:text-slate-900"
          >
            <ExternalLink size={12} aria-hidden="true" />
            {kind === "image" ? "新窗口打开原图核验" : "新窗口打开 / 下载核验视频"}
          </a>
        )}
      </div>
    );
  }

  if (kind === "image") {
    return (
      <>
        <button
          type="button"
          onClick={() => setZoomed(true)}
          aria-label="点击放大查看审核封面"
          className="group relative my-2 inline-block overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
        >
          <img
            src={url}
            alt="作品提交的审核封面"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="max-h-96 max-w-full object-contain transition group-hover:opacity-95"
          />
          <span className="pointer-events-none absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-slate-900/75 px-2 py-1 text-[11px] font-semibold text-white opacity-0 transition group-hover:opacity-100">
            <ZoomIn size={12} aria-hidden="true" />
            查看大图
          </span>
        </button>
        {zoomed && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="作品封面大图预览"
            onClick={() => setZoomed(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-6"
          >
            <div className="relative max-h-[90vh] max-w-[92vw]" onClick={event => event.stopPropagation()}>
              <button
                type="button"
                onClick={() => setZoomed(false)}
                aria-label="关闭大图预览"
                className="absolute -right-2 -top-2 inline-flex h-8 w-8 items-center justify-center rounded-md bg-slate-900 text-white shadow-lg hover:bg-slate-800"
              >
                <X size={16} aria-hidden="true" />
              </button>
              <img
                src={url}
                alt="作品提交的审核封面大图"
                referrerPolicy="no-referrer"
                className="max-h-[85vh] max-w-[90vw] rounded-xl bg-white object-contain shadow-2xl"
              />
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="my-2 space-y-1.5">
      <video
        src={url}
        poster={posterUrl ?? undefined}
        controls
        muted
        playsInline
        preload="metadata"
        aria-label="作品提交的审核视频"
        onError={() => setFailed(true)}
        className="max-h-96 max-w-full rounded-lg border border-slate-200 bg-black"
      />
      <div>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 hover:underline"
        >
          <ExternalLink size={11} aria-hidden="true" />
          无法播放时点此新窗口核验视频
        </a>
      </div>
    </div>
  );
}
