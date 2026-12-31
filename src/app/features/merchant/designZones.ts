/**
 * Design zones in the store console: where on one product photo a customization may go. The stored shape is
 * exactly the server/engine zone contract (server/context/design-zones.ts); the console edits it in photo
 * pixels and shows real size through a ruler (px per cm). Suggestions only start the store off: nothing is
 * saved until the store has looked at the box on its own photo.
 */
export type ZoneKind = "area" | "band" | "plate";
export type ZonePhoto = { url: string; sha256: string; mime_type: "image/png" | "image/jpeg" | "image/webp"; provenance_marked?: true; width?: number; height?: number };
export type ZoneBox = { left: number; top: number; right: number; bottom: number };
export type StoredZone = Record<string, unknown> & { kind: ZoneKind; option: string; processes: string[]; photo: ZonePhoto };

export type AreaDraft = { kind: "area"; option: string; view: "front" | "back"; x: number; y: number; w: number; h: number; ppc: number; rotate: number; avoid: ZoneBox[]; processes: string[]; maxColors?: number };
export type BandDraft = { kind: "band"; option: string; side: "outer" | "inner"; cx: number; cy: number; rx: number; ry: number; letterPx: number; letterMm: number; arc: number; chars: number };
export type PlateDraft = { kind: "plate"; option: string; view: "front" | "pendant_back"; cx: number; cy: number; w: number; h: number; rotate: number; letterMm: number; chars: number };
export type ZoneDraft = AreaDraft | BandDraft | PlateDraft;

export const AREA_PROCESSES = ["数码直喷", "热转印", "电脑刺绣", "贴片刺绣", "反光贴膜", "UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案"] as const;
export const LETTERING_PROCESS = "激光刻字";
const LIMITS = { cm: 60, ppc: [1, 200], letterMm: [0.3, 20], arc: [5, 160], chars: [1, 40] } as const;

const compactToken = (value: string): string => String(value ?? "").trim().replace(/\s+/gu, "").toLowerCase();

const ZONE_LETTERING_ALIASES = new Map<string, string>([
  ["激光刻字", LETTERING_PROCESS],
  ["镭射刻字", LETTERING_PROCESS],
  ["手工刻字", LETTERING_PROCESS],
  ["cnc刻字", LETTERING_PROCESS],
  ["机械刻字", LETTERING_PROCESS],
  ["钢印刻字", LETTERING_PROCESS],
  ["钢印压字", LETTERING_PROCESS],
  ["手刻文字", LETTERING_PROCESS],
]);

const ZONE_AREA_ALIASES = new Map<string, string>([
  ["数码直喷", "数码直喷"],
  ["热转印", "热转印"],
  ["反光贴膜", "反光贴膜"],
  ["热升华", "热升华"],
  ["丝网印刷", "丝网印刷"],
  ["烫金", "烫金"],
  ["烫银", "烫金"],
  ["烫箔", "烫金"],
  ["鎏金", "烫金"],
  ["热烫金", "烫金"],
  ["激光雕刻图案", "激光雕刻图案"],
  ["激光雕刻", "激光雕刻图案"],
  ["镭射雕刻", "激光雕刻图案"],
  ["手工雕刻", "激光雕刻图案"],
  ["表面微雕", "激光雕刻图案"],
  ["微雕", "激光雕刻图案"],
  ["cnc精雕", "激光雕刻图案"],
  ["精雕", "激光雕刻图案"],
  ["浮雕", "激光雕刻图案"],
  ["木雕", "激光雕刻图案"],
  ["金属雕刻", "激光雕刻图案"],
  ["阴刻", "激光雕刻图案"],
  ["阳刻", "激光雕刻图案"],
  ["蚀刻", "激光雕刻图案"],
  ["压花", "激光雕刻图案"],
  ["皮革压花", "激光雕刻图案"],
  ["压印", "激光雕刻图案"],
  ["钢印", "激光雕刻图案"],
  ["烙印", "激光雕刻图案"],
  ["火漆印", "激光雕刻图案"],
  ["喷砂", "激光雕刻图案"],
  ["雕刻", "激光雕刻图案"],
  ["电脑刺绣", "电脑刺绣"],
  ["刺绣", "电脑刺绣"],
  ["机绣", "电脑刺绣"],
  ["手工刺绣", "电脑刺绣"],
  ["苏绣", "电脑刺绣"],
  ["毛巾绣", "电脑刺绣"],
  ["平绣", "电脑刺绣"],
  ["链式绣", "电脑刺绣"],
  ["立体绣", "电脑刺绣"],
  ["3d刺绣", "电脑刺绣"],
  ["贴片刺绣", "贴片刺绣"],
  ["贴布绣", "贴片刺绣"],
  ["章仔绣", "贴片刺绣"],
  ["徽章绣", "贴片刺绣"],
  ["uv打印", "UV 打印"],
  ["uv彩印", "UV 打印"],
  ["uv印刷", "UV 打印"],
  ["水转印", "UV 打印"],
  ["移印", "UV 打印"],
  ["彩印", "UV 打印"],
  ["柯式烫画", "UV 打印"],
  ["白墨烫画", "UV 打印"],
  ["热压印", "UV 打印"],
  ["数码印花", "UV 打印"],
  ["活性印花", "UV 打印"],
  ["珐琅", "UV 打印"],
  ["珐琅填色", "UV 打印"],
  ["烤漆彩绘", "UV 打印"],
  ["手绘", "UV 打印"],
]);

