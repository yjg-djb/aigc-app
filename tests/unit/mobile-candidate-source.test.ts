// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { candidateArchivePaths, parseCandidateSourceArguments, validateCandidateArchiveFiles, validateCandidateReview } from "../../scripts/assemble-mobile-candidate-source.mjs";

const review = () => JSON.parse(readFileSync("ops/mobile-candidate/reviewed-source.json", "utf8"));
describe("reviewed candidate source boundaries", () => {
  it("defaults to a read-only preview and requires an explicit local assembly mode", () => {
    expect(parseCandidateSourceArguments([])).toBe("preview");
    expect(parseCandidateSourceArguments(["--preview"])).toBe("preview");
    expect(parseCandidateSourceArguments(["--assemble"])).toBe("assemble");
    for (const args of [["--run"], ["--deploy"], ["--assemble", "--output=../outside"]]) {
      expect(() => parseCandidateSourceArguments(args)).toThrow("CANDIDATE_SOURCE_ARGUMENTS_INVALID");
    }
  });
  it("requires exactly the reviewed runtime and regression file set", () => {
    expect(validateCandidateReview(review()).files).toHaveLength(5);
    for (const change of ["missing", "duplicate", "extra", "role", "path"]) {
      const value = review();
      if (change === "missing") value.files.pop();
      if (change === "duplicate") value.files[1] = value.files[0];
      if (change === "extra") value.files.push(value.files[0]);
      if (change === "role") value.files[0].role = "verification";
      if (change === "path") value.files[0].path = "../../server/bootstrap.mjs";
      expect(() => validateCandidateReview(value)).toThrow("CANDIDATE_REVIEW_INVALID");
    }
  });
  it("requires a full commit and byte evidence, never a moving branch or a hash-only assertion", () => {
    for (const commit of ["HEAD", "main", "d143fbf", "a".repeat(39), null]) {
      expect(() => validateCandidateReview({ ...review(), baseCommit: commit })).toThrow("CANDIDATE_REVIEW_INVALID");
    }
    for (const bytes of [0, -1, 1.5, "100", null]) {
      const value = review(); value.files[0].bytes = bytes;
      expect(() => validateCandidateReview(value)).toThrow("CANDIDATE_REVIEW_INVALID");
    }
    const value = review(); value.files[0].sha256 = "a".repeat(63);
    expect(() => validateCandidateReview(value)).toThrow("CANDIDATE_REVIEW_INVALID");
  });
  it("rejects a deployment review or malformed review", () => {
    for (const value of [null, {}, { ...review(), schemaVersion: 2 }, { ...review(), scope: "deployment" }]) {
      expect(() => validateCandidateReview(value)).toThrow("CANDIDATE_REVIEW_INVALID");
    }
  });
  it("packages runtime source and exact dependency inputs without the historical deployment configuration", () => {
    expect(() => validateCandidateArchiveFiles(["server/bootstrap.mjs", "server/storage/postgres/runtime-schema-gate.ts",
      "tests/contract/app-api-gateway.contract.test.mjs", ...candidateArchivePaths.slice(2)])).not.toThrow();
  });
  it.each(["ops/staging/app-gateway/compose.staging.yml", "ops/staging/app-gateway/Dockerfile", "apps/mobile/package.json",
    "server/../.env", "server\\bootstrap.mjs", "server//bootstrap.mjs", "server/.env", "server/secret.key",
    "server/node_modules/pg/index.js", "server/data/local-db.json", "tests/unit/runtime-schema-gate.test.ts"])("refuses unsafe or out-of-scope archive input %s", path => {
    expect(() => validateCandidateArchiveFiles([path])).toThrow("CANDIDATE_ARCHIVE_SCOPE_INVALID");
  });
  it("rejects empty and duplicate archives", () => {
    expect(() => validateCandidateArchiveFiles([])).toThrow("CANDIDATE_ARCHIVE_SCOPE_INVALID");
    expect(() => validateCandidateArchiveFiles(["server/bootstrap.mjs", "server/bootstrap.mjs"])).toThrow("CANDIDATE_ARCHIVE_SCOPE_INVALID");
  });
});
