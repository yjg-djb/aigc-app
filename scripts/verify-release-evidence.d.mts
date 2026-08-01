export interface ReleaseEvidenceValidation{readonly ok:boolean;readonly errors:string[];}
export function validateReleaseEvidence(value:unknown):ReleaseEvidenceValidation;
