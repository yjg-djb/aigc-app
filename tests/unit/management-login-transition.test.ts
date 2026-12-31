import { afterEach, expect, it, vi } from "vitest";
import { claimManagementLogin, completeManagementLogin, managementReturnUrl, shouldAutoStartManagementLogin } from "../../src/app/services/managementLoginTransition";
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });
it("allows one automatic navigation per domain and resets after authenticated completion", () => {
  expect(shouldAutoStartManagementLogin("store", "")).toBe(true);
  expect(shouldAutoStartManagementLogin("store", "")).toBe(true); // read-only peek never mutates storage
  expect(claimManagementLogin("store", "")).toBe(true); expect(claimManagementLogin("store", "")).toBe(false);
  expect(shouldAutoStartManagementLogin("store", "")).toBe(false);
  expect(claimManagementLogin("platform", "")).toBe(true); completeManagementLogin("store");
  expect(shouldAutoStartManagementLogin("store", "")).toBe(true);
  expect(claimManagementLogin("store", "")).toBe(true); expect(claimManagementLogin("platform", "")).toBe(false);
});
it("uses an explicit action when storage cannot prevent loops", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("storage unavailable"); });
  expect(shouldAutoStartManagementLogin("store", "")).toBe(false);
  expect(claimManagementLogin("store", "")).toBe(false);
});
it("preserves the destination and filters only the logout notice", () => {
  expect(managementReturnUrl("https://example.test/manage/store/orders?signed-out=1&page=2#pending")).toBe("https://example.test/manage/store/orders?page=2#pending");
  expect(shouldAutoStartManagementLogin("platform", "?signed-out=1")).toBe(false);
  expect(claimManagementLogin("platform", "?signed-out=1")).toBe(false);
});
