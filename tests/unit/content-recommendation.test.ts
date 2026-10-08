import {describe,it,expect,vi} from "vitest";
import {rankRecommendations,parseRecommendationCursor,recommendationCursor,normalizeRecommendationSignal,type RecommendationCandidate} from "../../server/context/content-recommendation.ts";
import {createEffectiveWatchMeter,createRecommendationFeedback,createRecommendationReporter} from "../../apps/mobile/src/shared/content/recommendationFeedback.ts";
import type {MobileApiClient} from "../../apps/mobile/src/platform/network/apiClient.ts";
const now=Date.parse("2026-10-08T12:00:00Z");
const candidate=(id:string,overrides:Partial<RecommendationCandidate>={}):RecommendationCandidate=>({id,authorId:id,products:[id],categories:[id],publishedAt:"2026-10-08T11:00:00Z",version:1,views:0,engaged:0,likes:0,saves:0,shares:0,seen:false,following:false,...overrides});
describe("recommendation rule contract",()=>{
 it("uses interests only when enabled, and downranks already seen work",()=>{
  const rows=[candidate("a"),candidate("b")];
  expect(rankRecommendations(rows,{b:4},now,true)[0]!.id).toBe("b");
  expect(rankRecommendations(rows,{b:4},now,false)[0]!.id).toBe("a");
  expect(rankRecommendations([candidate("a",{seen:true}),candidate("b")],{},now,true)[0]!.id).toBe("b");
 });
 it("spreads consecutive authors and products and explores low-exposure works",()=>{
  const rows=[...Array.from({length:8},(_,i)=>candidate(`p${i}`,{authorId:i<2?"same":`creator${i}`,views:100,engaged:100})),candidate("new",{publishedAt:"2026-10-05T11:00:00Z"})];
  const result=rankRecommendations(rows,{},now,true);
  expect(result[0]!.authorId).not.toBe(result[1]!.authorId);expect(result[4]!.id).toBe("new");
  expect(new Set(result.map(r=>r.id)).size).toBe(rows.length);
 });
 it("does not turn one like or replayed raw counts into a hit",()=>{
  const ranked=rankRecommendations([candidate("tiny",{views:1,likes:9999,saves:9999}),candidate("proven",{views:100,engaged:70,likes:30,saves:40})],{},now,true);
  expect(ranked[0]!.id).toBe("proven");
 });
 it("rejects invalid cursors and cumulative signal values",()=>{
  const id="11000000-0000-4000-8000-000000000001";
  expect(parseRecommendationCursor(recommendationCursor(id,20))).toEqual({session:id,position:20});
  for(const value of ["random",`r1.${id}.0`,`r1.${id}.999`])expect(()=>parseRecommendationCursor(value)).toThrow();
  for(const watch_ms of [-1,NaN,Infinity,120001,1.5,"5"])expect(()=>normalizeRecommendationSignal({session_id:id,content_id:id,watch_ms,product_opened:false})).toThrow();
 });
});
describe("effective watch meter",()=>{
 it("excludes pause, buffering, background gaps, seeks and loops; caps repeated watches",()=>{
  let now=0;const meter=createEffectiveWatchMeter(()=>now);
  meter.sample(0,true);now=1000;meter.sample(1,true);expect(meter.total).toBe(1000);
  now=2000;meter.sample(1,true);expect(meter.total).toBe(1000);
  meter.sample(1,false);now=9000;meter.sample(1,true);expect(meter.total).toBe(1000);
  now=10000;meter.sample(2,true);expect(meter.total).toBe(2000);
  now=11000;meter.sample(50,true);expect(meter.total).toBe(2000);
  now=12000;meter.sample(0,true);expect(meter.total).toBe(2000);
  now=14001;meter.sample(1,true);expect(meter.total).toBe(2000);
  for(let i=2;i<200;i++){now+=1000;meter.sample(i,true);}expect(meter.total).toBe(120000);
 });
 it("binds feedback to the originating login and verifies dismissal receipt",async()=>{
  const calls:unknown[]=[];let response:unknown={recorded:true};
  const client={request:async(_path:string,options:unknown)=>{calls.push(options);return response;}} as MobileApiClient;
  const api=createRecommendationFeedback(client,"session-a");await api.report("s","c",3000,false);
  expect(calls[0]).toMatchObject({expectedSessionBinding:"session-a",replayPolicy:"never",auth:"required",method:"PUT"});
  response={dismissed:true,content_id:"wrong"};await expect(api.dismiss("c")).rejects.toMatchObject({code:"RECOMMENDATION_DISMISSAL_UNCONFIRMED"});
  response={recorded:false,reason:"consent-disabled"};expect(await api.report("s","c",3000,false)).toBe(false);
 });
});

