import type { IncomingHttpHeaders } from "node:http";
import { candidateForwardingHeaders } from "./mobile-candidate-forwarding-headers.ts";

export const REMOTE_CANDIDATE_ORIGIN = "https://staging.fcztcx.com";
export const REMOTE_CANDIDATE_SERVER_NAME = "staging.fcztcx.com";
export function remoteCandidateTlsOrigin(value: string) {
  if (value !== REMOTE_CANDIDATE_ORIGIN) throw Error("CANDIDATE_REMOTE_TLS_ORIGIN_INVALID");
  return new URL(REMOTE_CANDIDATE_ORIGIN);
}
export function remoteCandidateProxyHeaders(input: IncomingHttpHeaders, origin: string) {
  return candidateForwardingHeaders(input, remoteCandidateTlsOrigin(origin));
}
