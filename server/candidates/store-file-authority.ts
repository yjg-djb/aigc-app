import {request} from "node:http";
import type {IncomingMessage} from "node:http";
import {checkPrivateSocket,readLimited} from "./private-local-channel.ts";
import type {MerchantDeliveryRecord} from "./designer-merchant-delivery-service.ts";

const itemIdPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
const deliveryPath=/^\/api\/merchant\/order-items\/([0-9a-f-]+)\/design-content$/iu;

export function platformDeliveryItem(method:string,path:string):string|null {
  const match=method==="GET" && path.match(/^\/api\/admin\/order-items\/([0-9a-f-]+)\/design-content$/u);
  return match && itemIdPattern.test(match[1]!) ? match[1]! : null;
}

export function storeFileScope(method:string,path:string) {
  if(method==="POST" && path==="/api/products/assets")return "store.photo.upload";
  const match=method==="GET" && path.match(deliveryPath);
  return match && itemIdPattern.test(match[1]!) ? "store.delivery.read" : null;
}

export function createStoreFileAuthority(configuredSocket:string|undefined) {
  async function read(req:IncomingMessage,principalId:string,id?:string,platform=false) {
    if(id && !itemIdPattern.test(id))throw Error("Invalid delivery item");
    const unavailable=()=>Object.assign(Error("店铺文件暂时无法读取"),{statusCode:503,code:"STORE_FILE_AUTHORITY_UNAVAILABLE"});
    if(!configuredSocket)throw unavailable();
    const socketPath=configuredSocket;
    checkPrivateSocket(socketPath);
    const path=id?(platform?"/internal/store-files/platform-deliveries/":"/internal/store-files/deliveries/")+id:"/internal/store-files/upload";
    const upstream=await new Promise<IncomingMessage>((resolve,reject)=>{
      const lookup=request({socketPath,path,method:"GET",timeout:5000,
        headers:{authorization:req.headers.authorization??""}},resolve);
      lookup.on("timeout",()=>lookup.destroy(unavailable()));
      lookup.on("error",reject);
      lookup.end();
    });
    const bytes=await readLimited(upstream,1024*1024);
    if(upstream.statusCode===403 || upstream.statusCode===404)throw Object.assign(Error("当前账号无权办理该店铺文件"),{
      statusCode:id?404:403,code:id?"DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE":"ACTIVE_STORE_REQUIRED",expose:true});
    if(upstream.statusCode!==200)throw unavailable();
    const data=JSON.parse(bytes.toString("utf8"));
    if(data.actorId!==principalId || !itemIdPattern.test(data.storeId))throw unavailable();
    return data;
  }
  return {
    async uploadStore(req:IncomingMessage,actor:string):Promise<string>{return (await read(req,actor)).storeId;},
    async platformDelivery(req:IncomingMessage,actor:string,id:string):Promise<MerchantDeliveryRecord>{
      if(!itemIdPattern.test(id))throw Error("Invalid platform item");
      const data=await read(req,actor,id,true);
      if(data.item?.store_id!==data.storeId || data.item?.order_item_id!==id)throw Error("Invalid platform binding");
      return data.item;
    },
    async delivery(req:IncomingMessage,actor:string,id:string):Promise<MerchantDeliveryRecord>{
      const data=await read(req,actor,id);
      if(data.item?.store_id!==data.storeId || data.item?.order_item_id!==id)throw Error("Invalid delivery binding");
      return data.item;
    },
  };
}
