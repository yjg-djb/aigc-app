import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { mergeCloudProductIds } from "../../utils/catalogSync";
import { readStored } from "../../utils/localStorage";
import type { ProductItem } from "../catalog/viewModel";
import { publicReadFailure,type PublicReadFailure } from "../public-read/presentation";
import { useAccountState } from "../shared/useAccountState";
import { listFavoritePage,setFavorite,type FavoriteMutationAuthority } from "./api";

const EMPTY_SAVED_IDS = new Set<number>();
const EMPTY_BUSY_IDS = new Set<number>();

export type FavoriteMutationStatus={
  readonly productId:number;
  readonly productRemoteId:string;
  readonly desired:boolean;
  readonly key:string;
  readonly status:"busy"|"failed"|"succeeded";
  readonly failure:PublicReadFailure|null;
  readonly receipt:FavoriteMutationAuthority["receipt"]|null;
  readonly authorityRequestId:string|null;
};
type FavoriteMutationState={readonly scope:string;readonly busyIds:ReadonlySet<number>;readonly latest:FavoriteMutationStatus|null};
function baseMutationState(scope:string):FavoriteMutationState{return{scope,busyIds:EMPTY_BUSY_IDS,latest:null};}

type FavoritesOptions = {
  accountId: string | null;
  catalogLoading: boolean;
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
  products: ProductItem[];
};

