import type { DisplayOrder } from "../utils/commerce";
import type { ProductItem } from "../domain/catalog";
import type { CreatedProductPayload } from "../domain/creation";
import type { ShareItem } from "../domain/content";

export type MainTab = "discover" | "create" | "studio" | "market" | "profile";

export type AppRoute =
  | { view: "productDetail"; data: ProductItem }
  | { view: "createdProduct"; data: CreatedProductPayload }
  | { view: "orderDetail"; data: DisplayOrder }
  | { view: "contentDetail"; data: ShareItem }
  | { view: "creatorDetail"; data: ShareItem }
  | { view: "checkout"; data: { items: ProductItem[]; source?: string } };
