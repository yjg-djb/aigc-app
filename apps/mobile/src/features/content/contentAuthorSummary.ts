import type { PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";

export type PublicEntitySummary = Pick<PublicSearchResult, "type" | "id" | "title" | "subtitle" | "imageUrl" | "badge">;

/** A store presentation identity opens its store page; anyone else opens the creator page. */
export function contentAuthorSummary(author: PublicContent["author"]): PublicEntitySummary {
  return author.storeId ? { type: "store", id: author.storeId, title: author.name, subtitle: "", imageUrl: author.avatarUrl, badge: "" }
    : { type: "creator", id: author.id, title: author.name, subtitle: "", imageUrl: author.avatarUrl, badge: "" };
}
