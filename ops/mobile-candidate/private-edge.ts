import { candidateProxyHeaders, candidateTlsOrigin } from "../../scripts/mobile-candidate-tls-policy.ts";
import { runCandidateEdge } from "./edge-runtime.ts";

await runCandidateEdge({ origin: candidateTlsOrigin, headers: candidateProxyHeaders });
