const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** A store presentation identity's store, as resolved by presentationStoreSql (system-bound, never the
 * editable payload); the APP then opens that store's page instead of a creator page. */
export function authorStore(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}
