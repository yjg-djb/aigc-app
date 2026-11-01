import type { AccountErasureClaim } from "./account-erasure.ts";
import type { MaterialType } from "./creative-material.ts";
export interface AccountArtifactObject {
  readonly kind: "material" | "private_result" | "display_object";
  readonly id: string; readonly ownerId: string; readonly objectKey: string;
  readonly storageIdentity: string; readonly sourceSha256: string; readonly contentType: MaterialType;
}
/** This is the private-object domain receipt, never a whole-account or all-database completion receipt. */
export interface AccountArtifactProgress {
  readonly scope: "materials-and-private-result-objects";
  readonly complete: boolean; readonly objectsTotal: number; readonly objectsConfirmed: number;
  readonly nextCheckAt: string | null;
}
export interface AccountArtifactRepository {
  prepare(claim: AccountErasureClaim, stores: { readonly materials: readonly string[]; readonly privateResults: readonly string[] }): Promise<AccountArtifactProgress>;
  pending(claim: AccountErasureClaim, limit: number): Promise<readonly AccountArtifactObject[]>;
  acknowledge(claim: AccountErasureClaim, source: AccountArtifactObject): Promise<void>;
  finish(claim: AccountErasureClaim): Promise<AccountArtifactProgress>;
}
