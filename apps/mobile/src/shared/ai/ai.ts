import { mobileApi } from "../api/mobileApi.ts";
import { createAiRepository } from "./aiRepository.ts";

export const aiRepository = createAiRepository(mobileApi);
