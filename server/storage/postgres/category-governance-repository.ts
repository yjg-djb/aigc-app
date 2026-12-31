import type { Database, QueryExecutor } from "../../core/database.ts";
import { categoryError, projectCategoryManufacturingRequirements, type CategoryGovernanceRepository, type ManagedCategory } from "../../context/category-governance.ts";

type Row = Record<string, unknown>;
const PROJECTION = `c.id,c.name,c.slug,c.allows_products,c.status,c.sort_order,c.manufacturing_requirements,c.updated_at,
  (select count(*) from products p where p.category_id=c.id) product_count,
  (select count(*) from products p where p.category_id=c.id and p.status='active') live_product_count`;
function iso(value: unknown): string { return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString(); }
function category(row: Row): ManagedCategory {
  return {
    id: String(row.id), name: String(row.name), slug: String(row.slug), allows_products: row.allows_products === true, status: row.status === "disabled" ? "disabled" : "active",
    sort_order: Number(row.sort_order), manufacturing_requirements: projectCategoryManufacturingRequirements(row.manufacturing_requirements),
    product_count: Number(row.product_count ?? 0), live_product_count: Number(row.live_product_count ?? 0), updated_at: iso(row.updated_at),
  };
}
async function read(tx: QueryExecutor, id: string, lock = false): Promise<ManagedCategory | null> {
  if (lock) await tx.query("select id from product_categories where id=$1::uuid for update", [id]);
  const row = (await tx.query<Row>(`select ${PROJECTION} from product_categories c where c.id=$1::uuid`, [id])).rows[0];
  return row ? category(row) : null;
}
/** Idempotent replay through the immutable platform audit event of the same key. */
async function replay(tx: QueryExecutor, key: string, fingerprint: string): Promise<ManagedCategory | null | undefined> {
  const prior = (await tx.query<Row>("select resource_id,metadata from platform_admin_audit_events where source_event_key=$1", [key])).rows[0];
  if (!prior) return undefined;
  if ((prior.metadata as Row | null)?.fingerprint !== fingerprint) throw categoryError("该操作标识已用于其他内容，请刷新后重试", 409, "CATEGORY_IDEMPOTENCY_CONFLICT");
  return read(tx, String(prior.resource_id));
}
async function audit(tx: QueryExecutor, input: { actorId: string; action: string; id: string; key: string; reason: string; before: unknown; after: unknown; fingerprint: string }): Promise<void> {
  await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
    values($1::uuid,'platform.catalog.manage',$2,'product_category',$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,
    [input.actorId, input.action, input.id, input.key, input.reason, JSON.stringify(input.before ?? {}), JSON.stringify(input.after ?? {}), JSON.stringify({ fingerprint: input.fingerprint })]);
}
function unique(error: unknown): never {
  const details = error && typeof error === "object" ? error as { code?: string; constraint?: string } : {};
  if (details.code === "23505") throw categoryError(details.constraint === "product_categories_slug_key" ? "分类标识已被使用" : "分类已存在", 409, "CATEGORY_UNIQUE_CONFLICT");
  throw error;
}

export function createPostgresCategoryGovernanceRepository(database: Database): CategoryGovernanceRepository {
  return {
    async listCategories() {
      return (await database.query<Row>(`select ${PROJECTION} from product_categories c order by c.status, c.sort_order, c.name, c.id limit 500`)).rows.map(category);
    },
    createCategory(actorId, input, fingerprint) {
      return database.run(async tx => {
        const key = `category:${input.idempotencyKey}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
        const prior = await replay(tx, key, fingerprint); if (prior !== undefined) { if (!prior) throw categoryError("分类不存在", 404, "CATEGORY_NOT_FOUND"); return prior; }
        if ((await tx.query("select 1 from product_categories where lower(name)=lower($1)", [input.name])).rows.length) throw categoryError("已有同名分类", 409, "CATEGORY_UNIQUE_CONFLICT");
        try { await tx.query("insert into product_categories(id,name,slug,allows_products,status,sort_order,manufacturing_requirements) values($1::uuid,$2,$3,$4,'active',$5,$6::jsonb)", [input.id, input.name, input.slug, input.allowsProducts, input.sortOrder, JSON.stringify(input.manufacturingRequirements)]); } catch (error) { unique(error); }
        const created = (await read(tx, input.id))!;
        await audit(tx, { actorId, action: "product_category.create", id: input.id, key, reason: input.reason, before: {}, after: created, fingerprint });
        return created;
      });
    },
    updateCategory(actorId, id, input, fingerprint) {
      return database.run(async tx => {
        const key = `category:${input.idempotencyKey}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
        const prior = await replay(tx, key, fingerprint); if (prior !== undefined) { if (!prior) throw categoryError("分类不存在", 404, "CATEGORY_NOT_FOUND"); return prior; }
        const current = await read(tx, id, true);
        if (!current) throw categoryError("分类不存在", 404, "CATEGORY_NOT_FOUND");
        if (current.updated_at !== input.expectedUpdatedAt) throw categoryError("分类已被修改，请刷新后重试", 409, "CATEGORY_STATE_CONFLICT");
        const next = {
          name: input.name ?? current.name,
          allows_products: input.allowsProducts ?? current.allows_products,
          status: input.status ?? current.status,
          sort_order: input.sortOrder ?? current.sort_order,
          manufacturing_requirements: input.manufacturingRequirements ?? current.manufacturing_requirements,
        };
        // Products carry the category name too; renaming a used category would silently hide them from the APP.
        if (next.name !== current.name && current.product_count > 0) throw categoryError(`已有 ${current.product_count} 件商品使用该分类，不能直接改名；可新建分类后让店铺迁移`, 409, "CATEGORY_RENAME_IN_USE", { product_count: current.product_count });
        if (next.name !== current.name && (await tx.query("select 1 from product_categories where lower(name)=lower($1) and id<>$2::uuid", [next.name, id])).rows.length) throw categoryError("已有同名分类", 409, "CATEGORY_UNIQUE_CONFLICT");
        const hides = (next.status === "disabled" && current.status === "active") || (!next.allows_products && current.allows_products);
        if (hides && current.live_product_count > 0 && !input.confirmHidesLiveProducts)
          throw categoryError(`该操作会让 ${current.live_product_count} 件在售商品从 APP 下架，请确认后再提交`, 409, "CATEGORY_HIDES_LIVE_PRODUCTS", { live_product_count: current.live_product_count });
        try { await tx.query("update product_categories set name=$2,allows_products=$3,status=$4,sort_order=$5,manufacturing_requirements=$6::jsonb,updated_at=now() where id=$1::uuid", [id, next.name, next.allows_products, next.status, next.sort_order, JSON.stringify(next.manufacturing_requirements)]); } catch (error) { unique(error); }
        const updated = (await read(tx, id))!;
        await audit(tx, { actorId, action: "product_category.update", id, key, reason: input.reason, before: current, after: updated, fingerprint });
        return updated;
      });
    },
  };
}
