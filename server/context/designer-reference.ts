import type { PrivateResultRecord } from "./ai-private-result.ts";

export type DesignerReferenceSource =
  | { readonly kind: "catalog"; readonly productId: string; readonly storeId: string; readonly address: string }
  | { readonly kind: "design"; readonly record: PrivateResultRecord };
export interface DesignerReferenceGrant {
  readonly owner: string; readonly generationId: string; readonly source: DesignerReferenceSource;
  readonly sha256: string; readonly contentType: "image/png" | "image/jpeg" | "image/webp";
  readonly byteLength: number; readonly expiresAt: string;
  readonly urlPrefix: string;
}
export interface DesignerReferenceRepository {
  resolve(owner: string, generationId: string): Promise<DesignerReferenceSource | null>;
  save(tokenHash: string, grant: DesignerReferenceGrant): Promise<void>;
  find(tokenHash: string): Promise<DesignerReferenceGrant | null>;
  prune(): Promise<number>;
}
