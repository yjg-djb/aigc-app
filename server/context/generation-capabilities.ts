export interface GenerationCapabilities {
  readonly measuredPositions: readonly { readonly position: string; readonly kind: string; readonly processes: readonly string[]; readonly maxCharacters?: number }[];
  readonly letteringFonts: readonly string[];
  readonly textFonts: readonly { readonly label: string; readonly scripts: "latin" | "latin_and_chinese" }[];
}