const POSITION_ATTRIBUTE_LABELS = new Set<string>([
  "位置", "图案位置", "刻字位置", "定制位置", "印花位置", "刺绣位置", "雕刻位置",
  "打印位置", "印刷位置", "区域位置", "定制区域", "可定制位置",
  "position", "placement", "location",
]);

/** Canonical engine physical channel matching server/context/manufacturing-process-canonical.ts. */
export function canonicalZoneProcess(process: string, kind?: ZoneKind): string {
  const trimmed = String(process ?? "").trim();
  if (!trimmed) return "";
  const compact = compactToken(trimmed);
  const lettering = ZONE_LETTERING_ALIASES.get(compact);
  if (lettering) return lettering;
  if ((!kind || kind !== "area") && /(?:刻字|压字|印字)$/u.test(compact)) {
    return LETTERING_PROCESS;
  }
  if (!kind || kind === "area") {
    const area = ZONE_AREA_ALIASES.get(compact);
    if (area) return area;
    if (/烫[金银箔]/u.test(compact)) return "烫金";
    if (/(?:贴布绣|章仔绣|徽章绣)/u.test(compact)) return "贴片刺绣";
    if (/(?:刺绣|绣花|苏绣|湘绣|粤绣|蜀绣|毛巾绣)/u.test(compact)) return "电脑刺绣";
    if (!/(?:刻字|压字|印字)$/u.test(compact) && /(?:雕刻|微雕|精雕|浮雕|蚀刻|压花|压印|烙印)/u.test(compact)) {
      return "激光雕刻图案";
    }
    if (/(?:印花|彩印|烫画|转印|彩绘)/u.test(compact)) return "UV 打印";
  }
  return trimmed;
}

export function defaultKind(category: string): ZoneKind {
  if (/戒指|手环|手镯|指环/u.test(category)) return "band";
  if (/项链|吊坠|手链|牌/u.test(category)) return "plate";
  return "area";
}

/** Which processes a zone of this kind may carry, canonically resolved from the template's allowed processes. */
export function zoneProcesses(kind: ZoneKind, allowed: readonly string[]): string[] {
  const valid = kind === "area" ? new Set<string>(AREA_PROCESSES) : new Set<string>([LETTERING_PROCESS]);
  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const raw of allowed) {
    const canonical = canonicalZoneProcess(raw, kind);
    if (!canonical || !valid.has(canonical) || seen.has(canonical)) continue;
    seen.add(canonical);
    resolved.push(canonical);
  }
  return resolved;
}

function isPositionAttributeLabel(label: string): boolean {
  const compact = compactToken(label);
  return Boolean(compact) && (POSITION_ATTRIBUTE_LABELS.has(compact) || compact.endsWith("位置") || compact.endsWith("部位"));
}

/**
 * Mirrors server `declaredPositionOptions`: returns the explicit buyer position options when the
 * template declares a position selector, or null when safe zones are merchant-locked (no buyer position picker).
 */
