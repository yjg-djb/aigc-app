import type { AccountErasureClaim } from "./account-erasure.ts";
import type { DesignerDeliveryCopy } from "./designer-delivery-copy.ts";

/** Narrow capability, never provided to ordinary private-result cleanup or an HTTP route. */
export interface UnusedDesignerCopyCleaner {
  readonly storageIdentity?: string;
  removeUnusedDesignerCopy(copy: DesignerDeliveryCopy, signal: AbortSignal): Promise<{
    readonly objectKey: string; readonly outcome: "absence_observed";
  }>;
}
export interface AccountPurchaseObject {
  readonly copy: DesignerDeliveryCopy;
  readonly sourceSha256: string;
}
export interface AccountPurchaseProgress {
  readonly scope: "unused-designer-purchase-sources";
  readonly complete: boolean;
  readonly removedVersions: number;
  /** Actual order references stay intact and require the separate transaction retention path. */
  readonly retainedVersions: number;
  readonly objectsConfirmed: number;
  readonly nextCheckAt: string | null;
}
export interface AccountPurchaseErasureRepository {
  prepare(claim: AccountErasureClaim, originalStorageIdentities: readonly string[]): Promise<AccountPurchaseProgress>;
  pending(claim: AccountErasureClaim): Promise<readonly AccountPurchaseObject[]>;
  acknowledge(claim: AccountErasureClaim, object: AccountPurchaseObject): Promise<void>;
  finish(claim: AccountErasureClaim): Promise<AccountPurchaseProgress>;
}
