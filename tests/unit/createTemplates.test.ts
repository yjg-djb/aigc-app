import { describe, expect, it } from "vitest";
import {
  buildCreativeTemplateCatalog,
  findProductForDraftTemplate,
  previewTemplateIntelligence,
} from "../../src/app/data/createTemplates";
import { productById, type ProductItem } from "../../src/app/domain/catalog";

describe("creative template catalog", () => {
  it("provides the same curated base catalog without retired duplicates", () => {
    const catalog = buildCreativeTemplateCatalog();
    const titles = catalog.baseTemplates.map(template => template.title);

    expect(catalog.incomingTemplate).toBeNull();
    expect(catalog.templates).toEqual(catalog.baseTemplates);
    expect(catalog.templates[0]?.id).toBe("ring-star");
    expect(titles).not.toContain("雪线定制滑雪服");
    expect(titles).not.toContain("极光自由式滑雪板");
  });

  it("maps a selected product variant into the first incoming template", () => {
    const product: ProductItem = {
      ...productById(1),
      id: 901,
      type: "滑雪板",
      title: "测试滑雪板",
      remoteId: "product-901",
      remoteStoreId: "store-901",
      selectedVariant: {
        id: "variant-901",
        product_id: "product-901",
        name: "158cm",
        attributes: {
          "材质": "玄武岩纤维",
          "尺寸": "158cm",
        },
        price: 1880,
        stock: 8,
      },
    };

    const catalog = buildCreativeTemplateCatalog(product);
    const incoming = catalog.incomingTemplate;

    expect(incoming).toMatchObject({
      id: "incoming-901",
      kind: "gear",
      icon: "snowboard",
      productId: "product-901",
      storeId: "store-901",
    });
    expect(incoming?.attrs.materials?.[0]).toBe("玄武岩纤维");
    expect(incoming?.attrs.sizes?.[0]).toBe("158cm");
    expect(catalog.templates[0]).toBe(incoming);
  });

  it("derives AI template intelligence from the selected catalog template", () => {
    const template = buildCreativeTemplateCatalog().baseTemplates[0];
    const intelligence = previewTemplateIntelligence(template);

    expect(intelligence.templateKey).toBe(template.id);
    expect(intelligence.title).toBe(template.title);
    expect(intelligence.source).toBe("catalog");
    expect(intelligence.editableAttributes.length).toBeGreaterThan(0);
  });

  it("finds a catalog product again from a persisted incoming template id", () => {
    const first = productById(1);
    const savedProduct = productById(53);

    expect(findProductForDraftTemplate(
      [first, savedProduct],
      `incoming-${savedProduct.id}`,
    )).toBe(savedProduct);
    expect(findProductForDraftTemplate([first, savedProduct], "ring-star")).toBeNull();
    expect(findProductForDraftTemplate([first], `incoming-${savedProduct.id}`)).toBeNull();
  });

  it("keeps an incoming T-shirt limited to its real material and expanded sizes", () => {
    const product = productById(53);
    const catalog = buildCreativeTemplateCatalog(product);
    const incoming = catalog.incomingTemplate;
    const standard = catalog.baseTemplates.find(template => template.id === "standard-53");

    expect(incoming?.attrs.materials).toEqual([product.material]);
    expect(incoming?.attrs.materials).not.toContain("三层防水布");
    expect(incoming?.attrs.materials).not.toContain("抓绒内胆");
    expect(incoming?.attrs.sizes).toEqual(["XS", "S", "M", "L", "XL", "XXL"]);
    expect(incoming?.attrs.sizes).not.toContain("XS-XXL");
    expect(standard?.attrs.materials).toEqual([product.material]);
    expect(standard?.attrs.sizes).toEqual(["XS", "S", "M", "L", "XL", "XXL"]);
    expect(standard?.attrs.positions).toEqual(["领口", "胸前", "袖部", "下摆"]);
  });
});
