import { describe,expect,it } from "vitest";
import { merchantLicenseIssue,merchantPolicySelectionIssue } from "../../src/app/features/catalog/merchantProductPolicy";

const base={id:"d1000000-0000-4000-8000-000000000001",resource_type:"ip_license" as const,version:1,brand_id:"b1000000-0000-4000-8000-000000000001",ip_name:"测试授权",license_reference:"LIC-1",territories:["CN"],channels:["marketplace"],category_ids:[],starts_at:"2026-01-01T00:00:00.000Z",expires_at:"2027-01-01T00:00:00.000Z",linked_brand:{id:"b1000000-0000-4000-8000-000000000001",version:1,name:"测试品牌",logo_url:null}};

describe("merchant product policy selection",()=>{
  it("explains channel, category and linked-brand failures without treating options as authority",()=>{
    expect(merchantLicenseIssue({...base,channels:["offline"]},null)).toBe("授权渠道不包含市场销售");
    expect(merchantLicenseIssue({...base,category_ids:["category-1"]},null)).toBe("商品尚未绑定平台分类，不能使用限分类授权");
    expect(merchantLicenseIssue({...base,category_ids:["category-1"]},"category-2")).toBe("授权不适用于当前商品分类");
    expect(merchantLicenseIssue({...base,linked_brand:null},null)).toBe("关联品牌已失效");expect(merchantLicenseIssue(base,null)).toBeNull();
  });

  it("distinguishes a not-yet-loaded selection from a confirmed unavailable selection",()=>{
    const selection={mode:"licensed" as const,brandId:base.brand_id,licenseId:base.id,categoryId:null},state={brands:[],licenses:[],loading:false,error:"",brandHasMore:false,licenseHasMore:true};
    expect(merchantPolicySelectionIssue(selection,state)).toContain("尚未加载");expect(merchantPolicySelectionIssue(selection,{...state,licenseHasMore:false})).toContain("已失效或不属于当前店铺");
    expect(merchantPolicySelectionIssue(selection,{...state,licenses:[base],licenseHasMore:false})).toBeNull();
  });
});
