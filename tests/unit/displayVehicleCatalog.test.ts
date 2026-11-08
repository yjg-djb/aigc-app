import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { createDisplayVehicleCatalog, DEFAULT_VEHICLE_ID } from "../../server/orchestration/display-vehicle-catalog.ts";
import { createDisplayVehicleRoutes } from "../../server/api/routes/display-vehicle-routes.ts";

const owner="a7000000-0000-4000-8000-000000000001";
async function harness() {
  const bytes=await readFile("server/assets/display-reference/default-electric-fastback-v1.png");
  const assertViewer=vi.fn(async()=>{}),resolve=vi.fn(),issue=vi.fn();
  const catalog=createDisplayVehicleCatalog({origin:"https://assets.example",bytes,assertViewer,
    personal:{repository:{resolve},issuer:{issue}},clock:()=>0});
  return {catalog,bytes,assertViewer,resolve,issue};
}
describe("display vehicle catalog",()=>{
  it("publishes the approved immutable platform vehicle and checks the viewer",async()=>{
    const h=await harness(),ref=await h.catalog.repository.resolve(owner,DEFAULT_VEHICLE_ID);
    expect(ref).toMatchObject({id:DEFAULT_VEHICLE_ID,kind:"platform",ownerId:null,sha256:"52596ff0755cc947afc0c61d46c112404a45c86a670ac3b12c852e1bd17d8f4d"});
    const grant=await h.catalog.issuer.issue(owner,ref!);
    expect(grant.url).toBe("https://assets.example/api/ai/display-vehicles/platform-v1/content");
    expect(h.assertViewer).toHaveBeenCalledTimes(2);expect(h.catalog.content().bytes).toEqual(h.bytes);
  },20000); // Decodes and verifies the real reference PNG (~3.3s alone; over 5s under full-suite load).
  it("rejects changed asset bytes at startup",async()=>{
    const h=await harness();h.bytes[100]^=1;
    expect(()=>createDisplayVehicleCatalog({origin:"https://assets.example",bytes:h.bytes,
      assertViewer:h.assertViewer,personal:{repository:{resolve:h.resolve},issuer:{issue:h.issue}}})).toThrow();
  });
  it("requires an available generation capability for selectable metadata",async()=>{
    const h=await harness(),authenticate=vi.fn(async()=>({accountId:owner}));
    const preflight=vi.fn().mockRejectedValue(Error("unavailable"));
    const route=createDisplayVehicleRoutes({authenticate,catalog:h.catalog,preflight});
    const res={setHeader:vi.fn(),end:vi.fn(),statusCode:0};
    await expect(route({req:{method:"GET"} as never,res:res as never,url:new URL("https://assets.example/api/ai/display-vehicles")})).rejects.toThrow("unavailable");
    expect(authenticate).toHaveBeenCalledOnce();expect(res.end).not.toHaveBeenCalled();
    authenticate.mockClear();preflight.mockClear();
    expect(await route({req:{method:"GET"} as never,res:res as never,url:new URL("https://assets.example/api/ai/display-vehicles/platform-v1/content")})).toBe(true);
    expect(authenticate).not.toHaveBeenCalled();expect(preflight).not.toHaveBeenCalled();
  });
});