export function declaredZoneOptions(
  editable: readonly { readonly label: string; readonly options: readonly string[] }[],
  zoneOptions: readonly string[],
): ReadonlySet<string> | null {
  const zoneSet = new Set(zoneOptions);
  const positionRows = editable.filter(
    row => row.options.length > 0 && (isPositionAttributeLabel(row.label) || row.options.some(opt => zoneSet.has(opt))),
  );
  if (!positionRows.length) return null;
  return new Set(positionRows.flatMap(row => row.options));
}

/** Filters zones against current template position rules & canonical allowed processes without dropping merchant-locked zones or craft aliases. */
export function filterCompatibleZones(
  zones: readonly StoredZone[],
  editable: readonly { readonly label: string; readonly options: readonly string[] }[],
  allowedProcesses: readonly string[],
): StoredZone[] {
  const allowedArea = new Set(zoneProcesses("area", allowedProcesses));
  const allowedLettering = new Set(zoneProcesses("band", allowedProcesses));
  const declared = declaredZoneOptions(editable, zones.map(zone => zone.option));
  return zones.filter(zone => {
    if (declared && !declared.has(zone.option)) return false;
    const allowedSet = zone.kind === "area" ? allowedArea : allowedLettering;
    return zone.processes.length > 0 && zone.processes.every(proc => allowedSet.has(canonicalZoneProcess(proc, zone.kind)));
  });
}

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function toStored(draft: ZoneDraft, photo: ZonePhoto, allowed: readonly string[]): StoredZone {
  if (draft.kind === "area") {
    if (!Number.isFinite(draft.ppc) || draft.ppc <= 1 || draft.ppc > 200) throw new Error("请先用量尺确认真实尺寸");
    const ppc = draft.ppc;
    return { kind: "area", option: draft.option, view: draft.view, center_x: round(draft.x + draft.w / 2), center_y: round(draft.y + draft.h / 2),
      max_width_cm: round(clamp(draft.w / ppc, 0.1, LIMITS.cm)), max_height_cm: round(clamp(draft.h / ppc, 0.1, LIMITS.cm)), px_per_cm: ppc,
      ...(draft.rotate ? { rotate_degrees: round(clamp(draft.rotate, -45, 45)) } : {}),
      ...(draft.avoid.length ? { avoid: draft.avoid.map(box => ({ left: Math.round(box.left), top: Math.round(box.top), right: Math.round(box.right), bottom: Math.round(box.bottom) })) } : {}),
      ...(draft.maxColors === undefined ? {} : { max_colors: draft.maxColors }),
      processes: zoneProcesses("area", draft.processes).filter(item => zoneProcesses("area", allowed).includes(item)), photo };
  }
  if (draft.kind === "band") {
    return { kind: "band", option: draft.option, side: draft.side, center_x: round(draft.cx), center_y: round(draft.cy), radius_x: round(Math.max(5, draft.rx)),
      radius_y: round(Math.max(1, draft.ry)), letter_height_px: round(clamp(draft.letterPx, 5, 200)), letter_height_mm: round(clamp(draft.letterMm, 0.4, 20), 2),
      max_arc_degrees: round(clamp(draft.arc, 6, 160)), max_characters: Math.round(clamp(draft.chars, 1, 40)), processes: [LETTERING_PROCESS], photo };
  }
  return { kind: "plate", option: draft.option, view: draft.view, center_x: round(draft.cx), center_y: round(draft.cy), width_px: round(Math.max(5, draft.w)),
    height_px: round(Math.max(5, draft.h)), ...(draft.rotate ? { rotate_degrees: round(clamp(draft.rotate, -90, 90)) } : {}),
    letter_height_mm: round(clamp(draft.letterMm, 0.4, 20), 2), max_characters: Math.round(clamp(draft.chars, 1, 40)), processes: [LETTERING_PROCESS], photo };
}

const num = (value: unknown, fallback = 0) => typeof value === "number" && Number.isFinite(value) ? value : fallback;

