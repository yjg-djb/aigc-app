const PROVIDER_CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,62}$/u;

// Real provider adapters are intentionally registered only after their
// credential, timeout and response-verification contracts have been reviewed.
// The durable outbox can exist safely while this registry remains empty.
const ADAPTER_FACTORIES = Object.freeze({});

export const SUPPORTED_ALERT_DELIVERY_PROVIDERS = Object.freeze(
  Object.keys(ADAPTER_FACTORIES),
);

export function resolveAlertDeliveryAdapter(
  environment = process.env,
  dependencies = {},
) {
  const providerCode = String(
    environment.ALERT_DELIVERY_PROVIDER || "not-configured",
  ).trim().toLowerCase();
  const factory = ADAPTER_FACTORIES[providerCode];
  if (!PROVIDER_CODE_PATTERN.test(providerCode) || !factory) {
    return {
      providerCode,
      adapterAvailable:false,
      configured:false,
      adapter:null,
      message:"外部告警供应商适配器尚未配置。",
    };
  }

  const resolved = factory({ environment,dependencies });
  return {
    providerCode,
    adapterAvailable:true,
    configured:resolved?.configured === true,
    adapter:resolved?.configured === true ? resolved.adapter : null,
    message:resolved?.configured === true
      ? "外部告警投递适配器已就绪。"
      : "外部告警投递适配器缺少服务端配置。",
  };
}
