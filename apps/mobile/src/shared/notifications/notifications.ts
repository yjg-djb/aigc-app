import { mobileApi } from "../api/mobileApi.ts";
import { createMobileNotificationRepository } from "./notificationRepository.ts";

export const notifications=createMobileNotificationRepository(mobileApi);
