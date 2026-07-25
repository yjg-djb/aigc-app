import { describe, expect, it } from "vitest";
import { selectProfileWorks } from "../../src/app/domain/profile";

const accountWorks = [
  { id: 10, title: "真实作品" },
];
const demoWorks = [
  { id: 1, title: "演示作品" },
  { id: 10, title: "同 ID 演示作品" },
];

describe("selectProfileWorks", () => {
  it("never mixes demo works into a real account", () => {
    expect(selectProfileWorks({
      accountWorks,
      demoWorks,
      includeDemoSeed: false,
    })).toEqual(accountWorks);
  });

  it("keeps demo seed content while preferring same-id account works", () => {
    expect(selectProfileWorks({
      accountWorks,
      demoWorks,
      includeDemoSeed: true,
    })).toEqual([
      accountWorks[0],
      demoWorks[0],
    ]);
  });
});
