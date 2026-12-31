/**
 * Effective manufacturing constraints for one customizable product, resolved from the most
 * specific active source. They bound the designer dialogue, the image prompt and the visual
 * review so a design stays producible with the store's declared process.
 *
 * Precedence: an active product template bound to an active store profile, else the active
 * store profile, else the platform category requirements (generic guidance, not verified store
 * capability), else none.
 */
import { designZones } from "./design-zones.ts";
import type { DesignZoneSpec, ManufacturingAttributeConstraint, ManufacturingConstraintSource, ManufacturingConstraints } from "./manufacturing-constraint-types.ts";
import { canonicalCraftKey, canonicalDesignZoneProcess, declaredPositionOptions } from "./manufacturing-process-canonical.ts";

export { canonicalCraftKey };
export type { ManufacturingAttributeConstraint, ManufacturingConstraintSource, ManufacturingConstraints };




export interface ManufacturingSourceRows {
  readonly template: {
    readonly status: string;
    readonly fixed_attributes: unknown;
    readonly editable_attributes: unknown;
    readonly manufacturing_rules: unknown;
  } | null;
  readonly profile: {
    readonly status: string;
    readonly materials: unknown;
    readonly process: unknown;
    readonly limitations: unknown;
  } | null;
  readonly category: { readonly manufacturing_requirements: unknown } | null;
}

export const NO_MANUFACTURING_CONSTRAINTS: ManufacturingConstraints = Object.freeze({
  source: "none", verifiedByStore: false, allowedProcesses: [], materials: [], materialsRequired: false,
  fixedAttributes: [], editableAttributes: [], forbiddenChanges: [], limitations: [],
});

const MAX_ITEMS = 30, MAX_TEXT = 80;

const PHYSICAL_SPEC_LABELS = new Set<string>([
  "颜色", "主色", "色系", "color", "colour", "tone",
  "尺码", "尺寸", "size",
  "材质", "面料", "材质成分", "material",
  "型号", "适配型号", "model",
]);

export function deduplicateManufacturingProcesses(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const item = typeof raw === "string" ? raw.trim() : "";
    if (!item || item.length > MAX_TEXT) continue;
    const key = canonicalCraftKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= MAX_ITEMS) break;
  }
  return result;
}

export function isPhysicalSpecAttributeLabel(label: string): boolean {
  const compact = String(label ?? "").trim().replace(/\s+/gu, "").toLowerCase();
  return Boolean(compact) && PHYSICAL_SPEC_LABELS.has(compact);
}

export function deduplicateEditableAttributes(
  items: readonly ManufacturingAttributeConstraint[],
  physicalKeys: readonly string[] = [],
): ManufacturingAttributeConstraint[] {
  const blockedPhysical = new Set(physicalKeys.map(key => String(key ?? "").trim().replace(/\s+/gu, "").toLowerCase()).filter(Boolean));
  const seenLabels = new Set<string>();
  const result: ManufacturingAttributeConstraint[] = [];
  for (const item of items) {
    const label = item.label.trim();
    const compact = label.replace(/\s+/gu, "").toLowerCase();
    if (!compact || isPhysicalSpecAttributeLabel(label) || blockedPhysical.has(compact) || seenLabels.has(compact)) continue;
    const options = item.options ? strings(item.options) : [];
    if (!options.length) continue;
    seenLabels.add(compact);
    result.push(Object.freeze({ label, options: Object.freeze(options) }));
  }
  return result;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => typeof item === "string" ? item.trim() : "").filter(item => item && item.length <= MAX_TEXT))].slice(0, MAX_ITEMS);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function cleanLabelText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TEXT) return null;
  if ([...trimmed].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return null;
  return trimmed;
}

function sanitizeProcessDisplayLabels(value: unknown): Readonly<Record<string, string>> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_ITEMS);
  const sanitized: Record<string, string> = {};
  for (const [rawKey, rawValue] of entries) {
    const key = cleanLabelText(rawKey);
    const label = cleanLabelText(rawValue);
    if (!key || !label) continue;
    sanitized[key] = label;
  }
  return Object.keys(sanitized).length ? Object.freeze(sanitized) : undefined;
}

