export function createCatalogRepository({ readLocalDb,writeLocalDb,writeLocalProducts }) {
  return{
    async listActive(){
      const db=await readLocalDb(),activeStoreIds=new Set(db.stores.filter(store=>store.status==="active").map(store=>store.id));
      return db.products.filter(product=>product.status==="active"&&(!product.store_id||activeStoreIds.has(product.store_id))).map(product=>({...product,product_variants:db.productVariants.filter(variant=>variant.product_id===product.id)}));
    },
    async listReviews(status){
      const db=await readLocalDb();
      return db.products.filter(item=>item.status===status).map(item=>({...item,stores:db.stores.find(store=>store.id===item.store_id)||null})).sort((left,right)=>String(right.submitted_at||right.updated_at||"").localeCompare(String(left.submitted_at||left.updated_at||"")));
    },
    async findForReview(productId){
      const db=await readLocalDb(),product=db.products.find(item=>item.id===productId);
      return product?{...product,stores:db.stores.find(store=>store.id===product.store_id)||null}:null;
    },
    async applyReview(productId,patch){
      const db=await readLocalDb(),index=db.products.findIndex(item=>item.id===productId&&item.status==="pending_review");
      if(index<0)throw Object.assign(new Error("商品状态已变化，请刷新后重试"),{statusCode:409});
      db.products[index]={...db.products[index],...patch};
      await writeLocalDb(db);
      return db.products[index];
    },
    async listByStore(storeId){return(await readLocalDb()).products.filter(item=>item.store_id===storeId);},
    async findManaged(productId,storeId){return(await readLocalDb()).products.find(item=>item.id===productId&&item.store_id===storeId)||null;},
    async listVariants(productId){return(await readLocalDb()).productVariants.filter(item=>item.product_id===productId);},
    async createVariant(record){const db=await readLocalDb();db.productVariants.push(record);await writeLocalDb(db);return record;},
    async updateVariant(productId,variantId,patch){
      const db=await readLocalDb(),index=db.productVariants.findIndex(item=>item.id===variantId&&item.product_id===productId);
      if(index<0)throw Object.assign(new Error("商品规格不存在"),{statusCode:404});
      db.productVariants[index]={...db.productVariants[index],...patch};
      await writeLocalDb(db);
      return db.productVariants[index];
    },
    async deleteVariant(productId,variantId){
      const db=await readLocalDb(),index=db.productVariants.findIndex(item=>item.id===variantId&&item.product_id===productId);
      if(index<0)throw Object.assign(new Error("商品规格不存在"),{statusCode:404});
      db.productVariants.splice(index,1);
      await writeLocalDb(db);
    },
    async updateProduct(productId,storeId,patch){
      const db=await readLocalDb(),index=db.products.findIndex(item=>item.id===productId&&item.store_id===storeId);
      if(index<0)throw Object.assign(new Error("商品不存在或不属于当前店铺"),{statusCode:404});
      db.products[index]={...db.products[index],...patch};
      await writeLocalDb(db);
      return db.products[index];
    },
    createProducts(records){return writeLocalProducts(records);},
  };
}
