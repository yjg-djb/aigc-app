import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import type { PanResponderCallbacks, PressableProps } from "react-native";
import { CartProductRow } from "../src/features/commerce/CartProductRow";
import { cartCopy as copy } from "../src/shared/messages/cart";
import type { CommerceCartItem } from "../src/shared/commerce/commerceTypes";

const native = vi.hoisted(() => ({ pan: null as PanResponderCallbacks | null }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("react-native", async original => ({ ...await original<Record<string, unknown>>(),
  PanResponder: { create: (callbacks: PanResponderCallbacks) => { native.pan = callbacks; return { panHandlers: {} }; } },
  Pressable: ({ children, onPress, onLongPress, accessibilityLabel, disabled, onAccessibilityAction }: PressableProps) =>
    <button aria-label={accessibilityLabel} disabled={disabled ?? false} onContextMenu={() => onLongPress?.({} as never)}
      onDoubleClick={() => onAccessibilityAction?.({nativeEvent:{actionName:"showRemoval"}} as never)}
      onClick={() => onPress?.({} as never)}>{typeof children === "function" ? children({ pressed: false }) : children}</button>,
}));
afterEach(cleanup);
const item: CommerceCartItem = { id:"line",productId:"product",variantId:"sku",quantity:1,customization:{},
  product:{id:"product",name:"极夜黑滑雪服",basePrice:1199,currency:"CNY",coverUrl:null,priceVersion:"v1"},
  createdAt:"2026-10-07T00:00:00Z",updatedAt:"2026-10-07T00:00:00Z" };
const event = {} as Parameters<NonNullable<PanResponderCallbacks["onPanResponderRelease"]>>[0];
const gesture = (dx: number, dy: number) => ({ dx,dy,stateID:1,moveX:dx,moveY:dy,x0:0,y0:0,vx:0,vy:0,numberActiveTouches:1 });
function Row({ locked = false, quantity = 1, remove = vi.fn(), change = vi.fn() }: {locked?:boolean;quantity?:number;remove?:()=>void;change?:(n:number)=>void}) {
  const [open, reveal] = useState(false);
  return <CartProductRow item={{...item,quantity}} open={open} locked={locked} deleting={false} onReveal={reveal} onRemove={remove} onQuantity={change} />;
}
it("allows vertical scroll and reveals a remove action only after a horizontal swipe", () => {
  const remove=vi.fn(),view=render(<Row remove={remove}/>);
  expect(view.queryByRole("button",{name:copy.removeItem(item.product!.name)})).toBeNull();
  expect(native.pan!.onMoveShouldSetPanResponder!(event,gesture(8,60))).toBe(false);
  expect(native.pan!.onMoveShouldSetPanResponder!(event,gesture(-45,4))).toBe(true);
  act(()=>native.pan!.onPanResponderRelease!(event,gesture(-45,4)));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button",{name:copy.removeItem(item.product!.name)}));
  expect(remove).toHaveBeenCalledOnce();
});
it("closes with a right swipe and supports the native accessibility action without deleting", () => {
  const remove=vi.fn(),view=render(<Row remove={remove}/>);
  fireEvent.doubleClick(view.getByRole("button",{name:item.product!.name}));
  expect(view.getByRole("button",{name:copy.removeItem(item.product!.name)})).toBeDefined();
  act(()=>native.pan!.onPanResponderRelease!(event,gesture(40,2)));
  expect(view.queryByRole("button",{name:copy.removeItem(item.product!.name)})).toBeNull();
  expect(remove).not.toHaveBeenCalled();
});
it("blocks swipes and quantity changes while a server mutation is unresolved", () => {
  const change=vi.fn(),view=render(<Row locked change={change}/>);
  expect(native.pan!.onMoveShouldSetPanResponder!(event,gesture(-60,2))).toBe(false);
  fireEvent.contextMenu(view.getByRole("button",{name:item.product!.name}));
  expect(view.queryByRole("button",{name:copy.removeItem(item.product!.name)})).toBeNull();
  fireEvent.click(view.getByRole("button",{name:copy.more(item.product!.name)}));
  expect(change).not.toHaveBeenCalled();
});
it("keeps quantity bounds and sends only the requested quantity", () => {
  const change=vi.fn(),view=render(<Row change={change}/>);
  expect(view.getByRole("button",{name:copy.less(item.product!.name)})).toHaveProperty("disabled",true);
  fireEvent.click(view.getByRole("button",{name:copy.more(item.product!.name)})); expect(change).toHaveBeenCalledWith(2);
  view.rerender(<Row quantity={99} change={change}/>);
  expect(view.getByRole("button",{name:copy.more(item.product!.name)})).toHaveProperty("disabled",true);
  fireEvent.click(view.getByRole("button",{name:copy.less(item.product!.name)})); expect(change).toHaveBeenLastCalledWith(98);
});
