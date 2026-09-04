import { act,renderHook,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {addCartItem,listCartSnapshot,removeCartItem,updateCartItem}=vi.hoisted(()=>({addCartItem:vi.fn(),listCartSnapshot:vi.fn(),removeCartItem:vi.fn(),updateCartItem:vi.fn()}));
vi.mock("../../src/app/features/cart/api",()=>({addCartItem,listCartSnapshot,removeCartItem,updateCartItem}));
vi.mock("../../src/app/services/conversionFunnel",()=>({recordConversionEvent:vi.fn()}));

import { useCart } from "../../src/app/features/cart/useCart";
import type { ProductItem } from "../../src/app/features/catalog/viewModel";

const productId="93000000-0000-4000-8000-000000000001",cartId="92000000-0000-4000-8000-000000000001",cartVersion="95000000-0000-4000-8000-000000000001",intentKey="96000000-0000-4000-8000-000000000001",timestamp="2026-09-05T01:00:00.123456Z";
const product={id:7,remoteId:productId,title:"权威购物车商品",type:"首饰",creator:"测试店铺",lvl:"",canProduce:true,custom:0,price:"¥100",remixes:0,rating:5,reviews:0,material:"银",size:"标准",tag:"",story:"",img:"/product.jpg"} satisfies ProductItem;
const cartItem={id:cartId,product_id:productId,variant_id:null,quantity:1,customization:{},products:{id:productId,name:product.title,cover_url:null,base_price:100,currency:"CNY",price_version:"94000000-0000-4000-8000-000000000001"},created_at:timestamp,updated_at:timestamp};
const mutation={item:cartItem,receipt:{idempotencyKey:intentKey,replayed:false,requestId:"cart-write"},authorityRequestId:"cart-item-read"};
const products=[product],onNotice=vi.fn(),onRequireVariant=vi.fn();

function deferred<T>(){let resolve!:(value:T)=>void,reject!:(cause:unknown)=>void;const promise=new Promise<T>((ok,fail)=>{resolve=ok;reject=fail;});return{promise,resolve,reject};}
function options(accountId="account-a"){return{accountId,catalogLoading:false,cloudModeEnabled:true,hasCloudIdentity:true,onNotice,onRequireVariant,presentationDemo:false,products};}

describe("useCart authoritative mutations",()=>{
  beforeEach(()=>{
    addCartItem.mockReset();listCartSnapshot.mockReset();removeCartItem.mockReset();updateCartItem.mockReset();
    listCartSnapshot.mockResolvedValue({items:[],version:cartVersion,requestId:"cart-list"});
  });

  it("does not expose a remote add before its receipt and authority read are verified",async()=>{
    const write=deferred<typeof mutation>();addCartItem.mockReturnValueOnce(write.promise);
    const {result}=renderHook(()=>useCart(options()));
    await waitFor(()=>expect(listCartSnapshot).toHaveBeenCalledTimes(1));
    let task:Promise<void>|undefined;
    act(()=>{task=result.current.add(product);});
    expect(result.current.items).toHaveLength(0);
    await waitFor(()=>expect(result.current.latestMutation?.status).toBe("busy"));
    write.resolve(mutation);
    await act(async()=>{await task;});
    expect(result.current.items).toHaveLength(1);
    expect(result.current.items[0].remoteCartId).toBe(cartId);
    expect(result.current.latestMutation).toMatchObject({operation:"add",status:"succeeded",authorityRequestId:"cart-item-read"});
  });

  it("retains the caller key after failure and retries the unchanged operation",async()=>{
    const randomUUID=vi.spyOn(crypto,"randomUUID").mockReturnValue(intentKey);
    addCartItem.mockRejectedValueOnce(new Error("authority unavailable")).mockResolvedValueOnce(mutation);
    const {result}=renderHook(()=>useCart(options()));
    await waitFor(()=>expect(listCartSnapshot).toHaveBeenCalledTimes(1));
    await act(async()=>{await result.current.add(product);});
    expect(result.current.items).toHaveLength(0);
    expect(result.current.latestMutation).toMatchObject({status:"failed",key:intentKey});
    await act(async()=>{await result.current.retryLatest();});
    expect(addCartItem).toHaveBeenNthCalledWith(1,expect.any(Object),intentKey);
    expect(addCartItem).toHaveBeenNthCalledWith(2,expect.any(Object),intentKey);
    expect(randomUUID).toHaveBeenCalledTimes(1);
    expect(result.current.items).toHaveLength(1);
    randomUUID.mockRestore();
  });

  it("keeps a remote line visible until deletion authority confirms absence",async()=>{
    listCartSnapshot.mockResolvedValueOnce({items:[cartItem],version:cartVersion,requestId:"cart-list"});
    const removal=deferred<{receipt:typeof mutation.receipt;authorityRequestId:string}>();removeCartItem.mockReturnValueOnce(removal.promise);
    const {result}=renderHook(()=>useCart(options()));
    await waitFor(()=>expect(result.current.items).toHaveLength(1));
    let task:Promise<void>|undefined;
    act(()=>{task=result.current.remove(result.current.items[0]);});
    expect(result.current.items).toHaveLength(1);
    removal.resolve({receipt:mutation.receipt,authorityRequestId:"cart-list-after-delete"});
    await act(async()=>{await task;});
    expect(result.current.items).toHaveLength(0);
  });

  it("drops a late write result after the account scope changes",async()=>{
    const write=deferred<typeof mutation>();addCartItem.mockReturnValueOnce(write.promise);
    const {result,rerender}=renderHook(({accountId}:{accountId:string})=>useCart(options(accountId)),{initialProps:{accountId:"account-a"}});
    await waitFor(()=>expect(listCartSnapshot).toHaveBeenCalledTimes(1));
    let task:Promise<void>|undefined;
    act(()=>{task=result.current.add(product);});
    rerender({accountId:"account-b"});
    write.resolve(mutation);
    await act(async()=>{await task;});
    expect(result.current.items).toHaveLength(0);
    expect(result.current.latestMutation).toBeNull();
  });
});
