import { fireEvent,render,screen,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {listFavoritePage,setFavorite}=vi.hoisted(()=>({listFavoritePage:vi.fn(),setFavorite:vi.fn()}));
vi.mock("../../src/app/features/favorites/api",()=>({listFavoritePage,setFavorite}));

import type { ProductItem } from "../../src/app/features/catalog/viewModel";
import { FavoriteMutationFeedback } from "../../src/app/features/favorites/FavoriteMutationFeedback";
import { useFavorites } from "../../src/app/features/favorites/useFavorites";

const remoteId="92000000-0000-4000-8000-000000000001",product={id:1,remoteId,title:"权威商品"} as ProductItem,products=[product],notice=vi.fn();
function result(key:string){return{favorite:{product_id:remoteId,active:true,created_at:"2026-09-05T01:00:00.123456Z"},receipt:{idempotencyKey:key,replayed:false,requestId:"favorite-write"},authorityRequestId:"favorite-authority"};}

function Harness({accountId="account-a",presentationDemo=false}:{readonly accountId?:string;readonly presentationDemo?:boolean}){
  const favorites=useFavorites({accountId,catalogLoading:false,cloudModeEnabled:true,hasCloudIdentity:true,onNotice:notice,presentationDemo,products});
  const saved=favorites.savedIds.has(product.id),busy=favorites.busyIds.has(product.id);
  return <><button type="button" aria-label="收藏商品" aria-pressed={saved} aria-busy={busy} disabled={busy} onClick={()=>void favorites.toggle(product.id)}>收藏</button><FavoriteMutationFeedback status={favorites.latestMutation} onRetry={()=>void favorites.retryLatest()}/></>;
}

describe("favorite authority controller",()=>{
  beforeEach(()=>{listFavoritePage.mockReset();setFavorite.mockReset();notice.mockReset();listFavoritePage.mockResolvedValue({items:[],nextCursor:null});});

  it("keeps remote state unchanged and retries an ambiguous command with the same key",async()=>{
    setFavorite.mockRejectedValueOnce(Object.assign(new Error("收藏结果未知"),{code:"FAVORITE_OUTCOME_UNKNOWN",traceId:"favorite-trace"})).mockImplementationOnce(async(_id:string,_active:boolean,key:string)=>result(key));
    render(<Harness/>);await waitFor(()=>expect(listFavoritePage).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button",{name:"收藏商品"}));
    const alert=await screen.findByRole("alert");expect(alert).toHaveTextContent("收藏结果未知");expect(screen.getByRole("button",{name:"收藏商品"})).toHaveAttribute("aria-pressed","false");
    const key=setFavorite.mock.calls[0]?.[2];fireEvent.click(screen.getByRole("button",{name:"使用同一幂等意图重试"}));
    await waitFor(()=>expect(setFavorite).toHaveBeenCalledTimes(2));expect(setFavorite.mock.calls[1]?.[2]).toBe(key);
    await waitFor(()=>expect(screen.getByRole("button",{name:"收藏商品"})).toHaveAttribute("aria-pressed","true"));
    expect(screen.getByText(/favorite-write/u)).toBeInTheDocument();
    expect(screen.getByText(/favorite-authority/u)).toBeInTheDocument();
  });

  it("does not accept a late authority after the account scope changes",async()=>{
    let resolveResult:(value:ReturnType<typeof result>)=>void=()=>undefined;setFavorite.mockReturnValueOnce(new Promise(resolve=>{resolveResult=resolve;}));
    const view=render(<Harness accountId="account-a"/>);await waitFor(()=>expect(listFavoritePage).toHaveBeenCalled());fireEvent.click(screen.getByRole("button",{name:"收藏商品"}));expect(screen.getByRole("status")).toHaveTextContent("权威状态");
    view.rerender(<Harness accountId="account-b"/>);await waitFor(()=>expect(listFavoritePage).toHaveBeenCalledTimes(2));resolveResult(result(String(setFavorite.mock.calls[0]?.[2])));
    await waitFor(()=>expect(screen.getByRole("button",{name:"收藏商品"})).toHaveAttribute("aria-pressed","false"));expect(screen.queryByText(/favorite-authority/u)).not.toBeInTheDocument();
  });

  it("does not resurrect an earlier failure when returning to an account scope",async()=>{
    setFavorite.mockRejectedValueOnce(Object.assign(new Error("旧账号收藏失败"),{code:"OLD_ACCOUNT_FAILURE"}));const view=render(<Harness accountId="account-a"/>);await waitFor(()=>expect(listFavoritePage).toHaveBeenCalled());fireEvent.click(screen.getByRole("button",{name:"收藏商品"}));expect(await screen.findByRole("alert")).toHaveTextContent("旧账号收藏失败");
    view.rerender(<Harness accountId="account-b"/>);expect(screen.queryByRole("alert")).not.toBeInTheDocument();view.rerender(<Harness accountId="account-a"/>);expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps presentation favorites local and explicitly labelled",async()=>{
    render(<Harness presentationDemo/>);const button=screen.getByRole("button",{name:"收藏商品"}),initial=button.getAttribute("aria-pressed");fireEvent.click(button);await waitFor(()=>expect(button).toHaveAttribute("aria-pressed",initial==="true"?"false":"true"));expect(setFavorite).not.toHaveBeenCalled();expect(notice).toHaveBeenCalledWith(expect.stringContaining("仅演示本机状态"));
  });
});
