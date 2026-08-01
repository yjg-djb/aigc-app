import { describe, expect, it } from "vitest";

import {
  compareTypeSources,
  normalizeTypeSource,
} from "../../scripts/verify-supabase-types.mjs";

describe("Supabase database type drift gate", () => {
  it("ignores operating-system line endings and trailing blank lines", () => {
    expect(normalizeTypeSource("export type Database = {}\r\n\r\n"))
      .toBe("export type Database = {}\n");
  });

  it("accepts a generated type file that matches the committed contract", () => {
    expect(compareTypeSources(
      "export type Database = {}\r\n",
      "export type Database = {}\n",
    )).toMatchObject({
      ok: true,
      code: "SUPABASE_TYPES_CURRENT",
    });
  });

  it("blocks CI when a migration changes the generated database contract", () => {
    expect(compareTypeSources(
      "export type Database = { public: {} }\n",
      "export type Database = { public: { Tables: {} } }\n",
    )).toMatchObject({
      ok: false,
      code: "SUPABASE_TYPES_DRIFT",
    });
  });
});
