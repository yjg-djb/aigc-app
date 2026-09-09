import type { PrivateResultRecord } from "./ai-private-result.ts";

export interface ConfirmedDisplaySource {
  readonly userId:string;readonly projectId:string;readonly generationId:string;
  /** Confirmed design snapshot with a short-lived reference to its authorized image. */
  readonly recordJson:string;
}
export interface DisplayPreparationRepository {
  resolve(userId:string,confirmationId:string):Promise<ConfirmedDisplaySource|null>;
}
export interface DisplayModelResolver {
  /** Resolve an approved system model or owned photo by ID, never a client URL. */
  resolve(userId:string,modelId:string):Promise<{readonly url:string;readonly expiresAt?:string}|null>;
}
export interface DisplayDesignAssetIssuer {
  /** Must issue a bounded, upstream-readable reference to this exact private object.
   * The issuer owns media authorization; HTTPS alone is not proof of ownership. */
  issue(result:PrivateResultRecord):Promise<{readonly url:string;readonly expiresAt:string}>;
}
