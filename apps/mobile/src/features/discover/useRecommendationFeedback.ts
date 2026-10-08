import { useEffect, useLayoutEffect, useMemo } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createRecommendationReporter,createRecommendationFeedback } from "../../shared/content/recommendationFeedback.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";

export function useRecommendationFeedback(content:PublicContent,active:boolean,interacting=active) {
 const session=useMobileSession();
 const allowed=active && session.status==="authenticated" && !!session.account?.preferences.analyticsConsent && !!session.account?.preferences.personalizedRecommendations && content.recommendation?.tracking===true;
 const hasConsent=session.status==="authenticated"&&!!session.account?.preferences.analyticsConsent&&!!session.account?.preferences.personalizedRecommendations;
 const sessionId=content.recommendation?.sessionId,tracking=content.recommendation?.tracking,contentId=content.id;
 const feedback=useMemo(()=>session.sessionBinding?createRecommendationFeedback(mobileApi,session.sessionBinding):null,[session.sessionBinding]);
 const runtime=useMemo(()=>createRecommendationReporter({
  report:(watchMs,productOpened)=>feedback!.report(sessionId!,contentId,watchMs,productOpened),
  isTerminalError:error=>isMobileApiError(error)&&[401,403,409].includes(error.status??0),
  onError:error=>console.warn("recommendation-feedback",isMobileApiError(error)?error.code:"UNEXPECTED_ERROR"),
 }),[feedback,contentId,sessionId]);
 useLayoutEffect(()=>{runtime.setEligibility(allowed,hasConsent&&!!feedback&&tracking===true&&!!sessionId,interacting&&hasConsent&&tracking===true);},[runtime,allowed,hasConsent,feedback,tracking,sessionId,interacting]);
 useEffect(()=>{if(!allowed)runtime.pause();return ()=>runtime.pause();},[allowed,runtime]);
 // Still images have no native media clock; visible/foreground exposure is measured separately.
 useEffect(()=>{if(!allowed||content.kind==="video")return;const start=performance.now();runtime.sample(0,true);
  const timer=setInterval(()=>runtime.sample((performance.now()-start)/1000,true),1000);return()=>clearInterval(timer);
 },[allowed,content.kind,runtime]);
 return {onProgress:runtime.sample,onProductOpened:runtime.product,dismiss:async()=>{if(!feedback)throw new Error("AUTH_REQUIRED");await feedback.dismiss(content.id);}};
}