export function fromStored(zone: StoredZone): ZoneDraft {
  if (zone.kind === "area") {
    const ppc = num(zone.px_per_cm), w = num(zone.max_width_cm) * ppc, h = num(zone.max_height_cm) * ppc;
    return { kind: "area", option: zone.option, view: zone.view === "back" ? "back" : "front", x: num(zone.center_x) - w / 2, y: num(zone.center_y) - h / 2, w, h, ppc,
      rotate: num(zone.rotate_degrees), avoid: Array.isArray(zone.avoid) ? zone.avoid as ZoneBox[] : [], processes: zoneProcesses("area", zone.processes),
      ...(zone.max_colors === undefined ? {} : { maxColors: num(zone.max_colors, Number.NaN) }) };
  }
  if (zone.kind === "band") {
    return { kind: "band", option: zone.option, side: zone.side === "inner" ? "inner" : "outer", cx: num(zone.center_x), cy: num(zone.center_y), rx: num(zone.radius_x, 100),
      ry: num(zone.radius_y, 40), letterPx: num(zone.letter_height_px, 30), letterMm: num(zone.letter_height_mm, 1.2), arc: num(zone.max_arc_degrees, 60), chars: num(zone.max_characters, 12) };
  }
  return { kind: "plate", option: zone.option, view: zone.view === "pendant_back" ? "pendant_back" : "front", cx: num(zone.center_x), cy: num(zone.center_y),
    w: num(zone.width_px, 100), h: num(zone.height_px, 40), rotate: num(zone.rotate_degrees), letterMm: num(zone.letter_height_mm, 2), chars: num(zone.max_characters, 10) };
}

/** The product silhouette on a plain studio background: bounding box and the filled runs of a row. */
export type Silhouette = { width: number; height: number; left: number; top: number; right: number; bottom: number; runs: (y: number) => [number, number][] };

export function silhouette(data: Uint8ClampedArray, width: number, height: number): Silhouette | null {
  const at = (x: number, y: number) => (y * width + x) * 4;
  const corners = [at(2, 2), at(width - 3, 2), at(2, height - 3), at(width - 3, height - 3)];
  const base = [0, 1, 2].map(channel => corners.map(index => data[index + channel]!).sort((a, b) => a - b)[1]!);
  const distance = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) distance[i] = Math.max(Math.abs(data[i * 4]! - base[0]!), Math.abs(data[i * 4 + 1]! - base[1]!), Math.abs(data[i * 4 + 2]! - base[2]!));
  // Strict first so soft shadows stay out. A looser threshold wins only when it finds a much larger object
  // (a white garment on a light grey studio background), not when it merely adds a shadow.
  let best: Silhouette | null = null;
  for (const threshold of [45, 24, 12]) {
    const mask = new Uint8Array(width * height), columns = new Uint32Array(width), rows = new Uint32Array(height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (distance[y * width + x]! > threshold) { mask[y * width + x] = 1; columns[x]!++; rows[y]!++; }
    const solid = (counts: Uint32Array, span: number) => [...counts].map(count => count > span * 0.02);
    const cols = solid(columns, height), lines = solid(rows, width);
    const left = cols.indexOf(true), right = cols.lastIndexOf(true), top = lines.indexOf(true), bottom = lines.lastIndexOf(true);
    if (left < 0 || top < 0) continue;
    const w = right - left, h = bottom - top;
    const edges = [left <= 1, top <= 1, right >= width - 2, bottom >= height - 2].filter(Boolean).length;
    if (w * h < width * height * 0.02 || edges >= 2) continue;  // Nothing found, or background shading picked up as an object.
    const runs = (y: number) => {
      const row = Math.round(clamp(y, 0, height - 1)), found: [number, number][] = [];
      let begin = -1;
      for (let x = 0; x <= width; x++) {
        const filled = x < width && mask[row * width + x] === 1;
        if (filled && begin < 0) begin = x;
        if (!filled && begin >= 0) { found.push([begin, x - 1]); begin = -1; }
      }
      // Bridge small gaps (a light fabric shows only its seams and trims at a strict threshold).
      const merged: [number, number][] = [];
      for (const run of found) {
        const last = merged.at(-1);
        if (last && run[0] - last[1] <= width * 0.03) last[1] = run[1]; else merged.push([run[0], run[1]]);
      }
      return merged.filter(([a, b]) => b - a > width * 0.02);
    };
    if (!best || w * h > (best.right - best.left) * (best.bottom - best.top) * 2) best = { width, height, left, top, right, bottom, runs };
  }
  return best;
}

