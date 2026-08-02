export type SyncableCatalogItem = {
  id: number;
  remoteId?: string;
};

/**
 * Cloud records are authoritative for products that exist in the remote catalog.
 * Demo/local-only products remain on the device because they cannot be represented
 * by a PostgreSQL product UUID yet.
 */
export function mergeCloudProductIds(
  currentIds: number[],
  remoteProductIds: string[],
  catalog: readonly SyncableCatalogItem[],
) {
  const catalogById = new Map(catalog.map(item => [item.id, item]));
  const localIdByRemoteId = new Map(
    catalog
      .filter((item): item is SyncableCatalogItem & { remoteId: string } => Boolean(item.remoteId))
      .map(item => [item.remoteId, item.id]),
  );
  const localOnlyIds = currentIds.filter(id => !catalogById.get(id)?.remoteId);
  const cloudIds = remoteProductIds
    .map(remoteId => localIdByRemoteId.get(remoteId))
    .filter((id): id is number => typeof id === "number");

  return [...new Set([...cloudIds, ...localOnlyIds])];
}
