// @vitest-environment node
import { describe,expect,it } from "vitest";
import { selectDesignerOrderHostProfile } from "../../server/candidates/designer-order-host-profile.ts";
import { createDesignerOrderHostSchemaVerifier } from "../../server/candidates/designer-order-host-schema.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";
describe("explicit designer order host profile",()=>{
  it("does not select a profile implicitly from schema or the standalone order flag",()=>{
    expect(selectDesignerOrderHostProfile({})).toBeNull();
    const env=designerOrderHostProfileEnvironment();delete env.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE;
    expect(selectDesignerOrderHostProfile(env)).toBeNull();
    expect(selectDesignerOrderHostProfile({...env,CANDIDATE_DESIGNER_ORDER_HOST_PROFILE:"disabled"})).toBeNull();
    expect(createDesignerOrderHostSchemaVerifier({environment:env,database:{query:async()=>{throw Error("must not read");}}})).toBeNull();
  });
  it("captures only immutable public profile fields",()=>{
    const env=designerOrderHostProfileEnvironment(),profile=selectDesignerOrderHostProfile({...env,DATABASE_URL:"secret-connection"});
    env.APP_SCHEMA_VERSION="0123_management_account_domains";
    expect(profile).toEqual({id:"designer-orders-0138",schema:"0138_designer_order_intents",storageIdentity:env.DESIGNER_ORDERS_STORAGE_IDENTITY});
    expect(Object.isFrozen(profile)).toBe(true);expect(JSON.stringify(profile)).not.toContain("secret");
  });
  it.each(Object.keys(designerOrderHostProfileEnvironment()).filter(key=>key!=="CANDIDATE_DESIGNER_ORDER_HOST_PROFILE"))("rejects an incomplete profile missing %s",key=>{
    const env=designerOrderHostProfileEnvironment();delete env[key];expect(()=>selectDesignerOrderHostProfile(env)).toThrow("设计订单主机版本配置未满足");
  });
  it.each([
    ["CANDIDATE_DESIGNER_ORDER_HOST_PROFILE","true"],["CANDIDATE_DESIGNER_ORDER_HOST_PROFILE","designer-orders-0138 "],
    ["APP_SCHEMA_VERSION","0123_management_account_domains"],["APP_SCHEMA_VERSION","0139_future"],["APP_RUNTIME_MODE","production"],
    ["AI_INLINE_WORKER","true"],["AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED","true"],["MANAGEMENT_ACCOUNTS_ENABLED","false"],
    ["AGENT_APP_STORAGE_IDENTITY","s3-v1:"+"0".repeat(64)],
  ])("rejects incompatible %s without exposing values",(key,value)=>{
    expect(()=>selectDesignerOrderHostProfile({...designerOrderHostProfileEnvironment(),[key]:value})).toThrow("设计订单主机版本配置未满足");
  });
});
