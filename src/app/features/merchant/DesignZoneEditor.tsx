import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { Crop, Loader2, Trash2, Upload, Wand2 } from "lucide-react";
import { InfoTip } from "../../components/InfoTip";
import {
  assumedWidthCm, bandPath, defaultKind, draftIssue, fromStored, scaleSilhouette, silhouette, suggestZone, toStored, zoneProcesses,
  type AreaDraft, type StoredZone, type ZoneBox, type ZoneDraft, type ZoneKind,
} from "./designZones";
import { readZonePhoto, type LoadedZonePhoto } from "./zonePhoto";
import { uploadProductImage } from "../catalog/api";

type Point = { x: number; y: number };
type Drag = { target: string; start: Point; draft: ZoneDraft; ruler: [Point, Point] };
const KIND_LABEL: Readonly<Record<ZoneKind, string>> = { area: "表面图案区域", band: "环形刻字", plate: "平面刻字" };
const SAMPLE = "M0 480 L220 130 L340 300 L420 200 L600 480 Z M450 20 a55 55 0 1 0 0.1 0 Z";
const field = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[12px] text-slate-900 outline-none focus:border-slate-400";

export type QuickZonePreset = {
  readonly id: "left_chest" | "back_main" | "phone_case_back" | "ring_band";
  readonly label: string;
  readonly option: string;
  readonly kind: ZoneKind;
  readonly view: "front" | "back";
  readonly matchPattern: RegExp;
};

export const QUICK_ZONE_PRESETS: readonly QuickZonePreset[] = [
  { id: "left_chest", label: "左胸", option: "左胸", kind: "area", view: "front", matchPattern: /左胸/u },
  { id: "back_main", label: "后背主体", option: "后背", kind: "area", view: "back", matchPattern: /后背|背部/u },
  { id: "phone_case_back", label: "手机壳背板", option: "背面", kind: "area", view: "back", matchPattern: /背板|背面|手机壳/u },
  { id: "ring_band", label: "戒圈刻字", option: "内侧", kind: "band", view: "front", matchPattern: /戒圈|内侧|外侧|刻字/u },
];

/**
 * Store-drawn design zones for one product template. A zone is drawn on the product's own photo; the box is the
 * largest the design may be, the ruler turns pixels into centimetres, and keep-clear boxes mark pockets, zips or
 * seams. Positions without a zone keep the whole-image generation path. Zones are saved with the template.
 */
