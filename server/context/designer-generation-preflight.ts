import type { GenerationCapabilities } from "./generation-capabilities.ts";
export type { GenerationCapabilities } from "./generation-capabilities.ts";
import { createHash } from "node:crypto";
import { normalizeAiGuideResult, type AiGuideResult } from "./ai-guide.ts";
import { canonicalDesignZoneProcess, canonicalJson, chooseComposition, COMPOSITION_FONTS, conceptBrief, type CompositionDecision } from "./design-zones.ts";
import { TEXT_FONTS, TEXT_MAX_CHARACTERS } from "./design-text.ts";
import { manufacturingGuideView, type ManufacturingConstraints } from "./manufacturing-constraints.ts";
import { designerError } from "./designer-session.ts";

export const MAX_GENERATION_GUIDANCE_RECORDS = 256;
export const MAX_GENERATION_GUIDANCE_BYTES = 256 * 1024;
export interface GenerationGuidance {
  readonly reason: string; readonly reply: string; readonly nextQuestion: string; readonly missingField: string;
}
export interface GenerationGuidanceRecord {
  readonly requestId: string; readonly fingerprint: string; readonly version: number;
  readonly reason: string; readonly content: string; readonly createdAt: string;
}

const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const tag = (items: unknown, name: string): string | null => {
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    const match = typeof item === "string" ? item.match(new RegExp(`^\\s*${name}\\s*[:：]\\s*(.+)$`, "u")) : null;
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return null;
};
export function generationCapabilities(constraints: ManufacturingConstraints): GenerationCapabilities {
  const fontOptions = constraints.editableAttributes.find(item => item.label === "刻字字体")?.options;
  return Object.freeze({
    measuredPositions: (constraints.designZones ?? []).map(zone => {
      const zoneChannels = new Set(zone.processes.map(item => canonicalDesignZoneProcess(item, zone.kind)));
      const merchantMatched = constraints.allowedProcesses
        .map(item => item.trim())
        .filter(item => item && zoneChannels.has(canonicalDesignZoneProcess(item, zone.kind)));
      const processes = merchantMatched.length
        ? [...new Set(merchantMatched)]
        : zone.processes.filter(item => {
            const allowedCanonical = new Set(constraints.allowedProcesses.map(proc => canonicalDesignZoneProcess(proc, zone.kind)));
            return allowedCanonical.has(canonicalDesignZoneProcess(item, zone.kind));
          });
      return {
        position: zone.option,
        kind: zone.kind,
        processes,
        ...(typeof zone.geometry.max_characters === "number" ? { maxCharacters: zone.geometry.max_characters } : {}),
      };
    }),
    letteringFonts: Object.keys(COMPOSITION_FONTS).filter(label => !fontOptions || fontOptions.includes(label)),
    textFonts: Object.entries(TEXT_FONTS).map(([label, font]) => ({ label, scripts: font.latinOnly ? "latin" as const : "latin_and_chinese" as const })),
  });
}

/** Only enumerated, deterministic capability refusals become guidance. Unknown
 * provider/database failures never enter this function and must still fail. */
