export const PRIVATE_OPERATIONS_CANDIDATE_SCHEMA: "0102_ai_private_storage_identity_candidate";
export interface PrivateOperationsCandidateConfiguration { readonly submissionScope: string }
export function validatePrivateOperationsCandidateEnvironment(
  environment?: Readonly<Record<string, string | undefined>>,
  requested?: unknown,
  bootstrapEnvironment?: Readonly<Record<string, string | undefined>>,
): Readonly<PrivateOperationsCandidateConfiguration>;
