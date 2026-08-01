import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const source=file => readFileSync(resolve(process.cwd(),file),"utf8");

describe("large page responsibility boundaries",() => {
  it("keeps display catalog data and transformations outside the session page",() => {
    const page=source("src/app/pages/DisplayPage.tsx");
    const catalog=source("src/app/domain/displayCatalog.ts");
    expect(page).toContain("buildDisplayWorkCollections");
    expect(page).not.toMatch(/TRY_ON_STANDARD_WORKS|PRODUCT_ASSETS|retiredDisplayTitles/u);
    expect(catalog).not.toMatch(/from ["']react["']|services\/api|useEffect|useState/u);
    expect(catalog).toMatch(/RETIRED_DISPLAY_TITLES[\s\S]+buildDisplayWorkCollections/u);
  });

  it("keeps marketplace data loading behind its existing hook",() => {
    const page=source("src/app/pages/MarketplacePage.tsx");
    expect(page).toContain("useMarketExperience");
    expect(page).not.toMatch(/useEffect\(|fetch\(|supabase/u);
  });

  it("keeps heavy discover search and publication panels lazy",() => {
    const page=source("src/app/pages/DiscoverPage.tsx");
    expect(page).toMatch(/const ConsumerContentPublicationPanel = lazy/u);
    expect(page).toMatch(/const DiscoverSearchPanel = lazy/u);
  });
});
