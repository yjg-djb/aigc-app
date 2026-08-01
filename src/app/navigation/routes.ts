import type { DisplayOrder } from "../utils/commerce";
import type { ProductItem } from "../domain/catalog";
import type { CreatedProductPayload } from "../domain/creation";
import type { ShareItem } from "../domain/content";

export type MainTab = "discover" | "create" | "studio" | "market" | "profile";
export type MerchantWorkbenchSection = "overview" | "products" | "orders" | "finance" | "store";
export type PlatformAdminSection = "overview" | "merchants" | "products" | "market" | "orders" | "categories" | "policies" | "finance" | "content" | "ai" | "audit" | "roles";

export type AppRoute =
  | { view: "productDetailLookup"; data: { resourceId: string } }
  | { view: "productDetail"; data: ProductItem }
  | { view: "creationDetailLookup"; data: { resourceId: string } }
  | { view: "contentDetailLookup"; data: { resourceId: string;commentId?:string | null } }
  | { view: "createdProduct"; data: CreatedProductPayload }
  | { view: "orderDetailLookup"; data: { resourceId: string } }
  | { view: "orderDetail"; data: DisplayOrder }
  | { view: "contentDetail"; data: ShareItem }
  | { view: "creatorDetail"; data: ShareItem }
  | { view: "merchantWorkbench"; data: { section: MerchantWorkbenchSection } }
  | { view: "platformAdmin"; data: { section: PlatformAdminSection } }
  | { view: "checkout"; data: { items: ProductItem[]; source?: string } };
