import { mobileApi } from "./mobileApi.ts";
import { createRuntimeReadinessRepository } from "./runtimeReadinessRepository.ts";

export const runtimeReadinessRepository = createRuntimeReadinessRepository(mobileApi);
