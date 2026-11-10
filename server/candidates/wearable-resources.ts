import type { AgentAppRuntimeOptions } from "./agent-app-runtime.ts";
import type { createVehicleProductResources } from "./vehicle-product-resources.ts";
import { createPostgresWearableSourceRepository } from "../storage/postgres/wearable-source-repository.ts";
import { createPostgresWearablePreparationSources } from "../storage/postgres/display-try-on-repository.ts";
import { createPostgresWearableSourceGrantRepository } from "../storage/postgres/wearable-source-grant-repository.ts";
import { createWearableMediaService } from "../orchestration/try-on-media-service.ts";
import { createSourceGrantService } from "../orchestration/try-on-source-grant-service.ts";
import { createWearablePreparationMedia } from "../orchestration/wearable-media-adapter.ts";
import { createWearablePreparationService } from "../orchestration/wearable-preparation-service.ts";

import { createDisplaySourcePreflight } from "../orchestration/display-source-preflight.ts";

/** Uses the same ownership-checked storage/catalog adapters as vehicle and clothing sources. */
export function createWearableResources(options:Parameters<typeof createVehicleProductResources>[0]):NonNullable<AgentAppRuntimeOptions["wearable"]> {
  const sources=createPostgresWearableSourceRepository(options.database,{vehicleProducts:true});
  const media=createWearableMediaService({...options,inspect:sources.inspect,issueSourceGrant:(...args)=>grants.issue(...args)});
  const grants=createSourceGrantService({repository:createPostgresWearableSourceGrantRepository(options.database),
    inspect:sources.inspect,readSource:media.readSource,ttlMs:options.ttlMs});
  const verifySources=createDisplaySourcePreflight({resolve:(user,item)=>sources.inspect(user,item.source,item.id),readSource:media.readSource});
  return Object.freeze({verifySources:(user,intent)=>verifySources(user,intent.items),preparation:createWearablePreparationService(createPostgresWearablePreparationSources(options.database),createWearablePreparationMedia(media,options.media)),
    sources:{list:sources.list,inspectView:sources.inspectView,readSource:media.readSource},grants,pruneGrants:grants.pruneExpired});
}
