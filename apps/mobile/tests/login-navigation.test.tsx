import { expect, it } from "vitest";
import { createLoginNavigation, routeRequiresLogin, type LoginDestination } from "../src/platform/navigation/loginNavigation";

const destination: LoginDestination = { entry: "market", routes: [{ route: "public-product-detail", publicProductId: "public-product" }, { route: "cart" }] };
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
  navigation.remember({ ...destination, routes: [
    { route: "public-content-detail", publicContentId: "content-A" },
    { route: "order-detail", orderId: "private-order-A" },
    { route: "after-sales", orderId: "private-order-A" },
    { route: "login" },
  ] }, null);
  expect(navigation.consume("authenticated", "account-A")?.routes).toEqual([
    { route: "public-content-detail", publicContentId: "content-A" },
    { route: "order-center" }, { route: "order-center" },
  ]);
});

it("snapshots every public selection independently and strips unrelated private fields", () => {
  const navigation = createLoginNavigation();
  const first = { route: "public-product-detail" as const, publicProductId: "product-A", orderId: "must-not-survive" };
  const second = { route: "public-product-detail" as const, publicProductId: "product-B" };
  navigation.remember({ entry: "discover", routes: [first, { route: "public-content-detail", publicContentId: "content-A" }, second] }, null);
  first.publicProductId = "changed-after-remember";
  second.publicProductId = "changed-after-remember";
  expect(navigation.consume("authenticated", "account-A")?.routes).toEqual([
    { route: "public-product-detail", publicProductId: "product-A" },
    { route: "public-content-detail", publicContentId: "content-A" },
    { route: "public-product-detail", publicProductId: "product-B" },
  ]);
});

it("supersedes only a pending return while retaining its account binding and original expiry", () => {
  let time = 0;
  const navigation = createLoginNavigation(() => time);
  const replacement: LoginDestination = { entry: "discover", routes: [{ route: "public-content-detail", publicContentId: "content-B" }] };
  navigation.supersede(replacement);
  expect(navigation.consume("authenticated", "account-A")).toBeNull();
  navigation.remember(destination, "account-A"); navigation.supersede(replacement);
  expect(navigation.consume("authenticated", "account-B")).toBeNull();
  navigation.remember(destination, "account-A"); time = 599_999; navigation.supersede(replacement);
  time = 600_000;
  expect(navigation.consume("authenticated", "account-A")).toBeNull();
  navigation.remember(destination, "account-A"); navigation.supersede(replacement);
  expect(navigation.consume("authenticated", "account-A")).toEqual(replacement);
  navigation.remember(destination, "account-A"); time += 600_000; navigation.supersede(replacement);
  expect(navigation.consume("authenticated", "account-A")).toBeNull();
});
