/**
 * Diagnostic only: one raw manufacturing_rules.design_zones array per result.
 * No UI, production-path, database, composition or whole-release compatibility claim.
 * The caller must supply the authenticated old module. Counts sum to one record.
 * Only fixed reasons and counts escape; original input is never passed to the parser.
 */
const NEW_AREA = new Set(["UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案"]);
const OLD_AREA = new Set(["数码直喷", "热转印", "电脑刺绣", "贴片刺绣", "反光贴膜"]);
const PHOTO_FIELDS = new Set(["url", "sha256", "mime_type", "provenance_marked"]);
const MAX_NODES = 8192;
const MAX_DEPTH = 16;

function result(status, reason) {
  return Object.freeze({
    compatible: Number(status === "compatible"),
    incompatible: Number(status === "incompatible"),
    unknown: Number(status === "unknown"),
    reason,
  });
}

/** Reject lossy JSON conversion, getters, sparse arrays and non-JSON objects. */
function copyJson(value) {
  const ancestors = new Set();
  let nodes = 0;
  function copy(item, depth) {
    nodes += 1;
    if (nodes > MAX_NODES || depth > MAX_DEPTH) throw new Error("INPUT_LIMIT");
    if (item === null || typeof item === "boolean") return item;
    if (typeof item === "string") {
      if (item.length > 131072) throw new Error("INPUT_LIMIT");
      return item;
    }
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (typeof item !== "object" || ancestors.has(item)) throw new Error("MALFORMED_JSON");
    const array = Array.isArray(item);
    const prototype = Object.getPrototypeOf(item);
    if (!array && prototype !== Object.prototype && prototype !== null) {
      throw new Error("MALFORMED_JSON");
    }
    const descriptors = Object.getOwnPropertyDescriptors(item);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.some(key => typeof key !== "string")) throw new Error("MALFORMED_JSON");
    if (array && (item.length > MAX_NODES || keys.length !== item.length + 1)) {
      throw new Error("MALFORMED_JSON");
    }
    ancestors.add(item);
    const output = array ? [] : {};
    for (const key of keys) {
      if (array && key === "length") continue;
      const property = descriptors[key];
      if (!property.enumerable || !Object.hasOwn(property, "value")) {
        throw new Error("MALFORMED_JSON");
      }
      if (array && (!/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= item.length)) {
        throw new Error("MALFORMED_JSON");
      }
      Object.defineProperty(output, key, {
        value: copy(property.value, depth + 1),
        enumerable: true, configurable: true, writable: true,
      });
    }
    ancestors.delete(item);
    return output;
  }
  return copy(value, 0);
}

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function hasPreservedZone(parsed, source) {
  if (!record(parsed) || parsed.kind !== source.kind || parsed.option !== source.option.trim()
      || !sameJson(parsed.processes, source.processes) || !record(parsed.geometry)) return false;
  const expectedGeometry = Object.fromEntries(Object.entries(source).filter(([key]) => key !== "photo"));
  // The old parser's geometry must retain every original top-level field.
  const keys = Object.keys(expectedGeometry);
  return Object.keys(parsed.geometry).length === keys.length
    && keys.every(key => Object.hasOwn(parsed.geometry, key)
      && sameJson(parsed.geometry[key], expectedGeometry[key]));
}

function shapeIssue(zone) {
  if (!record(zone) || !["area", "band", "plate"].includes(zone.kind)
      || typeof zone.option !== "string" || !zone.option.trim()) return "MALFORMED_ZONE";
  if (!Array.isArray(zone.processes) || !zone.processes.length
      || zone.processes.some(process => typeof process !== "string" || !process)) {
    return "MALFORMED_PROCESSES";
  }
  if (!record(zone.photo) || typeof zone.photo.url !== "string"
      || typeof zone.photo.sha256 !== "string"
      || (Object.hasOwn(zone.photo, "mime_type") && typeof zone.photo.mime_type !== "string")
      || (Object.hasOwn(zone.photo, "provenance_marked")
        && typeof zone.photo.provenance_marked !== "boolean")) return "MALFORMED_PHOTO";
  if (Object.keys(zone.photo).some(key => !PHOTO_FIELDS.has(key))) return "UNKNOWN_PHOTO_FIELD";
  return null;
}

