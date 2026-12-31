import { ArrowLeft, ArrowRight, Star, Trash2, Upload } from "lucide-react";
import { InfoTip } from "../../components/InfoTip";

export const GALLERY_LIMIT = 12;

/**
 * More photos of one product (back, details). Uploaded photos are hosted by the platform, so the design zone editor and
 * AI creation can use them directly. Order is the order buyers see; "设为主图" swaps a photo with the cover.
 */
export function ProductGalleryField({ gallery, coverUrl, uploading, onUpload, onChange, onSetCover }: {
  gallery: readonly string[]; coverUrl: string; uploading: boolean;
  onUpload: (file?: File) => void; onChange: (gallery: string[]) => void; onSetCover: (url: string) => void;
}) {
  const move = (index: number, offset: number) => {
    const next = [...gallery], target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
  };
  const full = gallery.length >= GALLERY_LIMIT;
  return (
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-3" aria-label="更多商品照片">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-[13px] font-semibold text-slate-800">更多照片（{gallery.length}/{GALLERY_LIMIT}）</h3>
          <InfoTip align="right" label="更多照片" text="建议上传背面和细节实拍图，照片由平台托管并可直接用于「③ AI 边界、安全区与定价」。" />
        </div>
        <label className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 px-2.5 text-[11px] font-semibold ${full || uploading ? "bg-slate-100 text-slate-400" : "cursor-pointer bg-white text-slate-700 hover:bg-slate-100"}`}>
          <Upload size={12} aria-hidden="true" />
          {uploading ? "正在上传..." : "添加照片"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={full || uploading}
            className="hidden"
            aria-label="添加商品照片"
            onChange={event => { onUpload(event.target.files?.[0]); event.currentTarget.value = ""; }}
          />
        </label>
      </div>
      {gallery.length > 0 && (
        <ul className="mt-3 grid grid-cols-3 gap-2">
          {gallery.map((url, index) => (
            <li key={url} className="space-y-1 rounded-lg border border-slate-200 bg-white p-1.5">
              <img src={url} alt={`商品照片 ${index + 1}`} className="h-20 w-full rounded-md bg-slate-100 object-contain" />
              <div className="flex justify-between gap-1">
                <button type="button" onClick={() => move(index, -1)} aria-label={`照片 ${index + 1} 前移`} className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"><ArrowLeft size={12} /></button>
                <button type="button" onClick={() => onSetCover(url)} disabled={url === coverUrl} aria-label={`照片 ${index + 1} 设为主图`} className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-amber-600 hover:bg-amber-50 disabled:opacity-40"><Star size={12} /></button>
                <button type="button" onClick={() => move(index, 1)} aria-label={`照片 ${index + 1} 后移`} className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"><ArrowRight size={12} /></button>
                <button type="button" onClick={() => onChange(gallery.filter((_, at) => at !== index))} aria-label={`删除照片 ${index + 1}`} className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-rose-600 hover:bg-rose-50"><Trash2 size={12} /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
