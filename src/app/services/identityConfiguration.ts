export function isManagementPath(path: string): boolean { return path === "/manage" || path.startsWith("/manage/"); }
export function managementPathDomain(path: string): "store" | "platform" | null {
  return path === "/manage" || path === "/manage/" || /^\/manage\/store(?:\/|$)/u.test(path) ? "store" : /^\/manage\/platform(?:\/|$)/u.test(path) ? "platform" : null;
}
export function identityConfiguration(environment: Readonly<Record<string, unknown>>, path: string) {
  const management = isManagementPath(path), domain = managementPathDomain(path);
  const prefix = domain === "store" ? "VITE_STORE_OIDC_" : domain === "platform" ? "VITE_PLATFORM_OIDC_" : "VITE_OIDC_";
  const text = (key: string) => String(environment[key] ?? "").trim();
  const url = text(`${prefix}URL`).replace(/\/+$/u, ""), realm = text(`${prefix}REALM`), clientId = text(`${prefix}CLIENT_ID`);
  const shared = domain && ["VITE_OIDC_", domain === "store" ? "VITE_PLATFORM_OIDC_" : "VITE_STORE_OIDC_"].some(other =>
    (url === text(`${other}URL`).replace(/\/+$/u, "") && realm === text(`${other}REALM`)) || clientId === text(`${other}CLIENT_ID`));
  return { management, domain, configuration: (!management || domain) && url && realm && clientId && !shared ? { url, realm, clientId } : null };
}
