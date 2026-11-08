import type { TryOnResolvedSource } from "./display-try-on.ts";
import type { PrivateResultRecord } from "./ai-private-result.ts";
import type { WearableIntent, WearableOverallRecord, WearableSlot } from "./wearable-display.ts";

/** Source port of the wearable preparation service, implemented by the PostgreSQL repositories (storage). */
export type WearableResolvedSource = Omit<TryOnResolvedSource, "slot"> & { readonly slot: WearableSlot };
export interface WearablePreparationSources {
  /** Rechecks the persisted admission and all locked source snapshots. */
  admitted(userId: string, generationId: string): Promise<readonly WearableResolvedSource[]>;
  resolve(userId: string, item: WearableIntent["items"][number]): Promise<WearableResolvedSource>;
  /** Returns only an owned, unexpired private result with its authoritative parent snapshot. */
  overall(userId: string, generationId: string): Promise<{ readonly record: WearableOverallRecord; readonly asset: PrivateResultRecord }>;
}
