import type { IncomingMessage } from "node:http";
import type { RateLimitIdentity } from "./request-security.ts";

type IdentityOutcome<T> = { readonly ok: true; readonly principal: T } | { readonly ok: false; readonly error: unknown };

/** Share one verified outcome within a request, including failures, without caching across requests.
 * Public routes stay public; protected routes must still call authenticate and receive the original failure. */
export function createRequestIdentityResolver<T extends RateLimitIdentity>(
  loadIdentity: (request: IncomingMessage) => Promise<T>,
) {
  const outcomes = new WeakMap<IncomingMessage, { binding: string; outcome: Promise<IdentityOutcome<T>> }>();
  function resolve(request: IncomingMessage): Promise<IdentityOutcome<T>> {
    // Do not reuse an identity if a dispatcher rewrites the route, realm or credentials.
    const binding = JSON.stringify([request.method, request.url, request.headers.authorization, request.headers["x-ido-identity-scope"]]);
    const cached = outcomes.get(request);
    if (cached?.binding === binding) return cached.outcome;
    const outcome = Promise.resolve().then(() => loadIdentity(request)).then(
      (principal): IdentityOutcome<T> => ({ ok: true, principal }),
      (error: unknown): IdentityOutcome<T> => ({ ok: false, error }),
    );
    outcomes.set(request, { binding, outcome });
    return outcome;
  }
  return {
    async authenticate(request: IncomingMessage): Promise<T> {
      const outcome = await resolve(request);
      if (!outcome.ok) throw outcome.error;
      return outcome.principal;
    },
    async resolveRateLimitIdentity(request: IncomingMessage): Promise<T | null> {
      if (!request.headers.authorization) return null;
      const outcome = await resolve(request);
      // This is optional rate accounting, never permission to enter an authenticated route.
      return outcome.ok ? outcome.principal : null;
    },
  };
}
