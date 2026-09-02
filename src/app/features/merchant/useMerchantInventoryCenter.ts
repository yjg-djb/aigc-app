import { useCallback,useEffect,useRef,useState } from "react";

import { getMerchantInventoryAlerts,listMerchantInventoryMovements } from "../catalog/api";
import type { InventoryAlertResult,InventoryMovement } from "../catalog/types";

function message(error:unknown,fallback:string):string{return error instanceof Error?error.message:fallback;}
function assertPageReceipt(page:{readonly has_more:boolean;readonly next_cursor:string|null},label:string):void{
  if(page.has_more!==Boolean(page.next_cursor))throw new Error(`${label}分页回执无效，请刷新后重试`);
}

export function useMerchantInventoryCenter(){
  const [alerts,setAlerts]=useState<InventoryAlertResult|null>(null),[alertsLoading,setAlertsLoading]=useState(true),[alertsLoadingMore,setAlertsLoadingMore]=useState(false),[alertsError,setAlertsError]=useState(""),[alertsContinuationError,setAlertsContinuationError]=useState("");
  const [movements,setMovements]=useState<InventoryMovement[]>([]),[movementsLoading,setMovementsLoading]=useState(true),[movementsLoadingMore,setMovementsLoadingMore]=useState(false),[movementsError,setMovementsError]=useState(""),[movementsContinuationError,setMovementsContinuationError]=useState(""),[movementCursor,setMovementCursor]=useState<string|null>(null),[movementHasMore,setMovementHasMore]=useState(false);
  const alertsRevision=useRef(0),movementsRevision=useRef(0);

  const loadAlerts=useCallback(async({cursor=null,append=false}:{cursor?:string|null;append?:boolean}={})=>{
    const revision=++alertsRevision.current;if(append)setAlertsLoadingMore(true);else{setAlertsLoading(true);setAlerts(null);}if(append)setAlertsContinuationError("");else{setAlertsError("");setAlertsContinuationError("");}
    try{const page=await getMerchantInventoryAlerts({cursor:cursor||undefined,limit:20});assertPageReceipt(page,"库存预警");if(revision!==alertsRevision.current)return false;setAlerts(current=>append&&current?{...page,items:[...new Map([...current.items,...page.items].map(item=>[item.variant_id,item])).values()]}:page);return true;}
    catch(caught){if(revision!==alertsRevision.current)return false;const text=message(caught,"无法读取库存预警");if(append)setAlertsContinuationError(text);else setAlertsError(text);return false;}
    finally{if(revision===alertsRevision.current){if(append)setAlertsLoadingMore(false);else setAlertsLoading(false);}}
  },[]);

  const loadMovements=useCallback(async({cursor=null,append=false}:{cursor?:string|null;append?:boolean}={})=>{
    const revision=++movementsRevision.current;if(append)setMovementsLoadingMore(true);else{setMovementsLoading(true);setMovements([]);}if(append)setMovementsContinuationError("");else{setMovementsError("");setMovementsContinuationError("");}
    try{const page=await listMerchantInventoryMovements({cursor:cursor||undefined,limit:20});assertPageReceipt(page,"库存流水");if(revision!==movementsRevision.current)return false;setMovements(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);setMovementCursor(page.next_cursor);setMovementHasMore(page.has_more);return true;}
    catch(caught){if(revision!==movementsRevision.current)return false;const text=message(caught,"无法读取库存流水");if(append)setMovementsContinuationError(text);else{setMovementsError(text);setMovementCursor(null);setMovementHasMore(false);}return false;}
    finally{if(revision===movementsRevision.current){if(append)setMovementsLoadingMore(false);else setMovementsLoading(false);}}
  },[]);

  useEffect(()=>{let active=true;queueMicrotask(()=>{if(!active)return;void loadAlerts();void loadMovements();});return()=>{active=false;alertsRevision.current+=1;movementsRevision.current+=1;};},[loadAlerts,loadMovements]);

  return{
    alerts,alertsLoading,alertsLoadingMore,alertsError,alertsContinuationError,
    movements,movementsLoading,movementsLoadingMore,movementsError,movementsContinuationError,movementHasMore,
    reloadAlerts:()=>loadAlerts(),loadMoreAlerts:()=>alerts?.next_cursor&&!alertsLoadingMore?loadAlerts({cursor:alerts.next_cursor,append:true}):Promise.resolve(false),
    reloadMovements:()=>loadMovements(),loadMoreMovements:()=>movementCursor&&!movementsLoadingMore?loadMovements({cursor:movementCursor,append:true}):Promise.resolve(false),
  };
}
