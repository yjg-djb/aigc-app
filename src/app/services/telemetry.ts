export type ClientMetricName =
  | "api_latency"
  | "cls"
  | "fcp"
  | "frontend_error"
  | "interaction_latency"
  | "lcp"
  | "resource_error"
  | "ttfb"
  | "unhandled_rejection";

export type ClientRouteGroup =
  | "auth"
  | "checkout"
  | "create"
  | "display"
  | "home"
  | "market"
  | "merchant"
  | "order_detail"
  | "platform"
  | "product_detail"
  | "profile"
  | "unknown";

type ApiOutcome = "client_error" | "network_error" | "server_error" | "success";
type ApiSurface =
  | "account"
  | "after_sales"
  | "ai"
  | "catalog"
  | "checkout"
  | "content"
  | "discovery"
  | "library"
  | "market"
  | "merchant"
  | "notifications"
  | "orders"
  | "platform"
  | "settlements"
  | "unknown";

export type ClientTelemetryEvent = {
  name:ClientMetricName;
  route_group:ClientRouteGroup;
  value:number;
  api_surface?:ApiSurface;
  outcome?:ApiOutcome;
};

type TelemetryConfiguration = {
  enabled:boolean;
  endpoint:string;
  flushIntervalMs?:number;
};

type LayoutShiftPerformanceEntry = PerformanceEntry & {
  hadRecentInput?:boolean;
  value?:number;
};

type EventTimingPerformanceEntry = PerformanceEntry & {
  duration:number;
  interactionId?:number;
};

const MAX_QUEUE_SIZE = 100;
const MAX_BATCH_SIZE = 20;
const DEFAULT_FLUSH_INTERVAL_MS = 10000;
const queue:ClientTelemetryEvent[] = [];

let configuration:TelemetryConfiguration = {
  enabled:false,
  endpoint:"/api/telemetry/client",
};
let flushTimer:number | null = null;
let initialized = false;

function roundedMetric(value:number) {
  return Math.round(Math.max(0, value) * 1000) / 1000;
}

function scheduleFlush() {
  if (!configuration.enabled || flushTimer !== null || typeof window === "undefined") return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushClientTelemetry();
  }, configuration.flushIntervalMs || DEFAULT_FLUSH_INTERVAL_MS);
}

export function configureClientTelemetry(next:TelemetryConfiguration) {
  configuration = {
    enabled:Boolean(next.enabled),
    endpoint:String(next.endpoint || "/api/telemetry/client"),
    flushIntervalMs:Math.min(
      60000,
      Math.max(1000, Number(next.flushIntervalMs || DEFAULT_FLUSH_INTERVAL_MS)),
    ),
  };
}

export function clientRouteGroup(
  locationLike:Pick<Location,"pathname" | "search"> = window.location,
):ClientRouteGroup {
  if (locationLike.pathname !== "/") return "unknown";
  const params = new URLSearchParams(locationLike.search);
  const view = params.get("view");
  const tab = params.get("tab");
  if (view === "merchant") return "merchant";
  if (view === "platform") return "platform";
  if (view === "checkout") return "checkout";
  if (view === "order") return "order_detail";
  if (view === "product") return "product_detail";
  if (tab === "create") return "create";
  if (tab === "display") return "display";
  if (tab === "market") return "market";
  if (tab === "profile") return "profile";
  if (!tab || tab === "home") return "home";
  return "unknown";
}

