import { MobileApiError } from "../../platform/network/apiError.ts";

/** Capture JSON data before an async boundary, without retaining caller-owned objects. */
export function captureCommerceSnapshot<T>(value: T): T {
  const ancestors = new Set<object>();
  let nodes = 0;
  function invalid(): never {
    throw new MobileApiError({ kind: "configuration", code: "CHECKOUT_SNAPSHOT_INVALID", message: "结算内容无法安全保存为本次快照，请重新选择商品与地址。" });
  }
  function copy(source: unknown, depth: number): unknown {
    if (++nodes > 20_000 || depth > 32) return invalid();
    if (source === null || typeof source === "string" || typeof source === "boolean") return source;
    if (typeof source === "number") return Number.isFinite(source) ? source : invalid();
    if (typeof source !== "object" || ancestors.has(source)) return invalid();
    ancestors.add(source);
    let result: unknown;
    if (Array.isArray(source)) {
      result = Object.freeze(Array.from(source, item => copy(item, depth + 1)));
    } else {
      if (![Object.prototype, null].includes(Object.getPrototypeOf(source))) return invalid();
      const descriptors = Object.getOwnPropertyDescriptors(source);
      if (Reflect.ownKeys(source).some(key => typeof key !== "string")) return invalid();
      result = Object.freeze(Object.fromEntries(Object.entries(descriptors).map(([key, descriptor]) => {
        if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) return invalid();
        return [key, copy(descriptor.value, depth + 1)];
      })));
    }
    ancestors.delete(source);
    return result;
  }
  const result = copy(value, 0);
  if (JSON.stringify(result).length > 256_000) return invalid();
  return result as T;
}

/** Compare money in minor units, allowing only floating point representation noise. */
export function checkoutMoneyMinor(value: number | null): number | null {
  if (value === null || !Number.isFinite(value) || value < 0) return null;
  const scaled = value * 100, minor = Math.round(scaled);
  return Number.isSafeInteger(minor) && Math.abs(scaled - minor) < 0.000001 ? minor : null;
}
