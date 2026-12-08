import type { Material } from "./creative-material.ts";
import type { PrivateResultRecord } from "./ai-private-result.ts";

export type DesignerReferenceSource =
  | { readonly kind: "catalog"; readonly productId: string; readonly storeId: string; readonly address: string }
  | { readonly kind: "material"; readonly material: Material }
  | { readonly kind: "design"; readonly record: PrivateResultRecord };
export interface DesignerReferenceGrant {
  readonly owner: string; readonly generationId: string; readonly source: DesignerReferenceSource;
  readonly sha256: string; readonly contentType: "image/png" | "image/jpeg" | "image/webp";
  readonly byteLength: number; readonly expiresAt: string;
  readonly urlPrefix: string;
}
export interface DesignerReferenceRepository {
  selectedSources?(owner: string, generationId: string): Promise<readonly DesignerReferenceSource[] | null>;
  /** Reads only a live token and rechecks its exact source and job in the database. */
  currentGrant?(tokenHash: string): Promise<DesignerReferenceGrant | null>;
  resolveMaterials?(owner: string, generationId: string): Promise<readonly DesignerReferenceSource[]>;
  resolve(owner: string, generationId: string): Promise<DesignerReferenceSource | null>;
  save(tokenHash: string, grant: DesignerReferenceGrant): Promise<void>;
  find(tokenHash: string): Promise<DesignerReferenceGrant | null>;
  prune(): Promise<number>;
}
