import type { Database } from "../../core/database.ts";
import { publicCustomizationView } from "../../context/manufacturing-constraints.ts";
import { manufacturingConstraintsFromRow, manufacturingSourceSql, type ManufacturingSourceRow } from "./manufacturing-constraints-repository.ts";
import type {
  CatalogReadRepository,
  MarketCursor,
  MarketExperienceItem,
  MarketExperienceSnapshot,
  ProductCategoryAttribute,
  ProductCategoryCursor,
  ProductCategorySchema,
  ProductCursor,
  ProductVariantCursor,
  PublicProduct,
  PublicProductListItem,
  PublicProductReview,
  PublicProductVariant,
  SearchCandidate,
} from "../../context/public-catalog.ts";
import { assertMarketCursorVersion,encodeProductCategoryCursor,encodeProductCursor } from "../../context/public-catalog.ts";

type JsonObject = Record<string, unknown>;

interface CategoryRow extends Omit<ProductCategorySchema, "attributes" | "manufacturing_requirements"> {
  readonly manufacturing_requirements: JsonObject;
}

interface AttributeRow extends Omit<ProductCategoryAttribute, "options"> {
  readonly options: unknown;
}

interface ProductBaseRow {
  readonly id: string;
  readonly store_id: string | null;
  readonly sku: string | null;
  readonly name: string;
  readonly category: string;
  readonly category_id: string | null;
  readonly brand_id: string | null;
  readonly ip_license_id: string | null;
  readonly catalog_attributes: JsonObject;
  readonly resource_type: "product" | "template" | "element";
  readonly description: string | null;
  readonly cover_url: string | null;
  readonly gallery: unknown;
  readonly base_price: string | number;
  readonly currency: string;
  readonly delivery_min_days: number;
  readonly delivery_max_days: number;
  readonly after_sales_summary: string;
  readonly shipping_method: string;
  readonly shipping_fee: string | number;
  readonly price_version: string;
  readonly price_updated_at: Date | string;
  readonly customizable: boolean;
  readonly customization_schema: JsonObject;
  readonly status: "active";
  readonly metadata: JsonObject;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly cursor_at?: string;
  readonly store_name: string | null;
  readonly store_type: "brand" | "creator" | "merchant" | null;
  readonly store_status: string | null;
  readonly store_owner_id: string | null;
}

interface ProductListRow extends ProductBaseRow {
  readonly variant_count: string | number;
}

