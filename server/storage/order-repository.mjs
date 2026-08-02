import { buildPendingOrder } from "../context/order-policy.mjs";

export function createOrderRepository({ createId,now,orderNumber,readLocalDb,withLocalOrderLock,writeLocalDb }) {
  return{
    async listByUser(userId){return(await readLocalDb()).orders.filter(item=>item.user_id===userId);},
    async createPending({userId,input,idempotencyKey,idempotencyFingerprint}){
      return withLocalOrderLock(`${userId}:${idempotencyKey}`,async()=>{
        const db=await readLocalDb();
        const existingOrder=db.orders.find(order=>order.user_id===userId&&order.idempotency_key===idempotencyKey);
        if(existingOrder){
          if(existingOrder.idempotency_fingerprint!==idempotencyFingerprint)throw Object.assign(new Error("该幂等键已用于不同的订单请求"),{statusCode:409});
          return{status:200,item:existingOrder};
        }
        const timestamp=now();
        const{inventoryAdjustments,order}=buildPendingOrder({
          addressId:input.addressId,createId,idempotencyFingerprint,idempotencyKey,items:input.items,note:input.note,now:timestamp,orderId:createId(),orderNumber:orderNumber(),products:db.products,stores:db.stores,userId,variants:db.productVariants,
        });
        for(const adjustment of inventoryAdjustments){
          const variant=db.productVariants.find(candidate=>String(candidate.id)===String(adjustment.variantId));
          if(variant)variant.stock=Number(variant.stock)-adjustment.quantity;
        }
        db.orders.unshift(order);
        db.orderFulfillments.unshift(...order.order_fulfillments);
        db.cartItems=db.cartItems.filter(cartItem=>!(cartItem.user_id===userId&&input.items.some(item=>String(item.product_id)===String(cartItem.product_id)&&String(item.variant_id||"")===String(cartItem.variant_id||""))));
        db.notifications.unshift({id:createId(),user_id:userId,type:"order",title:"订单已创建",body:"请完成支付以继续处理订单",data:{order_id:order.id},is_read:false,created_at:timestamp});
        await writeLocalDb(db);
        return{status:201,item:order};
      });
    },
    async listAdmin(status){
      const db=await readLocalDb();
      return db.orders.filter(item=>status==="all"||item.status===status).map(item=>({...item,addresses:db.addresses.find(address=>address.id===item.address_id)||null})).sort((left,right)=>String(right.created_at||"").localeCompare(String(left.created_at||"")));
    },
    async getAdminOrder(orderId){
      const db=await readLocalDb(),item=db.orders.find(order=>order.id===orderId);
      return item?{...item,addresses:db.addresses.find(address=>address.id===item.address_id)||null}:null;
    },
    async applyAdminTransition(current,plan,actorId){
      const db=await readLocalDb(),index=db.orders.findIndex(order=>order.id===current.id&&order.status===current.status);
      if(index<0)throw Object.assign(new Error("订单状态已变化，请刷新后重试"),{statusCode:409});
      if(["cancel","refund"].includes(plan.action)){
        for(const item of current.order_items||[]){
          if(!item.variant_id||item.inventory_restored_at)continue;
          const variant=db.productVariants.find(candidate=>String(candidate.id)===String(item.variant_id));
          if(variant)variant.stock=Number(variant.stock||0)+Number(item.quantity||0);
          item.inventory_restored_at=plan.patch.updated_at;
          item.inventory_restore_reason=plan.note;
        }
      }
      db.orders[index]={...db.orders[index],...plan.patch};
      db.orderFulfillments=db.orderFulfillments.map(fulfillment=>fulfillment.order_id===current.id?{
        ...fulfillment,status:plan.transition.status,
        ...(plan.action==="start_processing"?{processing_at:plan.patch.updated_at}:{}),
        ...(plan.action==="ship"?{shipped_at:plan.patch.updated_at,tracking_carrier:plan.carrier,tracking_no:plan.trackingNo}:{}),
        ...(plan.action==="complete"?{completed_at:plan.patch.updated_at}:{}),
        ...(plan.action==="cancel"?{cancelled_at:plan.patch.updated_at}:{}),
        ...(plan.action==="refund"?{refunded_at:plan.patch.updated_at}:{}),
        status_updated_by:actorId,updated_at:plan.patch.updated_at,
      }:fulfillment);
      await writeLocalDb(db);
      const updated=db.orders[index];
      return{...updated,order_items:updated.order_items||current.order_items||[],order_fulfillments:updated.order_fulfillments||current.order_fulfillments||[],addresses:updated.addresses||current.addresses||null};
    },
    async listStoreFulfillments(storeId,status){
      const db=await readLocalDb();
      return db.orderFulfillments.filter(item=>item.store_id===storeId&&item.status!=="pending_payment"&&(status==="all"||item.status===status)).map(item=>{
        const order=db.orders.find(orderItem=>orderItem.id===item.order_id);
        return{...item,orders:order?{...order,addresses:db.addresses.find(address=>address.id===order.address_id)||null}:null,order_items:(order?.order_items||[]).filter(orderItem=>orderItem.fulfillment_id===item.id||orderItem.store_id===storeId)};
      }).sort((left,right)=>String(right.updated_at||"").localeCompare(String(left.updated_at||"")));
    },
    async getStoreFulfillment(storeId,fulfillmentId){
      const db=await readLocalDb(),fulfillment=db.orderFulfillments.find(item=>item.id===fulfillmentId&&item.store_id===storeId);
      if(!fulfillment)return null;
      const order=db.orders.find(item=>item.id===fulfillment.order_id);
      return{...fulfillment,orders:order?{...order,addresses:db.addresses.find(address=>address.id===order.address_id)||null}:null,order_items:(order?.order_items||[]).filter(item=>item.fulfillment_id===fulfillment.id||item.store_id===storeId)};
    },
    async applyStoreTransition(current,plan,actorId,storeId){
      const db=await readLocalDb(),index=db.orderFulfillments.findIndex(item=>item.id===current.id&&item.store_id===storeId);
      if(index<0)throw Object.assign(new Error("店铺订单不存在"),{statusCode:404});
      if(db.orderFulfillments[index].status!==current.status)throw Object.assign(new Error("订单状态已变化，请刷新后重试"),{statusCode:409});
      db.orderFulfillments[index]={...db.orderFulfillments[index],...plan.patch};
      const parentIndex=db.orders.findIndex(order=>order.id===current.order_id);
      if(parentIndex>=0){
        const siblings=db.orderFulfillments.filter(item=>item.order_id===current.order_id);
        const parentStatus=siblings.every(item=>item.status==="completed")?"completed":siblings.every(item=>["shipped","completed"].includes(item.status))?"shipped":siblings.some(item=>["processing","shipped","completed"].includes(item.status))?"processing":"paid";
        db.orders[parentIndex]={...db.orders[parentIndex],status:parentStatus,updated_at:plan.patch.updated_at};
      }
      await writeLocalDb(db);
      return db.orderFulfillments[index];
    },
  };
}
