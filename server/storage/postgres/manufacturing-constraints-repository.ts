import type { QueryExecutor } from "../../core/database.ts";
import { NO_MANUFACTURING_CONSTRAINTS, resolveManufacturingConstraints, type ManufacturingConstraints } from "../../context/manufacturing-constraints.ts";

/**
 * Columns of the manufacturing sources for one live customizable product (existing tables, no
 * migration). `product` is the SQL expression of the product id. Shared by the designer turn
 * read below and the single-statement public product detail, so both resolve the same way.
 */
export function manufacturingSourceSql(product: string): string {
  return `select t.status template_status,t.fixed_attributes,t.editable_attributes,t.manufacturing_rules,
      m.status profile_status,m.materials,m.process,m.limitations,c.manufacturing_requirements
    from products p join stores s on s.id=p.store_id and s.status='active'
    left join product_templates t on t.product_id=p.id and t.store_id=p.store_id and t.status='active'
    left join manufacturing_profiles m on m.store_id=p.store_id and m.status='active'
    left join product_categories c on c.id=p.category_id and c.status='active'
    where p.id=${product} and p.status='active' and p.customizable`;
}

export interface ManufacturingSourceRow {
  readonly template_status: string | null; readonly fixed_attributes: unknown; readonly editable_attributes: unknown; readonly manufacturing_rules: unknown;
  readonly profile_status: string | null; readonly materials: unknown; readonly process: unknown; readonly limitations: unknown; readonly manufacturing_requirements: unknown;
}

export function manufacturingConstraintsFromRow(row: ManufacturingSourceRow | null | undefined): ManufacturingConstraints {
  if (!row) return NO_MANUFACTURING_CONSTRAINTS;
  return resolveManufacturingConstraints({
    template: row.template_status ? { status: row.template_status, fixed_attributes: row.fixed_attributes, editable_attributes: row.editable_attributes, manufacturing_rules: row.manufacturing_rules } : null,
    profile: row.profile_status ? { status: row.profile_status, materials: row.materials, process: row.process, limitations: row.limitations } : null,
    category: row.manufacturing_requirements ? { manufacturing_requirements: row.manufacturing_requirements } : null,
  });
}

/**
 * Read-only: the effective constraints for a live customizable product. A product that is not
 * active, not customizable or whose store is not active has no constraints; the designer then
 * works from the product type alone.
 */
export async function readManufacturingConstraints(tx: QueryExecutor, productId: string | null): Promise<ManufacturingConstraints> {
  if (!productId) return NO_MANUFACTURING_CONSTRAINTS;
  return manufacturingConstraintsFromRow((await tx.query<ManufacturingSourceRow>(manufacturingSourceSql("$1::uuid"), [productId])).rows[0]);
}