export function DesignZoneEditor({
  category,
  options,
  allowedProcesses,
  photos,
  zones,
  onChange,
  onQuickAddOption,
}: {
  category: string;
  options: readonly string[];
  allowedProcesses: readonly string[];
  photos: readonly string[];
  zones: readonly StoredZone[];
  onChange: (zones: readonly StoredZone[]) => void;
  onQuickAddOption?: (preset: QuickZonePreset) => void;
}) {
  const [option, setOption] = useState("");
  const [kind, setKind] = useState<ZoneKind>(defaultKind(category));
  const [photoUrl, setPhotoUrl] = useState("");
  const [loaded, setLoaded] = useState<LoadedZonePhoto | null>(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<ZoneDraft | null>(null);
  const [ruler, setRuler] = useState<[Point, Point]>([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  const [rulerCm, setRulerCm] = useState("");
  const [preview, setPreview] = useState(true);
  const [notice, setNotice] = useState("");
  const [uploaded, setUploaded] = useState<readonly string[]>([]);
  const choices = [...new Set([...photos, ...uploaded])];
  const drag = useRef<Drag | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const stored = zones.find(zone => zone.option === option);
  const processes = zoneProcesses(kind, allowedProcesses);
  const displayOptions = [...new Set([...options, ...zones.map(zone => zone.option), ...(option ? [option] : [])])];

  useEffect(() => () => { if (loaded) URL.revokeObjectURL(loaded.objectUrl); }, [loaded]);

  const placeRuler = (next: ZoneDraft) => {
    if (next.kind !== "area") return;
    const y = Math.min(next.y + next.h + next.h * 0.25, (loaded?.photo.height ?? next.y + next.h * 2) - 4);
    setRuler([{ x: next.x, y }, { x: next.x + next.w, y }]);
    setRulerCm(next.ppc > 1 ? String(Math.round(next.w / next.ppc * 10) / 10) : "");
  };

  const suggest = (photo: LoadedZonePhoto, zoneKind: ZoneKind, view: "front" | "back", optionName = option) => {
    const shape = photo.pixels && silhouette(photo.pixels.data, photo.pixels.width, photo.pixels.height);
    if (!shape) { setNotice("没有识别出商品轮廓（背景需为纯色），请手动拖动区域框"); return null; }
    const next = suggestZone(optionName, zoneKind, category, scaleSilhouette(shape, (photo.photo.width ?? 1) / photo.pixels!.width), zoneProcesses(zoneKind, allowedProcesses), view);
    setDraft(next); placeRuler(next);
    setNotice(next.kind === "area"
      ? next.ppc === 0 ? "已放置待校准的区域框，请拖到可定制表面并用标尺确认实际厘米数"
        : "已按常见位置放置安全框，可拖动微调位置与尺寸"
      : "已按商品轮廓建议刻字位置，请拖动控制点贴合实物");
    return next;
  };

  const load = async (url: string, zone?: StoredZone, overrideKind?: ZoneKind, overrideView?: "front" | "back", overrideOption?: string) => {
    const activeKind = overrideKind ?? kind;
    const activeOption = overrideOption ?? option;
    setPhotoUrl(url); setLoading(true); setNotice(""); setDraft(null);
    try {
      const photo = await readZonePhoto(url);
      setLoaded(photo);
      if (zone) {
        const previous = fromStored(zone);
        const changed = zone.photo.sha256 !== photo.photo.sha256;
        const next = changed && previous.kind === "area" && !assumedWidthCm(category) ? { ...previous, ppc: 0 } : previous;
        setKind(zone.kind); setDraft(next); placeRuler(next);
        if (zone.photo.sha256 !== photo.photo.sha256) setNotice("这张照片和区域保存时不一样了，请检查区域位置后重新保存");
      } else {
        suggest(photo, activeKind, overrideView ?? (/背/u.test(url) ? "back" : "front"), activeOption);
      }
    } catch (error) { setLoaded(null); setNotice(error instanceof Error ? error.message : "照片读取失败"); }
    finally { setLoading(false); }
  };

  // A photo for this position (typically the back) uploaded here: hosted by the platform, then pinned by its served bytes.
  const upload = async (file?: File) => {
    if (!file || loading) return;
    setLoading(true); setNotice("");
    try {
      const storedPhoto = await uploadProductImage(file);
      setUploaded(current => current.includes(storedPhoto.url) ? current : [...current, storedPhoto.url]);
      setLoading(false);
      await load(storedPhoto.url);
      setNotice("照片已上传，保存模板后生效");
    } catch (error) { setNotice(error instanceof Error ? error.message : "照片上传失败"); setLoading(false); }
  };

  const choose = (next: string) => {
    setOption(next); setNotice(""); setDraft(null); setLoaded(null);
    const zone = zones.find(item => item.option === next);
    if (zone) void load(zone.photo.url, zone);
    else { setPhotoUrl(""); setKind(defaultKind(category)); }
  };

  const applyQuickPreset = (preset: QuickZonePreset) => {
    const existingOption = options.find(item => item === preset.option || preset.matchPattern.test(item));
    const targetOption = existingOption ?? preset.option;
    if (!existingOption && onQuickAddOption) {
      onQuickAddOption(preset);
    }
    setOption(targetOption);
    setKind(preset.kind);
    const zone = zones.find(item => item.option === targetOption);
    if (zone) {
      void load(zone.photo.url, zone);
      return;
    }
    if (loaded && targetOption === option) {
      suggest(loaded, preset.kind, preset.view, targetOption);
      return;
    }
    const preferredPhoto =
      (preset.view === "back" ? choices.find(url => /背|-back\./u.test(url)) : choices.find(url => !/背|-back\./u.test(url))) ||
      choices[0];
    if (preferredPhoto) {
      void load(preferredPhoto, undefined, preset.kind, preset.view, targetOption);
    } else {
      setPhotoUrl("");
      setDraft(null);
      setLoaded(null);
      setNotice(`已选择预设「${preset.label}」，请先上传或选择商品照片`);
    }
  };

  const point = (event: ReactPointerEvent): Point => {
    const matrix = svg.current?.getScreenCTM();
    if (!svg.current || !matrix) return { x: 0, y: 0 };
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: p.x, y: p.y };
  };
  // Shapes and handles name what they move in data-target, so one handler serves all of them.
  const begin = (event: ReactPointerEvent<SVGElement>) => {
    const target = event.currentTarget.dataset.target;
    if (!draft || !target) return;
    event.stopPropagation(); event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { target, start: point(event), draft, ruler };
  };
  const move = (event: ReactPointerEvent) => {
    const current = drag.current;
    if (!current) return;
    const p = point(event), dx = p.x - current.start.x, dy = p.y - current.start.y, d = current.draft;
    if (current.target === "ruler-a" || current.target === "ruler-b") {
      const [a, b] = current.ruler;
      const next: [Point, Point] = current.target === "ruler-a" ? [{ x: a.x + dx, y: a.y + dy }, b] : [a, { x: b.x + dx, y: b.y + dy }];
      setRuler(next);
      if (d.kind === "area") {
        const cm = Number(rulerCm), length = Math.hypot(next[1].x - next[0].x, next[1].y - next[0].y);
        setDraft({ ...d, ppc: cm > 0 && Number.isFinite(cm) && length > 4 ? length / cm : 0 });
      }
      return;
    }
    if (d.kind === "area") {
      const avoid = /^avoid-(\d+)-(move|size)$/u.exec(current.target);
      if (avoid) {
        const index = Number(avoid[1]), box = d.avoid[index]!;
        const next: ZoneBox = avoid[2] === "move" ? { left: box.left + dx, top: box.top + dy, right: box.right + dx, bottom: box.bottom + dy }
          : { ...box, right: Math.max(box.left + 4, box.right + dx), bottom: Math.max(box.top + 4, box.bottom + dy) };
        setDraft({ ...d, avoid: d.avoid.map((item, at) => at === index ? next : item) }); return;
      }
      setDraft(current.target === "move" ? { ...d, x: d.x + dx, y: d.y + dy } : { ...d, w: Math.max(8, d.w + dx), h: Math.max(8, d.h + dy) });
    } else if (d.kind === "band") {
      setDraft(current.target === "move" ? { ...d, cx: d.cx + dx, cy: d.cy + dy } : current.target === "rx" ? { ...d, rx: Math.max(6, d.rx + dx) }
        : { ...d, ry: Math.max(2, d.ry + (d.side === "outer" ? dy : -dy)) });
    } else {
      setDraft(current.target === "move" ? { ...d, cx: d.cx + dx, cy: d.cy + dy } : { ...d, w: Math.max(6, d.w + dx * 2), h: Math.max(6, d.h + dy * 2) });
    }
  };
  const end = () => { drag.current = null; };

  const measure = (value: string) => {
    setRulerCm(value);
    const cm = Number(value), [a, b] = ruler, length = Math.hypot(b.x - a.x, b.y - a.y);
    if (draft?.kind === "area") setDraft({ ...draft, ppc: cm > 0 && Number.isFinite(cm) && length > 4 ? length / cm : 0 });
  };
  const setCm = (key: "w" | "h", value: string) => {
    if (draft?.kind !== "area" || draft.ppc <= 1) return;
    const px = Number(value) * draft.ppc;
    if (!(px > 0)) return;
    setDraft(key === "w" ? { ...draft, x: draft.x + (draft.w - px) / 2, w: px } : { ...draft, y: draft.y + (draft.h - px) / 2, h: px });
  };
  const changeKind = (next: ZoneKind) => { setKind(next); if (loaded) suggest(loaded, next, draft?.kind === "area" ? draft.view : "front"); };

  const save = () => {
    if (!draft || !loaded) { setNotice("请先选择照片并放好区域"); return; }
    const issue = draftIssue(draft, { width: loaded.photo.width ?? 0, height: loaded.photo.height ?? 0 });
    if (issue) { setNotice(issue); return; }
    onChange([...zones.filter(zone => zone.option !== option), toStored(draft, loaded.photo, allowedProcesses)]);
    setNotice(`「${option}」的区域已更新，保存商品模板后生效`);
  };
  const remove = () => { onChange(zones.filter(zone => zone.option !== option)); setDraft(null); setNotice(`「${option}」已改回整图生成，保存商品模板后生效`); };

  const width = loaded?.photo.width ?? 1000, height = loaded?.photo.height ?? 1000, handle = Math.max(6, width / 90);
  const dot = (x: number, y: number, target: string, color: string, label: string) =>
    <circle cx={x} cy={y} r={handle} fill={color} stroke="white" strokeWidth={handle / 4} data-target={target} onPointerDown={begin} role="button" aria-label={label} style={{ cursor: "grab", touchAction: "none" }} />;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Crop size={14} className="text-slate-700" aria-hidden="true" />
          <span className="text-[12px] font-semibold text-slate-900">设计区域（建议设置）</span>
          <InfoTip
            label="设计区域"
            text="设置后，买家选该位置时商品照片保持不变，AI 仅在安全框内放置图案或刻字，效果更真实、出图更快。未设置的位置仍用整图生成。"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="快捷位置预设">
          <span className="text-[11px] text-slate-500">快捷预设：</span>
          {QUICK_ZONE_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyQuickPreset(preset)}
              className="h-7 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-slate-900 hover:bg-slate-900 hover:text-white"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <fieldset aria-label="设计区域（建议设置）" className="m-0 space-y-3 border-0 p-0">
        {!displayOptions.length ? (
          <p className="text-[11px] font-medium text-slate-600">
            点击上方快捷预设即可直接划定默认安全区（单区域商品无需让买家选位置）；如需买家自选多个位置，可在「② 规格与买家选项」中添加。
          </p>
        ) : (
          <div className="flex flex-wrap gap-2" aria-label="设计区域位置">
            {displayOptions.map(item => {
              const zone = zones.find(other => other.option === item);
              const buyerSelectable = options.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => choose(item)}
                  aria-pressed={item === option}
                  className={`rounded-lg border px-3 py-2 text-left text-[11px] font-semibold transition ${
                    item === option
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {item}
                  {!buyerSelectable && (
                    <span className={`ml-1.5 rounded px-1 py-0.5 text-[10px] font-medium ${item === option ? "bg-white/15 text-slate-200" : "bg-slate-100 text-slate-500"}`}>
                      默认锁定
                    </span>
                  )}
                  <span className={`block text-[10px] font-medium ${item === option ? "text-slate-300" : zone ? "text-emerald-700" : "text-amber-700"}`}>
                    {zone ? `已设置 · ${KIND_LABEL[zone.kind]}` : "未设置 · 整图生成"}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {option && (
          <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="zone-photo-select" className="block text-[11px] font-semibold text-slate-600">照片</label>
                <select id="zone-photo-select" value={photoUrl} onChange={event => event.target.value && void load(event.target.value)} className={field} aria-label="区域照片">
                  <option value="">选择这个位置所在的商品照片</option>
                  {choices.map((url, index) => (
                    <option key={url} value={url}>
                      {/背/u.test(url) || /-back\./u.test(url) ? "背面照" : `照片 ${index + 1}`} · {url.split("/").at(-1)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="zone-kind-select" className="block text-[11px] font-semibold text-slate-600">区域类型</label>
                <select id="zone-kind-select" value={kind} onChange={event => changeKind(event.target.value as ZoneKind)} className={field} aria-label="区域类型">
                  {(Object.keys(KIND_LABEL) as ZoneKind[]).map(item => <option key={item} value={item}>{KIND_LABEL[item]}</option>)}
                </select>
              </div>
            </div>

            <label className={`inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-[11px] font-semibold ${loading ? "bg-slate-100 text-slate-400" : "cursor-pointer bg-white text-slate-700 hover:bg-slate-50"}`}>
              <Upload size={13} aria-hidden="true" />
              上传位置实拍图
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={loading}
                className="hidden"
                aria-label="上传区域照片"
                onChange={event => { void upload(event.target.files?.[0]); event.currentTarget.value = ""; }}
              />
            </label>

            {!processes.length && (
              <p className="text-[11px] font-medium text-amber-700">
                当前可用工艺中暂无适配「{KIND_LABEL[kind]}」的工艺（{kind === "area" ? "彩印、刺绣、激光雕刻、手工雕刻、表面微雕、压花或烫金等表面工艺" : "激光刻字、手工刻字、CNC 刻字或钢印压字等刻字工艺"}）。
              </p>
            )}
            {loading && (
              <p role="status" className="flex items-center gap-2 text-[11px] font-medium text-slate-500">
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                正在读取照片并识别商品轮廓
              </p>
            )}

            {loaded && draft && (
              <>
                <svg
                  ref={svg}
                  viewBox={`0 0 ${width} ${height}`}
                  className="w-full touch-none select-none rounded-lg bg-slate-100"
                  role="img"
                  aria-label={`「${option}」的区域，在商品照片上`}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                >
                  <image href={loaded.objectUrl} width={width} height={height} />
                  {draft.kind === "area" && <AreaShapes draft={draft} preview={preview} handle={handle} begin={begin} dot={dot} />}
                  {draft.kind === "band" && (
                    <g>
                      <path id="ido-zone-arc" d={bandPath(draft)} fill="none" stroke="#e11d48" strokeWidth={handle / 3} strokeDasharray={`${handle} ${handle / 2}`} data-target="move" onPointerDown={begin} style={{ cursor: "move" }} />
                      {preview && <text fontSize={draft.letterPx} fill="rgba(30,30,30,0.72)" fontFamily="sans-serif"><textPath href="#ido-zone-arc" startOffset="50%" textAnchor="middle" dominantBaseline="middle">Forever</textPath></text>}
                      {dot(draft.cx, draft.cy + (draft.side === "outer" ? draft.ry : -draft.ry), "ry", "#e11d48", "调整圆弧高度")}
                      {dot(draft.cx + draft.rx * Math.sin(draft.arc * Math.PI / 360), draft.cy + (draft.side === "outer" ? 1 : -1) * draft.ry * Math.cos(draft.arc * Math.PI / 360), "rx", "#e11d48", "调整圆弧宽度")}
                    </g>
                  )}
                  {draft.kind === "plate" && (
                    <g transform={`rotate(${draft.rotate} ${draft.cx} ${draft.cy})`}>
                      <rect x={draft.cx - draft.w / 2} y={draft.cy - draft.h / 2} width={draft.w} height={draft.h} fill="rgba(225,29,72,0.06)" stroke="#e11d48" strokeWidth={handle / 3} strokeDasharray={`${handle} ${handle / 2}`} data-target="move" onPointerDown={begin} style={{ cursor: "move" }} />
                      {preview && <text x={draft.cx} y={draft.cy} fontSize={draft.h * 0.6} textLength={draft.w * 0.86} lengthAdjust="spacingAndGlyphs" textAnchor="middle" dominantBaseline="central" fill="rgba(30,30,30,0.72)" fontFamily="sans-serif">Forever</text>}
                      {dot(draft.cx + draft.w / 2, draft.cy + draft.h / 2, "size", "#e11d48", "调整刻字区域大小")}
                    </g>
                  )}
                  {draft.kind === "area" && (
                    <g>
                      <line x1={ruler[0].x} y1={ruler[0].y} x2={ruler[1].x} y2={ruler[1].y} stroke="#d97706" strokeWidth={handle / 3} />
                      {dot(ruler[0].x, ruler[0].y, "ruler-a", "#d97706", "量尺起点")}
                      {dot(ruler[1].x, ruler[1].y, "ruler-b", "#d97706", "量尺终点")}
                    </g>
                  )}
                </svg>

                <div className="flex flex-wrap gap-2 text-[11px] font-medium">
                  <button type="button" onClick={() => suggest(loaded, kind, draft.kind === "area" ? draft.view : "front")} className="flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-slate-700 hover:bg-slate-50">
                    <Wand2 size={13} aria-hidden="true" />
                    重新建议
                  </button>
                  <button type="button" onClick={() => setPreview(value => !value)} aria-pressed={preview} className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-slate-700 hover:bg-slate-50">
                    {preview ? "隐藏样例" : "显示样例"}
                  </button>
                  {draft.kind === "area" && (
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, avoid: [...draft.avoid, { left: draft.x + draft.w + 10, top: draft.y, right: draft.x + draft.w + 10 + draft.w / 2, bottom: draft.y + draft.h / 2 }].slice(0, 12) })}
                      className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-slate-700 hover:bg-slate-50"
                    >
                      + 避让区
                    </button>
                  )}
                  {draft.kind === "area" && draft.avoid.length > 0 && (
                    <button type="button" onClick={() => setDraft({ ...draft, avoid: draft.avoid.slice(0, -1) })} className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-slate-700 hover:bg-slate-50">
                      撤销最后一个避让区
                    </button>
                  )}
                </div>

                <DraftFields draft={draft} setDraft={setDraft} processes={processes} rulerCm={rulerCm} measure={measure} setCm={setCm} />
              </>
            )}

            {notice && <p role="status" className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-700">{notice}</p>}

            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={save} className="h-10 rounded-lg bg-slate-900 text-[12px] font-semibold text-white hover:bg-slate-800">
                确认「{option}」的区域
              </button>
              {stored && (
                <button type="button" onClick={remove} className="flex h-10 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-white text-[12px] font-semibold text-rose-700 hover:bg-rose-50">
                  <Trash2 size={13} aria-hidden="true" />
                  改回整图生成
                </button>
              )}
            </div>
          </div>
        )}
      </fieldset>
    </div>
  );
}

function AreaShapes({ draft, preview, handle, begin, dot }: {
  draft: AreaDraft; preview: boolean; handle: number; begin: (event: ReactPointerEvent<SVGElement>) => void;
  dot: (x: number, y: number, target: string, color: string, label: string) => ReactElement;
}) {
  const scale = Math.min(draft.w / 600, draft.h / 480), cx = draft.x + draft.w / 2, cy = draft.y + draft.h / 2;
  return <g>
    <g transform={`rotate(${draft.rotate} ${cx} ${cy})`}>
      <rect x={draft.x} y={draft.y} width={draft.w} height={draft.h} fill="rgba(225,29,72,0.06)" stroke="#e11d48" strokeWidth={handle / 3} strokeDasharray={`${handle} ${handle / 2}`} data-target="move" onPointerDown={begin} style={{ cursor: "move" }} />
      {preview && <path d={SAMPLE} fill="#1e3a8a" fillOpacity={0.85} stroke="white" strokeWidth={10} transform={`translate(${cx - 300 * scale} ${cy - 240 * scale}) scale(${scale})`} pointerEvents="none" />}
      {dot(draft.x + draft.w, draft.y + draft.h, "size", "#e11d48", "调整区域大小")}
    </g>
    {draft.avoid.map((box, index) => <g key={index}>
      <rect x={box.left} y={box.top} width={box.right - box.left} height={box.bottom - box.top} fill="rgba(2,132,199,0.12)" stroke="#0284c7" strokeWidth={handle / 3} data-target={`avoid-${index}-move`} onPointerDown={begin} style={{ cursor: "move" }} />
      {dot(box.right, box.bottom, `avoid-${index}-size`, "#0284c7", `调整避让区 ${index + 1} 大小`)}
    </g>)}
  </g>;
}

function DraftFields({ draft, setDraft, processes, rulerCm, measure, setCm }: {
  draft: ZoneDraft; setDraft: (draft: ZoneDraft) => void; processes: readonly string[]; rulerCm: string; measure: (value: string) => void; setCm: (key: "w" | "h", value: string) => void;
}) {
  const number = (label: string, value: number, change: (value: number) => void, step = 0.1, tip?: string) => (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <span className="text-[11px] font-semibold text-slate-600">{label}</span>
        {tip && <InfoTip label={label} text={tip} />}
      </div>
      <input type="number" step={step} value={Math.round(value * 10) / 10} onChange={event => change(Number(event.target.value))} className={field} aria-label={label} />
    </div>
  );

  if (draft.kind === "area") {
    const calibrated = Number.isFinite(draft.ppc) && draft.ppc > 1 && draft.ppc <= 200;
    const cm = (px: number) => calibrated ? Math.round(px / draft.ppc * 10) / 10 : "";
    return (
      <div className="space-y-2.5">
        <div className="grid grid-cols-3 gap-2">
          <div className="space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600">最大宽（厘米）</span>
            <input type="number" step={0.5} value={cm(draft.w)} disabled={!calibrated} onChange={event => setCm("w", event.target.value)} className={field} aria-label="最大宽（厘米）" />
          </div>
          <div className="space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600">最大高（厘米）</span>
            <input type="number" step={0.5} value={cm(draft.h)} disabled={!calibrated} onChange={event => setCm("h", event.target.value)} className={field} aria-label="最大高（厘米）" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-semibold text-amber-700">量尺实际长度（厘米）</span>
              <InfoTip align="right" label="量尺校准" text="将橙色量尺两端拖到实物上已知长度的两端（如胸宽、机壳宽），输入真实厘米数即可自动换算像素比例。" />
            </div>
            <input type="number" step={0.5} value={rulerCm} onChange={event => measure(event.target.value)} className={field} aria-label="量尺实际长度（厘米）" />
          </div>
        </div>
        {!calibrated && (
          <p role="status" className="text-[11px] font-medium text-amber-700">
            请先在量尺填入实物厘米数，校准前不能保存区域。
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600">照片朝向</span>
            <select value={draft.view} onChange={event => setDraft({ ...draft, view: event.target.value as "front" | "back" })} className={field} aria-label="照片朝向">
              <option value="front">正面</option>
              <option value="back">背面</option>
            </select>
          </div>
          {number("旋转（度，-45 到 45）", draft.rotate, value => setDraft({ ...draft, rotate: Math.max(-45, Math.min(45, value)) }), 1)}
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label="区域可用工艺">
          {processes.map(item => {
            const on = draft.processes.includes(item);
            return (
              <button
                key={item}
                type="button"
                aria-pressed={on}
                onClick={() => setDraft({ ...draft, processes: on ? draft.processes.filter(other => other !== item) : [...draft.processes, item] })}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${on ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"}`}
              >
                {on ? "✓ " : "+ "}{item}
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  if (draft.kind === "band") {
    return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold text-slate-600">刻在</span>
          <select value={draft.side} onChange={event => setDraft({ ...draft, side: event.target.value as "outer" | "inner" })} className={field} aria-label="刻在">
            <option value="outer">外侧（正面）</option>
            <option value="inner">内侧（内壁）</option>
          </select>
        </div>
        {number("实际字高（毫米）", draft.letterMm, value => setDraft({ ...draft, letterMm: value }))}
        {number("最多字数", draft.chars, value => setDraft({ ...draft, chars: Math.round(value) }), 1)}
        {number("圆弧角度（度）", draft.arc, value => setDraft({ ...draft, arc: value }), 1)}
        {number("照片上字高（像素）", draft.letterPx, value => setDraft({ ...draft, letterPx: value }), 1, "用于控制样例文字在当前商品照片上的视觉大小，不影响实际毫米刻字高度。")}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div className="space-y-1">
        <span className="block text-[11px] font-semibold text-slate-600">照片朝向</span>
        <select value={draft.view} onChange={event => setDraft({ ...draft, view: event.target.value as "front" | "pendant_back" })} className={field} aria-label="照片朝向">
          <option value="front">正面</option>
          <option value="pendant_back">吊坠背面</option>
        </select>
      </div>
      {number("实际字高（毫米）", draft.letterMm, value => setDraft({ ...draft, letterMm: value }))}
      {number("最多字数", draft.chars, value => setDraft({ ...draft, chars: Math.round(value) }), 1)}
      {number("旋转（度）", draft.rotate, value => setDraft({ ...draft, rotate: Math.max(-90, Math.min(90, value)) }), 1)}
    </div>
  );
}