export function useFavorites({
  accountId,
  catalogLoading,
  cloudModeEnabled,
  hasCloudIdentity,
  onNotice,
  presentationDemo,
  products,
}: FavoritesOptions) {
  const accountKey = presentationDemo ? "demo" : accountId ?? "anonymous";
  const [savedIds, setSavedIds] = useAccountState(
    accountKey,
    () => presentationDemo
      ? new Set(readStored<number[]>("atelier.demo.saved", [1, 4, 6]))
      : EMPTY_SAVED_IDS,
    EMPTY_SAVED_IDS,
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [pageBusy, setPageBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const pageRevision = useRef(0);
  const sessionRevision = useRef(0);
  const pendingIntents = useRef(new Map<string, string>());
  const busyProducts = useRef(new Set<string>());
  const mutationScope=`${accountKey}:${cloudModeEnabled}:${hasCloudIdentity}:${presentationDemo}`;
  const [mutationState,setMutationState]=useState<FavoriteMutationState>(()=>baseMutationState(mutationScope));
  const [renderedMutationScope,setRenderedMutationScope]=useState(mutationScope);
  if(renderedMutationScope!==mutationScope){setRenderedMutationScope(mutationScope);setMutationState(baseMutationState(mutationScope));}

  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.saved", JSON.stringify([...savedIds]));
  }, [presentationDemo, savedIds]);

  useLayoutEffect(() => {
    sessionRevision.current += 1;
    pendingIntents.current.clear();
    busyProducts.current.clear();
  }, [accountId, cloudModeEnabled, hasCloudIdentity, presentationDemo]);

  useEffect(() => {
    const currentRevision = ++pageRevision.current;
    queueMicrotask(() => {
      if (pageRevision.current !== currentRevision) return;
      setNextCursor(null);
      setPageError(null);
      setPageBusy(false);
      if (!cloudModeEnabled || !hasCloudIdentity || catalogLoading) return;
      setPageBusy(true);
      void listFavoritePage()
        .then(page => {
          if (pageRevision.current !== currentRevision) return;
          setSavedIds(current => new Set(mergeCloudProductIds(presentationDemo ? [...current] : [],page.items.filter(item => item.active).map(item => item.product_id),products)));
          setNextCursor(page.nextCursor);
        })
        .catch(caught => {
          if (pageRevision.current !== currentRevision) return;
          const message = caught instanceof Error ? caught.message : "账号收藏加载失败，请稍后重试";
          setPageError(message);
          onNotice(message);
        })
        .finally(() => { if (pageRevision.current === currentRevision) setPageBusy(false); });
    });
    return () => { pageRevision.current += 1; };
  }, [accountId, catalogLoading, cloudModeEnabled, hasCloudIdentity, onNotice, presentationDemo, products, setSavedIds]);

  const loadMore = useCallback(async () => {
    const cursor = nextCursor;
    if (pageBusy || !cloudModeEnabled || !hasCloudIdentity || (!cursor && !pageError)) return;
    const currentRevision = pageRevision.current;
    setPageBusy(true);
    setPageError(null);
    try {
      const page = await listFavoritePage(cursor);
      if (pageRevision.current !== currentRevision) return;
      setSavedIds(current => new Set(mergeCloudProductIds((cursor || presentationDemo) ? [...current] : [], page.items.filter(item => item.active).map(item => item.product_id), products)));
      setNextCursor(page.nextCursor);
    } catch (caught) {
      if (pageRevision.current !== currentRevision) return;
      const message = caught instanceof Error ? caught.message : "收藏续页加载失败，请重试";
      setPageError(message);
      onNotice(message);
    } finally {
      if (pageRevision.current === currentRevision) setPageBusy(false);
    }
  }, [cloudModeEnabled, hasCloudIdentity, nextCursor, onNotice, pageBusy, pageError, presentationDemo, products, setSavedIds]);

  const executeRemote=useCallback(async(id:number,remoteId:string,desired:boolean)=>{
    if(busyProducts.current.has(remoteId))return;
    const intent = `${remoteId}:${desired}`;
    const currentRevision = sessionRevision.current, key = pendingIntents.current.get(intent) ?? crypto.randomUUID();
    pendingIntents.current.set(intent, key);
    busyProducts.current.add(remoteId);
    setMutationState(current=>{const owned=current.scope===mutationScope?current:baseMutationState(mutationScope),busyIds=new Set(owned.busyIds);busyIds.add(id);return{scope:mutationScope,busyIds,latest:{productId:id,productRemoteId:remoteId,desired,key,status:"busy",failure:null,receipt:null,authorityRequestId:null}};});
    try {
      const result=await setFavorite(remoteId, desired, key);
      if (sessionRevision.current !== currentRevision) return;
      setSavedIds(current=>{const next=new Set(current);if(desired)next.add(id);else next.delete(id);return next;});
      pendingIntents.current.delete(intent);
      setMutationState(current=>{if(current.scope!==mutationScope)return current;const busyIds=new Set(current.busyIds);busyIds.delete(id);return{scope:mutationScope,busyIds,latest:{productId:id,productRemoteId:remoteId,desired,key,status:"succeeded",failure:null,receipt:result.receipt,authorityRequestId:result.authorityRequestId}};});
    } catch (caught) {
      if (sessionRevision.current !== currentRevision) return;
      const failure=publicReadFailure(caught,"FAVORITE_MUTATION_WRITE_FAILED","收藏写入未获服务端权威确认，请使用同一意图重试");
      setMutationState(current=>{if(current.scope!==mutationScope)return current;const busyIds=new Set(current.busyIds);busyIds.delete(id);return{scope:mutationScope,busyIds,latest:{productId:id,productRemoteId:remoteId,desired,key,status:"failed",failure,receipt:null,authorityRequestId:null}};});
    } finally {
      busyProducts.current.delete(remoteId);
    }
  },[mutationScope,setSavedIds]);

  const toggle=useCallback(async(id:number)=>{
    const removing=savedIds.has(id),product=products.find(candidate=>candidate.id===id);
    if(presentationDemo){setSavedIds(current=>{const next=new Set(current);if(removing)next.delete(id);else next.add(id);return next;});onNotice(removing?"已取消收藏（仅演示本机状态）":"已加入收藏（仅演示本机状态）");return;}
    if(!product?.remoteId){onNotice("当前商品没有可验证的服务端标识，收藏暂未开放");return;}
    if(!cloudModeEnabled||!hasCloudIdentity){onNotice("请先登录后再收藏真实商品");return;}
    await executeRemote(id,product.remoteId,!removing);
  },[cloudModeEnabled,executeRemote,hasCloudIdentity,onNotice,presentationDemo,products,savedIds,setSavedIds]);

  const scopedMutation=mutationState.scope===mutationScope?mutationState:baseMutationState(mutationScope);
  const retryLatest=useCallback(()=>scopedMutation.latest?.status==="failed"?executeRemote(scopedMutation.latest.productId,scopedMutation.latest.productRemoteId,scopedMutation.latest.desired):Promise.resolve(),[executeRemote,scopedMutation.latest]);

  return { savedIds,toggle,hasMore:nextCursor!==null,loadMore,pageBusy,pageError,busyIds:scopedMutation.busyIds,latestMutation:scopedMutation.latest,retryLatest };
}
