import {describe,it,expect,vi} from "vitest";
import {createContentCommunityRoutes} from "../../server/api/routes/content-community-routes.ts";
const principal={accountId:"90000000-0000-4000-8000-000000000001",subject:"consumer",issuer:"https://identity.example.test",email:null,displayName:"Consumer",avatarUrl:null,role:"consumer" as const,assuranceLevel:"aal1" as const,authenticationMethods:[]};
function boundary(){
 const recordRecommendation=vi.fn().mockResolvedValue({recorded:true}),dismissRecommendation=vi.fn().mockResolvedValue({dismissed:true}),authenticate=vi.fn().mockResolvedValue(principal),send=vi.fn(),readJsonBody=vi.fn().mockResolvedValue({watch_ms:5000});
 const unexpected=async():Promise<never>=>{throw new Error("Unexpected non-recommendation service call");};
 const service={
  recordRecommendation,dismissRecommendation,
  listCreations:unexpected,listSavedCreations:unexpected,saveCreation:unexpected,getCreation:unexpected,
  listFavorites:unexpected,getFavorite:unexpected,addFavorite:unexpected,removeFavorite:unexpected,
  getPublicEntity:unexpected,listFeed:unexpected,getPublicCreation:unexpected,
  listLinkableProducts:unexpected,listFollowingStores:unexpected,listFollowingProducts:unexpected,
  listPublications:unexpected,createPublication:unexpected,publish:unexpected,withdraw:unexpected,
  reviewPublication:unexpected,submitPublicationAppeal:unexpected,reviewPublicationAppeal:unexpected,
  setFollow:unexpected,setReaction:unexpected,listComments:unexpected,createComment:unexpected,
  deleteComment:unexpected,recordShare:unexpected,submitReport:unexpected,submitModerationAppeal:unexpected,
  listCases:unexpected,listCaseEvents:unexpected,moderate:unexpected,
 } satisfies Parameters<typeof createContentCommunityRoutes>[0]["service"];
 const route=createContentCommunityRoutes({service,authenticate,optionalAuthenticate:vi.fn(),send,readJsonBody});
 const invoke=(path:string,method="PUT")=>route({req:{method,headers:{}} as never,res:{} as never,url:new URL(path,"https://api.example.test")});
 return {recordRecommendation,dismissRecommendation,authenticate,send,readJsonBody,invoke};
}
describe("recommendation HTTP route contracts",()=>{
 it("uses mandatory authentication and forwards typed-service input for both PUT endpoints",async()=>{
  const b=boundary();expect(await b.invoke("/api/content/recommendations/events")).toBe(true);
  expect(b.recordRecommendation).toHaveBeenCalledWith(principal,{watch_ms:5000});expect(b.send).toHaveBeenLastCalledWith({},200,{recorded:true});
  const id="90000000-0000-4000-8000-000000000002";
  expect(await b.invoke(`/api/content/recommendations/${id}/dismissal`)).toBe(true);expect(b.dismissRecommendation).toHaveBeenCalledWith(principal,id);
  expect(await b.invoke("/api/content/recommendations/events","GET")).toBe(false);
 });
 it("rejects unauthenticated writes before parsing the body or entering either service",async()=>{
  const b=boundary();b.authenticate.mockRejectedValue(Error("AUTH_REQUIRED"));
  for(const path of ["/api/content/recommendations/events","/api/content/recommendations/90000000-0000-4000-8000-000000000002/dismissal"]){
   await expect(b.invoke(path)).rejects.toThrow("AUTH_REQUIRED");
  }
  expect(b.recordRecommendation).not.toHaveBeenCalled();expect(b.dismissRecommendation).not.toHaveBeenCalled();expect(b.readJsonBody).not.toHaveBeenCalled();
 });
});