interface VariantRow {
  readonly id: string;
  readonly product_id: string;
  readonly name: string;
  readonly sku: string | null;
  readonly barcode: string | null;
  readonly image_url: string | null;
  readonly attributes: JsonObject;
  readonly price: string | number;
  readonly price_version: string;
  readonly price_updated_at: Date | string;
  readonly stock: number;
  readonly low_stock_threshold: number;
  readonly weight_grams: number | null;
  readonly manufacturing_spec: JsonObject;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

interface ReviewSnapshotItemRow {
  readonly id: string;
  readonly product_id: string;
  readonly reviewer_name: string;
  readonly rating: number | string;
  readonly body: string;
  readonly published_at: string;
}

interface VariantSnapshotItemRow extends VariantRow {
  readonly cursor_at: string;
}

interface ProductDetailSnapshotRow extends ProductBaseRow {
  readonly variant_rows: unknown;
  readonly variant_total: string;
  readonly review_rows: unknown;
  readonly average: string | null;
  readonly total: string;
  readonly customization_source: ManufacturingSourceRow | null;
}

interface SearchRow extends Omit<SearchCandidate, "score" | "sort_at"> {
  readonly score: string | number;
  readonly sort_at: Date | string;
}

interface MarketVersionRow {
  readonly id: string;
  readonly version_no: string | number;
  readonly label: string;
  readonly status: "published";
  readonly cache_version: string;
  readonly layout: JsonObject;
  readonly effective_from: Date | string;
  readonly effective_until: Date | string | null;
  readonly published_at: Date | string | null;
}

interface MarketItemRow extends Omit<MarketExperienceItem, "store" | "payload"> {
  readonly payload: JsonObject;
  readonly topic_store_ids: unknown;
  readonly store_name: string | null;
  readonly store_type: "brand" | "creator" | "merchant" | null;
  readonly store_status: string | null;
  readonly store_owner_id: string | null;
  readonly store_logo_url: string | null;
  readonly store_description: string | null;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function nullableIso(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

function stringArray(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function objectValue(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

function mapVariant(row: VariantRow): PublicProductVariant {
  return {
    id:row.id,
    product_id:row.product_id,
    name:row.name,
    sku:row.sku,
    barcode:row.barcode,
    image_url:row.image_url,
    attributes:Object.fromEntries(Object.entries(row.attributes).map(([key,value]) => [key,String(value)])),
    price:Number(row.price),
    price_version:row.price_version,
    price_updated_at:iso(row.price_updated_at),
    stock:row.stock,
    low_stock_threshold:row.low_stock_threshold,
    weight_grams:row.weight_grams,
    manufacturing_spec:row.manufacturing_spec,
    created_at:iso(row.created_at),
    updated_at:iso(row.updated_at),
  };
}

function mapVariantSnapshotRows(value: unknown): {
  readonly items: readonly PublicProductVariant[];
  readonly cursorSources: readonly ProductVariantCursor[];
} {
  const rows = Array.isArray(value) ? value as VariantSnapshotItemRow[] : [];
  return {
    items:rows.map(mapVariant),
    cursorSources:rows.map(row => ({ at:row.cursor_at,id:row.id })),
  };
}

function mapReviewRows(value: unknown): readonly PublicProductReview[] {
  return Array.isArray(value) ? value.map(item => {
    const row = item as ReviewSnapshotItemRow;
    return {
      id:row.id,
      product_id:row.product_id,
      reviewer_name:row.reviewer_name,
      rating:Number(row.rating),
      body:row.body,
      published_at:row.published_at,
    };
  }) : [];
}

function mapProductBase(row: ProductBaseRow): Omit<PublicProduct, "product_variants"> {
  return {
    id:row.id,
    store_id:row.store_id,
    sku:row.sku,
    name:row.name,
    category:row.category,
    category_id:row.category_id,
    brand_id:row.brand_id,
    ip_license_id:row.ip_license_id,
    catalog_attributes:row.catalog_attributes as Record<string, string | number | boolean>,
    resource_type:row.resource_type,
    description:row.description,
    cover_url:row.cover_url,
    gallery:stringArray(row.gallery),
    base_price:Number(row.base_price),
    currency:row.currency,
    delivery_min_days:row.delivery_min_days,
    delivery_max_days:row.delivery_max_days,
    after_sales_summary:row.after_sales_summary,
    shipping_method:row.shipping_method,
    shipping_fee:Number(row.shipping_fee),
    price_version:row.price_version,
    price_updated_at:iso(row.price_updated_at),
    customizable:row.customizable,
    customization_schema:row.customization_schema,
    status:row.status,
    metadata:row.metadata,
    created_at:iso(row.created_at),
    updated_at:iso(row.updated_at),
    stores:row.store_id && row.store_name && row.store_type && row.store_status ? {
      id:row.store_id,
      name:row.store_name,
      store_type:row.store_type,
      status:row.store_status,
      owner_id:row.store_owner_id,
    } : null,
  };
}

function mapProductListItem(row: ProductListRow): PublicProductListItem {
  const variantCount=Number(row.variant_count);
  if(!Number.isSafeInteger(variantCount)||variantCount<0||variantCount>500){
    throw new Error("Public product variant count is outside the governed 0-500 range");
  }
  return { ...mapProductBase(row),variant_count:variantCount,has_variants:variantCount>0 };
}

export const productPolicyAuthorityPredicate = `
    and exists(
      select 1 from product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
`;

const productSelectColumns = `
    product.id,product.store_id,product.sku,product.name,product.category,product.category_id,
    product.brand_id,product.ip_license_id,product.catalog_attributes,product.resource_type,
    product.description,product.cover_url,product.gallery,product.base_price,product.currency,
    product.delivery_min_days,product.delivery_max_days,product.after_sales_summary,
    product.shipping_method,product.shipping_fee,product.price_version,product.price_updated_at,
    product.customizable,product.customization_schema,product.status,product.metadata,
    product.created_at,product.created_at::text as cursor_at,product.updated_at,store.name as store_name,store.store_type,
    store.status as store_status,store.owner_id as store_owner_id
`;

const productVisibilityFrom = `
  from products product
  join stores store on store.id=product.store_id
  where product.status='active'
    and product.brand_rights_current=true
    and product.ip_rights_current=true
    and store.status='active'
    and store.qualification_expires_at > now()
    ${productPolicyAuthorityPredicate}
`;

const productListSelect = `
  select ${productSelectColumns},
    (select count(*)::integer from product_variants variant where variant.product_id=product.id) as variant_count
  ${productVisibilityFrom}
`;

const productDetailSelect = `
  select ${productSelectColumns}
  ${productVisibilityFrom}
`;

export function createPostgresCatalogReadRepository(database: Database): CatalogReadRepository {
  return {
    async listCategories(cursor:ProductCategoryCursor|null,limit:number) {
      const parameters:unknown[]=[];
      const cursorSql=cursor?"and (sort_order,name,id)>($1::integer,$2,$3::uuid)":"";
      if(cursor)parameters.push(cursor.sortOrder,cursor.name,cursor.id);
      parameters.push(limit+1);
      const categories=await database.query<CategoryRow>(`
        select id,parent_id,name,slug,allows_products,status,sort_order,manufacturing_requirements
        from product_categories where status='active' and allows_products=true ${cursorSql}
        order by sort_order,name,id limit $${parameters.length}
      `,parameters);
      const pageRows=categories.rows.slice(0,limit),categoryIds=pageRows.map(category=>category.id);
      const attributes=categoryIds.length?await database.query<AttributeRow>(`
        select id,category_id,key,label,layer,value_type,required,unit,options,
          applies_to_descendants,status,sort_order
        from category_attributes where category_id=any($1::uuid[]) and status='active'
        order by category_id,sort_order,label,id
      `,[categoryIds]):{rows:[] as AttributeRow[]};
      const attributesByCategory=new Map<string,ProductCategoryAttribute[]>();
      for(const attribute of attributes.rows){const items=attributesByCategory.get(attribute.category_id)||[];items.push({...attribute,options:stringArray(attribute.options)});attributesByCategory.set(attribute.category_id,items);}
      const items=pageRows.map(category => ({
        ...category,
        manufacturing_requirements:{
          allowed_materials:stringArray(category.manufacturing_requirements.allowed_materials),
          allowed_processes:stringArray(category.manufacturing_requirements.allowed_processes),
          required_limitations:stringArray(category.manufacturing_requirements.required_limitations),
          required_quality_checks:stringArray(category.manufacturing_requirements.required_quality_checks),
        },
        attributes:attributesByCategory.get(category.id)||[],
      }));
      const last=pageRows.at(-1);
      return{items,nextCursor:categories.rows.length>limit&&last?encodeProductCategoryCursor(last.sort_order,last.name,last.id):null};
    },

    async listProducts(cursor: ProductCursor | null, limit: number) {
      const parameters: unknown[] = [];
      const cursorSql = cursor
        ? "and (product.created_at,product.id) < ($1::timestamptz,$2::uuid)"
        : "";
      if (cursor) parameters.push(cursor.at,cursor.id);
      parameters.push(limit+1);
      const result = await database.query<ProductListRow>(
        `${productListSelect} ${cursorSql} order by product.created_at desc,product.id desc limit $${parameters.length}`,
        parameters,
      );
      const hasMore = result.rows.length > limit;
      const pageRows = result.rows.slice(0,limit);
      const last = pageRows.at(-1);
      return {
        items:pageRows.map(mapProductListItem),
        nextCursor:hasMore && last ? encodeProductCursor(last.cursor_at ?? last.created_at,last.id) : null,
      };
    },

    async readStorefront(storeId: string, cursor: ProductCursor | null, limit: number) {
      const store = (await database.query<{ id: string; name: string; store_type: "brand" | "creator" | "merchant"; description: string | null; logo_url: string | null }>(
        `select store.id,store.name,store.store_type,store.description,store.logo_url from stores store
          where store.id=$1::uuid and store.status='active' and store.qualification_expires_at > now()`,[storeId])).rows[0];
      if (!store) return null;
      const parameters: unknown[] = [storeId];
      const cursorSql = cursor ? "and (product.created_at,product.id) < ($2::timestamptz,$3::uuid)" : "";
      if (cursor) parameters.push(cursor.at,cursor.id);
      parameters.push(limit+1);
      const result = await database.query<ProductListRow>(
        `${productListSelect} and product.store_id=$1::uuid ${cursorSql} order by product.created_at desc,product.id desc limit $${parameters.length}`,
        parameters,
      );
      const pageRows = result.rows.slice(0,limit), last = pageRows.at(-1);
      return {
        store:{ id:store.id,name:store.name,store_type:store.store_type,description:store.description,logo_url:store.logo_url },
        items:pageRows.map(mapProductListItem),
        nextCursor:result.rows.length > limit && last ? encodeProductCursor(last.cursor_at ?? last.created_at,last.id) : null,
      };
    },

    async readProductDetailSnapshot(productId, variantCursor, variantLimit, reviewCursor, reviewLimit) {
      const parameters: unknown[] = [productId,variantLimit,reviewLimit];
      let variantCursorSql = "";
      if (variantCursor) {
        parameters.push(variantCursor.at,variantCursor.id);
        variantCursorSql = `and (created_at,id) > ($${parameters.length-1}::timestamptz,$${parameters.length}::uuid)`;
      }
      let reviewCursorSql = "";
      if (reviewCursor) {
        parameters.push(reviewCursor.at,reviewCursor.id);
        reviewCursorSql = `and (published_at,id) < ($${parameters.length-1}::timestamptz,$${parameters.length}::uuid)`;
      }
      const result = await database.query<ProductDetailSnapshotRow>(`
        with product_detail as (
          ${productDetailSelect} and product.id=$1 limit 1
        ), variant_summary as (
          select count(*)::text as variant_total from product_variants where product_id=$1
        ), variant_page as (
          select id,product_id,name,sku,barcode,image_url,attributes,price,price_version,
            price_updated_at,stock,low_stock_threshold,weight_grams,manufacturing_spec,created_at,updated_at,
            to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
          from product_variants where product_id=$1 ${variantCursorSql}
          order by created_at,id limit $2
        ), variant_snapshot as (
          select coalesce(jsonb_agg(to_jsonb(page) order by page.created_at,page.id),'[]'::jsonb) as variant_rows
          from variant_page page
        ), review_summary as (
          select round(avg(rating)::numeric,1)::text as average,count(*)::text as total
          from product_reviews where product_id=$1 and status='active'
        ), review_page as (
          select id,product_id,reviewer_name,rating,body,published_at,
            to_char(published_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
          from product_reviews
          where product_id=$1 and status='active' ${reviewCursorSql}
          order by published_at desc,id desc limit $3
        ), review_snapshot as (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id',page.id,'product_id',page.product_id,'reviewer_name',page.reviewer_name,
            'rating',page.rating,'body',page.body,'published_at',page.cursor_at
          ) order by page.published_at desc,page.id desc),'[]'::jsonb) as review_rows
          from review_page page
        ), customization_source as (
          ${manufacturingSourceSql("$1")} limit 1
        )
        select detail.*,variant_snapshot.variant_rows,variant_summary.variant_total,
          review_snapshot.review_rows,review_summary.average,review_summary.total,
          (select to_jsonb(source) from customization_source source) as customization_source
        from product_detail detail
        cross join variant_summary cross join variant_snapshot cross join review_summary cross join review_snapshot
      `, parameters);
      const row=result.rows[0];
      if (!row) return null;
      const variantTotal=Number(row.variant_total);
      if(!Number.isSafeInteger(variantTotal)||variantTotal<0||variantTotal>500){
        throw new Error("Public product variant count is outside the governed 0-500 range");
      }
      const variants=mapVariantSnapshotRows(row.variant_rows);
      // Same statement and snapshot as the product; buyer-facing options only.
      const customization=publicCustomizationView(manufacturingConstraintsFromRow(row.customization_source));
      return {
        product:mapProductBase(row),
        customization,
        variants:{ ...variants,total:variantTotal },
        reviews:{
          items:mapReviewRows(row.review_rows),
          summary:{ average:Number(row.average || 0),total:Number(row.total || 0) },
        },
      };
    },

    async search(input) {
      const result = await database.query<SearchRow>(`
        with candidates as (
          select 'product'::text as resource_type,product.id::text as resource_id,product.name as title,
            store.name as subtitle,product.cover_url as image_ref,product.category as badge,
            (case when lower(product.name)=lower($1) then 12 when lower(product.name) like lower($1)||'%' then 7 else 3 end)::double precision as score,
            date_trunc('milliseconds',product.updated_at) as sort_at,
            jsonb_build_object('category',product.category,'base_price',product.base_price,'currency',product.currency,'customizable',product.customizable) as metadata
          from products product join stores store on store.id=product.store_id
          where $2 in ('all','product') and product.status='active' and product.brand_rights_current and product.ip_rights_current
            and store.status='active' and store.qualification_expires_at > now()
            ${productPolicyAuthorityPredicate}
            and lower(concat_ws(' ',product.name,product.description,product.category,store.name)) like '%'||lower($1)||'%'
          union all
          select 'store',store.id::text,store.name,coalesce(store.description,'已认证 IDO 店铺'),store.logo_url,
            case store.store_type when 'brand' then '品牌店铺' when 'creator' then '创作者店铺' else '认证商家' end,
            (case when lower(store.name)=lower($1) then 12 when lower(store.name) like lower($1)||'%' then 7 else 3 end)::double precision,
            date_trunc('milliseconds',store.updated_at),jsonb_build_object('slug',store.slug,'store_type',store.store_type)
          from stores store
          where $2 in ('all','store') and store.status='active' and store.qualification_expires_at > now()
            and lower(concat_ws(' ',store.name,store.description)) like '%'||lower($1)||'%'
          union all
          select 'content',creation.id::text,creation.public_title,coalesce(nullif(profile.display_name,''),'IDO 创作者'),
            creation.cover_asset_ref,case creation.content_kind when 'video' then '视频作品' when 'scene' then '场景作品' else '设计作品' end,
            (case when lower(creation.public_title)=lower($1) then 12 when lower(creation.public_title) like lower($1)||'%' then 7 else 3 end)::double precision,
            date_trunc('milliseconds',creation.published_at),jsonb_build_object('content_kind',creation.content_kind,'author_id',profile.id,'author_name',profile.display_name)
          from creation_projects creation left join profiles profile on profile.id=creation.user_id
          where $2 in ('all','content') and creation.publication_status='published' and creation.moderation_status='active'
            and creation.visibility='public' and creation.published_at is not null
            and lower(concat_ws(' ',creation.public_title,creation.public_body,profile.display_name)) like '%'||lower($1)||'%'
          union all
          select 'creator',profile.id::text,coalesce(nullif(profile.display_name,''),'IDO 创作者'),
            coalesce(nullif(profile.bio,''),'在 IDO 发布公开作品'),profile.avatar_url,'创作者',
            (case when lower(profile.display_name)=lower($1) then 12 when lower(profile.display_name) like lower($1)||'%' then 7 else 3 end)::double precision,
            date_trunc('milliseconds',profile.updated_at),jsonb_build_object('content_id',latest.id)
          from profiles profile join lateral (
            select creation.id from creation_projects creation where creation.user_id=profile.id
              and creation.publication_status='published' and creation.moderation_status='active'
              and creation.visibility='public' and creation.published_at is not null
            order by creation.published_at desc,creation.id desc limit 1
          ) latest on true
          where $2 in ('all','creator') and lower(concat_ws(' ',profile.display_name,profile.bio)) like '%'||lower($1)||'%'
            -- Legacy profiles without preferences retain the schema's discovery default (true).
            and not exists (
              select 1 from account_preferences preference
              where preference.user_id=profile.id and preference.discoverable_profile=false)
        )
        select resource_type,resource_id,title,subtitle,image_ref,badge,score,sort_at,metadata
        from candidates
        where $3::double precision is null
          or score < $3
          or (score=$3 and sort_at < $4::timestamptz)
          or (score=$3 and sort_at=$4::timestamptz and resource_type > $5)
          or (score=$3 and sort_at=$4::timestamptz and resource_type=$5 and resource_id > $6)
        order by score desc,sort_at desc,resource_type,resource_id
        limit $7
      `, [
        input.query,input.type,input.cursor?.score ?? null,input.cursor?.at ?? null,
        input.cursor?.type ?? null,input.cursor?.id ?? null,input.limit,
      ]);
      return result.rows.map(row => ({
        ...row,score:Number(row.score),sort_at:iso(row.sort_at),metadata:objectValue(row.metadata),
      }));
    },

    async loadMarketExperience(now, cursor: MarketCursor | null, limit) {
      return database.run(async transaction => {
        const versionResult = await transaction.query<MarketVersionRow>(`
          select id,version_no,label,status,cache_version,layout,effective_from,effective_until,published_at
          from market_experience_versions
          where status='published' and effective_from <= $1
            and (effective_until is null or effective_until > $1)
          order by version_no desc limit 1
        `, [now]);
        const version = versionResult.rows[0];
        if (!version) return null;
        const publicVersion: MarketExperienceSnapshot["version"] = {
          ...version,version_no:Number(version.version_no),effective_from:iso(version.effective_from),
          effective_until:nullableIso(version.effective_until),published_at:nullableIso(version.published_at),
        };
        assertMarketCursorVersion(cursor,publicVersion);
        const itemsResult = await transaction.query<MarketItemRow>(`
          with valid_stores as materialized (
            select item.id as item_id,item.item_key,item.store_id,store.name as store_name,store.store_type,
              store.status as store_status,store.owner_id as store_owner_id,store.logo_url as store_logo_url,
              store.description as store_description
            from market_experience_items item join stores store on store.id=item.store_id
            where item.version_id=$1::uuid and item.is_enabled=true and item.item_type='store'
              and store.status='active' and store.qualification_expires_at>$2::timestamptz
          ), valid_store_refs as materialized (
            select item_key as ref from valid_stores
            union
            select store_id::text as ref from valid_stores where store_id is not null
          )
          select item.id,item.item_key,item.item_type,item.sort_order,item.store_id,item.title,item.subtitle,
            item.asset_url,item.payload,item.is_enabled,store.store_name,store.store_type,store.store_status,
            store.store_owner_id,store.store_logo_url,store.store_description,
            case when item.item_type='topic' then array(
              select topic_ref.value
              from jsonb_array_elements_text(case when jsonb_typeof(item.payload->'store_ids')='array'
                then item.payload->'store_ids' else '[]'::jsonb end) with ordinality topic_ref(value,ordinality)
              join valid_store_refs valid_ref on valid_ref.ref=topic_ref.value
              order by topic_ref.ordinality
            ) else null end as topic_store_ids
          from market_experience_items item left join valid_stores store on store.item_id=item.id
          where item.version_id=$1::uuid and item.is_enabled=true
            and (item.item_type<>'store' or store.item_id is not null)
            and (item.item_type<>'topic' or exists (
              select 1 from jsonb_array_elements_text(case when jsonb_typeof(item.payload->'store_ids')='array'
                then item.payload->'store_ids' else '[]'::jsonb end) topic_ref(value)
              join valid_store_refs valid_ref on valid_ref.ref=topic_ref.value
            ))
            and ($3::integer is null or (item.sort_order,item.id)>($3::integer,$4::uuid))
          order by item.sort_order,item.id limit $5
        `, [version.id,now,cursor?.sortOrder ?? null,cursor?.id ?? null,limit]);
        return {
          version:publicVersion,
          items:itemsResult.rows.map(row => ({
            id:row.id,item_key:row.item_key,item_type:row.item_type,sort_order:row.sort_order,
            store_id:row.store_id,title:row.title,subtitle:row.subtitle,asset_url:row.asset_url,
            payload:row.item_type === "topic"
              ? { ...row.payload,store_ids:stringArray(row.topic_store_ids) }
              : row.payload,
            is_enabled:row.is_enabled,
            store:row.store_id && row.store_name && row.store_type && row.store_status ? {
              id:row.store_id,name:row.store_name,store_type:row.store_type,status:row.store_status,
              owner_id:row.store_owner_id,logo_url:row.store_logo_url,description:row.store_description,
            } : null,
          })),
        } satisfies MarketExperienceSnapshot;
      });
    },
  };
}
