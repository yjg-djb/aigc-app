/**
 * Design zones and the composition command. A zone is store data on a product template
 * (manufacturing_rules.design_zones): where on one store photo a customization may go, in pixels
 * and real centimetres, with its processes. The command tells the engine to keep that photo and
 * design only the zone. Nothing here is decided by a model: position, process and font come from
 * the user's customization choices; the motif and the lettering text come from the designer brief
 * ("图案：…", "刻字：…"), a library style it names ("风格：…") is expanded by code from
 * design-styles.ts, and text-only designs ("文字：…") are typeset by the engine (design-text.ts); every
 * limit comes from the zone. When composition cannot be made safely, return a
 * reason; designer preflight turns known capability limits into conversational
 * guidance before admission. Other whole-image creation paths remain available.
 */
import { DESIGN_QUALITY_LINE, DESIGN_QUALITY_NEGATIVE, designStyle, styleRecipe } from "./design-styles.ts";
import { textCommand, type CompositionText } from "./design-text.ts";
import type { DesignZonePhoto, DesignZoneSpec, ManufacturingAttributeConstraint } from "./manufacturing-constraint-types.ts";
import {
  canonicalCraftKey,
  canonicalDesignZoneProcess,
  craftRenderTexture,
  designZoneProcessAliases,
  isMerchantCraftAllowed,
  resolveMerchantCraftName,
} from "./manufacturing-process-canonical.ts";

export { canonicalDesignZoneProcess };
export type { DesignZonePhoto, DesignZoneSpec };

export const CUSTOM_ATTRIBUTE_PREFIX = "定制·";
const PROCESS_ATTRIBUTE = CUSTOM_ATTRIBUTE_PREFIX + "工艺";
const FONT_ATTRIBUTE = CUSTOM_ATTRIBUTE_PREFIX + "刻字字体";
const ALLOWED_PHOTO_ORIGINS = new Set(["https://staging.fcztcx.com", "https://api.fcztcx.com"]);
const MAX_ZONES = 12;

/** Lettering faces the engine has installed, by the store's font option label. */
export const COMPOSITION_FONTS: Readonly<Record<string, { readonly id: string; readonly script: "latin" | "any"; readonly cjkId?: string }>> = Object.freeze({
  // The engine already ships this licensed Chinese sans face for typesetting.
  // Latin keeps its existing face; explicit handwriting/serif choices are never replaced.
  "无衬线": { id: "builtin-latin", script: "latin", cjkId: "smiley-sans" },
});
const LETTERING_PROCESSES = new Set(["激光刻字"]);
const AREA_PROCESSES = new Set(["数码直喷", "热转印", "电脑刺绣", "贴片刺绣", "反光贴膜",
  "UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案"]);
const AREA_LETTERING_CAPABLE = new Set(["激光雕刻图案", "烫金", "UV 打印"]);


const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim() && value.trim().length <= max && ![...value].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127) ? value.trim() : null;

function photo(value: unknown): DesignZonePhoto | null {
  const source = record(value);
  if (!source || typeof source.url !== "string" || typeof source.sha256 !== "string") return null;
  let url: URL;
  try { url = new URL(source.url); } catch { return null; }
  const mime = source.mime_type ?? "image/png";
  if (!ALLOWED_PHOTO_ORIGINS.has(url.origin) || url.username || url.password || url.hash || url.search || source.url.length > 2048
    || !/^[a-f0-9]{64}$/u.test(source.sha256) || !["image/png", "image/jpeg", "image/webp"].includes(String(mime))
    || (source.provenance_marked !== undefined && typeof source.provenance_marked !== "boolean")) return null;
  return Object.freeze({ url: url.toString(), sha256: source.sha256, mime_type: mime as DesignZonePhoto["mime_type"],
    ...(source.provenance_marked === true ? { provenance_marked: true as const } : {}) });
}

