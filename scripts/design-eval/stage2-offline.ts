/** Offline contract checks only. No models, network, image download, or claimed aesthetic score. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseComposition, designZones, zoneGeometryIssue } from "../../server/context/design-zones.ts";
import { DESIGN_QUALITY_LINE, DESIGN_QUALITY_NEGATIVE, designStyle, designStyleOptions, styleRecipe } from "../../server/context/design-styles.ts";
import { NO_MANUFACTURING_CONSTRAINTS } from "../../server/context/manufacturing-constraints.ts";
import { colourOf, TEXT_FONTS } from "../../server/context/design-text.ts";

type ArtworkFixture = { kind: "artwork"; motif: string; style: string; colors: string[]; widthCm: number };
type TextFixture = { kind: "text"; text: string; color: string; font: string; effect?: string; expectedEffect?: "none" | "offset" | "outline"; expectedEffectColor?: [number, number, number] };
type BriefFixture = ArtworkFixture | TextFixture;
export interface SurfaceFixture {
  id: string; category: string; productType: string; position: string; evidence: "synthetic-contract-fixture";
  photoWidthPx: number; photoHeightPx: number; geometry: Record<string, unknown>;
}
export interface Stage2Case {
  id: string; fixtureId: string; request: string; process: string; briefFixture: BriefFixture;
  zoneProcesses?: string[]; allowedProcesses?: string[]; selectedPosition?: string; zonePatch?: Record<string, unknown>;
}
export interface NegativeCase extends Stage2Case { expected: { kind: "invalid-zone" | "fallback"; reason: string } }
export interface Stage2Corpus {
  format: "ido-design-eval-stage2-v1"; source: "synthetic-test-corpus"; scope: "single-surface-area"; note: string;
  fixtures: SurfaceFixture[]; cases: Stage2Case[]; negativeCases: NegativeCase[]; legacyExcluded: { id: string; reason: string }[];
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(label + " must be an object");
  return value as Record<string, unknown>;
}
function string(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(label + " must be a nonempty string");
  return value;
}
function number(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(label + " must be finite");
  return value;
}
function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(label + " must be an array");
  return value;
}
function strings(value: unknown, label: string): string[] { return array(value, label).map(item => string(item, label)); }
function literal<T extends string>(value: unknown, expected: T, label: string): T {
  if (value !== expected) throw new Error(label + " must be " + expected);
  return expected;
}
function brief(value: unknown): BriefFixture {
  const item = object(value, "briefFixture");
  if (item.kind === "artwork") return { kind: "artwork", motif: string(item.motif, "motif"), style: string(item.style, "style"),
    colors: strings(item.colors, "colors"), widthCm: number(item.widthCm, "widthCm") };
  if (item.kind === "text") {
    const effect = item.expectedEffect;
    if (effect !== undefined && effect !== "none" && effect !== "offset" && effect !== "outline") throw new Error("expectedEffect is invalid");
    let expectedEffectColor: [number, number, number] | undefined;
    if (item.expectedEffectColor !== undefined) {
      const rgb = array(item.expectedEffectColor, "expectedEffectColor");
      if (rgb.length !== 3 || rgb.some(value => typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255)) throw new Error("expectedEffectColor must be RGB bytes");
      expectedEffectColor = [number(rgb[0], "r"), number(rgb[1], "g"), number(rgb[2], "b")];
    }
    return { kind: "text", text: string(item.text, "text"), color: string(item.color, "color"), font: string(item.font, "font"),
      ...(item.effect === undefined ? {} : { effect: string(item.effect, "effect") }),
      ...(effect === undefined ? {} : { expectedEffect: effect }), ...(expectedEffectColor === undefined ? {} : { expectedEffectColor }) };
  }
  throw new Error("briefFixture.kind must be artwork or text");
}
function scenario(value: unknown): Stage2Case {
  const item = object(value, "case");
  const patch = item.zonePatch === undefined ? undefined : object(item.zonePatch, "zonePatch");
  if (patch && Object.keys(patch).some(key => !["px_per_cm", "max_width_cm", "max_height_cm", "max_colors"].includes(key)))
    throw new Error("zonePatch may only override geometry limits");
  return { id: string(item.id, "id"), fixtureId: string(item.fixtureId, "fixtureId"), request: string(item.request, "request"),
    process: string(item.process, "process"), briefFixture: brief(item.briefFixture),
    ...(item.zoneProcesses === undefined ? {} : { zoneProcesses: strings(item.zoneProcesses, "zoneProcesses") }),
    ...(item.allowedProcesses === undefined ? {} : { allowedProcesses: strings(item.allowedProcesses, "allowedProcesses") }),
    ...(item.selectedPosition === undefined ? {} : { selectedPosition: string(item.selectedPosition, "selectedPosition") }),
    ...(patch === undefined ? {} : { zonePatch: patch }) };
}

export function parseStage2Corpus(value: unknown): Stage2Corpus {
  const corpus = object(value, "corpus");
  return {
    format: literal(corpus.format, "ido-design-eval-stage2-v1", "format"), source: literal(corpus.source, "synthetic-test-corpus", "source"),
    scope: literal(corpus.scope, "single-surface-area", "scope"), note: string(corpus.note, "note"),
    fixtures: array(corpus.fixtures, "fixtures").map(value => {
      const item = object(value, "fixture");
      return { id: string(item.id, "id"), category: string(item.category, "category"), productType: string(item.productType, "productType"),
        position: string(item.position, "position"), evidence: literal(item.evidence, "synthetic-contract-fixture", "evidence"),
        photoWidthPx: number(item.photoWidthPx, "photoWidthPx"), photoHeightPx: number(item.photoHeightPx, "photoHeightPx"), geometry: object(item.geometry, "geometry") };
    }),
    cases: array(corpus.cases, "cases").map(scenario),
    negativeCases: array(corpus.negativeCases, "negativeCases").map(value => {
      const item = object(value, "negative case"), expected = object(item.expected, "expected");
      if (expected.kind !== "invalid-zone" && expected.kind !== "fallback") throw new Error("negative expected kind is invalid");
      return { ...scenario(value), expected: { kind: expected.kind, reason: string(expected.reason, "expected.reason") } };
    }),
    legacyExcluded: array(corpus.legacyExcluded, "legacyExcluded").map(value => {
      const item = object(value, "legacyExcluded"); return { id: string(item.id, "id"), reason: string(item.reason, "reason") };
    }),
  };
}
export function loadStage2Corpus(): Stage2Corpus {
  return parseStage2Corpus(JSON.parse(readFileSync(new URL("./stage2-cases.json", import.meta.url), "utf8")));
}

type Failure = { caseId: string; assertion: string; expected?: unknown; actual?: unknown };
type Outcome = { id: string; category: string; process: string; kind: "positive" | "negative"; passed: boolean; observed: string };
const bump = (map: Record<string, number>, key: string) => { map[key] = (map[key] ?? 0) + 1; };
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

export function evaluateStage2(corpus: Stage2Corpus) {
  const failures: Failure[] = [], outcomes: Outcome[] = [];
  const byCategory: Record<string, number> = {}, byProcess: Record<string, number> = {}, byStyle: Record<string, number> = {}, byTextEffect: Record<string, number> = {};
  let assertions = 0, textCases = 0, maxPromptCharacters = 0, maxNegativePromptCharacters = 0;
  const check = (caseId: string, condition: boolean, assertion: string, expected?: unknown, actual?: unknown) => {
    assertions += 1;
    if (!condition) failures.push({ caseId, assertion, ...(expected === undefined ? {} : { expected }), ...(actual === undefined ? {} : { actual }) });
  };
  const ids = [...corpus.cases, ...corpus.negativeCases].map(item => item.id);
  check("corpus", new Set(ids).size === ids.length, "case ids are unique");
  check("corpus", new Set(corpus.fixtures.map(item => item.id)).size === corpus.fixtures.length, "fixture ids are unique");
  check("corpus", corpus.source === "synthetic-test-corpus" && corpus.scope === "single-surface-area", "source and supported scope are explicit");
  const fixtures = new Map(corpus.fixtures.map(item => [item.id, item]));
  for (const item of corpus.cases) {
    const fixture = fixtures.get(item.fixtureId);
    if (fixture) bump(byCategory, fixture.category);
    bump(byProcess, item.process);
    if (item.briefFixture.kind === "text") { textCases += 1; bump(byTextEffect, item.briefFixture.expectedEffect ?? "none"); } else bump(byStyle, item.briefFixture.style);
  }
  for (const category of ["phone_case", "single_keycap", "earbud_case"])
    check("corpus", (byCategory[category] ?? 0) >= 20, "at least 20 positive cases for " + category, 20, byCategory[category] ?? 0);

  for (const item of [...corpus.cases, ...corpus.negativeCases]) {
    const before = failures.length, negative = "expected" in item ? item as NegativeCase : undefined;
    const fixture = fixtures.get(item.fixtureId);
    check(item.id, Boolean(fixture), "fixture exists", item.fixtureId);
    if (!fixture) { outcomes.push({ id: item.id, category: "unknown", process: item.process, kind: negative ? "negative" : "positive", passed: false, observed: "MISSING_FIXTURE" }); continue; }
    check(item.id, fixture.evidence === "synthetic-contract-fixture", "geometry is labelled as synthetic evidence");
    const zoneProcesses = item.zoneProcesses ?? [item.process], allowedProcesses = item.allowedProcesses ?? zoneProcesses;
    const rawZone = { ...fixture.geometry, ...item.zonePatch, kind: "area", option: fixture.position, processes: zoneProcesses,
      photo: { url: "https://staging.fcztcx.com/offline-eval-synthetic/" + fixture.id + ".png", sha256: "a".repeat(64), mime_type: "image/png" } };
    const issue = zoneGeometryIssue(rawZone), zones = designZones([rawZone]);
    const position = item.selectedPosition ?? fixture.position;
    const authored = item.briefFixture;
    const elements = authored.kind === "artwork"
      ? ["图案：" + authored.motif + "，宽" + authored.widthCm + "厘米", "风格：" + authored.style, "位置：" + position]
      : ["文字：" + authored.text, "字体：" + authored.font, "文字颜色：" + authored.color, "位置：" + position,
        ...(authored.effect ? ["文字效果：" + authored.effect] : [])];
    const briefInput = { designElements: elements, ...(authored.kind === "artwork" ? { colors: authored.colors, style: authored.style } : {}) };
    const editableAttributes = [{ label: "图案位置", options: [fixture.position] }];
    const styleOptions = designStyleOptions({ ...NO_MANUFACTURING_CONSTRAINTS, source: "product_template", verifiedByStore: true,
      allowedProcesses, editableAttributes, designZones: zones });
    const decision = chooseComposition({ zones, allowedProcesses, editableAttributes, attributes: { "定制·工艺": item.process, "定制·图案位置": position },
      brief: briefInput, generationPrompt: item.request, productType: fixture.productType, briefSawAttributes: true });
    let observed = "command" in decision ? "COMMAND" : decision.fallback;
    if (negative) {
      if (negative.expected.kind === "invalid-zone") {
        check(item.id, issue === negative.expected.reason, "invalid zone has the expected reason", negative.expected.reason, issue);
        check(item.id, zones.length === 0, "invalid zone is not forwarded to composition", 0, zones.length);
        check(item.id, "fallback" in decision && decision.fallback === "NO_DESIGN_ZONES", "invalid zone cannot generate a composition command");
        observed = "INVALID_ZONE:" + String(issue);
      } else {
        check(item.id, issue === null && zones.length === 1, "fallback case starts with a valid zone", null, issue);
        check(item.id, "fallback" in decision && decision.fallback === negative.expected.reason, "explicit fallback matches the conflict", negative.expected.reason, observed);
      }
    } else {
      check(item.id, issue === null && zones.length === 1, "zone contract is valid", null, issue);
      check(item.id, "command" in decision, "supported fixture produces a command", "COMMAND", observed);
      check(item.id, styleOptions.length > 0 && styleOptions.every(style => style.processes.includes(item.process)), "style options are process compatible");
      if ("command" in decision) {
        const command = decision.command, geometry = fixture.geometry;
        check(item.id, command.process === item.process, "selected process is preserved", item.process, command.process);
        check(item.id, command.zone.option === fixture.position, "measured position is preserved", fixture.position, command.zone.option);
        check(item.id, command.zone.max_width_cm === geometry.max_width_cm && command.zone.max_height_cm === geometry.max_height_cm && command.zone.px_per_cm === geometry.px_per_cm,
          "declared real dimensions and scale are preserved");
        check(item.id, same(command.zone.avoid, geometry.avoid) && command.zone.max_colors === geometry.max_colors, "avoid areas and colour limit are preserved");
        const ppc = number(geometry.px_per_cm, "px_per_cm"), halfW = number(geometry.max_width_cm, "max_width_cm") * ppc / 2,
          halfH = number(geometry.max_height_cm, "max_height_cm") * ppc / 2, cx = number(geometry.center_x, "center_x"), cy = number(geometry.center_y, "center_y");
        check(item.id, cx - halfW >= 0 && cy - halfH >= 0 && cx + halfW <= fixture.photoWidthPx && cy + halfH <= fixture.photoHeightPx, "synthetic zone stays inside the declared photo dimensions");
        check(item.id, Boolean(command.render?.prompt.includes(item.process)), "render prompt names the selected process");
        if (authored.kind === "artwork") {
          const art = command.artwork, chosen = designStyle(authored.style), recipe = chosen ? styleRecipe(chosen, item.process) : null;
          check(item.id, styleOptions.some(style => style.name === authored.style) && Boolean(recipe), "authored style has a compatible recipe", authored.style);
          check(item.id, Boolean(art) && command.text === undefined, "artwork fixture stays in the artwork branch");
          if (art) {
            maxPromptCharacters = Math.max(maxPromptCharacters, art.prompt.length);
            maxNegativePromptCharacters = Math.max(maxNegativePromptCharacters, art.negative_prompt.length);
            check(item.id, art.prompt.length > 0 && art.prompt.length <= 2000 && art.negative_prompt.length > 0 && art.negative_prompt.length <= 1000, "prompts stay within contract limits");
            check(item.id, art.prompt.includes(authored.motif), "authored motif is preserved");
            if (authored.motif.includes("彩虹渐变")) check(item.id, !art.negative_prompt.includes("彩虹渐变"), "explicit rainbow gradient is not negated");
            check(item.id, art.prompt.includes("配色：" + authored.colors.join("、") + "。"), "all authored colours are preserved");
            check(item.id, Boolean(recipe && art.prompt.includes(recipe.recipe)), "real style recipe is included");
            check(item.id, art.prompt.includes(DESIGN_QUALITY_LINE) && art.negative_prompt.includes(DESIGN_QUALITY_NEGATIVE), "quality and negative prompt rules are present");
            check(item.id, art.width_cm === authored.widthCm && authored.widthCm > 0 && authored.widthCm <= number(geometry.max_width_cm, "max_width_cm"), "requested artwork width is preserved and fits fixture zone", authored.widthCm, art.width_cm);
            check(item.id, art.background === "white" || art.background === "black", "keyable plain background is declared");
            if (["烫金", "激光雕刻图案"].includes(item.process)) check(item.id, /单色|一种箔色/u.test(art.prompt), "monochrome process rule is included");
            if (item.process === "丝网印刷") check(item.id, art.prompt.includes("最多 " + String(geometry.max_colors) + " 种颜色"), "store spot-colour limit is included");
            if (["UV 打印", "热升华"].includes(item.process)) check(item.id, !/最多 \d+ 种颜色/u.test(art.prompt), "full-colour process is not given a spot-colour cap");
          }
        } else {
          check(item.id, command.text?.text === authored.text && command.artwork === undefined, "exact text is typeset without an artwork-generation request", authored.text, command.text?.text);
          check(item.id, same(command.text?.color, colourOf(authored.color)), "authored text colour is preserved");
          check(item.id, command.text?.font === TEXT_FONTS[authored.font]?.id, "installed font mapping is used");
          check(item.id, command.text?.effect === (authored.expectedEffect ?? "none"), "authored text effect is preserved", authored.expectedEffect ?? "none", command.text?.effect);
          check(item.id, same(command.text?.effect_color, authored.expectedEffectColor), "authored text effect colour is preserved", authored.expectedEffectColor, command.text?.effect_color);
        }
      }
    }
    outcomes.push({ id: item.id, category: fixture.category, process: item.process, kind: negative ? "negative" : "positive", passed: before === failures.length, observed });
  }
  return { format: "ido-design-eval-offline-report-v1", passed: failures.length === 0, corpusSource: corpus.source, scope: corpus.scope,
    evidence: "Real TypeScript contract functions with authored synthetic briefs; no model or image execution.",
    limitations: ["Does not assess request understanding, aesthetics, generated pixels, actual materials, or manufacturing acceptance.",
      "No whole-keyboard layout, complex curved surface, multi-view or production deployment acceptance.",
      "Fixture dimensions and photo references are synthetic, not store measurement evidence; no URL is fetched."],
    modelCalls: 0, coverage: { positiveCases: corpus.cases.length, negativeCases: corpus.negativeCases.length, textCases, byCategory, byProcess, byStyle, byTextEffect,
      fixtureCount: corpus.fixtures.length, assertions, maxPromptCharacters, maxNegativePromptCharacters },
    legacyExcluded: corpus.legacyExcluded, failures, outcomes };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = evaluateStage2(loadStage2Corpus());
    console.log(JSON.stringify(report, null, 2));
    if (!report.passed) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ passed: false, failures: [{ caseId: "corpus", assertion: "input and evaluation are valid", actual: error instanceof Error ? error.message : String(error) }] }));
    process.exitCode = 1;
  }
}
