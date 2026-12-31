import type {Database} from "../core/database.ts";
import {categoryError, type CategoryGovernanceRepository, type ManagedCategory} from "../context/category-governance.ts";

export function categoryOperations(db:Database):CategoryGovernanceRepository {
  async function change(command:string,id:string,input:object,fingerprint:string):Promise<ManagedCategory> {
    const row=(await db.query<{result:string;item:ManagedCategory|null}>(
      "select * from ido_management_ops.change_category_v2($1,$2,$3::jsonb,$4)",[command,id,input,fingerprint])).rows[0];
    if(row?.result==="ok" && row.item)return row.item;
    switch(row?.result){
      case "denied":throw categoryError("当前账号没有管理分类的权限",403,"PLATFORM_PERMISSION_DENIED");
      case "conflict":throw categoryError("该操作标识已用于其他内容，请刷新后重试",409,"CATEGORY_IDEMPOTENCY_CONFLICT");
      case "missing":throw categoryError("分类不存在",404,"CATEGORY_NOT_FOUND");
      case "duplicate":throw categoryError("分类名称或标识已被使用",409,"CATEGORY_UNIQUE_CONFLICT");
      case "stale":throw categoryError("分类已被修改，请刷新后重试",409,"CATEGORY_STATE_CONFLICT");
      case "rename":throw categoryError("已有商品使用该分类，不能直接改名；可新建分类后让店铺迁移",409,
        "CATEGORY_RENAME_IN_USE",{product_count:row.item?.product_count});
      case "hide":throw categoryError("该操作会让在售商品从 APP 下架，请确认后再提交",409,
        "CATEGORY_HIDES_LIVE_PRODUCTS",{live_product_count:row.item?.live_product_count});
      case "invalid":throw categoryError("请核对分类资料和操作原因");
      default:throw categoryError("分类保存失败",500,"CATEGORY_WRITE_FAILED");
    }
  }
  return {
    async listCategories(){
      return (await db.query<ManagedCategory>("select id,name,slug,allows_products,status,sort_order,updated_at,product_count::int,live_product_count::int,manufacturing_requirements from ido_management_ops.managed_categories_v2 order by status,sort_order,name,id limit 500")).rows;
    },
    createCategory(_actor,input,fp){return change("create",input.id,input,fp);},
    updateCategory(_actor,id,input,fp){return change("update",id,input,fp);},
  };
}
