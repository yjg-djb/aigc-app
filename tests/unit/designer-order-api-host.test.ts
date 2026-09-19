// @vitest-environment node
import { expect, it, vi } from "vitest";
import { startDesignerOrderApiHost, startConfiguredDesignerOrderApiHost } from "../../server/candidates/designer-order-api-host.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";

it("keeps a disabled host inert even with absent resource configuration", async () => {
  const openResources = vi.fn(async () => { throw Error("must not open"); });
  expect(await startDesignerOrderApiHost({ environment: {}, host: "127.0.0.1", port: 0, openResources })).toBeNull();
  expect(await startConfiguredDesignerOrderApiHost({ environment: { CANDIDATE_DESIGNER_ORDER_HOST_PROFILE: "disabled" }, host: "127.0.0.1", port: 0 })).toBeNull();
  expect(openResources).not.toHaveBeenCalled();
});
it.each([-1, 65536, 1.5, NaN])("rejects port %s before opening resources", async port => {
  const openResources = vi.fn(async () => { throw Error("must not open"); });
  await expect(startDesignerOrderApiHost({ environment: designerOrderHostProfileEnvironment(), host: "127.0.0.1", port, openResources })).rejects.toMatchObject({ code: "DESIGNER_ORDER_API_HOST_UNAVAILABLE" });
  expect(openResources).not.toHaveBeenCalled();
});
it.each([0, 30001, 1.5])("rejects shutdown timeout %s before opening resources", async shutdownTimeoutMs => {
  const openResources = vi.fn(async () => { throw Error("must not open"); });
  await expect(startDesignerOrderApiHost({ environment: designerOrderHostProfileEnvironment(), host: "127.0.0.1", port: 0, shutdownTimeoutMs, openResources })).rejects.toThrow();
  expect(openResources).not.toHaveBeenCalled();
});
it("rejects an incomplete profile without opening resources", async () => {
  const openResources = vi.fn(async () => { throw Error("must not open"); });
  await expect(startDesignerOrderApiHost({ environment: { ...designerOrderHostProfileEnvironment(), MANAGEMENT_ACCOUNTS_ENABLED: "false" }, host: "127.0.0.1", port: 0, openResources })).rejects.toMatchObject({ code: "DESIGNER_ORDER_HOST_PROFILE_INVALID" });
  expect(openResources).not.toHaveBeenCalled();
});
it("rejects non-loopback addresses supplied by an untyped caller", async () => {
  const openResources = vi.fn(async () => { throw Error("must not open"); });
  await expect(startDesignerOrderApiHost({ environment: designerOrderHostProfileEnvironment(), host: "0.0.0.0" as "127.0.0.1", port: 0, openResources })).rejects.toMatchObject({ code: "DESIGNER_ORDER_API_HOST_UNAVAILABLE" });
  expect(openResources).not.toHaveBeenCalled();
});
