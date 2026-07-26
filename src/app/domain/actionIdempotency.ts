export type ActionAttempt = {
  identity: string;
  idempotencyKey: string;
};

type KeyFactory = () => string;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .filter(key => record[key] !== undefined)
      .map(key => [key, canonicalize(record[key])]),
  );
}

export function createActionIdempotencyStore(
  createKey: KeyFactory = () => crypto.randomUUID(),
) {
  const attempts = new Map<string, string>();

  return {
    begin(scope: string, targetId: string, payload: unknown): ActionAttempt {
      const identity = JSON.stringify(canonicalize({ payload, scope, targetId }));
      const existingKey = attempts.get(identity);
      if (existingKey) return { identity, idempotencyKey: existingKey };
      const idempotencyKey = createKey();
      attempts.set(identity, idempotencyKey);
      return { identity, idempotencyKey };
    },

    complete(attempt: ActionAttempt) {
      if (attempts.get(attempt.identity) === attempt.idempotencyKey) {
        attempts.delete(attempt.identity);
      }
    },
  };
}
