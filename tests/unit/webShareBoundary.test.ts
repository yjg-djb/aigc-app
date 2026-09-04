import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe,expect,it } from "vitest";

function source(relative:string):string{return readFileSync(fileURLToPath(new URL(relative,import.meta.url)),"utf8");}

describe("deferred Web sharing boundary",()=>{
  it("keeps real content sharing and reporting outside consumer transport",()=>{
    const discover=source("../../src/app/features/discover/DiscoverPage.tsx"),api=source("../../src/app/features/content/api.ts");
    expect(discover).not.toMatch(/recordContentShare|submitContentReport/u);
    expect(discover).toContain("演示界面，不会调用系统分享、复制、下载或服务端写入");
    expect(api).toContain("CONTENT_SHARE_DISABLED");expect(api).toContain("CONTENT_REPORT_DISABLED");
  });

  it("does not invoke browser sharing or claim synthetic product success",()=>{
    const display=source("../../src/app/features/display/DisplayPage.tsx"),product=source("../../src/app/components/ProductDetailPage.tsx"),detail=source("../../src/app/features/discover/DetailViews.tsx");
    expect(display).not.toMatch(/navigator[.]share|navigator[.]clipboard/u);
    expect(display).toContain("展示预览分享暂未开放");
    expect(product).not.toContain("分享信息已准备");expect(product).toContain("商品分享暂未开放");
    expect(detail).toContain("作者分享暂未开放");expect(detail).toContain("分享暂未开放");
  });
});
