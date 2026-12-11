/** The formal path is reserved for the production HTTPS origin. */
export function allowedMediaPathPrefix(origin: string, prefix: string): boolean {
  if (prefix === "/app-api") return origin === "https://api.fcztcx.com";
  return prefix === "" || prefix === "/mobile-candidate/app-api";
}
