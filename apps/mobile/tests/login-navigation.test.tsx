import { expect, it } from "vitest";
import { createLoginNavigation, routeRequiresLogin, type LoginDestination } from "../src/platform/navigation/loginNavigation";

const destination: LoginDestination = { entry: "market", routes: ["public-product-detail", "cart"], publicProductId: "public-product", publicContentId: null };
it("gates private destinations while leaving public browsing available", () => {
  for (const route of ["cart", "checkout", "order-center", "address-center", "content-publishing", "account-center", "profile-wallet", "profile-features", "profile-messages"] as const) expect(routeRequiresLogin(route)).toBe(true);
  for (const route of ["search", "public-product-detail", "public-content-detail", "store-detail", "login"] as const) expect(routeRequiresLogin(route)).toBe(false);
});
it("only returns a destination after server verification and consumes it once", () => {
  const navigation = createLoginNavigation();
  navigation.remember(destination, null);
  expect(navigation.consume("unverified", "new-account-binding")).toBeNull();
  expect(navigation.consume("error", "new-account-binding")).toBeNull();
  expect(navigation.consume("authenticated", "new-account-binding")).toEqual(destination);
  expect(navigation.consume("authenticated", "new-account-binding")).toBeNull();
});
it("does not restore an old account's destination for a different account", () => {
  const navigation = createLoginNavigation();
  navigation.remember(destination, "account-A");
  expect(navigation.consume("authenticated", "account-B")).toBeNull();
});
it("cancels returns on back/logout and expires abandoned login attempts", () => {
  let time = 0;
  const navigation = createLoginNavigation(() => time);
  navigation.remember(destination, null); navigation.clear();
  expect(navigation.consume("authenticated", "account-A")).toBeNull();
  navigation.remember(destination, null); time = 600_000;
  expect(navigation.consume("authenticated", "account-A")).toBeNull();
});
it("never carries private order selections or stacks another login on return", () => {
  const navigation = createLoginNavigation();
  navigation.remember({ ...destination, routes: ["order-detail", "login"] }, null);
  expect(navigation.consume("authenticated", "account-A")?.routes).toEqual(["order-center"]);
});
