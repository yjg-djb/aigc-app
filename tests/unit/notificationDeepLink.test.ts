import { describe,expect,it } from "vitest";
import { PRODUCTS } from "../../src/app/domain/catalog";
import { buildNavigationUrl,readRouteFromUrl } from "../../src/app/navigation/appHistory";
import { notificationTargetRoute } from "../../src/app/navigation/notificationRoute";

describe("notification deep links",()=>{
  it("round-trips a public work and focused comment without accepting arbitrary URLs",()=>{
    const resourceId="11111111-1111-4111-8111-111111111111";
    const commentId="22222222-2222-4222-8222-222222222222";
    const url=buildNavigationUrl("profile",{ view:"contentDetailLookup",data:{ resourceId,commentId } },"http://localhost/?demo=1");
    expect(url).toBe(`/?demo=1&tab=profile&view=content&id=${resourceId}&comment=${commentId}`);
    expect(readRouteFromUrl(`http://localhost${url}`)).toEqual({ view:"contentDetailLookup",data:{ resourceId,commentId } });
    expect(readRouteFromUrl("http://localhost/?view=content&id=javascript:alert(1)")).toBeNull();
  });

  it("keeps production product targets on the lookup gate and resolves demo products locally",()=>{
    const target={ type:"product" as const,resource_id:"4",comment_id:null };
    expect(notificationTargetRoute(target)).toEqual({
      view:"productDetailLookup",data:{ resourceId:"4" },
    });
    expect(notificationTargetRoute(target,PRODUCTS)).toMatchObject({
      view:"productDetail",data:{ id:4,title:"极简耳饰套装" },
    });
  });
});
