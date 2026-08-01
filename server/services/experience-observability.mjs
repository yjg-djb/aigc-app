const MAX_BATCH_SIZE = 20;
const RETENTION_MS = 15 * 60 * 1000;
const MAX_RETAINED_EVENTS = 5000;

const METRIC_NAMES = new Set([
  "api_latency",
  "cls",
  "fcp",
  "frontend_error",
  "interaction_latency",
  "lcp",
  "resource_error",
  "ttfb",
  "unhandled_rejection",
]);

const ROUTE_GROUPS = new Set([
  "auth",
  "checkout",
  "create",
  "display",
  "home",
  "market",
  "merchant",
  "order_detail",
  "platform",
  "product_detail",
  "profile",
  "unknown",
]);

const API_SURFACES = new Set([
  "account",
  "after_sales",
  "ai",
  "catalog",
  "checkout",
  "content",
  "discovery",
  "library",
  "market",
  "merchant",
  "notifications",
  "orders",
  "platform",
  "settlements",
  "unknown",
]);

const OUTCOMES = new Set([
  "client_error",
  "network_error",
  "server_error",
  "success",
]);

const ERROR_METRICS = new Set([
  "frontend_error",
  "resource_error",
  "unhandled_rejection",
]);

const THRESHOLDS = Object.freeze({
  api_latency:[1000, 2500],
  cls:[0.1, 0.25],
  fcp:[1800, 3000],
  interaction_latency:[200, 500],
  lcp:[2500, 4000],
  ttfb:[800, 1800],
});

const retainedEvents = [];

const EMPTY_METRIC_SUMMARY = Object.freeze({
  sampleCount:0,
  p75:null,
  p95:null,
  good:0,
  needsImprovement:0,
  poor:0,
});

const EMPTY_OPERATIONAL_SUMMARY = Object.freeze({
  workers:{ freshCount:0,staleCount:0 },
  aiQueue:{ queuedCount:0,oldestQueuedSeconds:0 },
  creditReservations:{ reservedCount:0,staleCount:0 },
  afterSales:{ backlogCount:0,oldestSeconds:0 },
  refunds:{ processingCount:0,staleCount:0,failed24h:0 },
  catalogTasks:{ activeCount:0,failed24h:0 },
});

function telemetryError(message) {
  return Object.assign(new Error(message), {
    statusCode:400,
    code:"CLIENT_TELEMETRY_INVALID",
  });
}

function boundedNumber(value, minimum, maximum, label) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw telemetryError(`${label}超出允许范围`);
  }
  return Math.round(parsed * 1000) / 1000;
}

function percentile(values, percentileValue) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.max(
    0,
    Math.min(sorted.length - 1, Math.ceil(percentileValue * sorted.length) - 1),
  );
  return sorted[index];
}

function finiteNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function nullableNumber(value) {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function normalizeMetricSummary(candidate) {
  if (!candidate || typeof candidate !== "object") {
    return { ...EMPTY_METRIC_SUMMARY };
  }
  return {
    sampleCount:Math.round(finiteNumber(candidate.sampleCount)),
    p75:nullableNumber(candidate.p75),
    p95:nullableNumber(candidate.p95),
    good:Math.round(finiteNumber(candidate.good)),
    needsImprovement:Math.round(finiteNumber(candidate.needsImprovement)),
    poor:Math.round(finiteNumber(candidate.poor)),
  };
}

function normalizeOperationalSummary(candidate) {
  const source = candidate && typeof candidate === "object" ? candidate : {};
  return {
    workers:{
      freshCount:Math.round(finiteNumber(source.workers?.freshCount)),
      staleCount:Math.round(finiteNumber(source.workers?.staleCount)),
    },
    aiQueue:{
      queuedCount:Math.round(finiteNumber(source.aiQueue?.queuedCount)),
      oldestQueuedSeconds:finiteNumber(source.aiQueue?.oldestQueuedSeconds),
    },
    creditReservations:{
      reservedCount:Math.round(finiteNumber(source.creditReservations?.reservedCount)),
      staleCount:Math.round(finiteNumber(source.creditReservations?.staleCount)),
    },
    afterSales:{
      backlogCount:Math.round(finiteNumber(source.afterSales?.backlogCount)),
      oldestSeconds:finiteNumber(source.afterSales?.oldestSeconds),
    },
    refunds:{
      processingCount:Math.round(finiteNumber(source.refunds?.processingCount)),
      staleCount:Math.round(finiteNumber(source.refunds?.staleCount)),
      failed24h:Math.round(finiteNumber(source.refunds?.failed24h)),
    },
    catalogTasks:{
      activeCount:Math.round(finiteNumber(source.catalogTasks?.activeCount)),
      failed24h:Math.round(finiteNumber(source.catalogTasks?.failed24h)),
    },
  };
}

function sloObjective({
  code,
  label,
  actual,
  target,
  critical,
  unit,
  direction = "max",
  evaluate = true,
}) {
  let status = "met";
  if (!evaluate) status = "insufficient_data";
  else if (direction === "min") {
    if (actual < critical) status = "critical";
    else if (actual < target) status = "warning";
  } else if (actual > critical) status = "critical";
  else if (actual > target) status = "warning";
  return { code,label,actual,target,unit,status };
}

function buildSloSummary({
  vitals,
  api,
  frontend,
  operational,
  operationalAvailable,
}) {
  const objectives = [
    sloObjective({
      code:"web_lcp_p75",
      label:"主要内容呈现 P75",
      actual:vitals.lcp.p75 ?? 0,
      target:2500,
      critical:4000,
      unit:"milliseconds",
      evaluate:vitals.lcp.sampleCount >= 5,
    }),
    sloObjective({
      code:"web_interaction_p75",
      label:"最长交互响应 P75",
      actual:vitals.interactionLatency.p75 ?? 0,
      target:200,
      critical:500,
      unit:"milliseconds",
      evaluate:vitals.interactionLatency.sampleCount >= 5,
    }),
    sloObjective({
      code:"api_latency_p95",
      label:"API 响应 P95",
      actual:api.p95 ?? 0,
      target:2500,
      critical:5000,
      unit:"milliseconds",
      evaluate:api.requests >= 20,
    }),
    sloObjective({
      code:"api_error_rate",
      label:"API 错误率",
      actual:api.errorRate,
      target:5,
      critical:10,
      unit:"percent",
      evaluate:api.requests >= 20,
    }),
    sloObjective({
      code:"frontend_runtime_errors",
      label:"前端运行异常",
      actual:frontend.errors + frontend.unhandledRejections,
      target:0,
      critical:5,
      unit:"count",
      evaluate:true,
    }),
    sloObjective({
      code:"worker_availability",
      label:"在线 Worker",
      actual:operational.workers.freshCount,
      target:1,
      critical:1,
      unit:"count",
      direction:"min",
      evaluate:operationalAvailable,
    }),
    sloObjective({
      code:"ai_queue_depth",
      label:"AI 排队任务",
      actual:operational.aiQueue.queuedCount,
      target:10,
      critical:25,
      unit:"count",
      evaluate:operationalAvailable,
    }),
    sloObjective({
      code:"ai_queue_oldest",
      label:"AI 最长等待",
      actual:operational.aiQueue.oldestQueuedSeconds,
      target:600,
      critical:1800,
      unit:"seconds",
      evaluate:operationalAvailable,
    }),
    sloObjective({
      code:"credit_reservation_stale",
      label:"额度结算漂移",
      actual:operational.creditReservations.staleCount,
      target:0,
      critical:3,
      unit:"count",
      evaluate:operationalAvailable,
    }),
    sloObjective({
      code:"after_sale_backlog",
      label:"售后处理中",
      actual:operational.afterSales.backlogCount,
      target:20,
      critical:50,
      unit:"count",
      evaluate:operationalAvailable,
    }),
    sloObjective({
      code:"refund_processing_stale",
      label:"退款处理超时",
      actual:operational.refunds.staleCount,
      target:0,
      critical:3,
      unit:"count",
      evaluate:operationalAvailable,
    }),
    sloObjective({
      code:"catalog_task_backlog",
      label:"商品批量任务积压",
      actual:operational.catalogTasks.activeCount,
      target:10,
      critical:30,
      unit:"count",
      evaluate:operationalAvailable,
    }),
  ];
  const warningCount = objectives.filter(item => item.status === "warning").length;
  const criticalCount = objectives.filter(item => item.status === "critical").length;
  const evaluatedCount = objectives.filter(item => item.status !== "insufficient_data").length;
  const status = criticalCount
    ? "critical"
    : warningCount
      ? "warning"
      : evaluatedCount
        ? "healthy"
        : "insufficient_data";
  return {
    status,
    warningCount,
    criticalCount,
    evaluatedCount,
    objectives,
  };
}

export function experienceMetricRating(name, value) {
  if (ERROR_METRICS.has(name)) return "poor";
  const thresholds = THRESHOLDS[name];
  if (!thresholds) return "needs_improvement";
  if (value <= thresholds[0]) return "good";
  if (value <= thresholds[1]) return "needs_improvement";
  return "poor";
}

export function normalizeClientTelemetryBatch(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw telemetryError("体验指标批次格式无效");
  }
  if (input.schema_version !== 1) {
    throw telemetryError("体验指标版本无效");
  }
  if (!Array.isArray(input.events) || input.events.length < 1 || input.events.length > MAX_BATCH_SIZE) {
    throw telemetryError(`体验指标每批必须为 1–${MAX_BATCH_SIZE} 条`);
  }

  const events = input.events.map((candidate, index) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw telemetryError(`第 ${index + 1} 条体验指标格式无效`);
    }
    const name = String(candidate.name || "");
    const routeGroup = String(candidate.route_group || "unknown");
    if (!METRIC_NAMES.has(name) || !ROUTE_GROUPS.has(routeGroup)) {
      throw telemetryError(`第 ${index + 1} 条体验指标名称或页面类别无效`);
    }
    const maximum = name === "cls" ? 5 : ERROR_METRICS.has(name) ? 1 : 120000;
    const value = boundedNumber(candidate.value, 0, maximum, `第 ${index + 1} 条体验指标`);
    const normalized = {
      name,
      route_group:routeGroup,
      value,
      rating:experienceMetricRating(name, value),
    };

    if (name === "api_latency") {
      const apiSurface = String(candidate.api_surface || "unknown");
      const outcome = String(candidate.outcome || "");
      if (!API_SURFACES.has(apiSurface) || !OUTCOMES.has(outcome)) {
        throw telemetryError(`第 ${index + 1} 条 API 指标分类无效`);
      }
      normalized.api_surface = apiSurface;
      normalized.outcome = outcome;
    }
    return normalized;
  });

  return { schema_version:1,events };
}