function attributes(value: unknown, kind: "fixed" | "editable"): ManufacturingAttributeConstraint[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap((item): ManufacturingAttributeConstraint[] => {
    const source = record(item), label = typeof source.label === "string" ? source.label.trim() : "";
    if (!label || label.length > 60) return [];
    if (kind === "fixed") {
      const fixed = typeof source.value === "string" ? source.value.trim() : "";
      return fixed ? [Object.freeze({ label, value: fixed.slice(0, 160) })] : [];
    }
    const options = strings(source.options);
    return options.length ? [Object.freeze({ label, options: Object.freeze(options) })] : [];
  });
}

export function resolveManufacturingConstraints(rows: ManufacturingSourceRows): ManufacturingConstraints {
  const profile = rows.profile?.status === "active" ? rows.profile : null;
  const template = rows.template?.status === "active" ? rows.template : null;
  if (profile && template) {
    const rules = record(template.manufacturing_rules);
    const processes = deduplicateManufacturingProcesses(strings(rules.allowed_processes));
    const materials = strings(rules.required_materials);
    const declared = new Set(strings(profile.process)), stocked = new Set(strings(profile.materials));
    const declaredCanonical = new Set([...declared].map(canonicalCraftKey));
    const editable = deduplicateEditableAttributes(attributes(template.editable_attributes, "editable"));
    const processesAllowed = processes.every(item => declared.has(item) || declaredCanonical.has(canonicalCraftKey(item)));
    const materialsAllowed = materials.every(item => stocked.has(item));
    // The same binding the store console enforces: a template may never exceed its store profile.
    if ((processes.length > 0 || editable.length > 0) && processesAllowed && materialsAllowed) {
      const exposeProcessesToBuyer = typeof rules.expose_processes_to_buyer === "boolean" ? rules.expose_processes_to_buyer : undefined;
      const processDisplayLabels = sanitizeProcessDisplayLabels(rules.process_display_labels);
      return Object.freeze({
        source: "product_template", verifiedByStore: true, allowedProcesses: Object.freeze(processes),
        materials: Object.freeze(materials), materialsRequired: materials.length > 0,
        fixedAttributes: Object.freeze(attributes(template.fixed_attributes, "fixed")),
        editableAttributes: Object.freeze(editable),
        forbiddenChanges: Object.freeze(strings(rules.forbidden_changes)),
        limitations: Object.freeze(strings(profile.limitations)),
        ...withZones(designZones(rules.design_zones), processes, editable),
        ...(exposeProcessesToBuyer !== undefined ? { exposeProcessesToBuyer } : {}),
        ...(processDisplayLabels ? { processDisplayLabels } : {}),
      });
    }
  }
  const profileProcesses = profile ? deduplicateManufacturingProcesses(strings(profile.process)) : [];
  if (profile && profileProcesses.length) {
    return Object.freeze({
      ...NO_MANUFACTURING_CONSTRAINTS, source: "store_profile", verifiedByStore: true,
      allowedProcesses: Object.freeze(profileProcesses), materials: Object.freeze(strings(profile.materials)),
      limitations: Object.freeze(strings(profile.limitations)),
    });
  }
  const requirements = record(rows.category?.manufacturing_requirements);
  const categoryProcesses = deduplicateManufacturingProcesses(strings(requirements.allowed_processes));
  if (categoryProcesses.length) {
    return Object.freeze({
      ...NO_MANUFACTURING_CONSTRAINTS, source: "platform_category",
      allowedProcesses: Object.freeze(categoryProcesses), materials: Object.freeze(strings(requirements.allowed_materials)),
      limitations: Object.freeze(strings(requirements.required_limitations)),
    });
  }
  return NO_MANUFACTURING_CONSTRAINTS;
}

const join = (items: readonly string[]) => items.join("、");

