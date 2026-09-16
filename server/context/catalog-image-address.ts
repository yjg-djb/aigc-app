/** Preserve repository identity while allowing a canonical same-origin static path. */
export function isRelativeCatalogImageAddress(address: string): boolean {
  if (!address.startsWith("/") || address.startsWith("//") || /[\\\s#]/u.test(address) || address.length > 8192) return false;
  try {
    const parsed = new URL(address, "https://catalog-relative.invalid");
    return parsed.origin === "https://catalog-relative.invalid" && `${parsed.pathname}${parsed.search}` === address;
  } catch { return false; }
}
