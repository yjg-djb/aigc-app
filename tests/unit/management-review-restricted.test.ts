// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { managementOperation } from "../../server/candidates/management-store-operations";
import { managementCrowdfunding } from "../../server/candidates/management-crowdfunding";
import { permissionsFor } from "../../server/context/platform-governance";
import { platformDeliveryItem, storeFileScope } from "../../server/candidates/store-file-authority";
import type { Database } from "../../server/core/database";

const itemId = "00000000-0000-4000-8000-000000000001";
const database = (query: Database["query"]): Database => ({query,run:vi.fn(),health:vi.fn(),close:vi.fn()});

describe("restricted management read and write boundaries", () => {
  it("keeps the qualification update in sync with review_store without giving an auditor edit access", () => {
    const path = "/api/admin/store-applications/"+itemId;
    expect(managementOperation("GET",path)).toBe("platform.merchant.read");
    expect(managementOperation("PATCH",path)).toBe("platform.merchant.review");
    const permission = managementOperation("PATCH",path+"/qualification");
    expect(permission).toBe("platform.merchant.govern");
    expect(permissionsFor(["merchant_reviewer"])).toContain(permission);
    expect(permissionsFor(["auditor"])).not.toContain(permission);
  });

  it("matches only the platform GET for a single item and keeps store authority separate", () => {
    const path="/api/admin/order-items/"+itemId+"/design-content";
    expect(platformDeliveryItem("GET",path)).toBe(itemId);
    expect(storeFileScope("GET",path)).toBeNull();
    expect(platformDeliveryItem("GET",path.replace("admin","merchant"))).toBeNull();
    expect(platformDeliveryItem("GET",path+"/other")).toBeNull();
    expect(platformDeliveryItem("POST",path)).toBeNull();
    expect(platformDeliveryItem("GET",path.replace(itemId,"123"))).toBeNull();
  });

  it("uses the restricted functions for campaign filters and derives the actor from the session", async () => {
    const query=vi.fn().mockResolvedValueOnce({rows:[{item:{status:"live"}}]})
      .mockResolvedValueOnce({rows:[{outcome:"ok",item:{status:"cancelled"}}]})
      .mockResolvedValueOnce({rows:[{outcome:"stale"}]});
    const repo=managementCrowdfunding(database(query));
    await expect(repo.listReviewQueue("live")).resolves.toEqual([{status:"live"}]);
    await expect(repo.platformCancel("actor",itemId,"商品下架",3)).resolves.toEqual({status:"cancelled"});
    await expect(repo.platformCancel("actor",itemId,"商品下架",3)).rejects.toMatchObject({code:"CROWDFUNDING_VERSION_CONFLICT"});
    expect(query).toHaveBeenCalledTimes(3);
    expect(query).toHaveBeenNthCalledWith(1,expect.stringContaining("ido_management_ops.filtered_campaign_queue"),["live"]);
    expect(query).toHaveBeenNthCalledWith(2,expect.stringContaining("ido_management_ops.cancel_campaign"),[itemId,3,"商品下架"]);
  });

  it("never turns a missing queue function into a successful empty page", async () => {
    const query=vi.fn().mockRejectedValue(new Error("missing function"));
    await expect(managementCrowdfunding(database(query)).listReviewQueue("ended")).rejects.toThrow("missing function");
    expect(query).toHaveBeenCalledTimes(1);
  });
});
