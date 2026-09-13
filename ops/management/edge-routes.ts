import { candidateProxyRoute, CANDIDATE_AUTH_PREFIX } from '../../scripts/mobile-candidate-tls-policy.ts';

/** Management adds exactly two public realms; all existing APP/Agent routes retain their policy. */
export function managementProxyRoute(raw: string, id: string, agentRuntime = false): ReturnType<typeof candidateProxyRoute> {
  for (const domain of ['store', 'platform']) {
    const prefix = `${CANDIDATE_AUTH_PREFIX}/realms/ido-${domain}/`;
    if (raw.startsWith(prefix)) {
      // Reuse the original parser's complete path validation before preserving the real realm.
      candidateProxyRoute(raw.replace(prefix, `${CANDIDATE_AUTH_PREFIX}/realms/ido-candidate-${id}/`), id, agentRuntime);
      return { service: 'identity', path: raw };
    }
  }
  return candidateProxyRoute(raw, id, agentRuntime);
}
