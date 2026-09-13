/** Only SQL identifiers and bound parameter expressions supplied by repository code. */
export function storeAccountPredicate(independent: boolean, store: string, owner: string, actor: string): string {
  return independent ? `management_store_can_access(${actor},${store})` : `${owner}=${actor}`;
}
