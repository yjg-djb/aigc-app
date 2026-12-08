const MAX_ENTRIES = 100;
const entries = new Map<string, string>();

function entryKey(binding: string, generationId: string): string {
  return `${binding}:${generationId}`;
}

/**
 * Remembers the real merchant variant a user selected while creating a confirmed design
 * so the immediate purchase screen pre-selects that same SKU (still verified against server variants).
 */
export function rememberConfirmedDesignVariant(binding: string | null | undefined, generationId: string | null | undefined, variantId: string | null | undefined): void {
  if (!binding || !generationId || !variantId) return;
  const key = entryKey(binding, generationId);
  entries.delete(key);
  entries.set(key, variantId);
  if (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) entries.delete(oldest);
  }
}

export function readConfirmedDesignVariant(binding: string | null | undefined, generationId: string | null | undefined): string | null {
  if (!binding || !generationId) return null;
  return entries.get(entryKey(binding, generationId)) ?? null;
}

export function clearConfirmedDesignVariants(): void {
  entries.clear();
}
