import { ArrowLeft, ArrowRight, Star, Trash2, Upload } from "lucide-react";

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
  return <section className="rounded-[13px] bg-slate-50 p-3 ring-1 ring-slate-200" aria-label="更多商品照片">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-[13px] font-extrabold text-slate-800">更多照片（{gallery.length}/{GALLERY_LIMIT}）</h3>
      <label className={`flex h-9 items-center gap-1 rounded-[12px] px-3 text-[11px] font-bold ring-1 ring-slate-200 ${full || uploading ? "bg-slate-100 text-slate-400" : "cursor-pointer bg-white text-slate-700"}`}>
        <Upload size={13} aria-hidden="true" />{uploading ? "正在上传..." : "添加照片"}
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={full || uploading} className="hidden" aria-label="添加商品照片"
          onChange={event => { onUpload(event.target.files?.[0]); event.currentTarget.value = ""; }} />
      </label>
    </div>
    <p className="mt-1 text-[11px] text-slate-500">建议上传背面和细节照。照片由平台保存，可直接在「设计区域」里使用。</p>
    {gallery.length > 0 && <ul className="mt-3 grid grid-cols-3 gap-2">{gallery.map((url, index) => <li key={url} className="space-y-1 rounded-[12px] bg-white p-1.5 ring-1 ring-slate-200">
      <img src={url} alt={`商品照片 ${index + 1}`} className="h-20 w-full rounded-[9px] bg-slate-100 object-contain" />
      <div className="flex justify-between gap-1">
        <button type="button" onClick={() => move(index, -1)} aria-label={`照片 ${index + 1} 前移`} className="flex h-8 w-8 items-center justify-center rounded-[9px] text-slate-600 ring-1 ring-slate-200"><ArrowLeft size={13} /></button>
        <button type="button" onClick={() => onSetCover(url)} disabled={url === coverUrl} aria-label={`照片 ${index + 1} 设为主图`} className="flex h-8 w-8 items-center justify-center rounded-[9px] text-amber-600 ring-1 ring-slate-200 disabled:opacity-40"><Star size={13} /></button>
        <button type="button" onClick={() => move(index, 1)} aria-label={`照片 ${index + 1} 后移`} className="flex h-8 w-8 items-center justify-center rounded-[9px] text-slate-600 ring-1 ring-slate-200"><ArrowRight size={13} /></button>
        <button type="button" onClick={() => onChange(gallery.filter((_, at) => at !== index))} aria-label={`删除照片 ${index + 1}`} className="flex h-8 w-8 items-center justify-center rounded-[9px] text-rose-600 ring-1 ring-slate-200"><Trash2 size={13} /></button>
      </div>
    </li>)}</ul>}
  </section>;
}
