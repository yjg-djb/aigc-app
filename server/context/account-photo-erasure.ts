import type { AccountErasureClaim } from "./account-erasure.ts";

/** Only the two exact private-photo keys captured from their original immutable database source. */
export interface AccountPhotoErasureObject {
  readonly photoId: string;
  readonly ownerId: string;
  readonly kind: "original" | "quarantine";
  readonly objectKey: string;
  readonly storageIdentity: string;
  readonly sourceSha256: string;
}
export interface AccountPhotoErasureProgress {
  readonly complete: boolean;
  readonly photos: number;
  readonly objectsConfirmed: number;
  readonly objectsTotal: number;
  readonly nextCheckAt: string | null;
}
export interface AccountPhotoErasureRepository {
  prepare(claim: AccountErasureClaim, originalStorageIdentities: readonly string[]): Promise<AccountPhotoErasureProgress>;
  pending(claim: AccountErasureClaim, limit: number): Promise<readonly AccountPhotoErasureObject[]>;
  acknowledge(claim: AccountErasureClaim, object: AccountPhotoErasureObject): Promise<void>;
  finish(claim: AccountErasureClaim): Promise<AccountPhotoErasureProgress>;
}
