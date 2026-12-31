import { expect, it } from "vitest";
import { buildProductReviewCommerce, reviewCommerceSnapshotSource } from "../../server/context/product-review-commerce";
import { readProductReviewCommerce } from "../../src/app/features/catalog/productReviewCommerce";
const product = { id: "c2000000-0000-4000-8000-000000000002", store_id: "c1000000-0000-4000-8000-000000000001", status: "pending_review", current_review_version_id: "c9000000-0000-4000-8000-000000000009" };
const rules = { version: 1, mode: "fixed", fee_minor: 29, scope: "正面刻字" };
const source = { id: product.current_review_version_id, product_id: product.id, store_id: product.store_id, status: "pending", snapshot_product_id: product.id, snapshot_store_id: product.store_id, schema_type: "object", rules_present: true, rules };
it.each(["included", "fixed", "disabled"])("projects valid %s pricing from the bound snapshot", mode => {
 const result = buildProductReviewCommerce(product, { ...source, rules: { ...rules, mode, fee_minor: mode === "fixed" ? 29 : 0 } });
 expect(result).toMatchObject({ status: "configured", mode, fee_minor: mode === "fixed" ? 29 : 0, scope: "正面刻字" });
 expect(readProductReviewCommerce(result, product.current_review_version_id)).toEqual(result);
 expect(Object.keys(result).sort()).toEqual(["review_version_id", "status", "mode", "fee_minor", "scope"].sort());
});
it.each(["id", "product_id", "store_id", "status", "snapshot_product_id", "snapshot_store_id"])("refuses mismatched source %s", field => {
 expect(buildProductReviewCommerce(product, { ...source, [field]: "mismatch" })).toMatchObject({ status: "unavailable", mode: null, fee_minor: null, scope: null });
});
it.each([{schema_type:null,rules_present:false}, {schema_type:"object",rules_present:false}])("distinguishes absent rules from zero fees: %j", patch => {
 expect(buildProductReviewCommerce(product,{...source,...patch})).toMatchObject({status:"unconfigured",fee_minor:null});
});
it.each([null, [], {...rules,fee_minor:"29"}, {...rules,version:2}, {...rules,scope:" "}, {...rules,mode:"included",fee_minor:1}].map(rules=>({rules})))("rejects malformed snapshot rules %j", ({rules}) => {
 expect(buildProductReviewCommerce(product,{...source,rules})).toMatchObject({status:"invalid",fee_minor:null});
});
it("uses only snapshot fields and classifies broken schemas",()=>{
 const version={id:source.id,product_id:product.id,store_id:product.store_id,status:"pending",snapshot:{product:{...product,customization_schema:{commerce_rules:rules,private_secret:"must not emit"}}}};
 const result=buildProductReviewCommerce(product,reviewCommerceSnapshotSource(version));
 expect(result.fee_minor).toBe(29);expect(JSON.stringify(result)).not.toContain("private_secret");
 expect(buildProductReviewCommerce(product,reviewCommerceSnapshotSource({...version,snapshot:{product:{...product,customization_schema:null}}})).status).toBe("invalid");
 expect(buildProductReviewCommerce(product,reviewCommerceSnapshotSource(null)).status).toBe("unavailable");
});
it.each([undefined, null, {}, {review_version_id:source.id,status:"configured",mode:"fixed",fee_minor:NaN,scope:"范围"},
 {review_version_id:source.id,status:"unconfigured",mode:null,fee_minor:0,scope:null},
 {review_version_id:"other",status:"configured",mode:"fixed",fee_minor:29,scope:"范围"},
 {review_version_id:source.id,status:"configured",mode:"realtime",fee_minor:0,scope:"实时计价"},
 {review_version_id:source.id,status:"configured",mode:"fixed",fee_minor:500,scope:"影子异常",realtime_pricing:{enabled:true,customer_visible:true,fallback_mode:"fixed",fallback_fee_minor:500,craft_fees_minor:{}}}].map(value=>({value})))("client rejects absent or inconsistent evidence %j",({value})=>{
 expect(readProductReviewCommerce(value,source.id)).toBeNull();
});

it("projects realtime and shadow calibration pricing summaries cleanly and round-trips through client validation", () => {
 const liveRealtime = {
  version: 1,
  mode: "realtime",
  fee_minor: 1500,
  scope: "按工艺与面积实时计价",
  realtime_pricing: {
   enabled: true,
   customer_visible: true,
   fallback_mode: "fixed",
   fallback_fee_minor: 1500,
   craft_fees_minor: { 激光雕刻: 1200, 电脑刺绣: 2500 },
   area_tiers_minor: { small: 300, medium: 800, large: 1800 },
  },
 };
 const projectedLive = buildProductReviewCommerce(product, { ...source, rules: liveRealtime });
 expect(projectedLive).toEqual({
  review_version_id: product.current_review_version_id,
  status: "configured",
  mode: "realtime",
  fee_minor: 1500,
  scope: "按工艺与面积实时计价",
  realtime_pricing: {
   enabled: true,
   customer_visible: true,
   fallback_mode: "fixed",
   fallback_fee_minor: 1500,
   craft_fees_minor: { 激光雕刻: 1200, 电脑刺绣: 2500 },
   area_tiers_minor: { small: 300, medium: 800, large: 1800 },
  },
 });
 expect(readProductReviewCommerce(projectedLive, product.current_review_version_id)).toEqual(projectedLive);

 const shadowIncluded = {
  version: 1,
  mode: "included",
  fee_minor: 0,
  scope: "售价已含基础定制费，后台试算校准",
  realtime_pricing: {
   enabled: true,
   customer_visible: false,
   fallback_mode: "included",
   fallback_fee_minor: 0,
   craft_fees_minor: { 激光刻字: 800 },
   lettering: { included_chars: 6, extra_char_minor: 200 },
  },
 };
 const projectedShadow = buildProductReviewCommerce(product, { ...source, rules: shadowIncluded });
 expect(projectedShadow).toMatchObject({
  status: "configured",
  mode: "included",
  fee_minor: 0,
  realtime_pricing: {
   enabled: true,
   customer_visible: false,
   fallback_mode: "included",
   fallback_fee_minor: 0,
   craft_fees_minor: { 激光刻字: 800 },
   lettering: { included_chars: 6, extra_char_minor: 200 },
  },
 });
 expect(readProductReviewCommerce(projectedShadow, product.current_review_version_id)).toEqual(projectedShadow);
});
