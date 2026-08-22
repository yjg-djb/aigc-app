export type ConsumerRoute =
  | "search"
  | "content-detail"
  | "creator-detail"
  | "product-detail"
  | "cart"
  | "checkout"
  | "order-detail"
  | "after-sales"
  | "content-publishing"
  | "account-center"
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
