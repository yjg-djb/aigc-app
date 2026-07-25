import { describe, expect, it } from "vitest";
import {
  buildCreativeTemplateCatalog,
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
});