function pruneRetainedEvents(now) {
  const cutoff = now - RETENTION_MS;
  while (retainedEvents.length && retainedEvents[0].received_at < cutoff) {
    retainedEvents.shift();
  }
  if (retainedEvents.length > MAX_RETAINED_EVENTS) {
    retainedEvents.splice(0, retainedEvents.length - MAX_RETAINED_EVENTS);
  }
}

export function recordClientTelemetryBatch(batch, now = Date.now()) {
  pruneRetainedEvents(now);
  for (const event of batch.events) {
    retainedEvents.push({ ...event,received_at:now });
  }
  pruneRetainedEvents(now);
  return batch.events.length;
}

function metricSummary(events, name) {
  const matching = events.filter(event => event.name === name);
  const values = matching.map(event => event.value);
  return {
    sampleCount:matching.length,
    p75:percentile(values, 0.75),
    p95:percentile(values, 0.95),
    good:matching.filter(event => event.rating === "good").length,
    needsImprovement:matching.filter(event => event.rating === "needs_improvement").length,
    poor:matching.filter(event => event.rating === "poor").length,
  };
}

export function getExperienceObservabilitySnapshot(now = Date.now()) {
  pruneRetainedEvents(now);
  const events = [...retainedEvents];
  const apiEvents = events.filter(event => event.name === "api_latency");
  const apiErrors = apiEvents.filter(event => event.outcome !== "success");
  const serverErrors = apiEvents.filter(event => event.outcome === "server_error").length;
  const networkErrors = apiEvents.filter(event => event.outcome === "network_error").length;
  const errorRate = apiEvents.length
    ? Math.round((apiErrors.length / apiEvents.length) * 1000) / 10
    : 0;
  const vitals = {
    lcp:metricSummary(events, "lcp"),
    cls:metricSummary(events, "cls"),
    fcp:metricSummary(events, "fcp"),
    ttfb:metricSummary(events, "ttfb"),
    interactionLatency:metricSummary(events, "interaction_latency"),
  };
  const apiLatency = metricSummary(events, "api_latency");
  const frontend = {
    errors:events.filter(event => event.name === "frontend_error").length,
    unhandledRejections:events.filter(event => event.name === "unhandled_rejection").length,
    resourceErrors:events.filter(event => event.name === "resource_error").length,
  };
  const routeCounts = new Map();
  for (const event of events) {
    const current = routeCounts.get(event.route_group) || { count:0,poorCount:0 };
    current.count += 1;
    if (event.rating === "poor") current.poorCount += 1;
    routeCounts.set(event.route_group, current);
  }
  const routes = [...routeCounts.entries()]
    .map(([routeGroup, counts]) => ({ routeGroup,...counts }))
    .sort((left, right) => right.count - left.count || left.routeGroup.localeCompare(right.routeGroup))
    .slice(0, 12);

  const issues = [];
  if ((vitals.lcp.p75 ?? 0) > THRESHOLDS.lcp[0]) issues.push("lcp_p75_high");
  if ((vitals.cls.p75 ?? 0) > THRESHOLDS.cls[0]) issues.push("cls_p75_high");
  if ((vitals.interactionLatency.p75 ?? 0) > THRESHOLDS.interaction_latency[0]) {
    issues.push("interaction_latency_p75_high");
  }
  if (apiEvents.length >= 20 && errorRate > 5) issues.push("api_error_rate_high");
  if ((apiLatency.p95 ?? 0) > THRESHOLDS.api_latency[1]) issues.push("api_latency_p95_high");
  if (frontend.errors + frontend.unhandledRejections > 0) issues.push("frontend_runtime_errors");

  const operational = normalizeOperationalSummary(EMPTY_OPERATIONAL_SUMMARY);
  return {
    checkedAt:new Date(now).toISOString(),
    windowMinutes:RETENTION_MS / 60000,
    status:events.length < 5 ? "insufficient_data" : issues.length ? "attention" : "healthy",
    sampleCount:events.length,
    vitals,
    api:{
      requests:apiEvents.length,
      errors:apiErrors.length,
      errorRate,
      p75:apiLatency.p75,
      p95:apiLatency.p95,
      networkErrors,
      serverErrors,
    },
    frontend,
    routes,
    issues,
    storage:"process_memory",
    deploymentScope:null,
    releaseSha:null,
    retentionDays:null,
    operational,
    slo:buildSloSummary({
      vitals,
      api:{
        requests:apiEvents.length,
        errors:apiErrors.length,
        errorRate,
        p75:apiLatency.p75,
        p95:apiLatency.p95,
        networkErrors,
        serverErrors,
      },
      frontend,
      operational,
      operationalAvailable:false,
    }),
    privacy:{
      accountIdentifiers:false,
      rawUrls:false,
      errorMessages:false,
      promptsOrAssets:false,
    },
  };
}

