import { requireOptionalNativeModule } from "expo";
import type { AlipayNativeBridge } from "./createAlipaySpikeAdapter.ts";

// Loading the owned module does not initialize PayTask or inspect installed wallets.
export const alipayNativeBridge = requireOptionalNativeModule<AlipayNativeBridge>("IdoAlipay");
