import type { DesignerDeliveryCopy } from "./designer-delivery-copy.ts";
export interface RetentionExpiryClaim {
 readonly requestId:string;readonly ownerId:string;readonly versionId:string;readonly token:string;
 readonly copy:DesignerDeliveryCopy;readonly needsNativeProof:boolean;readonly retainUntil:string;
}
export interface RetentionExpiryRepository {
 claim(originalStorageIds:readonly string[]):Promise<readonly RetentionExpiryClaim[]>;
 acknowledge(claim:RetentionExpiryClaim):Promise<void>;
 finish(claim:RetentionExpiryClaim):Promise<boolean>;
 fail(claim:RetentionExpiryClaim):Promise<void>;
 expireContacts():Promise<number>;
 status():Promise<{readonly remainingExpiredCopies:number;readonly remainingExpiredContactRecords:number;readonly reviewRequired:number;readonly nextCheckAt:string|null}>;
}