export function apiSurface(path:string):ApiSurface {
  const pathname = String(path || "").split(/[?#]/u, 1)[0];
  if (/^\/api\/admin\//u.test(pathname)) return "platform";
  if (/^\/api\/merchant\//u.test(pathname)) return "merchant";
  if (/^\/api\/after-sales(?:\/|$)/u.test(pathname)) return "after_sales";
  if (/^\/api\/account(?:\/|$)/u.test(pathname)) return "account";
  if (/^\/api\/ai(?:\/|$)/u.test(pathname)) return "ai";
  if (/^\/api\/(?:checkout|addresses)(?:\/|$)/u.test(pathname)) return "checkout";
  if (/^\/api\/(?:orders|fulfillments)(?:\/|$)/u.test(pathname)) return "orders";
  if (/^\/api\/(?:catalog|products|favorites|cart)(?:\/|$)/u.test(pathname)) return "catalog";
  if (/^\/api\/(?:content|publications|comments)(?:\/|$)/u.test(pathname)) return "content";
  if (/^\/api\/(?:discovery|search)(?:\/|$)/u.test(pathname)) return "discovery";
  if (/^\/api\/market(?:\/|$)/u.test(pathname)) return "market";
  if (/^\/api\/notifications(?:\/|$)/u.test(pathname)) return "notifications";
  if (/^\/api\/settlements(?:\/|$)/u.test(pathname)) return "settlements";
  if (/^\/api\/library(?:\/|$)/u.test(pathname)) return "library";
  return "unknown";
}

export function recordClientMetric(event:ClientTelemetryEvent) {
  if (!configuration.enabled) return;
  queue.push({
    name:event.name,
    route_group:event.route_group,
    value:roundedMetric(event.value),
    ...(event.name === "api_latency"
      ? {
          api_surface:event.api_surface || "unknown",
          outcome:event.outcome || "success",
        }
      : {}),
  });
  if (queue.length > MAX_QUEUE_SIZE) queue.splice(0, queue.length - MAX_QUEUE_SIZE);
  if (queue.length >= MAX_BATCH_SIZE) void flushClientTelemetry();
  else scheduleFlush();
}

export function recordApiMetric(path:string, durationMs:number, status:number) {
  const outcome:ApiOutcome = status === 0
    ? "network_error"
    : status >= 500
      ? "server_error"
      : status >= 400
        ? "client_error"
        : "success";
  recordClientMetric({
    name:"api_latency",
    route_group:clientRouteGroup(),
    api_surface:apiSurface(path),
    outcome,
    value:durationMs,
  });
}

export function recordClientError(
  name:"frontend_error" | "resource_error" | "unhandled_rejection",
) {
  recordClientMetric({
    name,
    route_group:clientRouteGroup(),
    value:1,
  });
}

export async function flushClientTelemetry() {
  if (!configuration.enabled || !queue.length || typeof fetch === "undefined") return;
  const events = queue.splice(0, MAX_BATCH_SIZE);
  try {
    await fetch(configuration.endpoint, {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ schema_version:1,events }),
      credentials:"omit",
      cache:"no-store",
      keepalive:true,
    });
  } catch {
    // Telemetry must never block the application or create an unbounded retry queue.
  }
  if (queue.length) scheduleFlush();
}

function observeEntryType(
  type:string,
  callback:(entry:PerformanceEntry)=>void,
) {
  if (typeof PerformanceObserver === "undefined") return null;
  if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return null;
  try {
    const observer = new PerformanceObserver(list => {
      list.getEntries().forEach(callback);
    });
    observer.observe({ type,buffered:true });
    return observer;
  } catch {
    return null;
  }
}

export function initializeClientTelemetry() {
  if (initialized || !configuration.enabled || typeof window === "undefined") return;
  initialized = true;
  const routeGroup = clientRouteGroup();
  let largestContentfulPaint = 0;
  let cumulativeLayoutShift = 0;
  let longestInteraction = 0;
  let finalized = false;

  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (navigation) {
    recordClientMetric({
      name:"ttfb",
      route_group:routeGroup,
      value:navigation.responseStart - navigation.startTime,
    });
  }
  const firstContentfulPaint = performance.getEntriesByName("first-contentful-paint")[0];
  if (firstContentfulPaint) {
    recordClientMetric({
      name:"fcp",
      route_group:routeGroup,
      value:firstContentfulPaint.startTime,
    });
  } else {
    observeEntryType("paint", entry => {
      if (entry.name === "first-contentful-paint") {
        recordClientMetric({
          name:"fcp",
          route_group:routeGroup,
          value:entry.startTime,
        });
      }
    });
  }

  const observers = [
    observeEntryType("largest-contentful-paint", entry => {
      largestContentfulPaint = Math.max(largestContentfulPaint, entry.startTime);
    }),
    observeEntryType("layout-shift", entry => {
      const layoutShift = entry as LayoutShiftPerformanceEntry;
      if (!layoutShift.hadRecentInput) cumulativeLayoutShift += layoutShift.value || 0;
    }),
    observeEntryType("event", entry => {
      const eventTiming = entry as EventTimingPerformanceEntry;
      if ((eventTiming.interactionId || 0) > 0) {
        longestInteraction = Math.max(longestInteraction, eventTiming.duration);
      }
    }),
  ].filter(Boolean) as PerformanceObserver[];

  const finalize = () => {
    if (finalized) return;
    finalized = true;
    if (largestContentfulPaint > 0) {
      recordClientMetric({ name:"lcp",route_group:routeGroup,value:largestContentfulPaint });
    }
    recordClientMetric({ name:"cls",route_group:routeGroup,value:cumulativeLayoutShift });
    if (longestInteraction > 0) {
      recordClientMetric({
        name:"interaction_latency",
        route_group:routeGroup,
        value:longestInteraction,
      });
    }
    observers.forEach(observer => observer.disconnect());
    void flushClientTelemetry();
  };

  window.addEventListener("error", event => {
    const target = event.target;
    if (target instanceof HTMLImageElement
      || target instanceof HTMLScriptElement
      || target instanceof HTMLLinkElement) {
      recordClientError("resource_error");
      return;
    }
    recordClientError("frontend_error");
  }, true);
  window.addEventListener("unhandledrejection", () => {
    recordClientError("unhandled_rejection");
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") finalize();
  });
  window.addEventListener("pagehide", finalize, { once:true });
}

export function telemetryQueueForTests() {
  return queue.map(event => ({ ...event }));
}

export function resetClientTelemetryForTests() {
  queue.splice(0, queue.length);
  if (flushTimer !== null && typeof window !== "undefined") window.clearTimeout(flushTimer);
  flushTimer = null;
  initialized = false;
  configuration = { enabled:false,endpoint:"/api/telemetry/client" };
}