// Mirrors the engine's zone contract (app/composition/zones.py: extra fields forbidden, same ranges), so a zone a
// store saves can never be refused by the engine at generation time.
type Range = readonly [number, number, "open" | "closed"];
const NUMBERS: Readonly<Record<DesignZoneSpec["kind"], Readonly<Record<string, Range>>>> = {
  area: { center_x: [0, Infinity, "closed"], center_y: [0, Infinity, "closed"], max_width_cm: [0, 60, "open"], max_height_cm: [0, 60, "open"],
    px_per_cm: [1, 200, "open"], rotate_degrees: [-45, 45, "closed"] },
  band: { center_x: [0, Infinity, "closed"], center_y: [0, Infinity, "closed"], radius_x: [4, Infinity, "open"], radius_y: [0, Infinity, "open"],
    letter_height_px: [4, 200, "open"], letter_height_mm: [0.3, 20, "open"], max_arc_degrees: [5, 160, "open"] },
  plate: { center_x: [0, Infinity, "closed"], center_y: [0, Infinity, "closed"], width_px: [4, Infinity, "open"], height_px: [4, Infinity, "open"],
    rotate_degrees: [-90, 90, "closed"], letter_height_mm: [0.3, 20, "open"] },
};
const REQUIRED: Readonly<Record<DesignZoneSpec["kind"], readonly string[]>> = {
  area: ["view", "center_x", "center_y", "max_width_cm", "max_height_cm", "px_per_cm"],
  band: ["side", "center_x", "center_y", "radius_x", "radius_y", "letter_height_px", "letter_height_mm", "max_arc_degrees", "max_characters"],
  plate: ["view", "center_x", "center_y", "width_px", "height_px", "letter_height_mm", "max_characters"],
};
const VIEWS: Readonly<Record<DesignZoneSpec["kind"], readonly string[]>> = { area: ["front", "back"], band: ["front"], plate: ["front", "pendant_back"] };
const inRange = (value: unknown, [low, high, kind]: Range) =>
  typeof value === "number" && Number.isFinite(value) && (kind === "open" ? value > low : value >= low) && value <= high;
const integer = (value: unknown, low: number, high: number) => Number.isInteger(value) && (value as number) >= low && (value as number) <= high;

function boxes(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 12 && value.every(item => {
    const box = record(item);
    return box !== null && Object.keys(box).every(key => ["left", "top", "right", "bottom"].includes(key))
      && integer(box.left, 0, 1e6) && integer(box.top, 0, 1e6) && integer(box.right, 1, 1e6) && integer(box.bottom, 1, 1e6)
      && (box.right as number) > (box.left as number) && (box.bottom as number) > (box.top as number);
  });
}

/** Why a zone's geometry would be refused by the engine, or null when it is valid. */
export function zoneGeometryIssue(source: Readonly<Record<string, unknown>>): string | null {
  const kind = source.kind as DesignZoneSpec["kind"];
  if (!NUMBERS[kind]) return "kind";
  const allowed = new Set(["kind", "option", "processes", "photo", ...REQUIRED[kind], ...Object.keys(NUMBERS[kind]),
    ...(kind === "area" ? ["avoid", "max_colors"] : []), ...(kind === "band" ? ["view"] : [])]);
  const extra = Object.keys(source).find(key => !allowed.has(key));
  if (extra) return extra;
  const missing = REQUIRED[kind].find(key => source[key] === undefined);
  if (missing) return missing;
  for (const [key, range] of Object.entries(NUMBERS[kind])) if (source[key] !== undefined && !inRange(source[key], range)) return key;
  if (source.view !== undefined && !VIEWS[kind].includes(String(source.view))) return "view";
  if (kind === "band" && source.side !== "outer" && source.side !== "inner") return "side";
  if (kind !== "area" && !integer(source.max_characters, 1, 40)) return "max_characters";
  if (kind === "area" && source.max_colors !== undefined && !integer(source.max_colors, 1, 12)) return "max_colors";
  if (kind === "area" && source.avoid !== undefined && !boxes(source.avoid)) return "avoid";
  const processes = Array.isArray(source.processes) ? source.processes : [];
  const allowedProcesses = kind === "area" ? AREA_PROCESSES : LETTERING_PROCESSES;
  if (!processes.length || processes.length > allowedProcesses.size || processes.some(process => typeof process !== "string")) return "processes";
  const canonicalProcesses = processes.map(process => canonicalDesignZoneProcess(process, kind));
  if (new Set(canonicalProcesses).size !== canonicalProcesses.length
    || canonicalProcesses.some(process => !allowedProcesses.has(process))) return "processes";
  return null;
}