/** Only zones whose processes the template allows; the key is omitted when none remain. */
function withZones(zones: readonly DesignZoneSpec[], processes: readonly string[],
                   editable: readonly ManufacturingAttributeConstraint[]): { designZones?: readonly DesignZoneSpec[] } {
  // When the template explicitly declares a buyer position selector, only zones at its offered
  // options survive. When no position selector exists (merchant-locked safe zone), keep the zones.
  const positionOptions = declaredPositionOptions(editable, zones.map(zone => zone.option));
  const usable = zones.filter(zone => {
    if (positionOptions && !positionOptions.has(zone.option)) return false;
    const allowedCanonical = new Set(processes.map(process => canonicalDesignZoneProcess(process, zone.kind)));
    return zone.processes.some(process =>
      processes.includes(process) || allowedCanonical.has(canonicalDesignZoneProcess(process, zone.kind)),
    );
  });
  return usable.length ? { designZones: Object.freeze(usable) } : {};
}

/**
 * Hard constraints for the image prompt and visual review, in the order the engine treats
 * user constraints. At most five lines, each within the engine's 1000-character bound.
 */
export function manufacturingConstraintLines(value: ManufacturingConstraints | null | undefined): string[] {
  if (!value || value.source === "none" || !value.allowedProcesses.length) return [];
  const basis = value.verifiedByStore ? "店铺声明的生产工艺" : "平台品类通用工艺（非店铺已验证能力）";
  const lines = [`生产工艺约束（${basis}）：图案与装饰只能用${join(value.allowedProcesses)}实现，画面不得出现其他工艺才能做出的效果`];
  if (value.materials.length) lines.push(value.materialsRequired ? `必须保留材料：${join(value.materials)}` : `可用材料：${join(value.materials)}，不得改成其他材料`);
  const fixed = [...value.fixedAttributes.map(item => `${item.label}=${item.value}`), ...value.forbiddenChanges];
  if (fixed.length) lines.push(`不可改变：${join(fixed)}`);
  if (value.editableAttributes.length) lines.push(`可调整范围：${value.editableAttributes.map(item => `${item.label}（${join(item.options ?? [])}）`).join("；")}；其他部分保持原样`);
  if (value.limitations.length) lines.push(`生产限制：${join(value.limitations)}`);
  return lines.map(line => line.length > 1000 ? line.slice(0, 1000) : line);
}

/** Bounded, model-facing view for the designer dialogue. Never includes store identity. */
export function manufacturingGuideView(value: ManufacturingConstraints): Readonly<Record<string, unknown>> | null {
  if (value.source === "none") return null;
  return Object.freeze({
    source: value.source, verifiedByStore: value.verifiedByStore, allowedProcesses: value.allowedProcesses,
    materials: value.materials, materialsRequired: value.materialsRequired, fixedAttributes: value.fixedAttributes,
    editableAttributes: value.editableAttributes, forbiddenChanges: value.forbiddenChanges, limitations: value.limitations,
    // The designer only needs to know that placement is store-measured and where; never the pixels.
    ...(value.designZones?.length ? { compositionPositions: [...new Set(value.designZones.map(zone => zone.option))] } : {}),
  });
}

/**
 * What each store-measured position can hold, for the designer only: sizes in centimetres or a character count,
 * never pixels or photos. Kept outside manufacturingGuideView so a store resizing a zone never invalidates the
 * boundary a turn was made against (2026-10-19: the designer promised "30×40 厘米" on a 28×30 zone).
 */
export function compositionLimitsView(value: ManufacturingConstraints): readonly Readonly<Record<string, string | number>>[] {
  const seen = new Set<string>(), limits: Record<string, string | number>[] = [];
  for (const zone of value.designZones ?? []) {
    if (seen.has(zone.option)) continue;
    seen.add(zone.option);
    const geometry = zone.geometry;
    if (zone.kind === "area" && typeof geometry.max_width_cm === "number" && typeof geometry.max_height_cm === "number")
      limits.push({ position: zone.option, maxWidthCm: geometry.max_width_cm, maxHeightCm: geometry.max_height_cm });
    else if (zone.kind !== "area" && typeof geometry.max_characters === "number")
      limits.push({ position: zone.option, maxCharacters: geometry.max_characters });
  }
  return Object.freeze(limits.map(item => Object.freeze(item)));
}