export function guidanceForComposition(decision: CompositionDecision, constraints: ManufacturingConstraints | null,
  brief: Readonly<Record<string, unknown>>, attributes: Readonly<Record<string, string>> = {}): GenerationGuidance | null {
  if ("command" in decision) {
    const requestedFont = tag(brief.designElements, "字体");
    if (decision.command.text && requestedFont) {
      const installed = TEXT_FONTS[requestedFont];
      if (!installed || installed.id !== decision.command.text.font) return {
        reason: installed ? "TEXT_FONT_LACKS_SCRIPT" : "TEXT_FONT_NOT_SUPPORTED",
        reply: installed ? "这款文字字体暂时无法呈现这段内容，需要和你确认后再换字体出图。" : "这款文字字体目前暂不可用，我们确认好可用字体后再出图。",
        nextQuestion: "中文可以使用潮流中文体；英文也可以选择现代无衬线、运动窄体或海报标题体。你想用哪一种？", missingField: "text_font",
      };
    }
    return null;
  }
  const reason = decision.fallback;
  const lettering = tag(brief.personalization, "刻字"), words = tag(brief.designElements, "文字");
  const positions = [...new Set((constraints?.designZones ?? []).map(zone => zone.option))];
  const fonts = constraints ? generationCapabilities(constraints).letteringFonts : [];
  const position = tag(brief.designElements, "位置") || attributes["定制·刻字位置"] || attributes["定制·图案位置"];
  const zones = (constraints?.designZones ?? []).filter(zone => !position || zone.option === position);
  const processes = [...new Set(zones.flatMap(zone => {
    const zoneChannels = new Set(zone.processes.map(item => canonicalDesignZoneProcess(item, zone.kind)));
    const merchantMatched = (constraints?.allowedProcesses ?? [])
      .map(item => item.trim())
      .filter(item => item && zoneChannels.has(canonicalDesignZoneProcess(item, zone.kind)));
    if (merchantMatched.length) return merchantMatched;
    const allowedCanonical = new Set((constraints?.allowedProcesses ?? []).map(item => canonicalDesignZoneProcess(item, zone.kind)));
    return zone.processes.filter(item => allowedCanonical.has(canonicalDesignZoneProcess(item, zone.kind)));
  }))];
  const counts = zones.map(zone => zone.geometry.max_characters).filter((value): value is number => typeof value === "number");
  const maxCharacters = counts.length ? Math.min(...counts) : null;
  const issue = (reply: string, nextQuestion: string, missingField: string): GenerationGuidance => ({ reason, reply, nextQuestion, missingField });
  switch (reason) {
    case "FONT_NOT_INSTALLED": case "FONT_NOT_ALLOWED": case "LETTERING_FONT_UNSPECIFIED":
      return fonts.length ? issue(`这件商品目前支持${fonts.join("、")}刻字字体，你选择的字体暂不可用或尚未确定，等你选定后再为你出图。`, `要改用${fonts.join("或")}，还是调整刻字要求？`, "lettering_font")
        : issue("这件商品目前还没有可用的刻字字体，我们可以先调整设计再出图。", "要先去掉刻字，还是换一件支持刻字的商品？", "lettering_font");
    case "FONT_LACKS_SCRIPT":
      return issue("当前刻字字体无法完整呈现这些字符，为避免成品出现错字或方框，需要你先微调一下文字再出图。", "可以改用常用中文、英文字母或数字；你想保留哪些文字？", "lettering_text");
    case "LETTERING_TOO_LONG":
      return issue(maxCharacters ? `这个刻字位置最多支持 ${maxCharacters} 个字符，目前的内容超出了范围。` : "刻字内容超出了这个位置支持的字数。", "请缩短刻字内容，想保留哪些文字？", "lettering_text");
    case "TEXT_TOO_LONG": case "TEXT_INVALID":
      return issue(reason === "TEXT_TOO_LONG" ? `这个文字设计最多支持 ${TEXT_MAX_CHARACTERS} 个字符，目前的内容过长。` : "这段文字包含当前暂无法排版的字符，调整好文字后再为你出图。", "请调整一下要保留的文字。", "design_text");
    case "POSITION_NOT_MEASURED":
      return positions.length ? issue(`这件商品目前可以准确放置设计的位置是${positions.join("、")}，你要求的位置暂不支持。`, `要使用${positions.join("或")}，还是换一件商品继续设计？`, "design_position")
        : issue("这件商品暂没有可以准确放置该设计的位置。", "要换一件支持这个位置的商品，还是调整设计要求？", "design_position");
    case "PROCESS_NOT_ALLOWED":
      return issue(processes.length ? `这个位置当前支持${processes.join("、")}，所选工艺暂不支持。` : "这个位置目前没有对应的可用工艺，我们确认好方案后再出图。", processes.length ? `要改用${processes.join("或")}，还是调整设计？` : "要换一个可用位置，还是换一件商品？", "design_process");
    case "STYLE_NOT_SUPPORTED_BY_PROCESS": case "COLORS_EXCEED_PROCESS_LIMIT": case "TEXT_PROCESS_REQUIRES_SINGLE_COLOR":
      return issue(reason === "STYLE_NOT_SUPPORTED_BY_PROCESS" ? "当前工艺暂时呈现不出这种设计风格，调整风格或工艺后再为你出图。" : "当前设计的颜色或文字效果超出了所选工艺的呈现范围，微调后再为你出图。", "要简化为适合当前工艺的设计，还是换一种可用工艺？", "design_process");
    case "MANUFACTURING_BOUNDARY_CHANGED":
      return issue("这件商品的可定制范围刚有更新，需要按最新范围确认方案后再出图。", "可以保留原来的创作想法，按现在可用的位置和工艺重新整理吗？", "manufacturing_boundary");
    case "NO_DESIGN_ZONES": case "NO_ZONE_FOR_DESIGN_KIND":
      // Whole-image/free creation remains valid. Exact lettering/typesetting on
      // a verified product cannot silently turn into uncertain model-painted text.
      if (!lettering && !words) return null;
      return issue("这件商品目前没有适合放置这段文字的定制区域，我们可以先调整一下设计。", "要先去掉文字设计，还是换一件支持它的商品？", "design_position");
    default: return null;
  }
}

export function clarificationGuide(result: AiGuideResult, guidance: GenerationGuidance): AiGuideResult {
  return normalizeAiGuideResult({ ...result, status: "needs_clarification", reply: guidance.reply,
    nextQuestion: guidance.nextQuestion, missingFields: [guidance.missingField], concepts: [], generationPrompt: "" });
}

