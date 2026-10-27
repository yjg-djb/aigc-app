const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** A store presentation identity publishes for exactly one store (creation payload written by the
 * staging sharing import); the APP then opens that store's page instead of a creator page. */
export function publisherStore(userId: string, payload: unknown): string | null {
  const value = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
  const store = value.publisherStoreId;
  return value.publisherType === "store" && value.publisherProfileId === userId && typeof store === "string" && UUID.test(store) ? store : null;
}
