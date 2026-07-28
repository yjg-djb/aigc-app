import { describe, expect, it } from "vitest";

import { mergeCloudProductIds } from "../../src/app/utils/catalogSync";

const catalog = [
  { id: 1, remoteId: "remote-1" },
  { id: 2, remoteId: "remote-2" },
  { id: 3 },
  { id: 4, remoteId: "" },
] as const;

describe("mergeCloudProductIds", () => {
  it("uses cloud selections for synced products and preserves local-only products", () => {
    expect(mergeCloudProductIds([1, 3], ["remote-2"], catalog)).toEqual([2, 3]);
  });

  it("preserves current IDs that are absent from the catalog", () => {
    expect(mergeCloudProductIds([999], [], catalog)).toEqual([999]);
  });

  it("treats an empty remote ID as local-only", () => {
    expect(mergeCloudProductIds([4], [""], catalog)).toEqual([4]);
  });

  it("ignores unknown cloud IDs and removes duplicates without reordering", () => {
    expect(
      mergeCloudProductIds([3, 3], ["remote-2", "missing", "remote-2"], catalog),
    ).toEqual([2, 3]);
  });

  it("returns an empty selection when every input is empty", () => {
    expect(mergeCloudProductIds([], [], [])).toEqual([]);
  });
});
