import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe,expect,it } from "vitest";

function source(relative:string):string{return readFileSync(fileURLToPath(new URL(relative,import.meta.url)),"utf8");}

describe("Web detail interaction boundary",()=>{
  it("keeps fixture creator and store following explicitly disabled",()=>{
    const product=source("../../src/app/components/ProductDetailPage.tsx"),detail=source("../../src/app/features/discover/DetailViews.tsx");
    expect(product).not.toMatch(/setFollowed|useState\(false\).*follow/u);
    expect(product).toContain("店铺关注暂未开放");
    expect(detail).toContain("创作者关注暂未开放");
  });

  it("routes real content-detail following through the authority controller",()=>{
    const detail=source("../../src/app/features/discover/DetailViews.tsx");
    expect(detail).toContain("usePublicContentInteractions");
    expect(detail).toContain("interactions.authorityFor(item.id)??read.item");
    expect(detail).toContain("interactions.follow(authority.author.id,authority.id,!following)");
    expect(detail).toContain("PublicContentInteractionFeedback");
    expect(detail).toContain('aria-pressed={following}');
  });
});