/** Store zones from a template; anything malformed is dropped (that position falls back, never guesses). */
export function designZones(value: unknown): readonly DesignZoneSpec[] {
  if (!Array.isArray(value)) return Object.freeze([]);
  const zones: DesignZoneSpec[] = [];
  for (const item of value.slice(0, MAX_ZONES)) {
    const source = record(item);
    if (!source || JSON.stringify(source).length > 4096) continue;
    const kind = source.kind, option = text(source.option, 40), shot = photo(source.photo);
    const rawProcesses = Array.isArray(source.processes) ? source.processes.filter((p): p is string => typeof p === "string") : [];
    if ((kind !== "area" && kind !== "band" && kind !== "plate") || !option || !shot || !rawProcesses.length) continue;
    const processes = rawProcesses.map(p => canonicalDesignZoneProcess(p, kind));
    const allowed = kind === "area" ? AREA_PROCESSES : LETTERING_PROCESSES;
    if (processes.some(p => !allowed.has(p)) || zoneGeometryIssue(source) !== null) continue;
    const geometry: Record<string, string | number | readonly unknown[]> = {};
    let valid = true;
    for (const [key, raw] of Object.entries(source)) {
      if (key === "photo") continue;
      if (key === "processes") { geometry[key] = Object.freeze([...processes]); continue; }
      if (typeof raw === "number" ? !Number.isFinite(raw) : typeof raw !== "string" && !Array.isArray(raw)) { valid = false; break; }
      geometry[key] = raw as string | number | readonly unknown[];
    }
    if (valid) zones.push(Object.freeze({ kind, option, processes: Object.freeze([...processes]), photo: shot, geometry: Object.freeze(geometry) }));
  }
  return Object.freeze(zones);
}

/** Key-order-independent JSON (Postgres jsonb does not keep the order objects were written in). */
export function canonicalJson(value: unknown): string {
  const sort = (item: unknown): unknown => Array.isArray(item) ? item.map(sort)
    : item && typeof item === "object" ? Object.fromEntries(Object.keys(item as Record<string, unknown>).sort().map(key => [key, sort((item as Record<string, unknown>)[key])])) : item;
  return JSON.stringify(sort(value));
}

export interface CompositionCommand {
  readonly zone: Readonly<Record<string, unknown>>;
  readonly photo: DesignZonePhoto;
  readonly process: string;
  readonly artwork?: { readonly prompt: string; readonly negative_prompt: string; readonly background: "white" | "black"; readonly width_cm?: number };
  readonly lettering?: { readonly text: string; readonly font: string };
  readonly text?: CompositionText;
  readonly render?: { readonly prompt: string };
}
export type CompositionDecision = { readonly command: CompositionCommand; readonly resolvedProcess?: string } | { readonly fallback: string };

const LIGHT_INK = /白|米色|米白|奶油|象牙|银|浅|淡|荧光|亮黄|柠檬/u;
// A dark subject on a black ground cannot be cut out (2026-10-19: a black gorilla with cream teeth lost its face).
const DARK_INK = /黑|深|墨|藏青|炭|棕|褐|咖啡|灰|暗/u;
const ARTWORK_NEGATIVE = "衣服，T恤，裤子，外套，商品，模特，人体，照片，背景场景，阴影，边框，渐变背景，水印，多余文字";

function tagged(items: unknown, tag: string): string | null {
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    const match = typeof item === "string" ? item.match(new RegExp(`^\\s*${tag}\\s*[:：]\\s*(.+)$`, "u")) : null;
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())) : [];
}

