import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { Crop, Loader2, Trash2, Upload, Wand2 } from "lucide-react";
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
const field = "h-11 w-full rounded-[13px] bg-white px-3 text-[11px] ring-1 ring-slate-200";

/**
 * Store-drawn design zones for one product template. A zone is drawn on the product's own photo; the box is the
 * largest the design may be, the ruler turns pixels into centimetres, and keep-clear boxes mark pockets, zips or
 * seams. Positions without a zone keep the whole-image generation path. Zones are saved with the template.
 */
export function DesignZoneEditor({ category, options, allowedProcesses, photos, zones, onChange }: {
  category: string; options: readonly string[]; allowedProcesses: readonly string[]; photos: readonly string[];
  zones: readonly StoredZone[]; onChange: (zones: readonly StoredZone[]) => void;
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

  useEffect(() => () => { if (loaded) URL.revokeObjectURL(loaded.objectUrl); }, [loaded]);

  const placeRuler = (next: ZoneDraft) => {
    if (next.kind !== "area") return;
    const y = Math.min(next.y + next.h + next.h * 0.25, (loaded?.photo.height ?? next.y + next.h * 2) - 4);
    setRuler([{ x: next.x, y }, { x: next.x + next.w, y }]); setRulerCm(next.ppc > 1 ? String(Math.round(next.w / next.ppc * 10) / 10) : "");
  };

  const suggest = (photo: LoadedZonePhoto, zoneKind: ZoneKind, view: "front" | "back") => {
    const shape = photo.pixels && silhouette(photo.pixels.data, photo.pixels.width, photo.pixels.height);
    if (!shape) { setNotice("没有识别出商品轮廓（背景需为纯色），请手动拖动区域框"); return null; }
    const next = suggestZone(option, zoneKind, category, scaleSilhouette(shape, (photo.photo.width ?? 1) / photo.pixels!.width), zoneProcesses(zoneKind, allowedProcesses), view);
    setDraft(next); placeRuler(next);
    setNotice(next.kind === "area"
      ? next.ppc === 0 ? "已放置待校准的区域框。请拖到单个可定制表面，避开镜头、开孔和结构边缘，再用量尺确认真实尺寸"
        : "已按常见位置建议区域。请拖动框到准确位置，再用量尺量一段已知长度（例如胸宽）核对尺寸"
      : "已按商品轮廓建议刻字位置，请拖动控制点贴合实物");
    return next;
  };

  const load = async (url: string, zone?: StoredZone) => {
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
      } else suggest(photo, kind, /背/u.test(url) ? "back" : "front");
    } catch (error) { setLoaded(null); setNotice(error instanceof Error ? error.message : "照片读取失败"); }
    finally { setLoading(false); }
  };

  // A photo for this position (typically the back) uploaded here: hosted by the platform, then pinned by its served bytes.
  const upload = async (file?: File) => {
    if (!file || loading) return;
    setLoading(true); setNotice("");
    try {
      const stored = await uploadProductImage(file);
      setUploaded(current => current.includes(stored.url) ? current : [...current, stored.url]);
      setLoading(false);
      await load(stored.url);
      setNotice("照片已上传。区域随商品模板保存后，这张照片会一直可用");
    } catch (error) { setNotice(error instanceof Error ? error.message : "照片上传失败"); setLoading(false); }
  };

  const choose = (next: string) => {
    setOption(next); setNotice(""); setDraft(null); setLoaded(null);
    const zone = zones.find(item => item.option === next);
    if (zone) void load(zone.photo.url, zone);
    else { setPhotoUrl(""); setKind(defaultKind(category)); }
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

  return <fieldset className="space-y-3 rounded-[13px] bg-slate-50 p-3 ring-1 ring-slate-200">
    <legend className="flex items-center gap-1 text-[11px] font-extrabold text-slate-700"><Crop size={13} />设计区域（建议设置）</legend>
    <p className="text-[10px] font-bold text-slate-400">设置后，用户选这个位置时商品照片保持不变，只在框内放图案或刻字，效果更真实、出图更快。没有设置的位置仍用整图生成。</p>
    {!options.length ? <p className="text-[10px] font-bold text-amber-700">请先在「可编辑属性」里添加位置选项（例如：左胸、后背、内侧）。</p> :
      <div className="flex flex-wrap gap-2" aria-label="设计区域位置">{options.map(item => {
        const zone = zones.find(other => other.option === item);
        return <button key={item} type="button" onClick={() => choose(item)} aria-pressed={item === option}
          className={`rounded-[12px] px-3 py-2 text-left text-[11px] font-bold ring-1 ${item === option ? "bg-indigo-50 text-indigo-700 ring-indigo-100" : "bg-white text-slate-700 ring-slate-200"}`}>
          {item}<span className={`block text-[10px] ${zone ? "text-emerald-600" : "text-amber-600"}`}>{zone ? `已设置 · ${KIND_LABEL[zone.kind]}` : "未设置 · 整图生成"}</span></button>;
      })}</div>}
    {option && <div className="space-y-3 rounded-[13px] bg-white p-3 ring-1 ring-slate-200">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-[10px] font-bold text-slate-500">照片<select value={photoUrl} onChange={event => event.target.value && void load(event.target.value)} className={field} aria-label="区域照片">
          <option value="">选择这个位置所在的商品照片</option>{choices.map((url, index) => <option key={url} value={url}>{/背/u.test(url) || /-back\./u.test(url) ? "背面照" : `照片 ${index + 1}`} · {url.split("/").at(-1)}</option>)}</select></label>
        <label className="space-y-1 text-[10px] font-bold text-slate-500">区域类型<select value={kind} onChange={event => changeKind(event.target.value as ZoneKind)} className={field} aria-label="区域类型">
          {(Object.keys(KIND_LABEL) as ZoneKind[]).map(item => <option key={item} value={item}>{KIND_LABEL[item]}</option>)}</select></label>
      </div>
      <label className={`flex h-9 w-fit items-center gap-1 rounded-[12px] px-3 text-[10px] font-bold ring-1 ring-slate-200 ${loading ? "bg-slate-100 text-slate-400" : "cursor-pointer bg-white text-slate-700"}`}>
        <Upload size={13} aria-hidden="true" />上传这个位置的照片（例如背面照）
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={loading} className="hidden" aria-label="上传区域照片"
          onChange={event => { void upload(event.target.files?.[0]); event.currentTarget.value = ""; }} />
      </label>
      {!processes.length && <p className="text-[10px] font-bold text-amber-700">这件商品的可用工艺里没有能放进{KIND_LABEL[kind]}的工艺（{kind === "area" ? "印花、刺绣、UV 打印、热升华、丝网印刷、烫金或激光雕刻图案" : "激光刻字"}）。</p>}
      {loading && <p role="status" className="flex items-center gap-2 text-[10px] font-bold text-slate-400"><Loader2 size={13} className="animate-spin" />正在读取照片并识别商品轮廓</p>}
      {loaded && draft && <>
        <svg ref={svg} viewBox={`0 0 ${width} ${height}`} className="w-full touch-none select-none rounded-[12px] bg-slate-100" role="img" aria-label={`「${option}」的区域，在商品照片上`}
          onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
          <image href={loaded.objectUrl} width={width} height={height} />
          {draft.kind === "area" && <AreaShapes draft={draft} preview={preview} handle={handle} begin={begin} dot={dot} />}
          {draft.kind === "band" && <g>
            <path id="ido-zone-arc" d={bandPath(draft)} fill="none" stroke="#e11d48" strokeWidth={handle / 3} strokeDasharray={`${handle} ${handle / 2}`} data-target="move" onPointerDown={begin} style={{ cursor: "move" }} />
            {preview && <text fontSize={draft.letterPx} fill="rgba(30,30,30,0.72)" fontFamily="sans-serif"><textPath href="#ido-zone-arc" startOffset="50%" textAnchor="middle" dominantBaseline="middle">Forever</textPath></text>}
            {dot(draft.cx, draft.cy + (draft.side === "outer" ? draft.ry : -draft.ry), "ry", "#e11d48", "调整圆弧高度")}
            {dot(draft.cx + draft.rx * Math.sin(draft.arc * Math.PI / 360), draft.cy + (draft.side === "outer" ? 1 : -1) * draft.ry * Math.cos(draft.arc * Math.PI / 360), "rx", "#e11d48", "调整圆弧宽度")}
          </g>}
          {draft.kind === "plate" && <g transform={`rotate(${draft.rotate} ${draft.cx} ${draft.cy})`}>
            <rect x={draft.cx - draft.w / 2} y={draft.cy - draft.h / 2} width={draft.w} height={draft.h} fill="rgba(225,29,72,0.06)" stroke="#e11d48" strokeWidth={handle / 3} strokeDasharray={`${handle} ${handle / 2}`} data-target="move" onPointerDown={begin} style={{ cursor: "move" }} />
            {preview && <text x={draft.cx} y={draft.cy} fontSize={draft.h * 0.6} textLength={draft.w * 0.86} lengthAdjust="spacingAndGlyphs" textAnchor="middle" dominantBaseline="central" fill="rgba(30,30,30,0.72)" fontFamily="sans-serif">Forever</text>}
            {dot(draft.cx + draft.w / 2, draft.cy + draft.h / 2, "size", "#e11d48", "调整刻字区域大小")}
          </g>}
          {draft.kind === "area" && <g>
            <line x1={ruler[0].x} y1={ruler[0].y} x2={ruler[1].x} y2={ruler[1].y} stroke="#d97706" strokeWidth={handle / 3} />
            {dot(ruler[0].x, ruler[0].y, "ruler-a", "#d97706", "量尺起点")}{dot(ruler[1].x, ruler[1].y, "ruler-b", "#d97706", "量尺终点")}
          </g>}
        </svg>
        <div className="flex flex-wrap gap-2 text-[10px] font-bold">
          <button type="button" onClick={() => suggest(loaded, kind, draft.kind === "area" ? draft.view : "front")} className="flex h-9 items-center gap-1 rounded-[12px] bg-white px-3 text-slate-700 ring-1 ring-slate-200"><Wand2 size={13} />重新建议</button>
          <button type="button" onClick={() => setPreview(value => !value)} aria-pressed={preview} className="h-9 rounded-[12px] bg-white px-3 text-slate-700 ring-1 ring-slate-200">{preview ? "隐藏样例" : "显示样例"}</button>
          {draft.kind === "area" && <button type="button" onClick={() => setDraft({ ...draft, avoid: [...draft.avoid, { left: draft.x + draft.w + 10, top: draft.y, right: draft.x + draft.w + 10 + draft.w / 2, bottom: draft.y + draft.h / 2 }].slice(0, 12) })}
            className="h-9 rounded-[12px] bg-white px-3 text-indigo-700 ring-1 ring-indigo-100">+ 避让区（开孔、镜头、口袋、缝线）</button>}
          {draft.kind === "area" && draft.avoid.length > 0 && <button type="button" onClick={() => setDraft({ ...draft, avoid: draft.avoid.slice(0, -1) })} className="h-9 rounded-[12px] bg-white px-3 text-slate-700 ring-1 ring-slate-200">撤销最后一个避让区</button>}
        </div>
        <DraftFields draft={draft} setDraft={setDraft} processes={processes} rulerCm={rulerCm} measure={measure} setCm={setCm} />
      </>}
      {notice && <p role="status" className="rounded-[12px] bg-slate-50 px-3 py-2 text-[10px] font-bold text-slate-600">{notice}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={save} className="h-11 rounded-[13px] bg-slate-950 text-[11px] font-extrabold text-white">确认「{option}」的区域</button>
        {stored && <button type="button" onClick={remove} className="flex h-11 items-center justify-center gap-1 rounded-[13px] bg-white text-[11px] font-extrabold text-rose-700 ring-1 ring-rose-200"><Trash2 size={13} />改回整图生成</button>}
      </div>
    </div>}
  </fieldset>;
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
  const number = (label: string, value: number, change: (value: number) => void, step = 0.1) =>
    <label className="space-y-1 text-[10px] font-bold text-slate-500">{label}<input type="number" step={step} value={Math.round(value * 10) / 10} onChange={event => change(Number(event.target.value))} className={field} aria-label={label} /></label>;
  if (draft.kind === "area") {
    const calibrated = Number.isFinite(draft.ppc) && draft.ppc > 1 && draft.ppc <= 200;
    const cm = (px: number) => calibrated ? Math.round(px / draft.ppc * 10) / 10 : "";
    return <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        <label className="space-y-1 text-[10px] font-bold text-slate-500">最大宽（厘米）<input type="number" step={0.5} value={cm(draft.w)} disabled={!calibrated} onChange={event => setCm("w", event.target.value)} className={field} aria-label="最大宽（厘米）" /></label>
        <label className="space-y-1 text-[10px] font-bold text-slate-500">最大高（厘米）<input type="number" step={0.5} value={cm(draft.h)} disabled={!calibrated} onChange={event => setCm("h", event.target.value)} className={field} aria-label="最大高（厘米）" /></label>
        <label className="space-y-1 text-[10px] font-bold text-amber-700">量尺实际长度（厘米）<input type="number" step={0.5} value={rulerCm} onChange={event => measure(event.target.value)} className={field} aria-label="量尺实际长度（厘米）" /></label>
      </div>
      {!calibrated && <p role="status" className="text-[10px] font-bold text-amber-700">请将量尺两端放到实物上已知长度的两端，并填写真实厘米数；校准前不能保存区域或填写最大尺寸。</p>}
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-[10px] font-bold text-slate-500">照片朝向<select value={draft.view} onChange={event => setDraft({ ...draft, view: event.target.value as "front" | "back" })} className={field} aria-label="照片朝向"><option value="front">正面</option><option value="back">背面</option></select></label>
        {number("旋转（度，-45 到 45）", draft.rotate, value => setDraft({ ...draft, rotate: Math.max(-45, Math.min(45, value)) }), 1)}
      </div>
      <div className="flex flex-wrap gap-2" aria-label="区域可用工艺">{processes.map(item => {
        const on = draft.processes.includes(item);
        return <button key={item} type="button" aria-pressed={on} onClick={() => setDraft({ ...draft, processes: on ? draft.processes.filter(other => other !== item) : [...draft.processes, item] })}
          className={`rounded-full px-3 py-1 text-[11px] font-bold ring-1 ${on ? "bg-indigo-50 text-indigo-700 ring-indigo-100" : "bg-white text-slate-500 ring-slate-200"}`}>{on ? "✓ " : "+ "}{item}</button>;
      })}</div>
    </div>;
  }
  if (draft.kind === "band") return <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    <label className="space-y-1 text-[10px] font-bold text-slate-500">刻在<select value={draft.side} onChange={event => setDraft({ ...draft, side: event.target.value as "outer" | "inner" })} className={field} aria-label="刻在"><option value="outer">外侧（正面）</option><option value="inner">内侧（看得见的内壁）</option></select></label>
    {number("实际字高（毫米）", draft.letterMm, value => setDraft({ ...draft, letterMm: value }))}
    {number("最多字数", draft.chars, value => setDraft({ ...draft, chars: Math.round(value) }), 1)}
    {number("圆弧角度（度）", draft.arc, value => setDraft({ ...draft, arc: value }), 1)}
    {number("照片上字高（像素）", draft.letterPx, value => setDraft({ ...draft, letterPx: value }), 1)}
  </div>;
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    <label className="space-y-1 text-[10px] font-bold text-slate-500">照片朝向<select value={draft.view} onChange={event => setDraft({ ...draft, view: event.target.value as "front" | "pendant_back" })} className={field} aria-label="照片朝向"><option value="front">正面</option><option value="pendant_back">吊坠背面</option></select></label>
    {number("实际字高（毫米）", draft.letterMm, value => setDraft({ ...draft, letterMm: value }))}
    {number("最多字数", draft.chars, value => setDraft({ ...draft, chars: Math.round(value) }), 1)}
    {number("旋转（度）", draft.rotate, value => setDraft({ ...draft, rotate: Math.max(-90, Math.min(90, value)) }), 1)}
  </div>;
}
