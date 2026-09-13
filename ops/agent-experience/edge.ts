import { remoteCandidateTlsOrigin, remoteCandidateProxyHeaders, REMOTE_CANDIDATE_SERVER_NAME } from "../../scripts/mobile-candidate-remote-tls-policy.ts";
import { runCandidateEdge } from "../mobile-candidate/edge-runtime.ts";
import { admitAiRoute } from "./edge-admission.ts";

await runCandidateEdge({ origin: remoteCandidateTlsOrigin, headers: remoteCandidateProxyHeaders,
  serverName: REMOTE_CANDIDATE_SERVER_NAME, agentRuntime: true, preserveStagingLoginImage: true, admit: admitAiRoute });
