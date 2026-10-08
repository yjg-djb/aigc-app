import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
export function createRecommendationFeedback(client: MobileApiClient, sessionBinding: string) {
 return {
  async report(sessionId:string,contentId:string,watchMs:number,productOpened:boolean) {
   const result=await client.request<{recorded?:unknown;reason?:unknown}>("/api/content/recommendations/events",{
    method:"PUT",auth:"required",expectedSessionBinding:sessionBinding,replayPolicy:"never",timeoutMs:5000,
    body:{session_id:sessionId,content_id:contentId,watch_ms:Math.floor(Math.min(120000,Math.max(0,watchMs))),product_opened:productOpened},
   });
   if(result.recorded!==true && !(result.recorded===false && result.reason==="consent-disabled"))throw new MobileApiError({kind:"protocol",code:"RECOMMENDATION_RECEIPT_INVALID",message:"推荐反馈未确认"});
   return result.recorded===true;
  },
  async dismiss(id:string) {
   const result=await client.request<{dismissed?:unknown;content_id?:unknown}>(`/api/content/recommendations/${encodeURIComponent(id)}/dismissal`,{
    method:"PUT",auth:"required",expectedSessionBinding:sessionBinding,replayPolicy:"never",timeoutMs:5000,
   });
   if(result.dismissed!==true||result.content_id!==id)throw new MobileApiError({kind:"protocol",code:"RECOMMENDATION_DISMISSAL_UNCONFIRMED",message:"操作未确认，请重试"});
  },
 };
}
/** Count native position advancement, bounded by monotonic foreground time. Never count buffering or seeking. */
export function createEffectiveWatchMeter(now:()=>number=()=>performance.now()) {
 let previous:{at:number;position:number}|null=null,total=0;
 return {
  sample(position:number,playing:boolean) {
   const at=now();
   if(!playing||!Number.isFinite(position)||position<0){previous=null;return total;}
   if(previous){const delta=(position-previous.position)*1000,elapsed=at-previous.at;
    if(delta>0&&delta<=2000&&elapsed>0&&elapsed<=2000)total=Math.min(120000,total+Math.min(delta,elapsed));
   }
   previous={at,position};return total;
  },
  reset(){previous=null;},
  get total(){return Math.floor(total);},
 };
}
export interface FeedPlaybackState { paused:boolean; position:number; }
export type FeedPlaybackMemory = Map<string,FeedPlaybackState>;

/** One bounded in-memory reporter. Cumulative writes remain retry-safe and never block playback. */
export function createRecommendationReporter(options:{
 report:(watchMs:number,productOpened:boolean)=>Promise<boolean>;
 onError:(error:unknown)=>void;isTerminalError:(error:unknown)=>boolean;
 now?:()=>number;
}) {
 const now=options.now??(()=>performance.now()),meter=createEffectiveWatchMeter(now);
 let canMeasure=false,canSend=false,canOpenProduct=false;
 let productOpened=false,lastProduct=false,pending=false,lastSent=0,lastAttempt=0,failures=0,stopped=false,flushAgain=false;
 async function flush(force=false):Promise<void>{
  if(!canSend||stopped||(!productOpened&&meter.total<2000))return;
  if(pending){flushAgain=flushAgain||force;return;}
  if(lastSent===meter.total&&lastProduct===productOpened)return;
  if(!force&&meter.total-lastSent<5000)return;
  if(failures&&now()-lastAttempt<15000)return;
  pending=true;lastAttempt=now();const value=meter.total,opened=productOpened;
  try{if(!await options.report(value,opened))stopped=true;lastSent=value;lastProduct=opened;failures=0;}
  catch(error){failures+=1;stopped=failures>=3||options.isTerminalError(error);options.onError(error);}
  finally{pending=false;if(flushAgain){flushAgain=false;void flush(true);}}
 }
 return {
  setEligibility(measure:boolean,send:boolean,product:boolean){canMeasure=measure;canSend=send;canOpenProduct=product;if(!measure)meter.reset();},
  sample(position:number,playing:boolean){if(!canMeasure){meter.reset();return;}meter.sample(position,playing);void flush();},
  pause(){meter.reset();void flush(true);},
  product(){if(!canOpenProduct)return;productOpened=true;void flush(true);},
 };
}
