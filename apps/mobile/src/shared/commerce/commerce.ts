import { mobileApi } from "../api/mobileApi.ts";
import { createCommerceRepository } from "./commerceRepository.ts";

export const commerceRepository = createCommerceRepository(mobileApi);
