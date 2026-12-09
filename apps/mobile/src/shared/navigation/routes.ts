export type ConsumerRoute =
  | "confirmed-product"
  | "login"
  | "search"
  | "viewing-history"
  | "profile-wallet"
  | "profile-features"
  | "profile-messages"
  | "message-trade"
  | "message-conversation"
  | "message-notice"
  | "message-context"
  | "message-generation"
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
  | "address-center";

export const commerceRoutes: readonly ConsumerRoute[] = [
  "product-detail",
  "cart",
  "checkout",
  "order-detail",
];

