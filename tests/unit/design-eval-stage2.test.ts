// @vitest-environment node
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateStage2, loadStage2Corpus, parseStage2Corpus } from "../../scripts/design-eval/stage2-offline.ts";

afterEach(() => vi.unstubAllGlobals());

describe("stage-2 offline design contract corpus", () => {
  it("labels all new requests and brief/geometry fixtures as synthetic, with 20 positive cases per category", () => {
    const corpus = loadStage2Corpus();
    expect(corpus.source).toBe("synthetic-test-corpus");
    expect(corpus.note).toContain("不是真实用户原话");
    expect(corpus.note).toContain("人工编写");
    expect(corpus.scope).toBe("single-surface-area");
    for (const fixture of corpus.fixtures) {
      expect(fixture.evidence).toBe("synthetic-contract-fixture");
      const cases = corpus.cases.filter(item => item.fixtureId === fixture.id);
      expect(cases).toHaveLength(20);
      expect(new Set(cases.map(item => item.request)).size).toBe(20);
      expect(cases.every(item => !item.request.includes("整套"))).toBe(true);
    }
    expect(corpus.negativeCases).toHaveLength(13);
  });

  it("checks the real domain functions without fetching the synthetic photos or calling a model", () => {
    const network = vi.fn(() => { throw new Error("network is forbidden in offline evaluation"); });
    vi.stubGlobal("fetch", network);
    const result = evaluateStage2(loadStage2Corpus());
    expect(result.failures).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.coverage.byCategory).toEqual({ phone_case: 20, single_keycap: 20, earbud_case: 20 });
    expect(result.coverage.byProcess).toEqual({ "UV 打印": 27, "热升华": 12, "丝网印刷": 12, "烫金": 6, "激光雕刻图案": 3 });
    expect(Object.keys(result.coverage.byStyle)).toHaveLength(11);
    expect(result.coverage.textCases).toBe(6);
    expect(result.coverage.byTextEffect).toEqual({ offset: 2, none: 3, outline: 1 });
    expect(result.coverage.positiveCases).toBe(60);
    expect(result.coverage.assertions).toBeGreaterThan(1000);
    expect(result.coverage.maxPromptCharacters).toBeLessThanOrEqual(2000);
    expect(result.coverage.maxNegativePromptCharacters).toBeLessThanOrEqual(1000);
    expect(result.modelCalls).toBe(0);
    expect(network).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty("aestheticScore");
    expect(result.limitations.join(" ")).toContain("Does not assess request understanding");
  });

  it("reports rejected boundaries separately from successful commands", () => {
    const corpus = loadStage2Corpus(), result = evaluateStage2(corpus);
    for (const item of corpus.negativeCases) {
      const outcome = result.outcomes.find(row => row.id === item.id);
      expect(outcome).toMatchObject({ kind: "negative", passed: true,
        observed: item.expected.kind === "invalid-zone" ? "INVALID_ZONE:" + item.expected.reason : item.expected.reason });
    }
  });

  it("reports a broken process fixture with its case id and failed assertions", () => {
    const corpus = loadStage2Corpus(), first = corpus.cases[0]!;
    first.process = "未知工艺";
    const result = evaluateStage2(corpus);
    expect(result.passed).toBe(false);
    expect(result.failures).toContainEqual(expect.objectContaining({ caseId: first.id, assertion: "zone contract is valid", actual: "processes" }));
    expect(result.outcomes.find(item => item.id === first.id)).toMatchObject({ passed: false, observed: "NO_DESIGN_ZONES" });
  });

  it("fails an authored style/colour conflict rather than claiming the positive request passed", () => {
    const corpus = loadStage2Corpus(), first = corpus.cases[0]!;
    first.process = "烫金";
    if (first.briefFixture.kind !== "artwork") throw new Error("artwork fixture expected");
    first.briefFixture.style = "水彩晕染";
    const result = evaluateStage2(corpus);
    expect(result.passed).toBe(false);
    expect(result.failures).toContainEqual(expect.objectContaining({ caseId: first.id, assertion: "supported fixture produces a command", actual: "STYLE_NOT_SUPPORTED_BY_PROCESS" }));
  });

  it("detects a missing or changed expected text effect colour", () => {
    const corpus = loadStage2Corpus(), first = corpus.cases.find(item => item.id === "single-keycap-19")!;
    if (first.briefFixture.kind !== "text") throw new Error("text fixture expected");
    first.briefFixture.expectedEffectColor = [0, 0, 0];
    const result = evaluateStage2(corpus);
    expect(result.passed).toBe(false);
    expect(result.failures).toContainEqual({ caseId: first.id, assertion: "authored text effect colour is preserved", expected: [0, 0, 0], actual: [205, 32, 40] });
  });

  it("preserves original whole-keyboard requests as explicitly excluded legacy cases", () => {
    const legacy = JSON.parse(readFileSync(new URL("../../scripts/design-eval/cases.json", import.meta.url), "utf8")) as {
      cases: { id: string; position: string; request: string }[];
    };
    const corpus = loadStage2Corpus();
    expect(corpus.legacyExcluded.map(item => item.id)).toEqual(["keycap-01", "keycap-02"]);
    for (const item of corpus.legacyExcluded) {
      expect(legacy.cases.find(row => row.id === item.id)?.position).toBe("整套");
      expect(item.reason).toContain("本runner不执行");
      expect(corpus.cases.some(row => row.id === item.id)).toBe(false);
    }
    expect(legacy.cases.find(row => row.id === "keycap-01")?.request).toBe("做一套赛博朋克的键帽");
    expect(legacy.cases.find(row => row.id === "keycap-02")?.request).toBe("清新一点的配色");
  });

  it("rejects a corpus that changes provenance or uses malformed fixture fields", () => {
    const corpus = loadStage2Corpus();
    expect(() => parseStage2Corpus({ ...corpus, source: "real-user-feedback" })).toThrow("synthetic-test-corpus");
    expect(() => parseStage2Corpus({ ...corpus, cases: [{ ...corpus.cases[0], briefFixture: { kind: "artwork", colors: [1] } }] })).toThrow();
  });

  it("runs directly with Node and emits a machine-readable coverage report", () => {
    const execution = spawnSync(process.execPath, [fileURLToPath(new URL("../../scripts/design-eval/stage2-offline.ts", import.meta.url))], { encoding: "utf8" });
    expect(execution.status, execution.stderr).toBe(0);
    const report = JSON.parse(execution.stdout) as { passed: boolean; failures: unknown[]; coverage: { positiveCases: number; negativeCases: number } };
    expect(report).toMatchObject({ passed: true, failures: [], coverage: { positiveCases: 60, negativeCases: 13 } });
  });
});