/**
 * Which zone option the user chose. The designer's "位置：" line comes first: it reconciles what the user
 * said in the dialogue with the customization choice the designer saw (2026-10-19: the user asked for
 * "正面居中", the designer agreed, and a stale "左胸" choice placed a small chest print the review then
 * rejected twice). Otherwise "定制·<label>" for an editable attribute whose options contain zone options.
 * A choice of a position the store has not measured yet is honoured by returning null (the whole-image
 * path), never by moving the design to another zone.
 */
function chosenOption(zones: readonly DesignZoneSpec[], attributes: Readonly<Record<string, string>>,
                      editable: readonly ManufacturingAttributeConstraint[], fallbackText: string,
                      designerPosition: string | null): string | null {
  const options = new Set(zones.map(zone => zone.option));
  if (designerPosition) return options.has(designerPosition) ? designerPosition : null;
  for (const attribute of editable) {
    if (!(attribute.options ?? []).some(option => options.has(option))) continue;
    const value = attributes[CUSTOM_ATTRIBUTE_PREFIX + attribute.label];
    if (value) return options.has(value) ? value : null;
  }
  // No explicit choice: a position the brief names, else the store's first position.
  const named = zones.find(zone => fallbackText.includes(zone.option));
  return named?.option ?? zones[0]?.option ?? null;
}

function renderPrompt(realProcess: string, engineProcess: string, productType: string): { prompt: string } | undefined {
  const feel = craftRenderTexture(realProcess, engineProcess);
  if (!feel) return undefined;
  return { prompt: `这是${productType}商品照片的局部特写，设计已经放在最终要求的位置和大小。请输出同一张照片：设计的形状、线条粗细、颜色、大小和位置保持完全不变（不要放大或缩小），只把它${feel}；` +
    "商品的面料、材质、颜色、褶皱、缝线和光线全部保持原样，不新增任何元素、文字、阴影或纹理。" };
}

/**
 * Resolves the merchant's real craft name locked for a design (works for both safe-zone
 * compositions and whole-image / 3D designs, preserving "手工雕刻" vs "激光雕刻" fidelity).
 */
export function resolveDesignMerchantCraft(input: {
  readonly brief?: Readonly<Record<string, unknown>> | null;
  readonly attributes?: Readonly<Record<string, string>>;
  readonly allowedProcesses?: readonly string[];
  readonly compositionProcess?: string | null;
  readonly zoneKind?: DesignZoneSpec["kind"];
  readonly promptText?: string;
}): string | null {
  const allowed = (input.allowedProcesses ?? []).map(item => item.trim()).filter(Boolean);
  const rawRequested = tagged(input.brief?.designElements, "工艺") || input.attributes?.[PROCESS_ATTRIBUTE] || null;
  if (rawRequested) {
    if (!allowed.length) return rawRequested;
    const reqKey = canonicalCraftKey(rawRequested);
    const matched = allowed.find(item => item === rawRequested || canonicalCraftKey(item) === reqKey);
    if (matched) return matched;
  }
  if (input.compositionProcess) {
    return resolveMerchantCraftName({
      allowedProcesses: allowed,
      engineProcess: input.compositionProcess,
      kind: input.zoneKind ?? "area",
      requestedRaw: rawRequested,
      promptText: input.promptText,
    });
  }
  if (allowed.length === 1) return allowed[0]!;
  if (allowed.length > 1 && input.promptText) {
    const mentioned = allowed.find(item => input.promptText!.includes(item));
    if (mentioned) return mentioned;
  }
  return null;
}

/** Resolve the selected direction once for both composition and the generation compiler.
 * Only exact, structured designMoves tags carry choices; titles and prose never choose a font. */
