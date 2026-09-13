export function isManagementPath(path: string): boolean {
  return path === "/manage" || path.startsWith("/manage/");
}

export function identityConfiguration(environment: Readonly<Record<string, unknown>>, path: string) {
  const management = isManagementPath(path);
  const prefix = management ? "VITE_MANAGEMENT_OIDC_" : "VITE_OIDC_";
  const text = (key: string) => String(environment[key] ?? "").trim();
  const url = text(`${prefix}URL`).replace(/\/+$/u, "");
  const realm = text(`${prefix}REALM`), clientId = text(`${prefix}CLIENT_ID`);
  // A separate public client isolates tokens while preserving the account/store mapping.
  const sharedClient = management && url === text("VITE_OIDC_URL").replace(/\/+$/u, "")
    && realm === text("VITE_OIDC_REALM") && clientId === text("VITE_OIDC_CLIENT_ID");
  return { management, configuration: url && realm && clientId && !sharedClient ? { url, realm, clientId } : null };
}
