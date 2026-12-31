import { apiRequest } from "../../services/httpClient";

export interface CategoryManufacturingRequirements {
  readonly allowed_processes: readonly string[];
  readonly allowed_materials: readonly string[];
  readonly required_limitations: readonly string[];
  readonly required_quality_checks: readonly string[];
}

export interface ManagedCategory {
  readonly id: string; readonly name: string; readonly slug: string; readonly allows_products: boolean; readonly status: "active" | "disabled";
  readonly sort_order: number; readonly manufacturing_requirements?: CategoryManufacturingRequirements;
  readonly product_count: number; readonly live_product_count: number; readonly updated_at: string;
}
export interface CategoryCreate {
  readonly name: string; readonly slug?: string; readonly allows_products: boolean; readonly sort_order: number;
  readonly manufacturing_requirements?: CategoryManufacturingRequirements;
  readonly reason: string;
}
export interface CategoryChange {
  readonly name?: string; readonly allows_products?: boolean; readonly status?: "active" | "disabled"; readonly sort_order?: number;
  readonly manufacturing_requirements?: CategoryManufacturingRequirements;
  readonly reason: string; readonly confirm_hides_live_products?: boolean;
}

export async function listManagedCategories(): Promise<ManagedCategory[]> {
  return (await apiRequest<{ items: ManagedCategory[] }>("/api/admin/product-categories")).items;
}
export function createManagedCategory(input: CategoryCreate, idempotencyKey: string): Promise<ManagedCategory> {
  return apiRequest<ManagedCategory>("/api/admin/product-categories", { method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ ...input, idempotency_key: idempotencyKey }) });
}
export function updateManagedCategory(category: ManagedCategory, change: CategoryChange, idempotencyKey: string): Promise<ManagedCategory> {
  return apiRequest<ManagedCategory>(`/api/admin/product-categories/${encodeURIComponent(category.id)}`, {
    method: "PATCH", headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ ...change, expected_updated_at: category.updated_at, idempotency_key: idempotencyKey }),
  });
}