/** Flat garment widths the console assumes before the store measures (the ruler corrects it). */
export function assumedWidthCm(category: string): { cm: number; basis: string } | null {
  if (!/服装|apparel|T恤|T-shirt|衬衫|卫衣|毛衣|睡衣|外套|夹克|羽绒|冲锋|滑雪服|裙|裤/iu.test(category)) return null;
  if (/裤/u.test(category)) return { cm: 40, basis: "腰宽" };
  if (/外套|滑雪|夹克|羽绒|冲锋/u.test(category)) return { cm: 60, basis: "下摆宽" };
  if (/卫衣|毛衣/u.test(category)) return { cm: 56, basis: "胸宽" };
  return { cm: 52, basis: "胸宽" };
}

/** A starting zone for a position, from the photo's silhouette and common placement rules. */
export function suggestZone(option: string, kind: ZoneKind, category: string, shape: Silhouette, processes: string[], view: "front" | "back"): ZoneDraft {
  const cx = (shape.left + shape.right) / 2, h = shape.bottom - shape.top;
  if (kind === "band") {
    const rx = (shape.right - shape.left) / 2, inner = /内/u.test(option);
    return { kind: "band", option, side: inner ? "inner" : "outer", cx, cy: shape.top + h * 0.5, rx: inner ? rx * 0.84 : rx, ry: h * (inner ? 0.335 : 0.355),
      letterPx: Math.max(8, h * 0.085), letterMm: 1.2, arc: inner ? 50 : 60, chars: inner ? 10 : 12 };
  }
  if (kind === "plate") return { kind: "plate", option, view: /背/u.test(option) ? "pendant_back" : "front", cx, cy: shape.top + h * 0.55,
    w: (shape.right - shape.left) * 0.6, h: h * 0.3, rotate: 0, letterMm: 2, chars: 10 };
  const assumed = assumedWidthCm(category);
  // Non-garments have no assumed physical scale or garment placement. The store must measure the
  // photo before this pixel-only starting box can be saved (ppc = 0 deliberately fails validation).
  if (!assumed) {
    const w = (shape.right - shape.left) * 0.5, boxHeight = h * 0.5;
    return { kind: "area", option, view, x: cx - w / 2, y: shape.top + h * 0.25, w, h: boxHeight, ppc: 0, rotate: 0, avoid: [], processes };
  }
  const pants = /裤/u.test(category);
  const bodyRow = shape.top + h * (pants ? 0.03 : 0.72);
  const found = shape.runs(bodyRow).find(([a, b]) => a <= cx && cx <= b), outline = shape.right - shape.left;
  // Sleeves hanging against the body can merge with it; then fall back to a typical share of the outline.
  const body: [number, number] = found && found[1] - found[0] >= outline * 0.4 && found[1] - found[0] <= outline * (pants ? 1 : 0.9) ? found
    : [cx - outline * (pants ? 0.45 : 0.31), cx + outline * (pants ? 0.45 : 0.31)];
  const bodyW = body[1] - body[0], ppc = bodyW / assumed.cm, middle = (body[0] + body[1]) / 2;
  const box = (centerX: number, centerY: number, wCm: number, hCm: number): AreaDraft =>
    ({ kind: "area", option, view, x: centerX - wCm * ppc / 2, y: centerY - hCm * ppc / 2, w: wCm * ppc, h: hCm * ppc, ppc, rotate: 0, avoid: [], processes });
  const leg = (y: number, right: boolean) => {
    const runs = shape.runs(y), pick = right ? runs.filter(([a]) => a >= middle - bodyW * 0.05).at(-1) : runs.find(([, b]) => b <= middle + bodyW * 0.05);
    return pick ? (pick[0] + pick[1]) / 2 : middle + (right ? 1 : -1) * bodyW * 0.25;
  };
  // Placement as a share of the outline, measured on the experience catalog (hooded jackets sit lower: the hood is on top).
  const jacket = /外套|滑雪|夹克|羽绒|冲锋/u.test(category), span = shape.right - shape.left;
  const chest = { dx: jacket ? 0.12 : 0.13, dy: jacket ? 0.42 : 0.24 };
  if (/左胸/u.test(option)) return box(cx + span * chest.dx, shape.top + h * chest.dy, jacket ? 8 : 10, jacket ? 8 : 10);
  if (/右胸/u.test(option)) return box(cx - span * chest.dx, shape.top + h * chest.dy, jacket ? 8 : 10, jacket ? 8 : 10);
  if (/后背|背部|背面/u.test(option)) return box(cx, shape.top + h * (jacket ? 0.44 : 0.27), jacket ? 26 : 28, jacket ? 28 : 35);
  if (/正面|居中|胸前|前胸/u.test(option)) return box(cx, shape.top + h * (jacket ? 0.5 : 0.38), 28, 30);
  if (/左前腿|左腿/u.test(option)) return box(leg(shape.top + h * 0.38, true), shape.top + h * 0.38, 8, 8);
  if (/右前腿|右腿/u.test(option)) return box(leg(shape.top + h * 0.38, false), shape.top + h * 0.38, 8, 8);
  if (/裤脚|脚口/u.test(option)) return box(leg(shape.bottom - h * 0.07, true), shape.bottom - h * 0.07, 6, 4);
  return box(middle, shape.top + h * 0.4, 10, 10);
}