export function getExperienceObservabilitySnapshotFromRollup(
  rollup,
  { releaseSha = null,retentionDays = 7 } = {},
) {
  if (!rollup || typeof rollup !== "object" || Array.isArray(rollup)) {
    throw telemetryError("持久化体验指标汇总格式无效");
  }
  const metrics = rollup.metrics && typeof rollup.metrics === "object"
    ? rollup.metrics
    : {};
  const vitals = {
    lcp:normalizeMetricSummary(metrics.lcp),
    cls:normalizeMetricSummary(metrics.cls),
    fcp:normalizeMetricSummary(metrics.fcp),
    ttfb:normalizeMetricSummary(metrics.ttfb),
    interactionLatency:normalizeMetricSummary(metrics.interaction_latency),
  };
  const apiLatency = normalizeMetricSummary(metrics.api_latency);
  const api = {
    requests:Math.round(finiteNumber(rollup.api?.requests)),
    errors:Math.round(finiteNumber(rollup.api?.errors)),
    errorRate:finiteNumber(rollup.api?.errorRate),
    p75:apiLatency.p75,
    p95:apiLatency.p95,
    networkErrors:Math.round(finiteNumber(rollup.api?.networkErrors)),
    serverErrors:Math.round(finiteNumber(rollup.api?.serverErrors)),
  };
  const frontend = {
    errors:Math.round(finiteNumber(rollup.frontend?.errors)),
    unhandledRejections:Math.round(finiteNumber(rollup.frontend?.unhandledRejections)),
    resourceErrors:Math.round(finiteNumber(rollup.frontend?.resourceErrors)),
  };
  const operational = normalizeOperationalSummary(rollup.operational);
  const routes = Array.isArray(rollup.routes)
    ? rollup.routes
      .map(route => ({
        routeGroup:ROUTE_GROUPS.has(String(route?.routeGroup))
          ? String(route.routeGroup)
          : "unknown",
        count:Math.round(finiteNumber(route?.count)),
        poorCount:Math.round(finiteNumber(route?.poorCount)),
      }))
      .slice(0, 12)
    : [];
  const issues = [];
  if ((vitals.lcp.p75 ?? 0) > THRESHOLDS.lcp[0]) issues.push("lcp_p75_high");
  if ((vitals.cls.p75 ?? 0) > THRESHOLDS.cls[0]) issues.push("cls_p75_high");
  if ((vitals.interactionLatency.p75 ?? 0) > THRESHOLDS.interaction_latency[0]) {
    issues.push("interaction_latency_p75_high");
  }
  if (api.requests >= 20 && api.errorRate > 5) issues.push("api_error_rate_high");
  if ((api.p95 ?? 0) > THRESHOLDS.api_latency[1]) issues.push("api_latency_p95_high");
  if (frontend.errors + frontend.unhandledRejections > 0) issues.push("frontend_runtime_errors");
  const sampleCount = Math.round(finiteNumber(rollup.sampleCount));
  const slo = buildSloSummary({
    vitals,
    api,
    frontend,
    operational,
    operationalAvailable:true,
  });
  return {
    checkedAt:new Date(rollup.checkedAt || Date.now()).toISOString(),
    windowMinutes:Math.round(finiteNumber(rollup.windowMinutes, 15)),
    status:issues.length || ["warning","critical"].includes(slo.status)
      ? "attention"
      : sampleCount < 5
        ? "insufficient_data"
        : "healthy",
    sampleCount,
    vitals,
    api,
    frontend,
    routes,
    issues,
    storage:"database",
    deploymentScope:String(rollup.deploymentScope || "unknown"),
    releaseSha:releaseSha || null,
    retentionDays,
    operational,
    slo,
    privacy:{
      accountIdentifiers:false,
      rawUrls:false,
      errorMessages:false,
      promptsOrAssets:false,
    },
  };
}

export function resetExperienceObservabilityForTests() {
  retainedEvents.splice(0, retainedEvents.length);
}
