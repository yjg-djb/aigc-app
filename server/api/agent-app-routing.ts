/** The managed Agent owns only these API families; account, commerce and admin stay on the ordinary API. */
export function isManagedAgentPath(raw: string | undefined): boolean {
  const path = (raw ?? "").split("?", 1)[0]!;
  return /^\/api\/ai\/(?:agent-tasks|system-models|agent-media|private-results|display-results|designer|designer-reference|try-on)(?:\/|$)/u.test(path)
    && !/[\\%#\s]/u.test(path) && !path.includes("//") && !path.split("/").some(part => part === "." || part === "..");
}
