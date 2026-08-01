import { describe,expect,it } from "vitest";
import { TRY_ON_STANDARD_WORKS } from "../../src/app/data/tryOnAssets";
import { PRODUCTS } from "../../src/app/domain/catalog";
import {
  buildDisplayWorkCollections,
  DISPLAY_SUBJECT_OPTIONS,
  resolveDisplayProduct,
} from "../../src/app/domain/displayCatalog";

describe("display catalog boundary",() => {
  it("builds generated, saved and cart work collections without retired items",() => {
    const generated={
      item:{ ...PRODUCTS[0],id:9001,title:"我的城市夹克",type:"服装" },
      attrs:{ prompt:"生成城市夜景穿搭" },
    };
    const retired={ ...PRODUCTS[0],id:9002,title:"云境机能冲锋衣" };
    const { createdWorks,savedWorks,cartWorks }=buildDisplayWorkCollections(
      [generated],
      [generated.item,retired],
    );

    expect(createdWorks[0]).toMatchObject({
      id:19001,title:"我的城市夹克",tag:"AI 定制作品",
      desc:"生成城市夜景穿搭",
    });
    expect(savedWorks.length).toBeGreaterThan(0);
    expect(cartWorks).toHaveLength(1);
    expect(cartWorks[0]).toMatchObject({ id:29001,title:"我的城市夹克" });
  });

  it("deduplicates a generated work against the standard fallback title",() => {
    const standard=TRY_ON_STANDARD_WORKS[0];
    const payload={
      item:{ ...PRODUCTS[0],id:standard.id,title:standard.title,type:standard.type,img:standard.img },
      attrs:{},
    };
    const { createdWorks }=buildDisplayWorkCollections([payload],[]);
    expect(createdWorks.filter(work => work.title === standard.title)).toHaveLength(1);
    expect(createdWorks.find(work => work.title === standard.title)?.tag).toBe("AI 定制作品");
  });

  it("keeps every subject kind selectable and resolves direct products first",() => {
    for (const options of Object.values(DISPLAY_SUBJECT_OPTIONS)) {
      expect(options.length).toBeGreaterThanOrEqual(2);
      expect(options.every(option => option.id && option.name && option.img)).toBe(true);
    }
    const product={ ...PRODUCTS[0],id:98765,title:"直接绑定商品" };
    expect(resolveDisplayProduct({
      id:1,title:"无同名",type:"无同类",tag:"测试",desc:"测试",img:product.img,product,
    })).toBe(product);
  });
});