/** Recheck a real, validated model response before saving it as ready. */
export function preflightGuide(result: AiGuideResult, constraints: ManufacturingConstraints, input: {
  readonly manufacturing?: unknown; readonly attributes: Readonly<Record<string, string>>; readonly productType: string; readonly source: string;
}): { readonly result: AiGuideResult; readonly guidance: GenerationGuidance | null } {
  if (result.status !== "ready_to_generate" || input.source !== "verified_product") return { result, guidance: null };
  const sameBoundary = canonicalJson(manufacturingGuideView(constraints)) === canonicalJson(input.manufacturing ?? null);
  const directions = result.concepts.length > 1 ? result.concepts.map(concept => String(concept.id)) : [undefined];
  const supported: string[] = [], unavailable: string[] = [];
  let firstGuidance: GenerationGuidance | null = null;
  for (const conceptId of directions) {
    const brief = conceptBrief(result, conceptId);
    const selected = conceptId ? result.concepts.find(item => item.id === conceptId) : undefined;
    const decision: CompositionDecision = !sameBoundary ? { fallback: "MANUFACTURING_BOUNDARY_CHANGED" }
      : !constraints.designZones?.length ? { fallback: "NO_DESIGN_ZONES" }
      : chooseComposition({ zones: constraints.designZones, allowedProcesses: constraints.allowedProcesses, editableAttributes: constraints.editableAttributes,
        attributes: input.attributes, brief, generationPrompt: String(selected?.generationPrompt ?? result.generationPrompt), productType: input.productType,
        briefSawAttributes: true, requireExplicitLetteringFont: Boolean(conceptId) });
    const guidance = guidanceForComposition(decision, constraints, brief, input.attributes);
    if (guidance) {
      firstGuidance ??= guidance;
      const note = guidance.reply.replace(/，?(?:先不开始生成|等你选定后再为你出图|我们确认好(?:可用字体|方案)后再出图|调整(?:好文字|风格或工艺)后再为你出图|微调后再为你出图|需要按最新范围确认方案后再出图|我们可以先调整(?:设计再出图|一下设计)|需要你先微调一下文字再出图)。/gu, "。");
      unavailable.push(`${String(selected?.title ?? "当前方案")}：${note}`);
    } else if (conceptId) supported.push(conceptId);
  }
  if (!firstGuidance) return { result, guidance: null };
  if (directions.length > 1 && supported.length) {
    const concepts = result.concepts.filter(concept => supported.includes(String(concept.id)));
    const first = concepts[0]!;
    const reply = `已保留可以实现的方案：${concepts.map(item => String(item.title)).join("、")}。其余方案暂不能按原要求完成：${unavailable.join(" ")}你可以选择保留的方案，或继续告诉我想调整的内容。`;
    return { result: normalizeAiGuideResult({ ...result, reply, concepts, brief: conceptBrief(result, String(first.id)), generationPrompt: String(first.generationPrompt) }), guidance: firstGuidance };
  }
  return { result: clarificationGuide(result, firstGuidance), guidance: firstGuidance };
}

/** A stable UUID distinct from the provider turn UUID; public clients accept UUID:assistant IDs. */
export function generationGuidanceMessageId(requestId: string): string {
  const bytes = createHash("sha256").update(`ido:designer-generation-guidance:${requestId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 15) | 80;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}:assistant`;
}

export function generationGuidanceFits(records: readonly GenerationGuidanceRecord[]): boolean {
  return records.length <= MAX_GENERATION_GUIDANCE_RECORDS && Buffer.byteLength(JSON.stringify({ version: 1, records }), "utf8") <= MAX_GENERATION_GUIDANCE_BYTES;
}

/** Private JSON companion, never a public model result or a paid-task receipt.
 * Refusal UUIDs are idempotent within one account, not a globally reserved job UUID. */
export function generationGuidanceRecords(value: unknown): readonly GenerationGuidanceRecord[] {
  const parent = object(value), envelope = parent?._generationGuidance;
  if (envelope === undefined) return [];
  const data = object(envelope);
  if (!data || data.version !== 1 || !Array.isArray(data.records) || data.records.length > MAX_GENERATION_GUIDANCE_RECORDS
    || Buffer.byteLength(JSON.stringify(data), "utf8") > MAX_GENERATION_GUIDANCE_BYTES) throw designerError("GUIDANCE_RECORD_INVALID", 503);
  const ids = new Set<string>();
  return data.records.map(item => {
    const row = object(item);
    if (!row || typeof row.requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(row.requestId)
      || ids.has(row.requestId) || typeof row.fingerprint !== "string" || !/^[0-9a-f]{64}$/u.test(row.fingerprint)
      || !Number.isSafeInteger(row.version) || Number(row.version) < 1 || typeof row.reason !== "string" || !/^[A-Z][A-Z0-9_]{0,95}$/u.test(row.reason)
      || typeof row.content !== "string" || !row.content.trim() || row.content.length > 1500 || typeof row.createdAt !== "string"
      || !Number.isFinite(Date.parse(row.createdAt)) || new Date(row.createdAt).toISOString() !== row.createdAt) throw designerError("GUIDANCE_RECORD_INVALID", 503);
    ids.add(row.requestId);
    return { requestId: row.requestId, fingerprint: row.fingerprint, version: Number(row.version), reason: row.reason, content: row.content, createdAt: row.createdAt };
  });
}
export function withGenerationGuidance(result: AiGuideResult, records: readonly GenerationGuidanceRecord[]) {
  if (!records.length) return result;
  const value = { ...result, _generationGuidance: { version: 1, records } };
  generationGuidanceRecords(value);
  return value;
}
