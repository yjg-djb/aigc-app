import { useCallback,useRef,useState } from "react";

import { requeueAlertDelivery } from "./api";

type Item=Readonly<Record<string,unknown>>;

export function alertRequeueIntent(item:Item):string{return`${String(item.id)}:${String(item.updatedAt)}`;}

export function useAlertRequeue(load:()=>Promise<void>,setNotice:(notice:string)=>void){const intents=useRef(new Map<string,string>()),busy=useRef(false),[busyIntent,setBusyIntent]=useState<string|null>(null),retry=useCallback(async(item:Item)=>{if(busy.current)return;busy.current=true;setNotice("");const intent=alertRequeueIntent(item),idempotencyKey=intents.current.get(intent)||crypto.randomUUID();intents.current.set(intent,idempotencyKey);setBusyIntent(intent);try{await requeueAlertDelivery(String(item.id),String(item.updatedAt),idempotencyKey);intents.current.delete(intent);await load();}catch(error){setNotice(error instanceof Error?error.message:"告警重排失败");}finally{busy.current=false;setBusyIntent(null);}},[load,setNotice,setBusyIntent]);return{busyIntent,retry};}
