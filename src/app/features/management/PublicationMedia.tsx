import { useState } from "react";
function source(reference: string) {
  try { const url = new URL(reference); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
}
export function PublicationMedia({ reference, kind }: { reference: string; kind: "image" | "video" }) {
  const [failed, setFailed] = useState(false), url = source(reference);
  if (!url || failed) return <p role="status" className="my-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{kind === "image" ? "封面" : "视频"}尚无法预览。请先核查素材访问权限，勿仅凭文字通过审核。</p>;
  return kind === "image" ? <img src={url} alt="作品提交的审核封面" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="my-4 max-h-96 max-w-full rounded-lg object-contain" /> : <video src={url} controls muted preload="metadata" aria-label="作品提交的审核视频" onError={() => setFailed(true)} className="my-4 max-h-96 max-w-full rounded-lg" />;
}
