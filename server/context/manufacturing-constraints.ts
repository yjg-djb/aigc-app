/**
 * Effective manufacturing constraints for one customizable product, resolved from the most
 * specific active source. They bound the designer dialogue, the image prompt and the visual
 * review so a design stays producible with the store's declared process.
 *
 * Precedence: an active product template bound to an active store profile, else the active
 * store profile, else the platform category requirements (generic guidance, not verified store
 * capability), else none.
 */
import { designZones, type DesignZoneSpec } from "./design-zones.ts";

export type ManufacturingConstraintSource = "product_template" | "store_profile" | "platform_category" | "none";

export interface ManufacturingAttributeConstraint { readonly label: string; readonly value?: string; readonly options?: readonly string[] }

export interface ManufacturingConstraints {
  readonly source: ManufacturingConstraintSource;
  /** True only for capability the store itself declared (template or profile). */
  readonly verifiedByStore: boolean;
  readonly allowedProcesses: readonly string[];
  readonly materials: readonly string[];
  readonly materialsRequired: boolean;
  readonly fixedAttributes: readonly ManufacturingAttributeConstraint[];
  readonly editableAttributes: readonly ManufacturingAttributeConstraint[];
  readonly forbiddenChanges: readonly string[];
  readonly limitations: readonly string[];
  /** Store-measured placement zones (product templates only); absent when the template has none. */
  readonly designZones?: readonly DesignZoneSpec[];
}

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

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => typeof item === "string" ? item.trim() : "").filter(item => item && item.length <= MAX_TEXT))].slice(0, MAX_ITEMS);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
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
    const processes = strings(rules.allowed_processes), materials = strings(rules.required_materials);
    const declared = new Set(strings(profile.process)), stocked = new Set(strings(profile.materials));
    // The same binding the store console enforces: a template may never exceed its store profile.
    if (processes.length && processes.every(item => declared.has(item)) && materials.every(item => stocked.has(item))) {
      return Object.freeze({
        source: "product_template", verifiedByStore: true, allowedProcesses: Object.freeze(processes),
        materials: Object.freeze(materials), materialsRequired: true,
        fixedAttributes: Object.freeze(attributes(template.fixed_attributes, "fixed")),
        editableAttributes: Object.freeze(attributes(template.editable_attributes, "editable")),
        forbiddenChanges: Object.freeze(strings(rules.forbidden_changes)),
        limitations: Object.freeze(strings(profile.limitations)),
        ...withZones(designZones(rules.design_zones), processes, attributes(template.editable_attributes, "editable")),
      });
    }
  }
  if (profile && strings(profile.process).length) {
    return Object.freeze({
      ...NO_MANUFACTURING_CONSTRAINTS, source: "store_profile", verifiedByStore: true,
      allowedProcesses: Object.freeze(strings(profile.process)), materials: Object.freeze(strings(profile.materials)),
      limitations: Object.freeze(strings(profile.limitations)),
    });
  }
  const requirements = record(rows.category?.manufacturing_requirements);
  const categoryProcesses = strings(requirements.allowed_processes);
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
  // A zone counts only at a position the template still offers and with a process it still allows.
  const options = new Set(editable.flatMap(item => item.options ?? []));
  const usable = zones.filter(zone => options.has(zone.option) && zone.processes.some(process => processes.includes(process)));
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
  return Object.freeze({
    source: source.source as ManufacturingConstraintSource, verifiedByStore: verified, allowedProcesses: Object.freeze(processes),
    materials: Object.freeze(strings(source.materials)), materialsRequired: source.source === "product_template" && source.materialsRequired === true,
    fixedAttributes: Object.freeze(attributes(source.fixedAttributes, "fixed")), editableAttributes: Object.freeze(attributes(source.editableAttributes, "editable")),
    forbiddenChanges: Object.freeze(strings(source.forbiddenChanges)), limitations: Object.freeze(strings(source.limitations)),
    ...(source.source === "product_template" ? withZones(restoreZones(source.designZones), processes, attributes(source.editableAttributes, "editable")) : {}),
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

/** Buyer-facing subset for the APP's product attribute panel: processes and choosable options only. */
export function publicCustomizationView(value: ManufacturingConstraints): PublicProductCustomization | null {
  if (value.source === "none" || (!value.allowedProcesses.length && !value.editableAttributes.length)) return null;
  return Object.freeze({
    verified_by_store: value.verifiedByStore, processes: value.allowedProcesses,
    options: Object.freeze(value.editableAttributes.map(item => Object.freeze({ label: item.label, options: item.options ?? [] }))),
  });
}