const settle=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
describe("bounded recommendation reporting",()=>{
 it("does not measure or send before consent and drops pending sends after consent removal",async()=>{
  let now=0;const report=vi.fn().mockResolvedValue(true),onError=vi.fn();
  const reporter=createRecommendationReporter({report,onError,isTerminalError:()=>false,now:()=>now});
  reporter.sample(0,true);now=1000;reporter.sample(1,true);reporter.product();reporter.pause();await settle();expect(report).not.toHaveBeenCalled();
  reporter.setEligibility(true,true,true);reporter.sample(0,true);
  for(let i=1;i<=4;i++){now+=1000;reporter.sample(i,true);}
  reporter.setEligibility(false,false,false);reporter.pause();await settle();expect(report).not.toHaveBeenCalled();
 });
 it("deduplicates writes and flushes the last visible second after an in-flight request",async()=>{
  let now=0,resolve!:(value:boolean)=>void;
  const report=vi.fn().mockImplementationOnce(()=>new Promise<boolean>(done=>{resolve=done;})).mockResolvedValue(true);
  const reporter=createRecommendationReporter({report,onError:vi.fn(),isTerminalError:()=>false,now:()=>now});
  reporter.setEligibility(true,true,true);reporter.sample(0,true);
  for(let i=1;i<=6;i++){now+=1000;reporter.sample(i,true);}
  reporter.setEligibility(false,true,true);reporter.pause();expect(report).toHaveBeenCalledTimes(1);
  resolve(true);await settle();expect(report.mock.calls).toEqual([[5000,false],[6000,false]]);
  reporter.pause();await settle();expect(report).toHaveBeenCalledTimes(2);
  reporter.product();await settle();expect(report).toHaveBeenLastCalledWith(6000,true);
  reporter.product();await settle();expect(report).toHaveBeenCalledTimes(3);
 });
 it("bounds failures and never starts a retry timer or delays video controls",async()=>{
  let now=0;const error=Error("offline"),onError=vi.fn(),report=vi.fn().mockRejectedValue(error);
  const reporter=createRecommendationReporter({report,onError,isTerminalError:()=>false,now:()=>now});
  reporter.setEligibility(true,true,true);reporter.product();await settle();
  for(let i=0;i<20;i++){now+=100;reporter.pause();reporter.product();}await settle();expect(report).toHaveBeenCalledTimes(1);
  now=16000;reporter.pause();await settle();now=32000;reporter.pause();await settle();
  now=60000;reporter.pause();await settle();expect(report).toHaveBeenCalledTimes(3);expect(onError).toHaveBeenCalledTimes(3);
 });
 it("stops an expired session and a consent-disabled server receipt permanently",async()=>{
  for(const terminal of [true,false]){
   let now=0;const report=terminal?vi.fn().mockRejectedValue(Error("expired")):vi.fn().mockResolvedValue(false);
   const reporter=createRecommendationReporter({report,onError:vi.fn(),isTerminalError:()=>terminal,now:()=>now});
   reporter.setEligibility(true,true,true);reporter.product();await settle();now=30000;reporter.pause();await settle();expect(report).toHaveBeenCalledTimes(1);
  }
 });
});
