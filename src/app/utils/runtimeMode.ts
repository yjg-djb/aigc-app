type RuntimeLocation = Pick<Location, "hostname" | "search">;

export function isPresentationDemoMode(location?: RuntimeLocation): boolean {
  const currentLocation = location ?? (typeof window !== "undefined" ? window.location : null);
  if (!currentLocation) return false;
  const isLocalPreview = ["localhost", "127.0.0.1"].includes(currentLocation.hostname);
  return isLocalPreview && new URLSearchParams(currentLocation.search).get("demo") === "1";
}