/** What the engine will refuse, in the store's words; null when the zone can be saved. */
export function draftIssue(draft: ZoneDraft, photo: { width: number; height: number }): string | null {
  if (draft.kind === "area") {
    if (!draft.processes.length) return "请选择至少一种可放进区域的工艺";
    if (zoneProcesses("area", draft.processes).length !== draft.processes.length) return "区域工艺包含未知或重复项，请重新选择";
    if (draft.maxColors !== undefined && (!Number.isInteger(draft.maxColors) || draft.maxColors < 1 || draft.maxColors > 12)) return "工艺颜色上限需为 1–12 的整数";
    if (draft.ppc === 0) return "请先用量尺确认真实尺寸";
    if (!Number.isFinite(draft.ppc) || draft.ppc <= 1 || draft.ppc > 200) return "量尺换算不合理，请重新量一段已知长度";
    if (draft.w / draft.ppc > LIMITS.cm || draft.h / draft.ppc > LIMITS.cm) return "区域不能超过 60 厘米";
    if (draft.x < 0 || draft.y < 0 || draft.x + draft.w > photo.width || draft.y + draft.h > photo.height) return "区域超出照片范围";
    const overlap = draft.avoid.some(box => !(draft.x + draft.w <= box.left || draft.x >= box.right || draft.y + draft.h <= box.top || draft.y >= box.bottom));
    return overlap ? "区域和避让区重叠：图案放不进去时会退回整图生成，请缩小区域或移开避让区" : null;
  }
  if (draft.letterMm < LIMITS.letterMm[0] || draft.letterMm > LIMITS.letterMm[1]) return "字高需在 0.3–20 毫米之间";
  if (draft.chars < 1 || draft.chars > 40) return "字数上限需在 1–40 之间";
  if (draft.kind === "band") {
    const top = draft.cy + (draft.side === "outer" ? draft.ry : -draft.ry) - draft.letterPx;
    if (draft.cx - draft.rx < 0 || draft.cx + draft.rx > photo.width || top < 0 || top + draft.letterPx * 2 > photo.height) return "刻字圆弧超出照片范围";
    return null;
  }
  if (draft.cx - draft.w / 2 < 0 || draft.cy - draft.h / 2 < 0 || draft.cx + draft.w / 2 > photo.width || draft.cy + draft.h / 2 > photo.height) return "刻字区域超出照片范围";
  return null;
}

/** Arc of a band's lettering line as an SVG path (outer: the front, lower arc; inner: the far wall, upper arc). */
export function bandPath(draft: BandDraft): string {
  const half = (draft.arc / 2) * Math.PI / 180, sign = draft.side === "outer" ? 1 : -1;
  const point = (angle: number) => `${round(draft.cx + draft.rx * Math.sin(angle))},${round(draft.cy + sign * draft.ry * Math.cos(angle))}`;
  return `M ${point(-half)} A ${round(draft.rx)} ${round(draft.ry)} 0 0 ${sign > 0 ? 0 : 1} ${point(half)}`;
}

/** A silhouette measured on a reduced copy, expressed in the full photo's pixels. */
export function scaleSilhouette(shape: Silhouette, factor: number): Silhouette {
  return { width: shape.width * factor, height: shape.height * factor, left: shape.left * factor, top: shape.top * factor, right: shape.right * factor,
    bottom: shape.bottom * factor, runs: y => shape.runs(y / factor).map(([a, b]) => [a * factor, b * factor] as [number, number]) };
}
