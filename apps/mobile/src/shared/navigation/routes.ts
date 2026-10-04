export type ConsumerRoute =
  | "confirmed-product"
  | "login"
  | "search"
  | "viewing-history"
  | "profile-wallet"
  | "profile-features"
  | "profile-messages"
  | "content-detail"
  | "public-content-detail"
  | "creator-detail"
  | "store-detail"
  | "product-detail"
  | "public-product-detail"
  | "cart"
  | "checkout"
  | "order-center"
  | "order-detail"
  | "after-sales"
  | "content-publishing"
  | "account-center"
  | "address-center"
  | "ai-results"
  | "created-product"
  | "production-check";

export const commerceRoutes: readonly ConsumerRoute[] = [
  "product-detail",
  "cart",
  "checkout",
  "order-detail",
];

export const creationRoutes: readonly ConsumerRoute[] = [
  "ai-results",
  "created-product",
  "production-check",
];
