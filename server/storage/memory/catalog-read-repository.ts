import type {
  CatalogReadRepository,
  MarketCursor,
  MarketExperienceSnapshot,
  ProductCategorySchema,
  PublicProduct,
  PublicProductReview,
  SearchCandidate,
  SearchCursor,
  SearchResourceType,
} from "../../context/public-catalog.ts";
import { assertMarketCursorVersion,encodeProductCategoryCursor,encodeProductCursor } from "../../context/public-catalog.ts";

export interface MemoryCatalogReadData {
  readonly categories?: readonly ProductCategorySchema[];
  readonly products?: readonly PublicProduct[];
  readonly reviews?: readonly PublicProductReview[];
  readonly searchCandidates?: readonly SearchCandidate[];
  readonly marketExperience?: MarketExperienceSnapshot | null;
}

function afterSearchCursor(item: SearchCandidate, cursor: SearchCursor | null): boolean {
  if (!cursor) return true;
  if (item.score !== cursor.score) return item.score < cursor.score;
  if (item.sort_at !== cursor.at) return item.sort_at < cursor.at;
  if (item.resource_type !== cursor.type) return item.resource_type > cursor.type;
  return item.resource_id > cursor.id;
}

function matchesType(candidate: SearchCandidate, type: SearchResourceType): boolean {
  return type === "all" || candidate.resource_type === type;
}

function afterMarketCursor(sortOrder: number, id: string, cursor: MarketCursor | null): boolean {
  return !cursor || sortOrder > cursor.sortOrder || (sortOrder === cursor.sortOrder && id > cursor.id);
}

function visibleMarketItems(snapshot: MarketExperienceSnapshot) {
  const validStores = snapshot.items.filter(item => item.is_enabled && item.item_type === "store" && item.store);
  const storeRefs = new Set(validStores.flatMap(item => [item.item_key,item.store_id].filter((value): value is string => Boolean(value))));
  return snapshot.items
    .filter(item => item.is_enabled && (item.item_type !== "store" || Boolean(item.store)))
    .map(item => {
      if (item.item_type !== "topic") return item;
      const refs = Array.isArray(item.payload.store_ids)
        ? item.payload.store_ids.map(String).filter(ref => storeRefs.has(ref))
        : [];
      return { ...item,payload:{ ...item.payload,store_ids:refs } };
    })
    .filter(item => item.item_type !== "topic" || (item.payload.store_ids as readonly string[]).length > 0)
    .sort((left,right) => left.sort_order-right.sort_order || left.id.localeCompare(right.id));
}

export function createMemoryCatalogReadRepository(data: MemoryCatalogReadData): CatalogReadRepository {
  const categories = [...(data.categories || [])];
  const products = [...(data.products || [])];
  const reviews = [...(data.reviews || [])];
  const searchCandidates = [...(data.searchCandidates || [])];
  return {
    async listCategories(cursor,limit) {
      const rows=categories
        .filter(item => item.status === "active" && item.allows_products)
        .sort((left,right) => left.sort_order-right.sort_order || left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
        .filter(item=>!cursor||item.sort_order>cursor.sortOrder||(item.sort_order===cursor.sortOrder&&(item.name>cursor.name||(item.name===cursor.name&&item.id>cursor.id))));
      const items=rows.slice(0,limit),last=items.at(-1);
      return{items,nextCursor:rows.length>limit&&last?encodeProductCategoryCursor(last.sort_order,last.name,last.id):null};
    },
    async listProducts(cursor,limit) {
      const page = products
        .filter(item => !cursor || item.created_at < cursor.at || (item.created_at === cursor.at && item.id < cursor.id))
        .sort((left,right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id))
        .slice(0,limit+1);
      const visible = page.slice(0,limit);
      const last = visible.at(-1);
      return {
        items:visible.map(({ product_variants,...item }) => ({
          ...item,
          variant_count:product_variants.length,
          has_variants:product_variants.length>0,
        })),
        nextCursor:page.length > limit && last ? encodeProductCursor(last.created_at,last.id) : null,
      };
    },
    async readStorefront(storeId,cursor,limit) {
      const own = products.filter(item => item.stores?.id === storeId && item.stores.status === "active");
      const store = own[0]?.stores;
      if (!store) return null;
      const page = own
        .filter(item => !cursor || item.created_at < cursor.at || (item.created_at === cursor.at && item.id < cursor.id))
        .sort((left,right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id))
        .slice(0,limit+1);
      const visible = page.slice(0,limit), last = visible.at(-1);
      return {
        store:{ id:store.id,name:store.name,store_type:store.store_type,description:null,logo_url:null },
        items:visible.map(({ product_variants,...item }) => ({ ...item,variant_count:product_variants.length,has_variants:product_variants.length>0 })),
        nextCursor:page.length > limit && last ? encodeProductCursor(last.created_at,last.id) : null,
      };
    },
    async readProductDetailSnapshot(productId, variantCursor, variantLimit, reviewCursor, reviewLimit) {
      const fullProduct = products.find(item => item.id === productId);
      if (!fullProduct) return null;
      const { product_variants,...product } = fullProduct;
      const variants = [...product_variants]
        .sort((left,right) => left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id))
        .filter(item => !variantCursor || item.created_at > variantCursor.at
          || (item.created_at === variantCursor.at && item.id > variantCursor.id))
        .slice(0,variantLimit);
      const productReviews = reviews.filter(item => item.product_id === productId);
      const items = productReviews
        .sort((left,right) => right.published_at.localeCompare(left.published_at) || right.id.localeCompare(left.id))
        .filter(item => !reviewCursor || item.published_at < reviewCursor.at
          || (item.published_at === reviewCursor.at && item.id < reviewCursor.id))
        .slice(0,reviewLimit);
      const average = productReviews.length
        ? Number((productReviews.reduce((sum,item) => sum+item.rating,0)/productReviews.length).toFixed(1))
        : 0;
      return {
        product,
        variants:{
          items:variants,
          total:product_variants.length,
          cursorSources:variants.map(item => ({ at:item.created_at,id:item.id })),
        },
        reviews:{ items,summary:{ average,total:productReviews.length } },
      };
    },
    async search(input) {
      const query = input.query.toLocaleLowerCase("zh-CN");
      return searchCandidates
        .filter(item => matchesType(item,input.type))
        .filter(item => `${item.title} ${item.subtitle} ${item.badge}`.toLocaleLowerCase("zh-CN").includes(query))
        .sort((left,right) => right.score-left.score || right.sort_at.localeCompare(left.sort_at)
          || left.resource_type.localeCompare(right.resource_type) || left.resource_id.localeCompare(right.resource_id))
        .filter(item => afterSearchCursor(item,input.cursor))
        .slice(0,input.limit);
    },
    async loadMarketExperience(_now, cursor, limit) {
      const snapshot = data.marketExperience || null;
      if (!snapshot) return null;
      assertMarketCursorVersion(cursor,snapshot.version);
      return {
        version:snapshot.version,
        items:visibleMarketItems(snapshot)
          .filter(item => afterMarketCursor(item.sort_order,item.id,cursor))
          .slice(0,limit),
      };
    },
  };
}