/** Re-validates the snapshot persisted with a designer turn; anything malformed becomes "none". */
export function restoreManufacturingConstraints(value: unknown): ManufacturingConstraints {
  const source = record(value);
  if (!["product_template", "store_profile", "platform_category"].includes(String(source.source))) return NO_MANUFACTURING_CONSTRAINTS;
  const processes = strings(source.allowedProcesses);
  if (!processes.length) return NO_MANUFACTURING_CONSTRAINTS;
  const verified = source.source !== "platform_category" && source.verifiedByStore === true;
  const restoredEditable = attributes(source.editableAttributes, "editable");
  const exposeProcessesToBuyer = source.source === "product_template" && typeof source.exposeProcessesToBuyer === "boolean"
    ? source.exposeProcessesToBuyer : undefined;
  const processDisplayLabels = source.source === "product_template"
    ? sanitizeProcessDisplayLabels(source.processDisplayLabels) : undefined;
  return Object.freeze({
    source: source.source as ManufacturingConstraintSource, verifiedByStore: verified, allowedProcesses: Object.freeze(processes),
    materials: Object.freeze(strings(source.materials)), materialsRequired: source.source === "product_template" && source.materialsRequired === true,
    fixedAttributes: Object.freeze(attributes(source.fixedAttributes, "fixed")), editableAttributes: Object.freeze(restoredEditable),
    forbiddenChanges: Object.freeze(strings(source.forbiddenChanges)), limitations: Object.freeze(strings(source.limitations)),
    ...(source.source === "product_template" ? withZones(restoreZones(source.designZones), processes, restoredEditable) : {}),
    ...(exposeProcessesToBuyer !== undefined ? { exposeProcessesToBuyer } : {}),
    ...(processDisplayLabels ? { processDisplayLabels } : {}),
  });
}

/** Snapshot zones were already normalized; rebuild the template form so designZones() re-validates them. */
function restoreZones(value: unknown): readonly DesignZoneSpec[] {
  if (!Array.isArray(value)) return [];
  return designZones(value.map(item => {
    const zone = record(item), geometry = record(zone.geometry);
    return { ...geometry, kind: zone.kind, option: zone.option, processes: zone.processes, photo: zone.photo };
  }));
}

export interface PublicProductCustomization {
  readonly verified_by_store: boolean;
  readonly processes: readonly string[];
  readonly options: readonly { readonly label: string; readonly options: readonly string[] }[];
}

function resolveProcessDisplayLabel(process: string, labels: Readonly<Record<string, string>>): string {
  if (Object.hasOwn(labels, process)) return labels[process]!;
  const canonical = canonicalCraftKey(process);
  for (const [key, label] of Object.entries(labels)) {
    if (canonicalCraftKey(key) === canonical) return label;
  }
  return process;
}

/** Buyer-facing subset for the APP's product attribute panel: only product-specific active templates expose processes and choosable options (never leak all store-level crafts). */
export function publicCustomizationView(
  value: ManufacturingConstraints,
  physicalVariantKeys: readonly string[] = [],
): PublicProductCustomization | null {
  if (value.source !== "product_template") return null;
  const dedupedProcesses = deduplicateManufacturingProcesses(value.allowedProcesses);
  const processes = value.exposeProcessesToBuyer === false
    ? []
    : value.exposeProcessesToBuyer === true && value.processDisplayLabels
      ? [...new Set(dedupedProcesses.map(process => resolveProcessDisplayLabel(process, value.processDisplayLabels!)))]
      : dedupedProcesses;
  const editable = deduplicateEditableAttributes(value.editableAttributes, physicalVariantKeys);
  if (!processes.length && !editable.length) return null;
  return Object.freeze({
    verified_by_store: value.verifiedByStore,
    processes: Object.freeze(processes),
    options: Object.freeze(editable.map(item => Object.freeze({ label: item.label, options: item.options ?? [] }))),
  });
}
