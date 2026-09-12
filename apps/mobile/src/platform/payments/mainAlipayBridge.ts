import { requireOptionalNativeModule } from "expo";
import type { AlipayNativeBridge } from "./createAlipayCandidateAdapter.ts";

export interface MainAlipayBridge extends AlipayNativeBridge { configuration(): unknown }
// Module lookup and configuration read do not initialize AlipaySDK. Only explicit pay does.
export const mainAlipayBridge = requireOptionalNativeModule<MainAlipayBridge>("IdoAlipay");