export function conceptBrief(design: { readonly brief: Readonly<Record<string, unknown>>; readonly concepts: readonly Readonly<Record<string, unknown>>[] },
                             conceptId?: string): Readonly<Record<string, unknown>> {
  const concept = conceptId ? design.concepts.find(item => item.id === conceptId) : undefined;
  if (!concept) return design.brief;
  const updates = ["风格", "位置", "刻字字体", "工艺"].flatMap(tag => {
    const value = tagged(concept.designMoves, tag);
    return value ? [[tag, value] as const] : [];
  });
  const lettering = tagged(concept.designMoves, "刻字");
  // A legacy direction may mention a different face in its prompt. Do not inherit
  // the first direction's face and silently turn that selected direction into sans.
  const replaced = new Set(["刻字字体", ...updates.map(([tag]) => tag)]);
  const existing = strings(design.brief.designElements);
  const elements = existing.filter(item => ![...replaced].some(tag => new RegExp(`^\\s*${tag}\\s*[:：]`, "u").test(item)));
  if (!updates.length && !lettering && elements.length === existing.length) return design.brief;
  const style = updates.find(([tag]) => tag === "风格")?.[1];
  return Object.freeze({ ...design.brief, designElements: [...elements, ...updates.map(([tag, value]) => `${tag}：${value}`)],
    ...(style ? { style } : {}),
    ...(lettering ? { personalization: [...strings(design.brief.personalization).filter(item => !/^\s*刻字\s*[:：]/u.test(item)), `刻字：${lettering}`] } : {}) });
}

