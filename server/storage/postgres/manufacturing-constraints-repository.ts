import type { QueryExecutor } from "../../core/database.ts";
import { NO_MANUFACTURING_CONSTRAINTS, resolveManufacturingConstraints, type ManufacturingConstraints } from "../../context/manufacturing-constraints.ts";

/**
 * Read-only: the effective constraints for a live customizable product. Uses only existing
 * tables (no migration). A product that is not active, not customizable or whose store is not
 * active has no constraints; the designer then works from the product type alone.
 */
export async function readManufacturingConstraints(tx: QueryExecutor, productId: string | null): Promise<ManufacturingConstraints> {
  if (!productId) return NO_MANUFACTURING_CONSTRAINTS;
  const row = (await tx.query<{
    template_status: string | null; fixed_attributes: unknown; editable_attributes: unknown; manufacturing_rules: unknown;
    profile_status: string | null; materials: unknown; process: unknown; limitations: unknown; manufacturing_requirements: unknown;
  }>(`select t.status template_status,t.fixed_attributes,t.editable_attributes,t.manufacturing_rules,
      m.status profile_status,m.materials,m.process,m.limitations,c.manufacturing_requirements
    from products p join stores s on s.id=p.store_id and s.status='active'
    left join product_templates t on t.product_id=p.id and t.store_id=p.store_id and t.status='active'
    left join manufacturing_profiles m on m.store_id=p.store_id and m.status='active'
    left join product_categories c on c.id=p.category_id and c.status='active'
    where p.id=$1::uuid and p.status='active' and p.customizable`, [productId])).rows[0];
  if (!row) return NO_MANUFACTURING_CONSTRAINTS;
  return resolveManufacturingConstraints({
    template: row.template_status ? { status: row.template_status, fixed_attributes: row.fixed_attributes, editable_attributes: row.editable_attributes, manufacturing_rules: row.manufacturing_rules } : null,
    profile: row.profile_status ? { status: row.profile_status, materials: row.materials, process: row.process, limitations: row.limitations } : null,
    category: row.manufacturing_requirements ? { manufacturing_requirements: row.manufacturing_requirements } : null,
  });
}
