import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { CommerceCartItem } from "../src/shared/commerce/commerceTypes";
import type { CommerceReadState } from "../src/shared/commerce/commerceReadState";
import type { CommerceCartSnapshot } from "../src/shared/commerce/commerceTypes";
import { ConnectedCartScreen } from "../src/features/commerce/ConnectedCartScreen";
import { cartCopy } from "../src/shared/messages/cart";

const boundary=vi.hoisted(()=>({state:{} as CommerceReadState<CommerceCartSnapshot>, busy:false, pending:false, execute:vi.fn(), retry:vi.fn(), designs:[] as {id:string;productName:string}[]}));
vi.mock("../src/platform/auth/MobileSessionProvider",()=>({useMobileSession:()=>({status:"authenticated",sessionBinding:"synthetic-cart-account",signIn:vi.fn(),verify:vi.fn()})}));
vi.mock("../src/features/commerce/useCommerceReads",()=>({useCommerceCart:()=>({state:boundary.state,retry:boundary.retry,authorityReceiver:{}})}));
vi.mock("../src/features/commerce/useCommerceMutationController",()=>({useCommerceMutationController:()=>({busy:boundary.busy,canRetrySameKey:boundary.pending,feedback:{status:"idle"},execute:boundary.execute})}));
vi.mock("../src/features/commerce/DesignerCartPanel",()=>({DesignerCartPanel:({emptyContent,onOpen}:{emptyContent?:ReactNode;onOpen:(item:unknown)=>void})=><div>{boundary.designs.length?boundary.designs.map(item=><button key={item.id} onClick={()=>onOpen(item)}>{item.productName}</button>):emptyContent}</div>}));
vi.mock("../src/shared/accessibility/useReducedMotion",()=>({useReducedMotion:()=>true}));
vi.mock("../src/shared/ui/DetailHeader",()=>({DetailHeader:({title}:{title:string})=><h1>{title}</h1>}));
vi.mock("react-native",async()=>{
  const native=await import("./native-test-boundary");
  return {...native,Pressable:({onLongPress,...props}:Parameters<typeof native.Pressable>[0]&{onLongPress?:()=>void})=><button disabled={props.disabled} aria-label={props.accessibilityLabel} onClick={props.onPress} onContextMenu={onLongPress}>{props.children}</button>};
});
const item=(id:string,name:string):CommerceCartItem=>({id,productId:id,variantId:null,quantity:1,customization:{},createdAt:"2026-10-07T00:00:00Z",updatedAt:"2026-10-07T00:00:00Z",
  product:{id,name,coverUrl:null,basePrice:199,currency:"CNY",priceVersion:"v1"}});
const items=[item("one","圆月吊坠项链"),item("two","极夜黑滑雪服")];
const props=()=>({onBack:vi.fn(),onCheckout:vi.fn(),onMarket:vi.fn(),onOpenDesign:vi.fn()});
beforeEach(()=>{boundary.state={status:"content",data:{items,version:"v1"}};boundary.busy=false;boundary.pending=false;boundary.designs=[];boundary.execute.mockReset().mockResolvedValue("success");});
afterEach(cleanup);

it.each([false,true])("shows both item sources without category tabs from either entry (designs=%s)",initialDesigner=>{
  boundary.designs=[{id:"design",productName:"我的定制夹克"}]; const callbacks=props(),view=render(<ConnectedCartScreen {...callbacks} initialDesigner={initialDesigner}/>);
  view.rerender(<ConnectedCartScreen {...callbacks} initialDesigner={initialDesigner}/>);
  expect(view.getAllByText("圆月吊坠项链")).toHaveLength(1);
  expect(view.getAllByText("我的定制夹克")).toHaveLength(1);
  expect(view.queryByRole("tab")).toBeNull(); expect(view.queryByText("普通商品")).toBeNull();
  expect(view.getByText("圆月吊坠项链")).toBeDefined(); fireEvent.click(view.getByText("我的定制夹克"));
  expect(callbacks.onOpenDesign).toHaveBeenCalledWith(boundary.designs[0]); expect(callbacks.onCheckout).not.toHaveBeenCalled();
  fireEvent.click(view.getByText("去结算")); expect(callbacks.onCheckout).toHaveBeenCalledOnce();
});
it("reveals only one ordinary item and forwards an explicit removal with its exact server identity",async()=>{
  const view=render(<ConnectedCartScreen {...props()}/>);
  fireEvent.contextMenu(view.getByRole("button",{name:items[0]!.product!.name}));
  expect(boundary.execute).not.toHaveBeenCalled();
  fireEvent.contextMenu(view.getByRole("button",{name:items[1]!.product!.name}));
  expect(view.queryByRole("button",{name:cartCopy.removeItem(items[0]!.product!.name)})).toBeNull();
  fireEvent.click(view.getByRole("button",{name:cartCopy.removeItem(items[1]!.product!.name)}));
  await waitFor(()=>expect(boundary.execute).toHaveBeenCalledOnce());
  expect(boundary.execute.mock.calls[0]![0]).toMatchObject({operation:"commerce-cart-delete",targetId:"two"});
  // The UI never drops a row before the authoritative cart snapshot changes.
  expect(view.getByText(items[1]!.product!.name)).toBeDefined();
});
it("locks checkout and quantity while the original mutation still needs recovery",()=>{
  boundary.pending=true;const callbacks=props(),view=render(<ConnectedCartScreen {...callbacks}/>);
  fireEvent.click(view.getByText("去结算")); fireEvent.click(view.getByRole("button",{name:cartCopy.more(items[0]!.product!.name)}));
  expect(callbacks.onCheckout).not.toHaveBeenCalled();expect(boundary.execute).not.toHaveBeenCalled();
});
it("keeps a design-only cart visible without an empty banner or ordinary checkout",()=>{
  boundary.state={status:"empty"};boundary.designs=[{id:"design",productName:"我的定制夹克"}];
  const view=render(<ConnectedCartScreen {...props()}/>);
  expect(view.queryByText("购物车为空")).toBeNull();expect(view.queryByText("去结算")).toBeNull();expect(view.getByText("我的定制夹克")).toBeDefined();
});
it("shows one empty state when both collections are empty",()=>{
  boundary.state={status:"empty"};const view=render(<ConnectedCartScreen {...props()}/>);
  expect(view.getAllByText("购物车为空")).toHaveLength(1);
});
