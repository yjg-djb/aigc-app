/** A navigation marker only: never stores credentials or grants authentication. */
const key = (domain: string) => `ido.management.login.pending.${domain}`;
export function claimManagementLogin(domain: "store" | "platform", search: string): boolean {
  if (new URLSearchParams(search).has("signed-out")) return false;
  try {
    if (sessionStorage.getItem(key(domain))) return false;
    sessionStorage.setItem(key(domain), "1");
    return true;
  } catch {
    // With unavailable browser storage, use the visible login action instead of
    // risking an automatic redirect loop on cancellation or browser Back.
    return false;
  }
}
export function completeManagementLogin(domain: "store" | "platform") {
  try { sessionStorage.removeItem(key(domain)); } catch { /* Manual login remains available. */ }
}
export function managementReturnUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.delete("signed-out");
  return url.href;
}