export function chooseComposition(input: {
  readonly zones: readonly DesignZoneSpec[];
  readonly allowedProcesses: readonly string[];
  readonly editableAttributes: readonly ManufacturingAttributeConstraint[];
  readonly attributes: Readonly<Record<string, string>>;
  readonly brief: Readonly<Record<string, unknown>>;
  readonly generationPrompt: string;
  readonly productType: string;
  /** True when the customization choices are exactly those the designer saw for this brief. */
  readonly briefSawAttributes?: boolean;
  /** A selected direction must name a font or retain an explicit user choice; never guess from its title. */
  readonly requireExplicitLetteringFont?: boolean;
}): CompositionDecision {
  if (!input.zones.length) return { fallback: "NO_DESIGN_ZONES" };
  const lettering = tagged(input.brief.personalization, "刻字");
  const motif = tagged(input.brief.designElements, "图案");
  // Text only ("文字：…", no picture) is typeset by the engine in a real face: exact, no image call.
  const words = tagged(input.brief.designElements, "文字");
  let kind: "lettering" | "artwork" | "text" | null = lettering ? "lettering" : motif ? "artwork" : words ? "text" : null;
  if (!kind) return { fallback: "BRIEF_HAS_NO_COMPOSITION" };
  let effectiveWords = words;
  let surfaceLettering = false;
  let candidates = input.zones.filter(zone => (kind === "lettering") === (zone.kind !== "area"));
  // Surface engraving / foil / UV items (phone cases, cups, lighters) often have only an `area` zone:
  // route a user's "刻字：…" request seamlessly to exact area typesetting instead of rejecting it.
  if (!candidates.length && kind === "lettering" && lettering) {
    const allowedArea = new Set(input.allowedProcesses.map(process => canonicalDesignZoneProcess(process, "area")));
    const engravingAreaCandidates = input.zones.filter(zone =>
      zone.kind === "area" && zone.processes.some(proc => {
        const canonical = canonicalDesignZoneProcess(proc, "area");
        return AREA_LETTERING_CAPABLE.has(canonical) && allowedArea.has(canonical);
      }),
    );
    if (engravingAreaCandidates.length) {
      kind = "text";
      effectiveWords = lettering;
      surfaceLettering = true;
      candidates = engravingAreaCandidates;
    }
  }
  if (!candidates.length) return { fallback: "NO_ZONE_FOR_DESIGN_KIND" };
  const position = input.briefSawAttributes ? tagged(input.brief.designElements, "位置") : null;
  const option = chosenOption(candidates, input.attributes, input.editableAttributes, `${motif ?? ""}${input.generationPrompt}`, position);
  const zone = candidates.find(item => item.option === option);
  if (!zone) return { fallback: "POSITION_NOT_MEASURED" };
  const canonicalAllowed = new Set(input.allowedProcesses.map(process => canonicalDesignZoneProcess(process, zone.kind)));
  const zoneProcesses = [...new Set(zone.processes.map(process => canonicalDesignZoneProcess(process, zone.kind)))];
  const allowed = zoneProcesses.filter(process => canonicalAllowed.has(process) && (!surfaceLettering || AREA_LETTERING_CAPABLE.has(process)));
  const rawRequested = (input.briefSawAttributes ? tagged(input.brief.designElements, "工艺") : null) || input.attributes[PROCESS_ATTRIBUTE];
  const requested = rawRequested ? canonicalDesignZoneProcess(rawRequested, zone.kind) : null;
  // Never replace an explicit process with another one when a store doesn't support that real craft.
  if (rawRequested && (!requested || !allowed.includes(requested) || !isMerchantCraftAllowed(input.allowedProcesses, rawRequested))) {
    return { fallback: "PROCESS_NOT_ALLOWED" };
  }
  const processOptions = input.editableAttributes.find(attribute => attribute.label === "工艺")?.options;
  const canonicalProcessOptions = processOptions?.map(option => canonicalDesignZoneProcess(option, zone.kind));
  if (requested && canonicalProcessOptions?.length && !canonicalProcessOptions.includes(requested)) return { fallback: "PROCESS_NOT_ALLOWED" };
  const named = allowed.find(process => input.generationPrompt.includes(process))
    ?? allowed.find(process =>
      input.allowedProcesses.some(real => canonicalDesignZoneProcess(real, zone.kind) === process && input.generationPrompt.includes(real))
      || designZoneProcessAliases(process).some(alias => input.generationPrompt.includes(alias)),
    );
  const process = requested && allowed.includes(requested) ? requested : named ?? allowed[0];
  if (!process) return { fallback: "PROCESS_NOT_ALLOWED" };
  const realProcess = resolveMerchantCraftName({
    allowedProcesses: input.allowedProcesses,
    engineProcess: process,
    kind: zone.kind,
    requestedRaw: rawRequested,
    promptText: input.generationPrompt,
  });
  const base = { zone: { ...zone.geometry, kind: zone.kind, option: zone.option, processes: zoneProcesses }, photo: zone.photo, process,
    ...(renderPrompt(realProcess, process, input.productType) ? { render: renderPrompt(realProcess, process, input.productType)! } : {}) };
  if (kind === "text") {
    const requestedTextFont = tagged(input.brief.designElements, "字体");
    const autoTextFont = requestedTextFont || (/[^\x20-\x7e]/u.test(effectiveWords!) ? "潮流中文体" : "现代无衬线");
    const text = textCommand({ text: effectiveWords!, font: autoTextFont,
      color: tagged(input.brief.designElements, "文字颜色"), effect: tagged(input.brief.designElements, "文字效果") });
    if ("fallback" in text) return text;
    // Multi-colour text effects cannot be silently flattened into a single foil or engraving mask.
    if ((process === "烫金" || process === "激光雕刻图案") && text.effect !== "none")
      return { fallback: "TEXT_PROCESS_REQUIRES_SINGLE_COLOR" };
    return { resolvedProcess: realProcess, command: Object.freeze({ ...base, text }) };
  }
  if (kind === "lettering") {
    const explicit = (input.briefSawAttributes ? tagged(input.brief.designElements, "刻字字体") : null) || input.attributes[FONT_ATTRIBUTE];
    if (!explicit && input.requireExplicitLetteringFont) return { fallback: "LETTERING_FONT_UNSPECIFIED" };
    const label = explicit || "无衬线";
    const fontOptions = input.editableAttributes.find(attribute => attribute.label === "刻字字体")?.options;
    if (fontOptions?.length && !fontOptions.includes(label)) return { fallback: "FONT_NOT_ALLOWED" };
    const font = COMPOSITION_FONTS[label];
    if (!font) return { fallback: "FONT_NOT_INSTALLED" };
    let fontId = font.id;
    if (font.script === "latin" && !/^[\x20-\x7e]+$/u.test(lettering!)) {
      // Bound the advertised scripts. The compositor still verifies each glyph;
      // unsupported characters must never become boxes engraved onto a product.
      if (!font.cjkId || !/^[\x20-\x7e\u3000-\u303f\u3400-\u9fff\uff00-\uffef]+$/u.test(lettering!))
        return { fallback: "FONT_LACKS_SCRIPT" };
      fontId = font.cjkId;
    }
    if (lettering!.length > Number(zone.geometry.max_characters ?? 0)) return { fallback: "LETTERING_TOO_LONG" };
    return { resolvedProcess: realProcess, command: Object.freeze({ ...base, lettering: { text: lettering!, font: fontId } }) };
  }
  const colors = strings(input.brief.colors), style = typeof input.brief.style === "string" ? input.brief.style.trim() : "";
  // A library style the designer chose ("风格：…") becomes its tested recipe; any other style stays the user's words.
  const chosenStyle = designStyle(tagged(input.brief.designElements, "风格"));
  const recipe = chosenStyle ? styleRecipe(chosenStyle, process) : null;
  const limited = process === "丝网印刷" || process === "烫金" || process === "激光雕刻图案";
  const maxColors = typeof zone.geometry.max_colors === "number" ? zone.geometry.max_colors : 6;
  if (limited) {
    const explicitStyle = chosenStyle ?? designStyle(style);
    if (explicitStyle && !styleRecipe(explicitStyle, process)) return { fallback: "STYLE_NOT_SUPPORTED_BY_PROCESS" };
    const limit = process === "丝网印刷" ? maxColors : 1;
    if (new Set(colors.map(color => color.trim())).size > limit) return { fallback: "COLORS_EXCEED_PROCESS_LIMIT" };
  }
  const inks = `${colors.join(" ")} ${motif}`, light = LIGHT_INK.test(inks) && !DARK_INK.test(inks);
  const size = motif!.match(/(\d+(?:\.\d+)?)\s*(?:厘米|cm|CM)/u);
  // Style follows the process: embroidery needs clean flat colour areas; a print keeps the requested look
  // (a realistic face stays realistic). Only the plain, frame-free background is fixed, for keying.
  const look = process === "电脑刺绣" || process === "贴片刺绣"
    ? `适合刺绣的简洁平面图案：色块清晰、轮廓干净、最多 ${maxColors} 种颜色，没有细小渐变和投影。`
    : process === "丝网印刷" ? `适合丝网印刷的清晰套色色块，遵守店铺区域最多 ${maxColors} 种颜色的工艺限制，不添加渐变或额外色层。`
    : process === "烫金" ? "采用一种箔色的清晰实心图形或线条，不混入第二种颜色、渐变或阴影。"
    : process === "激光雕刻图案" ? "采用单色激光雕刻图案：清晰连贯的线条或实心形状，不包含彩色填充、渐变或阴影。"
    : recipe ? "" : "图案本身细节清晰完整，按要求的风格呈现（可以写实）。";
  // A picture with text stays drawn for now; the exact words are spelled out for the model.
  const prompt = `只画一个独立的图案，不要画衣服、商品、模特或任何场景：${motif}。` + (words ? `图案中的文字必须是“${words}”，一字不差。` : "") +
    (colors.length ? `配色：${colors.join("、")}。` : "") + (recipe ? `风格：${recipe.recipe}` : style ? `风格：${style}。` : "") +
    look + DESIGN_QUALITY_LINE +
    `图案完整居中、四周留白，背景是纯${light ? "黑" : "白"}色，背景上没有投影、边框或任何场景。`;
  const negative = [ARTWORK_NEGATIVE, DESIGN_QUALITY_NEGATIVE, recipe?.avoid].filter(Boolean).join("，");
  return { resolvedProcess: realProcess, command: Object.freeze({ ...base, artwork: { prompt: prompt.slice(0, 2000), negative_prompt: negative.slice(0, 1000),
    background: light ? "black" as const : "white" as const, ...(size ? { width_cm: Math.min(60, Number(size[1])) } : {}) } }) };
}
