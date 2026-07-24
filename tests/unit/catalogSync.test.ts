import { describe, expect, it } from "vitest";
import { mergeCloudProductIds } from "../../src/app/utils/catalogSync";

describe("mergeCloudProductIds", () => {
  const catalog = [
    { id: 1, remoteId: "remote-one" },
    { id: 2, remoteId: "remote-two" },
    { id: 99 },
  ];

  it("uses cloud ids for synchronized products and keeps local-only products", () => {
    expect(mergeCloudProductIds([1, 99], ["remote-two"], catalog)).toEqual([2, 99]);
  });

  it("drops unknown cloud ids and removes duplicates", () => {
    expect(mergeCloudProductIds([99, 99], ["missing", "remote-one", "remote-one"], catalog)).toEqual([1, 99]);
  });
});