/**
 * compatible = complete preservation by the old parser, not production suitability.
 * malformed = unknown; known new area process = incompatible; actual old drop/truncation
 * = incompatible. A malformed item anywhere takes precedence over a new-process reason.
 * Duplicate option labels remain allowed when the actual old parser preserves them.
 */
export function classifyRawZones(value, oldZonesModule) {
  if (!oldZonesModule || typeof oldZonesModule.designZones !== "function"
      || typeof oldZonesModule.zoneGeometryIssue !== "function") {
    return result("unknown", "OLD_MODULE_UNAVAILABLE");
  }
  let zones;
  try {
    zones = copyJson(value);
  } catch (error) {
    return result("unknown", error?.message === "INPUT_LIMIT" ? "INPUT_LIMIT" : "MALFORMED_JSON");
  }
  if (!Array.isArray(zones)) return result("unknown", "NOT_ARRAY");
  let hasNewProcess = false;
  let dropped = false;
  try {
    for (const zone of zones) {
      const issue = shapeIssue(zone);
      if (issue) return result("unknown", issue);
      const newProcess = zone.kind === "area" && zone.processes.some(p => NEW_AREA.has(p));
      // Unknown labels or a new area process in a lettering zone are not recognizable new data.
      const knownProcesses = zone.kind === "area"
        ? zone.processes.every(p => OLD_AREA.has(p) || NEW_AREA.has(p))
        : zone.processes.every(p => p === "激光刻字");
      if (!knownProcesses) return result("unknown", "UNKNOWN_PROCESS");
      if (new Set(zone.processes).size !== zone.processes.length) {
        return result("unknown", "INVALID_GEOMETRY");
      }
      const geometryIssue = oldZonesModule.zoneGeometryIssue(zone);
      if (geometryIssue !== null && !(newProcess && geometryIssue === "processes")) {
        return result("unknown", "INVALID_GEOMETRY");
      }
      const parsed = oldZonesModule.designZones([copyJson(zone)]);
      if (!Array.isArray(parsed) || parsed.length > 1) return result("unknown", "OLD_MODULE_RESULT");
      if (newProcess) {
        // This probe only distinguishes malformed data from a valid new-process rejection.
        // It never establishes compatibility: the original unmodified raw item is above.
        const probe = copyJson(zone);
        probe.processes = ["数码直喷"];
        const probeParsed = oldZonesModule.designZones([probe]);
        if (oldZonesModule.zoneGeometryIssue(probe) !== null
            || !Array.isArray(probeParsed) || probeParsed.length !== 1
            || !hasPreservedZone(probeParsed[0], probe)) {
          return result("unknown", "MALFORMED_NEW_PROCESS_ZONE");
        }
        hasNewProcess = true;
      } else if (parsed.length !== 1) {
        dropped = true;
      } else if (!hasPreservedZone(parsed[0], zone)) {
        return result("incompatible", "OLD_PARSER_CHANGED_FIELDS");
      }
    }
    const parsed = oldZonesModule.designZones(copyJson(zones));
    if (!Array.isArray(parsed)) return result("unknown", "OLD_MODULE_RESULT");
    if (zones.length > 12) return result("incompatible", "OLD_PARSER_TRUNCATED");
    if (hasNewProcess) return result("incompatible", "NEW_PROCESS");
    if (dropped || parsed.length !== zones.length) return result("incompatible", "OLD_PARSER_DROPPED");
    if (!parsed.every((zone, index) => hasPreservedZone(zone, zones[index]))) {
      return result("incompatible", "OLD_PARSER_CHANGED_FIELDS");
    }
    return result("compatible", zones.length ? "OLD_PARSER_PRESERVED" : "EMPTY_ZONES");
  } catch {
    return result("unknown", "OLD_MODULE_FAILURE");
  }
}
