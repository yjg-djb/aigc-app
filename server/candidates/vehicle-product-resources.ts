import { allowedMediaPathPrefix } from "../context/ai-media-path.ts";
import type { Database } from "../core/database.ts";
import type { PrivateResultReader } from "../context/ai-private-result.ts";
import type { AgentMediaRepository } from "../context/agent-app-media.ts";
import type { AgentAppRuntimeOptions } from "./agent-app-runtime.ts";
import type { createAgentMediaService } from "../orchestration/agent-app-media-service.ts";
import type { createTryOnPersonMediaService } from "../orchestration/try-on-person-media-service.ts";
import type { createTryOnCatalogImageReader } from "../integrations/try-on-catalog-image.ts";
import type { createDisplayVehicleReferenceService } from "../orchestration/display-vehicle-reference-service.ts";
import { createPostgresVehicleProductAdmissionRepository } from "../storage/postgres/vehicle-product-admission-repository.ts";
import { createPostgresTryOnSourceGrantRepository } from "../storage/postgres/try-on-source-grant-repository.ts";
import { createVehicleProductMediaService } from "../orchestration/try-on-media-service.ts";
import { createSourceGrantService } from "../orchestration/try-on-source-grant-service.ts";
import { createVehicleProductPreparationService } from "../orchestration/vehicle-product-preparation-service.ts";
import { tryOnError } from "../context/display-try-on.ts";

/** Explicit candidate assembly; caller must first verify schema, deletion, provider and release gates. */
export function createVehicleProductResources(options: { database: Database; storage: PrivateResultReader;
  media: ReturnType<typeof createAgentMediaService>; models: Pick<AgentMediaRepository, "model">;
  personal: ReturnType<typeof createTryOnPersonMediaService>; catalog: ReturnType<typeof createTryOnCatalogImageReader>;
  vehicles: ReturnType<typeof createDisplayVehicleReferenceService>; origin: string; pathPrefix: string; ttlMs: number;
}): NonNullable<AgentAppRuntimeOptions["vehicleProduct"]> {
  let origin: URL; try { origin = new URL(options.origin); } catch { throw tryOnError("AI_VEHICLE_PRODUCT_CONFIGURATION_INVALID", 500); }
  if (origin.protocol !== "https:" || origin.origin !== options.origin || origin.username || origin.password
    || !allowedMediaPathPrefix(options.origin, options.pathPrefix) || !Number.isSafeInteger(options.ttlMs)
    || options.ttlMs < 1000 || options.ttlMs > 3600_000) throw tryOnError("AI_VEHICLE_PRODUCT_CONFIGURATION_INVALID", 500);
  const repository = createPostgresVehicleProductAdmissionRepository(options.database);
  const inspect = (user: string, source: "work" | "favorite" | "cart", id: string) => repository.resolve(user, { source, id });
  const imageMedia = createVehicleProductMediaService({ inspect, storage: options.storage, media: options.media, models: options.models,
    personal: options.personal, catalog: options.catalog, origin: options.origin, pathPrefix: options.pathPrefix, ttlMs: options.ttlMs,
    issueSourceGrant: (...args) => grants.issue(...args) });
  const grants = createSourceGrantService({ repository: createPostgresTryOnSourceGrantRepository(options.database,"vehicle_product_v1"), inspect,
    readSource: imageMedia.readSource, ttlMs: options.ttlMs });
  return Object.freeze({ preparation: createVehicleProductPreparationService(repository, { source: imageMedia.materialize }, options.vehicles),
    sources: { resolve: repository.resolve, readSource: imageMedia.readSource }, grants, pruneGrants: grants.pruneExpired });
}
