import { remoteCandidateTlsOrigin, remoteCandidateProxyHeaders, REMOTE_CANDIDATE_SERVER_NAME } from "../../scripts/mobile-candidate-remote-tls-policy.ts";
import { runCandidateEdge } from "./edge-runtime.ts";

await runCandidateEdge({ origin: remoteCandidateTlsOrigin, headers: remoteCandidateProxyHeaders, serverName: REMOTE_CANDIDATE_SERVER_NAME });
