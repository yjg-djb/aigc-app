import { apiRequest } from "./api/client";
import type { ClientRouteGroup } from "./telemetry";

export type ClientConversionEventName =
  | "template_impression"
  | "creation_started"
  | "cart_item_added"
  | "checkout_started";

export type ConversionSourceGroup =
  | "cart"
  | "catalog"
  | "checkout"
  | "creation"
  | "discovery"
  | "product_detail"
  | "unknown";

export type ClientConversionEvent = {
  name:ClientConversionEventName;
  route_group:ClientRouteGroup;
  source_group:ConversionSourceGroup;
  quantity?:number;
};

type PublicConversionEvent = Required<ClientConversionEvent>;
type ConsentListener = () => void;

const MAX_QUEUE_SIZE = 60;
const MAX_BATCH_SIZE = 20;
const DEFAULT_FLUSH_INTERVAL_MS = 10000;
const queue:PublicConversionEvent[] = [];
const consentListeners = new Set<ConsentListener>();

let consentEnabled = false;
let flushTimer:number | null = null;

function normalizedQuantity(event:ClientConversionEvent) {
  if (event.name !== "template_impression") return 1;
  return Math.min(50, Math.max(1, Math.trunc(Number(event.quantity || 1))));
}

function clearFlushTimer() {
  if (flushTimer === null || typeof window === "undefined") return;
  window.clearTimeout(flushTimer);
  flushTimer = null;
}

function scheduleFlush() {
  if (!consentEnabled || flushTimer !== null || typeof window === "undefined") return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushConversionFunnel();
  }, DEFAULT_FLUSH_INTERVAL_MS);
}

export function conversionFunnelConsentSnapshot() {
  return consentEnabled;
}

export function subscribeConversionFunnelConsent(listener:ConsentListener) {
  consentListeners.add(listener);
  return () => {
    consentListeners.delete(listener);
  };
}

export function setConversionFunnelConsent(enabled:boolean) {
  const next = Boolean(enabled);
  if (!next) {
    queue.splice(0);
    clearFlushTimer();
  }
  if (next === consentEnabled) return;
  consentEnabled = next;
  consentListeners.forEach(listener => listener());
}

export function recordConversionEvent(event:ClientConversionEvent) {
  if (!consentEnabled) return;
  queue.push({
    name:event.name,
    route_group:event.route_group,
    source_group:event.source_group,
    quantity:normalizedQuantity(event),
  });
  if (queue.length > MAX_QUEUE_SIZE) {
    queue.splice(0, queue.length - MAX_QUEUE_SIZE);
  }
  if (queue.length >= MAX_BATCH_SIZE) void flushConversionFunnel();
  else scheduleFlush();
}

export async function flushConversionFunnel() {
  if (!consentEnabled || !queue.length) return;
  const events = queue.splice(0, MAX_BATCH_SIZE);
  try {
    await apiRequest<{ accepted:number }>("/api/telemetry/funnel", {
      method:"POST",
      body:JSON.stringify({ schema_version:1,events }),
    });
  } catch {
    // Analytics must never block an app action or grow an unbounded retry
    // queue. The authenticated account's consent is rechecked by the server.
  }
  if (queue.length) scheduleFlush();
}

export function conversionFunnelQueueForTests() {
  return queue.map(event => ({ ...event }));
}

export function resetConversionFunnelForTests() {
  queue.splice(0);
  clearFlushTimer();
  consentEnabled = false;
  consentListeners.clear();
}
