import { resolveLocalPurchasableSelection } from "../context/commerce-policy.mjs";

export function createCartRepository({ readLocalDb,writeLocalDb }) {
  const localSelection=(db,productId,variantId,quantity)=>{
    const product=db.products.find(item=>String(item.id)===String(productId));
    const variants=db.productVariants.filter(item=>String(item.product_id)===String(productId));
    return resolveLocalPurchasableSelection({product,variants,variantId,quantity});
  };
  return{
    async listByUser(userId){return(await readLocalDb()).cartItems.filter(item=>item.user_id===userId);},
    async upsert(record){
      const db=await readLocalDb();
      localSelection(db,record.product_id,record.variant_id,record.quantity);
      const existingIndex=db.cartItems.findIndex(item=>item.user_id===record.user_id&&String(item.product_id)===record.product_id&&(item.variant_id||null)===record.variant_id);
      if(existingIndex>=0)db.cartItems[existingIndex]={...db.cartItems[existingIndex],quantity:record.quantity,customization:record.customization,updated_at:record.updated_at};
      else db.cartItems.unshift(record);
      await writeLocalDb(db);
      return{status:existingIndex>=0?200:201,item:existingIndex>=0?db.cartItems[existingIndex]:record};
    },
    async update(userId,itemId,patch){
      const db=await readLocalDb(),index=db.cartItems.findIndex(item=>item.id===itemId&&item.user_id===userId);
      if(index<0)throw Object.assign(new Error("购物车商品不存在"),{statusCode:404});
      const current=db.cartItems[index];
      localSelection(db,current.product_id,current.variant_id,patch.quantity);
      db.cartItems[index]={...current,...patch};
      await writeLocalDb(db);
      return db.cartItems[index];
    },
    async remove(userId,itemId){
      const db=await readLocalDb();
      db.cartItems=db.cartItems.filter(item=>!(item.id===itemId&&item.user_id===userId));
      await writeLocalDb(db);
    },
    async removeProduct(userId,productId){
      const db=await readLocalDb();
      db.cartItems=db.cartItems.filter(item=>!(String(item.product_id)===String(productId)&&item.user_id===userId));
      await writeLocalDb(db);
    },
  };
}
