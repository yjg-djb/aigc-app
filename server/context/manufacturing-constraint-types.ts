/** Types shared by manufacturing-constraints.ts, design-zones.ts and design-styles.ts. No imports: it keeps those
 * three free of an import cycle (scripts/check-architecture.mjs). */
export interface DesignZonePhoto {
  readonly url: string; readonly sha256: string; readonly mime_type: "image/png" | "image/jpeg" | "image/webp";
  /** The photo is itself AI-generated and already labelled "AI生成" (a generated back view). */
  readonly provenance_marked?: true;
}
export interface DesignZoneSpec {
  readonly kind: "area" | "band" | "plate";
  readonly option: string;
  readonly processes: readonly string[];
  readonly photo: DesignZonePhoto;
  /** The geometry exactly as the engine's zone contract expects it (validated again there). */
  readonly geometry: Readonly<Record<string, string | number | readonly unknown[]>>;
}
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
  /** Whether buyer-facing APP views should display factory process names. Omitted keeps legacy behavior. */
  readonly exposeProcessesToBuyer?: boolean;
  /** Optional buyer-friendly display labels keyed by raw or canonical process name. */
  readonly processDisplayLabels?: Readonly<Record<string, string>>;
}
