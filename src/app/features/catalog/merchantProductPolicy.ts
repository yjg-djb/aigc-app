import type { MerchantIpLicenseOption } from "./types";
import type { MerchantPolicyOptionsState } from "./useMerchantPolicyOptions";

export type MerchantProductPolicySelection={mode:"none"|"owned"|"licensed";brandId:string|null;licenseId:string|null;categoryId:string|null};

export function merchantLicenseIssue(option:MerchantIpLicenseOption,categoryId:string|null):string|null{
  if(option.channels.length>0&&!option.channels.includes("marketplace"))return"授权渠道不包含市场销售";
  if(option.category_ids.length>0&&!categoryId)return"商品尚未绑定平台分类，不能使用限分类授权";
  if(option.category_ids.length>0&&categoryId&&!option.category_ids.includes(categoryId))return"授权不适用于当前商品分类";
  if(option.brand_id&&(!option.linked_brand||option.linked_brand.id!==option.brand_id))return"关联品牌已失效";
  return null;
}

export function merchantPolicySelectionIssue(selection:MerchantProductPolicySelection,options:Pick<MerchantPolicyOptionsState,"brands"|"licenses"|"loading"|"error"|"brandHasMore"|"licenseHasMore">):string|null{
  if(selection.mode==="none")return null;if(options.loading)return"正在核对品牌与授权，请稍候";if(options.error)return`无法核对品牌与授权：${options.error}`;
  if(selection.mode==="owned"){
    if(!selection.brandId)return"请选择当前店铺自有品牌";if(options.brands.some(item=>item.id===selection.brandId))return null;
    return options.brandHasMore?"所选品牌尚未加载，请继续加载品牌选项":"所选品牌已不在当前店铺的有效品牌清单中";
  }
  if(!selection.licenseId)return"请选择有效的 IP 授权";const license=options.licenses.find(item=>item.id===selection.licenseId);
  if(!license)return options.licenseHasMore?"所选授权尚未加载，请继续加载授权选项":"所选授权已失效或不属于当前店铺";
  if(selection.brandId!==license.brand_id)return"商品品牌与所选授权的品牌不一致";return merchantLicenseIssue(license,selection.categoryId);
}
