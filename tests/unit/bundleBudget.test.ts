import { describe,expect,it } from "vitest";
import { collectDynamicManifestEntries,collectInitialAssets,evaluateBundleBudget } from "../../scripts/verify-bundle-budget.mjs";

describe("bundle budget",()=>{
  it("collects only entry static dependencies",()=>{
    const manifest={entry:{file:"assets/index.js",isEntry:true,imports:["vendor"],css:["assets/index.css"]},vendor:{file:"assets/vendor.js"},lazy:{file:"assets/lazy.js",isDynamicEntry:true}};
    expect(collectInitialAssets(manifest)).toEqual({js:["assets/index.js","assets/vendor.js"],css:["assets/index.css"]});
    expect(collectDynamicManifestEntries(manifest).map(chunk=>chunk.file)).toEqual(["assets/lazy.js"]);
  });

  it("reports every configured regression",()=>{
    const violations=evaluateBundleBudget({entryJs:{raw:101,gzip:51},initialJs:{raw:201,gzip:101},initialCss:{raw:81,gzip:41},dynamicEntries:[{file:"lazy.js",raw:91,gzip:46}]},{entryJsRaw:100,entryJsGzip:50,initialJsRaw:200,initialJsGzip:100,initialCssRaw:80,initialCssGzip:40,dynamicEntryRaw:90,dynamicEntryGzip:45});
    expect(violations).toHaveLength(8);
  });
});
